/**
 * NSAM Calibration
 *
 * Captures this wearer's personal resting level for each sensor channel and
 * persists it, so that "calm" means *their* calm.
 *
 * This is not a convenience feature. It is the part of NSAM that decides
 * whether the system is assistive or just another thing that assumes a
 * standard user.
 *
 * A person with ADHD may have a resting head-motion level that a system tuned
 * on neurotypical baselines would read as agitation, and would therefore sit
 * permanently in ELEVATED, attenuating the world constantly until the wearer
 * gave up and switched it off. A person with a freeze-type response may sit
 * below every fixed threshold while genuinely flooding. A fixed threshold
 * encodes one nervous system as the correct one. That is precisely the design
 * error NSAM exists to argue against, so hard-coding it here would make the
 * device a small version of the problem it is addressing.
 *
 * Storage is deliberately per-channel floats rather than an opaque blob, so
 * that a stored profile stays readable and correctable rather than becoming an
 * unexplainable number that decides how someone sees the street.
 */

import { SensorSnapshot } from "./NSAMTypes";

const KEY_PREFIX = "nsam.baseline.";
const KEY_VERSION = "nsam.calibration.version";
const CALIBRATION_VERSION = 1;

/** Baselines above this are refused. A baseline near 1 would mean "nothing can
 *  ever register", which would silently disable the system. */
const MAX_SAFE_BASELINE = 0.6;

const CHANNEL_KEYS = [
  "headAngularVelocity",
  "headJitter",
  "fixationInstability",
  "audioRms",
  "audioTransientDensity",
  "handAgitation",
  "opticalFlow",
];

export enum CalibrationState {
  UNCALIBRATED = 0,
  RUNNING = 1,
  CALIBRATED = 2,
}

export class Calibration {
  state: CalibrationState = CalibrationState.UNCALIBRATED;
  /** Seconds remaining in the capture window, for the HUD. */
  remaining = 0;
  /** True when the active profile came from storage rather than this session. */
  loadedFromStorage = false;

  private durationSeconds: number;
  private sums = new Float32Array(CHANNEL_KEYS.length);
  private counts = new Int32Array(CHANNEL_KEYS.length);
  private values = new Float32Array(CHANNEL_KEYS.length);
  private store: GeneralDataStore | null = null;

  constructor(durationSeconds: number) {
    this.durationSeconds = durationSeconds;

    // Guarded at every hop. A missing storage system must degrade to
    // "calibrate every session", never to a crash.
    const sys = global.persistentStorageSystem;
    if (sys) {
      const st = sys.store;
      if (st) this.store = st;
    }
  }

  /** Load a stored profile if one exists and matches the current version. */
  tryLoad(): boolean {
    const st = this.store;
    if (!st) return false;
    if (!st.has(KEY_VERSION)) return false;
    if (st.getInt(KEY_VERSION) !== CALIBRATION_VERSION) return false;

    for (let i = 0; i < CHANNEL_KEYS.length; i++) {
      const k = KEY_PREFIX + CHANNEL_KEYS[i];
      this.values[i] = st.has(k) ? this.sanitize(st.getFloat(k)) : 0;
    }
    this.state = CalibrationState.CALIBRATED;
    this.loadedFromStorage = true;
    return true;
  }

  /** Begin a fresh capture window. Any previous profile stays applied until
   *  this one completes, so a mid-calibration abort is not destructive. */
  begin(): void {
    this.sums.fill(0);
    this.counts.fill(0);
    this.remaining = this.durationSeconds;
    this.state = CalibrationState.RUNNING;
    this.loadedFromStorage = false;
    print("[NSAM] calibration started, " + this.durationSeconds.toFixed(0) + "s. Sit as you normally would.");
  }

