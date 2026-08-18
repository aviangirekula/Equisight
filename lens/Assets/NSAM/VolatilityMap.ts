/**
 * NSAM VolatilityMap
 *
 * Scores the environment by heading and expresses a preference for the calmest
 * direction the wearer has actually sampled.
 *
 * WHAT THIS IS NOT. This is not routing. There is no route-planning or
 * navigation API in this SDK (see PROXIES.md P5). NSAM cannot send anyone
 * around a loud street. What it can do is remember that the last few times the
 * wearer faced roughly north-east, the sensory load spiked, and say so.
 *
 * The honest framing is "local heading preference", and the difference between
 * that and routing is the difference between a compass and a map.
 *
 * Method. Yaw is bucketed into SECTORS fixed bins in world space. Each tick the
 * current volatility sample is folded into the bin the wearer is facing with an
 * exponential moving average, so recent evidence dominates and the map adapts
 * when a train leaves or a busker packs up. Bins that have never been faced are
 * marked unvisited and are never recommended, because "I have no data" and
 * "it is calm there" are different claims and conflating them would be the
 * kind of confident wrongness that gets an assistive device thrown in a drawer.
 */

import { SensorSnapshot, clamp01 } from "./NSAMTypes";

/** Eight 45-degree bins. Enough resolution to be useful, few enough that each
 *  bin accumulates evidence quickly. */
export const SECTORS = 8;
const SECTOR_DEG = 360 / SECTORS;

export interface VolatilityConfig {
  /** EMA time constant per bin, in seconds. */
  adaptSeconds: number;
  /** A bin needs at least this many samples before it can be recommended. */
  minSamples: number;
  /** Recommend turning only if the best bin beats the current one by this much. */
  recommendMargin: number;
}

export class VolatilityMap {
  private score = new Float32Array(SECTORS);
  private samples = new Int32Array(SECTORS);
  private cfg: VolatilityConfig;

  /** Bin the wearer is currently facing. */
  currentSector = 0;
  /** Lowest-scoring sufficiently-sampled bin, or -1 if there is not enough data. */
  bestSector = -1;
  /** Signed degrees to turn to face bestSector. 0 when no recommendation. */
  recommendedTurnDeg = 0;
  /** How many bins have enough evidence to be trusted. */
  coverage = 0;

  constructor(cfg: VolatilityConfig) {
    this.cfg = cfg;
  }

  /**
   * @param headingDeg current world heading in degrees, any range
   * @param snap       sensor channels
   * @param dt         seconds since the last tick
   */
  update(headingDeg: number, snap: SensorSnapshot, dt: number): void {
    if (!isFinite(headingDeg)) return;

    let h = headingDeg % 360;
    if (h < 0) h += 360;
    const sector = Math.floor(h / SECTOR_DEG) % SECTORS;
    this.currentSector = sector;

    const v = this.sampleVolatility(snap);
    const tau = this.cfg.adaptSeconds;
    const a = tau > 0 && dt > 0 ? 1 - Math.exp(-dt / tau) : 1;
    this.score[sector] += a * (v - this.score[sector]);
    if (this.samples[sector] < 2147483000) this.samples[sector]++;

    this.recompute(h);
  }

  /**
   * Volatility is deliberately not the same quantity as the OverloadIndex.
   * The index asks "how is this person doing". This asks "how noisy is it over
   * there", so it uses only channels that describe the environment, and it
   * skips STUB channels rather than counting them as calm.
   *
   * With optical flow stubbed (BLOCKERS.md item 2) this currently leans on head
   * jitter and audio transients. Head jitter is a defensible environmental
   * proxy on a head-mounted display, because a visually busy scene provokes
   * scanning, but it is a proxy for the wearer's response rather than a direct
   * measurement of the scene, and it should be read that way.
   */
  private sampleVolatility(snap: SensorSnapshot): number {
    let sum = 0;
    let w = 0;
    if (snap.opticalFlow.status !== "STUB") {
      sum += 1.0 * clamp01(snap.opticalFlow.norm);
      w += 1.0;
    }
    if (snap.audioTransientDensity.status !== "STUB") {
      sum += 1.0 * clamp01(snap.audioTransientDensity.norm);
      w += 1.0;
    }
    if (snap.audioRms.status !== "STUB") {
      sum += 0.5 * clamp01(snap.audioRms.norm);
      w += 0.5;
    }
    if (snap.headJitter.status !== "STUB") {
      sum += 0.6 * clamp01(snap.headJitter.norm);
      w += 0.6;
    }
    if (w <= 0) return 0;
    return clamp01(sum / w);
  }

  private recompute(headingDeg: number): void {
    let best = -1;
    let bestVal = 0;
    let cov = 0;
    for (let i = 0; i < SECTORS; i++) {
      if (this.samples[i] < this.cfg.minSamples) continue;
      cov++;
      if (best < 0 || this.score[i] < bestVal) {
        best = i;
        bestVal = this.score[i];
      }
    }
    this.coverage = cov;

    const cur = this.currentSector;
    const curTrusted = this.samples[cur] >= this.cfg.minSamples;

    if (best < 0 || (curTrusted && this.score[cur] - bestVal < this.cfg.recommendMargin)) {
      this.bestSector = -1;
      this.recommendedTurnDeg = 0;
      return;
    }

    this.bestSector = best;
    const bestCentre = best * SECTOR_DEG + SECTOR_DEG * 0.5;
    let delta = bestCentre - headingDeg;
    while (delta > 180) delta -= 360;
    while (delta < -180) delta += 360;
    this.recommendedTurnDeg = delta;
  }

  scoreOf(sector: number): number {
    if (sector < 0 || sector >= SECTORS) return 0;
    return this.score[sector];
  }

  isTrusted(sector: number): boolean {
    if (sector < 0 || sector >= SECTORS) return false;
    return this.samples[sector] >= this.cfg.minSamples;
  }

  /** Compact per-sector row for the HUD. '.' means not enough evidence yet. */
  renderRow(): string {
    let s = "";
    for (let i = 0; i < SECTORS; i++) {
      if (this.samples[i] < this.cfg.minSamples) {
        s += ".";
      } else {
        let n = Math.round(this.score[i] * 9);
        if (n < 0) n = 0;
        if (n > 9) n = 9;
        s += String(n);
      }
    }
    return s;
  }
}
