/**
 * NSAM DebugHUD
 *
 * The primary debugging instrument. Prints every SensorBus channel live with its
 * raw value, its normalized value and its provenance status, so that a channel
 * which is quiet because the room is quiet can never be confused with a channel
 * which is quiet because it was never wired up.
 *
 * Rebuilt at NSAM_HUD_HZ (4 Hz), not at the fusion tick rate and never per
 * frame, because string building is the most allocation-heavy operation here.
 * When the HUD is hidden it does no work at all.
 */

import { Channel, SensorSnapshot } from "./NSAMTypes";

export class DebugHUD {
  private text: Text | null;
  private visible = true;

  constructor(text: Text | null) {
    this.text = text;
  }

  setVisible(v: boolean): void {
    this.visible = v;
    if (this.text) this.text.enabled = v;
  }

  isVisible(): boolean {
    return this.visible;
  }

  /**
   * @param snap   live sensor channels
   * @param extra  optional trailing lines from later stages (index, state)
   */
  render(snap: SensorSnapshot, extra: string): void {
    if (!this.visible || !this.text) return;

    let s = "NSAM SENSOR BUS\n";
    s += "tick " + snap.tickCount + "   " + snap.measuredHz.toFixed(1) + " Hz\n";
    s += "----------------------------\n";
    s += this.line("headAngVel ", snap.headAngularVelocity);
    s += this.line("headJitter ", snap.headJitter);
    s += this.line("fixInstab  ", snap.fixationInstability);
    s += this.line("audioRms   ", snap.audioRms);
    s += this.line("audioTrans ", snap.audioTransientDensity);
    s += this.line("handAgit   ", snap.handAgitation);
    s += this.line("optFlow    ", snap.opticalFlow);
    if (extra) s += "----------------------------\n" + extra;

    this.text.text = s;
  }

  /** One channel row: name, normalized bar, normalized value, raw, provenance. */
  private line(name: string, c: Channel): string {
    return (
      name +
      this.bar(c.norm) +
      " " +
      c.norm.toFixed(2) +
      "  raw " +
      this.fmtRaw(c.raw) +
      "  " +
      c.status +
      "\n"
    );
  }

  /** Ten-cell bar. Fixed width so the HUD does not reflow and jitter. */
  private bar(norm: number): string {
    let n = Math.round(norm * 10);
    if (n < 0) n = 0;
    if (n > 10) n = 10;
    let out = "[";
    for (let i = 0; i < 10; i++) out += i < n ? "#" : ".";
    return out + "]";
  }

  private fmtRaw(v: number): string {
    if (!isFinite(v)) return "NaN";
    const a = Math.abs(v);
    if (a >= 1000) return v.toFixed(0);
    if (a >= 1) return v.toFixed(2);
    return v.toFixed(4);
  }
}
