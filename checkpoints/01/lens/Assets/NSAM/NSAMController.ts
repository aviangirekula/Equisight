/**
 * NSAM Controller
 *
 * The single ScriptComponent for the whole system. It owns the update loop and
 * instantiates the plain-TypeScript subsystems (SensorBus, DebugHUD, and in
 * later stages the fusion and attenuation modules).
 *
 * Everything tunable lives here as an @input so the system can be tuned and
 * demoed from the Inspector without editing code.
 *
 * Loop policy: one UpdateEvent. Per-frame work is limited to time accumulation
 * (later stages add visual easing, which must be per frame to look smooth).
 * Sensor fusion runs on a 12 Hz accumulator, and the HUD redraws at 4 Hz.
 */

import { DebugHUD } from "./DebugHUD";
import { SensorBus, SensorBusConfig } from "./SensorBus";
import { NSAM_HUD_INTERVAL, NSAM_TICK_INTERVAL } from "./NSAMTypes";

@component
export class NSAMController extends BaseScriptComponent {
  // -- wiring ------------------------------------------------------------
  @ui.group_start("Wiring")
  @input
  @hint("The tracked camera. Head pose is differenced from this object.")
  @allowUndefined
  headObject: SceneObject;

  @input
  @hint("AudioComponent whose Audio Track is set to a microphone source.")
  @allowUndefined
  microphone: AudioComponent;

  @input
  @hint("Text component used by the debug HUD.")
  @allowUndefined
  hudText: Text;
  @ui.group_end

  // -- debug -------------------------------------------------------------
  @ui.group_start("Debug")
  @input
  @hint("Show the live sensor HUD. Turn off for a clean demo capture.")
  showHud: boolean = true;
  @ui.group_end

  // -- sensor normalization ----------------------------------------------
  @ui.group_start("Sensor normalization")
  @input
  @hint("Head rotation speed treated as fully agitated. Confirm against the raw HUD value.")
  @widget(new SliderWidget(0.1, 20, 0.1))
  headAngularVelocityRef: number = 3.0;

  @input
  @hint("Std deviation of head speed treated as fully jittery.")
  @widget(new SliderWidget(0.05, 10, 0.05))
  headJitterRef: number = 1.5;

  @input
  @hint("Microphone RMS treated as fully loud.")
  @widget(new SliderWidget(0.01, 1.0, 0.01))
  audioRmsRef: number = 0.25;

  @input
  @hint("Sigma above the rolling mean for an RMS sample to count as a transient.")
  @widget(new SliderWidget(0.5, 5.0, 0.1))
  audioTransientSigma: number = 2.0;

  @input
  @hint("Head speed above which the head counts as re-orienting rather than fixating.")
  @widget(new SliderWidget(0.05, 5.0, 0.05))
  fixationBreakSpeed: number = 0.6;
  @ui.group_end

  // -- internals ---------------------------------------------------------
  private bus: SensorBus | null = null;
  private hud: DebugHUD | null = null;
  private tickAccum = 0;
  private hudAccum = 0;
  private elapsed = 0;

  onAwake(): void {
    const cfg: SensorBusConfig = {
      headAngularVelocityRef: this.headAngularVelocityRef,
      headJitterRef: this.headJitterRef,
      audioRmsRef: this.audioRmsRef,
      audioTransientSigma: this.audioTransientSigma,
      fixationBreakSpeed: this.fixationBreakSpeed,
    };

    // Fall back to this component's own object if no head object was wired, so
    // the Lens still runs and the HUD still tells the truth about what it got.
    const head = this.headObject ? this.headObject : this.getSceneObject();

    this.bus = new SensorBus(head, this.microphone ? this.microphone : null, cfg);
    this.hud = new DebugHUD(this.hudText ? this.hudText : null);
    this.hud.setVisible(this.showHud);

    this.createEvent("UpdateEvent").bind(() => this.onUpdate());
    this.createEvent("OnDestroyEvent").bind(() => this.onDestroyed());

    print("[NSAM] controller awake. head=" + (this.headObject ? "wired" : "fallback")
      + " mic=" + (this.microphone ? "wired" : "none")
      + " hud=" + (this.hudText ? "wired" : "none"));
  }

  private onUpdate(): void {
    const dt = getDeltaTime();
    this.elapsed += dt;

    // Keep the live config in sync so Inspector sliders take effect while the
    // preview is running. This is a handful of number copies, not a rebuild.
    this.syncConfig();

    this.tickAccum += dt;
    if (this.tickAccum >= NSAM_TICK_INTERVAL) {
      this.tickAccum -= NSAM_TICK_INTERVAL;
      // Guard against a long frame turning into a burst of catch-up ticks.
      if (this.tickAccum > NSAM_TICK_INTERVAL) this.tickAccum = 0;
      if (this.bus) this.bus.tick(this.elapsed);
    }

    this.hudAccum += dt;
    if (this.hudAccum >= NSAM_HUD_INTERVAL) {
      this.hudAccum = 0;
      if (this.hud) {
        if (this.hud.isVisible() !== this.showHud) this.hud.setVisible(this.showHud);
        if (this.bus) this.hud.render(this.bus.snapshot, "");
      }
    }
  }

  private syncConfig(): void {
    if (!this.bus) return;
    const c = (this.bus as any).cfg as SensorBusConfig;
    if (!c) return;
    c.headAngularVelocityRef = this.headAngularVelocityRef;
    c.headJitterRef = this.headJitterRef;
    c.audioRmsRef = this.audioRmsRef;
    c.audioTransientSigma = this.audioTransientSigma;
    c.fixationBreakSpeed = this.fixationBreakSpeed;
  }

  private onDestroyed(): void {
    if (this.bus) this.bus.stop();
  }
}
