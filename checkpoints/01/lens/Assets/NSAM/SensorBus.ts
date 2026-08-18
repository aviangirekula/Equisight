/**
 * NSAM SensorBus
 *
 * The single place in NSAM that touches a device sensor. Every other module
 * reads `bus.snapshot` and nothing else. If a sensor is missing, the channel
 * reports status STUB and a normalized value of 0, and fusion is required to
 * ignore it. Nothing here throws: on Spectacles a missing input module comes
 * back as undefined rather than raising, so every read is guarded.
 *
 * Units note: quat.angleBetween's unit is not documented in this SDK build. The
 * HUD prints the raw value so it can be confirmed empirically against a known
 * head turn. Normalization is against an Inspector-tunable reference, so the
 * system behaves correctly either way, it just needs the reference set to match.
 */

import {
  Channel,
  RingBuffer,
  SensorSnapshot,
  clamp01,
  makeChannel,
  normalizeAgainst,
  NSAM_WINDOW_TICKS,
} from "./NSAMTypes";

/** Tunables handed in by NSAMController so they can live in one Inspector. */
export interface SensorBusConfig {
  /** Head rotation speed treated as "fully agitated", in angleBetween units per second. */
  headAngularVelocityRef: number;
  /** Std deviation of head speed treated as fully jittery. */
  headJitterRef: number;
  /** Microphone RMS treated as fully loud. */
  audioRmsRef: number;
  /** How far above the rolling mean an RMS sample must sit to count as a transient. */
  audioTransientSigma: number;
  /** Head speed above which we treat the head as "re-orienting" rather than fixating. */
  fixationBreakSpeed: number;
}

export class SensorBus {
  readonly snapshot: SensorSnapshot;

  private cfg: SensorBusConfig;

  // --- head ------------------------------------------------------------
  private headTransform: Transform | null = null;
  private prevRotation: quat | null = null;
  private angVelWindow = new RingBuffer(NSAM_WINDOW_TICKS);

  // --- audio -----------------------------------------------------------
  private micProvider: MicrophoneAudioProvider | null = null;
  /** Preallocated once in the constructor. Never reallocated, never grows. */
  private audioFrame: Float32Array | null = null;
  private rmsWindow = new RingBuffer(NSAM_WINDOW_TICKS);
  private transientWindow = new RingBuffer(NSAM_WINDOW_TICKS);

  // --- fixation proxy --------------------------------------------------
  private fixationBreakWindow = new RingBuffer(NSAM_WINDOW_TICKS);

  // --- tick health -----------------------------------------------------
  private lastTickTime = -1;
  private tickIntervalWindow = new RingBuffer(NSAM_WINDOW_TICKS);

  constructor(
    headObject: SceneObject | null,
    audioComponent: AudioComponent | null,
    cfg: SensorBusConfig
  ) {
    this.cfg = cfg;

    this.snapshot = {
      // PROXY: stands in for a dedicated head IMU. This SDK's Gyroscope class
      // exposes only deprecated invert flags and no sample accessor, so head
      // motion is differenced from the tracked camera pose instead.
      // Swap at SensorBus.readHead() when a real IMU sample API is exposed.
      headAngularVelocity: makeChannel("PROXY", "camera pose delta / s"),
      headJitter: makeChannel("PROXY", "stddev of head speed"),

      // PROXY: stands in for eye-tracked fixation dwell stability. There is no
      // eye tracking or gaze API in this SDK (verified, see ENVIRONMENT.md), so
      // we measure how often the head re-orients as a coarse stand-in for how
      // often the eyes break fixation. This is a genuinely weaker signal and is
      // weighted accordingly in fusion.
      // Swap at SensorBus.readFixationProxy() when a gaze API exists.
      fixationInstability: makeChannel("PROXY", "head re-orient rate"),

      audioRms: makeChannel("STUB", "mic not wired"),
      audioTransientDensity: makeChannel("STUB", "mic not wired"),

      // STUB: hand agitation via SIK interactors. Not implemented in Stage 1.
      handAgitation: makeChannel("STUB", "not implemented"),

      // STUB: optical flow from the device camera texture. Reading pixels back
      // per frame is far too expensive for the thermal budget, so this needs a
      // shader-side implementation. See BLOCKERS.md.
      opticalFlow: makeChannel("STUB", "needs shader-side impl"),

      tickCount: 0,
      measuredHz: 0,
    };

    // Head source. Guarded: a null camera object must degrade, not crash.
    if (headObject) {
      const t = headObject.getTransform();
      if (t) this.headTransform = t;
    }
    if (!this.headTransform) {
      this.snapshot.headAngularVelocity.status = "STUB";
      this.snapshot.headAngularVelocity.note = "no head transform";
      this.snapshot.headJitter.status = "STUB";
      this.snapshot.headJitter.note = "no head transform";
      this.snapshot.fixationInstability.status = "STUB";
      this.snapshot.fixationInstability.note = "no head transform";
    }

    // Microphone. Every hop is guarded because any of them can be undefined.
    if (audioComponent) {
      const track = audioComponent.audioTrack;
      const control = track ? track.control : null;
      if (control) {
        // Duck-typed rather than instanceof: the control is typed as the base
        // AudioTrackProvider, and only a microphone provider has getAudioFrame.
        const maybeMic = control as MicrophoneAudioProvider;
        if (typeof maybeMic.getAudioFrame === "function") {
          this.micProvider = maybeMic;
          const size = maybeMic.maxFrameSize;
          if (typeof size === "number" && size > 0) {
            this.audioFrame = new Float32Array(size);
            if (typeof maybeMic.start === "function") maybeMic.start();
            this.snapshot.audioRms.status = "LIVE";
            this.snapshot.audioRms.note = "mic rms";
            this.snapshot.audioTransientDensity.status = "LIVE";
            this.snapshot.audioTransientDensity.note = "onsets / window";
          } else {
            this.micProvider = null;
            this.snapshot.audioRms.note = "bad maxFrameSize";
          }
        }
      }
    }
  }

