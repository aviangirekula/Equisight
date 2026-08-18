/**
 * NSAM shared types, constants and small numeric helpers.
 *
 * This file contains no behaviour and no device access. It is imported by every
 * other NSAM module so that the tuning constants and the safety ceilings live in
 * exactly one place.
 */

/** Fusion tick rate. Deliberately far below frame rate: Spectacles is thermally
 *  constrained and nothing in the overload model needs 60 Hz resolution. */
export const NSAM_TICK_HZ = 12;
export const NSAM_TICK_INTERVAL = 1 / NSAM_TICK_HZ;

/** HUD text is rebuilt at this rate, not at the tick rate, because string
 *  building is the single most allocation-heavy thing in the whole system. */
export const NSAM_HUD_HZ = 4;
export const NSAM_HUD_INTERVAL = 1 / NSAM_HUD_HZ;

/** Length of every rolling statistics window, in ticks. 36 ticks at 12 Hz is a
 *  3 second window, which is roughly the timescale over which a person notices
 *  they are becoming overwhelmed. */
export const NSAM_WINDOW_TICKS = 36;

/**
 * Honest provenance for each channel. This is surfaced in the HUD so that a
 * stubbed channel can never be mistaken for a quiet one.
 *
 *  LIVE  - read from a real device sensor.
 *  PROXY - a real sensor standing in for a different sensor we do not have.
 *  STUB  - not implemented, always reports 0. Must never influence fusion.
 */
export type ChannelStatus = "LIVE" | "PROXY" | "STUB";

export interface Channel {
  /** Value in the channel's own physical units, for debugging. */
  raw: number;
  /** Value mapped to 0..1. This is the only thing fusion is allowed to read. */
  norm: number;
  status: ChannelStatus;
  /** Short human-readable unit or provenance note, shown in the HUD. */
  note: string;
  /**
   * This wearer's personal resting level for this channel, 0..1, captured by
   * calibration. Fusion treats this value as zero. See Calibration.ts for why
   * this is not a cosmetic nicety but the core of the design.
   */
  baseline: number;
}

export function makeChannel(status: ChannelStatus, note: string): Channel {
  return { raw: 0, norm: 0, status: status, note: note, baseline: 0 };
}

/**
 * Re-express a channel reading relative to this wearer's own resting level.
 *
 * Below baseline reads as 0. At maximum still reads as 1. The denominator is
 * floored so that a wearer with a high baseline, which is a completely normal
 * thing to have, does not end up with a hair-trigger system.
 */
export function applyBaseline(norm: number, baseline: number): number {
  const b = clamp01(baseline);
  const denom = Math.max(0.15, 1 - b);
  return clamp01((clamp01(norm) - b) / denom);
}

export interface SensorSnapshot {
  headAngularVelocity: Channel;
  headJitter: Channel;
  fixationInstability: Channel;
  audioRms: Channel;
  audioTransientDensity: Channel;
  handAgitation: Channel;
  opticalFlow: Channel;
  /** Monotonic tick counter, useful for spotting a stalled bus in the HUD. */
  tickCount: number;
  /** Measured, not assumed. If this drifts from NSAM_TICK_HZ the budget is blown. */
  measuredHz: number;
}

export function clamp01(v: number): number {
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

export function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

/** Normalize a raw reading against a reference maximum, guarding a zero or
 *  negative reference so a bad Inspector value cannot produce NaN. */
export function normalizeAgainst(raw: number, referenceMax: number): number {
  if (!(referenceMax > 0)) return 0;
  if (!isFinite(raw)) return 0;
  return clamp01(raw / referenceMax);
}

/**
 * Fixed-capacity rolling window over a preallocated Float32Array.
 *
 * Allocated once, never grows, never produces garbage. This is the only history
 * structure NSAM uses, which is what keeps the "no unbounded arrays" rule easy
 * to actually hold to.
 */
export class RingBuffer {
  private buf: Float32Array;
  private idx = 0;
  private filled = 0;

  constructor(capacity: number) {
    this.buf = new Float32Array(capacity);
  }

  push(v: number): void {
    if (!isFinite(v)) v = 0;
    this.buf[this.idx] = v;
    this.idx = (this.idx + 1) % this.buf.length;
    if (this.filled < this.buf.length) this.filled++;
  }

  get count(): number {
    return this.filled;
  }

  mean(): number {
    if (this.filled === 0) return 0;
    let s = 0;
    for (let i = 0; i < this.filled; i++) s += this.buf[i];
    return s / this.filled;
  }

  /** Population standard deviation over the filled portion. */
  stdDev(): number {
    if (this.filled < 2) return 0;
    const m = this.mean();
    let s = 0;
    for (let i = 0; i < this.filled; i++) {
      const d = this.buf[i] - m;
      s += d * d;
    }
    return Math.sqrt(s / this.filled);
  }

  max(): number {
    if (this.filled === 0) return 0;
    let m = this.buf[0];
    for (let i = 1; i < this.filled; i++) if (this.buf[i] > m) m = this.buf[i];
    return m;
  }

  /** Fraction of samples strictly above a threshold. Used for event density. */
  fractionAbove(threshold: number): number {
    if (this.filled === 0) return 0;
    let n = 0;
    for (let i = 0; i < this.filled; i++) if (this.buf[i] > threshold) n++;
    return n / this.filled;
  }

  reset(): void {
    this.idx = 0;
    this.filled = 0;
    this.buf.fill(0);
  }
}
