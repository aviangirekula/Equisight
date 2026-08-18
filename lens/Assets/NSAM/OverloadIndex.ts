/**
 * NSAM OverloadIndex
 *
 * Fuses the SensorBus channels into a single 0..1 estimate of sensory-overload
 * onset, and classifies it into four states.
 *
 * Three properties matter more than the exact weights:
 *
 *  1. STUB channels are excluded and the remaining weights are renormalized.
 *     A sensor we do not have must not silently drag the index toward zero and
 *     make the wearer look calmer than they are.
 *
 *  2. The index is exponentially smoothed. Raw fused sensor data is far too
 *     twitchy to drive a visual effect, and an effect that flickers is itself
 *     a source of sensory load.
 *
 *  3. State transitions are hysteretic and asymmetric. Rising is responsive,
 *     falling is reluctant. If the wearer is on the edge of flooding we would
 *     rather hold support in place a little too long than yank it away and
 *     drop them back into the environment.
 */

import { SensorSnapshot, clamp01, Channel, applyBaseline } from "./NSAMTypes";

export enum OverloadState {
  CALM = 0,
  ELEVATED = 1,
  FLOODING = 2,
  ESCAPE = 3,
}

export const OVERLOAD_STATE_NAMES = ["CALM", "ELEVATED", "FLOODING", "ESCAPE"];

export interface OverloadConfig {
  wHeadAngularVelocity: number;
  wHeadJitter: number;
  wFixationInstability: number;
  wAudioRms: number;
  wAudioTransientDensity: number;
  wHandAgitation: number;
  wOpticalFlow: number;

  /** EMA time constant in seconds. Larger is calmer and slower. */
  smoothingSeconds: number;

  thresholdElevated: number;
  thresholdFlooding: number;
  thresholdEscape: number;

  /** How far below a state's entry threshold the index must fall before
   *  dropping back down. This is what stops the system oscillating. */
  hysteresis: number;

  manualOverrideEnabled: boolean;
  manualOverrideValue: number;
}

export class OverloadIndex {
  /** Smoothed fused index, 0..1. This is what drives every visual. */
  value = 0;
  /** Unsmoothed fused index, for the HUD only. */
  rawValue = 0;
  state: OverloadState = OverloadState.CALM;
  /** True when the index is coming from the demo override, not from sensors. */
  overridden = false;
  /** Sum of weights of channels that actually contributed this tick. */
  liveWeight = 0;

  private cfg: OverloadConfig;

  constructor(cfg: OverloadConfig) {
    this.cfg = cfg;
  }

  /** Entry thresholds indexed by state, so the state machine can be a loop. */
  private entryThreshold(s: OverloadState): number {
    if (s === OverloadState.ELEVATED) return this.cfg.thresholdElevated;
    if (s === OverloadState.FLOODING) return this.cfg.thresholdFlooding;
    if (s === OverloadState.ESCAPE) return this.cfg.thresholdEscape;
    return 0;
  }

  /**
   * @param snap sensor channels
   * @param dt   seconds since the previous fusion tick
   */
  update(snap: SensorSnapshot, dt: number): void {
    const target = this.cfg.manualOverrideEnabled
      ? clamp01(this.cfg.manualOverrideValue)
      : this.fuse(snap);

    this.overridden = this.cfg.manualOverrideEnabled;
    this.rawValue = target;

    // Exponential smoothing, framerate independent. Even the demo override goes
    // through this, so a slider yank still eases rather than cutting, which is
    // both nicer to look at and honest about how the real system behaves.
    const tau = this.cfg.smoothingSeconds;
    const alpha = tau > 0 && dt > 0 ? 1 - Math.exp(-dt / tau) : 1;
    this.value += alpha * (target - this.value);
    this.value = clamp01(this.value);

    this.state = this.nextState(this.value, this.state);
  }

  /** Weighted mean over non-STUB channels only.
   *  Uses member accumulators rather than callbacks so that fusion allocates
   *  nothing at all, not even a closure, on every tick. */
  private accSum = 0;
  private accWeight = 0;

  private fuse(snap: SensorSnapshot): number {
    this.accSum = 0;
    this.accWeight = 0;
    const c = this.cfg;

    this.accumulate(snap.headAngularVelocity, c.wHeadAngularVelocity);
    this.accumulate(snap.headJitter, c.wHeadJitter);
    this.accumulate(snap.fixationInstability, c.wFixationInstability);
    this.accumulate(snap.audioRms, c.wAudioRms);
    this.accumulate(snap.audioTransientDensity, c.wAudioTransientDensity);
    this.accumulate(snap.handAgitation, c.wHandAgitation);
    this.accumulate(snap.opticalFlow, c.wOpticalFlow);

    this.liveWeight = this.accWeight;
    if (this.accWeight <= 0) return 0;
    return clamp01(this.accSum / this.accWeight);
  }

  /** Adds a channel's contribution unless it is a STUB or has zero weight.
   *  The reading is re-expressed relative to this wearer's own resting level
   *  before it counts, which is the whole point of calibration. */
  private accumulate(ch: Channel, w: number): void {
    if (!ch || ch.status === "STUB") return;
    if (!(w > 0)) return;
    this.accSum += w * applyBaseline(ch.norm, ch.baseline);
    this.accWeight += w;
  }

  /**
   * Asymmetric hysteretic state machine.
   * Rising: cross the entry threshold and the state escalates immediately.
   * Falling: the index must drop a full hysteresis band below the entry
   * threshold of the state you are currently in before you leave it.
   */
  private nextState(idx: number, current: OverloadState): OverloadState {
    let s = current;
    const h = this.cfg.hysteresis;

    while (s < OverloadState.ESCAPE && idx >= this.entryThreshold(s + 1)) s++;
    while (s > OverloadState.CALM && idx < this.entryThreshold(s) - h) s--;

    return s;
  }

  stateName(): string {
    return OVERLOAD_STATE_NAMES[this.state];
  }
}