  /** Advance every channel. Called from the throttled tick, never per frame. */
  tick(now: number): void {
    this.readTickHealth(now);
    this.readHead();
    this.readFixationProxy();
    this.readAudio();
    this.snapshot.tickCount++;
  }

  // ---------------------------------------------------------------------

  private readTickHealth(now: number): void {
    if (this.lastTickTime >= 0) {
      const dt = now - this.lastTickTime;
      if (dt > 0) this.tickIntervalWindow.push(dt);
      const meanDt = this.tickIntervalWindow.mean();
      this.snapshot.measuredHz = meanDt > 0 ? 1 / meanDt : 0;
    }
    this.lastTickTime = now;
  }

  /**
   * PROXY: stands in for a head-mounted IMU's angular rate output.
   * Swap at this method when a real IMU sample API is exposed.
   */
  private readHead(): void {
    if (!this.headTransform) return;

    const rot = this.headTransform.getWorldRotation();
    if (!rot) return;

    if (this.prevRotation) {
      const dt = this.tickIntervalWindow.mean();
      const angle = quat.angleBetween(this.prevRotation, rot);
      const speed = dt > 0 && isFinite(angle) ? angle / dt : 0;

      this.angVelWindow.push(speed);

      const ch = this.snapshot.headAngularVelocity;
      ch.raw = speed;
      ch.norm = normalizeAgainst(speed, this.cfg.headAngularVelocityRef);

      const jitter = this.angVelWindow.stdDev();
      const jch = this.snapshot.headJitter;
      jch.raw = jitter;
      jch.norm = normalizeAgainst(jitter, this.cfg.headJitterRef);
    }

    this.prevRotation = rot;
  }

  /**
   * PROXY: stands in for eye-tracked fixation dwell instability.
   * A real implementation would measure how long gaze rests on a point before
   * saccading away. We measure the fraction of the recent window in which the
   * head was re-orienting faster than `fixationBreakSpeed`. Scanning behaviour
   * and hypervigilance both raise this. Reading a book does not.
   * Swap at this method when a gaze API exists.
   */
  private readFixationProxy(): void {
    if (!this.headTransform) return;
    const speed = this.snapshot.headAngularVelocity.raw;
    this.fixationBreakWindow.push(speed > this.cfg.fixationBreakSpeed ? 1 : 0);
    const ch = this.snapshot.fixationInstability;
    ch.raw = this.fixationBreakWindow.mean();
    ch.norm = clamp01(ch.raw);
  }

  /** LIVE: microphone RMS and transient onset density. */
  private readAudio(): void {
    const mic = this.micProvider;
    const frame = this.audioFrame;
    if (!mic || !frame) return;

    // getAudioFrame writes into our preallocated buffer and returns a vec3
    // whose x component is the number of samples actually written.
    let written = 0;
    const shape = mic.getAudioFrame(frame);
    if (shape && typeof shape.x === "number") written = shape.x | 0;
    if (written <= 0 || written > frame.length) return;

    let sumSq = 0;
    for (let i = 0; i < written; i++) {
      const s = frame[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / written);

    const ch = this.snapshot.audioRms;
    ch.raw = rms;
    ch.norm = normalizeAgainst(rms, this.cfg.audioRmsRef);

    // Transient detection against the rolling distribution, so it adapts to a
    // quiet room and a loud one rather than firing constantly in the loud one.
    const mean = this.rmsWindow.mean();
    const sd = this.rmsWindow.stdDev();
    const isTransient =
      this.rmsWindow.count > 4 && rms > mean + this.cfg.audioTransientSigma * sd;
    this.transientWindow.push(isTransient ? 1 : 0);
    this.rmsWindow.push(rms);

    const tch = this.snapshot.audioTransientDensity;
    tch.raw = this.transientWindow.mean();
    tch.norm = clamp01(tch.raw);
  }

  /** Release the microphone. Called from onDestroy. */
  stop(): void {
    if (this.micProvider && typeof this.micProvider.stop === "function") {
      this.micProvider.stop();
    }
  }
}