  /** Feed one fusion tick. Returns true on the tick that completes capture. */
  tick(snap: SensorSnapshot, dt: number): boolean {
    if (this.state !== CalibrationState.RUNNING) return false;

    this.accumulate(0, snap.headAngularVelocity.norm, snap.headAngularVelocity.status);
    this.accumulate(1, snap.headJitter.norm, snap.headJitter.status);
    this.accumulate(2, snap.fixationInstability.norm, snap.fixationInstability.status);
    this.accumulate(3, snap.audioRms.norm, snap.audioRms.status);
    this.accumulate(4, snap.audioTransientDensity.norm, snap.audioTransientDensity.status);
    this.accumulate(5, snap.handAgitation.norm, snap.handAgitation.status);
    this.accumulate(6, snap.opticalFlow.norm, snap.opticalFlow.status);

    this.remaining -= dt;
    if (this.remaining > 0) return false;

    this.remaining = 0;
    for (let i = 0; i < CHANNEL_KEYS.length; i++) {
      this.values[i] = this.counts[i] > 0 ? this.sanitize(this.sums[i] / this.counts[i]) : 0;
    }
    this.state = CalibrationState.CALIBRATED;
    this.save();
    print("[NSAM] calibration complete: " + this.describe());
    return true;
  }

  private accumulate(i: number, norm: number, status: string): void {
    // A STUB channel has no baseline to learn. Recording 0 for it is correct
    // and harmless, but we skip it so counts reflect real evidence.
    if (status === "STUB") return;
    if (!isFinite(norm)) return;
    this.sums[i] += norm;
    this.counts[i]++;
  }

  /** Write the learned baselines onto the live snapshot's channels. */
  apply(snap: SensorSnapshot): void {
    if (this.state !== CalibrationState.CALIBRATED) return;
    snap.headAngularVelocity.baseline = this.values[0];
    snap.headJitter.baseline = this.values[1];
    snap.fixationInstability.baseline = this.values[2];
    snap.audioRms.baseline = this.values[3];
    snap.audioTransientDensity.baseline = this.values[4];
    snap.handAgitation.baseline = this.values[5];
    snap.opticalFlow.baseline = this.values[6];
  }

  /** Forget the profile, in storage and in memory. */
  reset(): void {
    this.values.fill(0);
    this.state = CalibrationState.UNCALIBRATED;
    this.loadedFromStorage = false;
    const st = this.store;
    if (!st) return;
    for (let i = 0; i < CHANNEL_KEYS.length; i++) {
      const k = KEY_PREFIX + CHANNEL_KEYS[i];
      if (st.has(k)) st.putFloat(k, 0);
    }
    if (st.has(KEY_VERSION)) st.putInt(KEY_VERSION, 0);
    print("[NSAM] calibration profile cleared.");
  }

  hasStorage(): boolean {
    return this.store !== null;
  }

  describe(): string {
    let s = "";
    for (let i = 0; i < CHANNEL_KEYS.length; i++) {
      if (this.values[i] <= 0) continue;
      if (s.length > 0) s += " ";
      s += CHANNEL_KEYS[i] + "=" + this.values[i].toFixed(3);
    }
    return s.length > 0 ? s : "all baselines zero";
  }

  stateName(): string {
    if (this.state === CalibrationState.RUNNING) {
      return "CALIBRATING " + this.remaining.toFixed(1) + "s";
    }
    if (this.state === CalibrationState.CALIBRATED) {
      return this.loadedFromStorage ? "loaded profile" : "calibrated";
    }
    return "uncalibrated";
  }

  private save(): void {
    const st = this.store;
    if (!st) {
      print("[NSAM] no persistent storage. Calibration applies to this session only.");
      return;
    }
    for (let i = 0; i < CHANNEL_KEYS.length; i++) {
      st.putFloat(KEY_PREFIX + CHANNEL_KEYS[i], this.values[i]);
    }
    st.putInt(KEY_VERSION, CALIBRATION_VERSION);
  }

  private sanitize(v: number): number {
    if (!isFinite(v) || v < 0) return 0;
    if (v > MAX_SAFE_BASELINE) return MAX_SAFE_BASELINE;
    return v;
  }
}
