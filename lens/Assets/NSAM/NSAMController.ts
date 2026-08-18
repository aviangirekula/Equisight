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
import { OverloadConfig, OverloadIndex, OverloadState } from "./OverloadIndex";
import { AnchorConfig, AnchorController } from "./AnchorLine";
import { VolatilityConfig, VolatilityMap } from "./VolatilityMap";
import { Calibration, CalibrationState } from "./Calibration";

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

  @input
  @hint("Material on the NSAM_Attenuation post-effect pass. Its baseColor.x carries the OverloadIndex.")
  @allowUndefined
  attenuationMaterial: Material;

  @input
  @hint("The world-locked horizontal anchor bar object.")
  @allowUndefined
  anchorObject: SceneObject;

  @input
  @hint("Material on the anchor bar. Its baseColor alpha is driven by NSAM.")
  @allowUndefined
  anchorMaterial: Material;

  @input
  @hint("Optional AudioComponent to duck in ESCAPE. Leave empty if the Lens plays no audio.")
  @allowUndefined
  duckAudio: AudioComponent;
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

  // -- fusion weights ----------------------------------------------------
  @ui.group_start("Fusion weights")
  @input
  @hint("Weight of instantaneous head rotation speed.")
  @widget(new SliderWidget(0, 2, 0.05))
  wHeadAngularVelocity: number = 0.8;

  @input
  @hint("Weight of head-speed variability. Jitter is a stronger overload cue than raw speed.")
  @widget(new SliderWidget(0, 2, 0.05))
  wHeadJitter: number = 1.0;

  @input
  @hint("Weight of the fixation-instability proxy. Kept low: it is the weakest signal we have.")
  @widget(new SliderWidget(0, 2, 0.05))
  wFixationInstability: number = 0.4;

  @input
  @hint("Weight of microphone loudness.")
  @widget(new SliderWidget(0, 2, 0.05))
  wAudioRms: number = 0.7;

  @input
  @hint("Weight of audio transient density. Sudden onsets matter more than steady loudness.")
  @widget(new SliderWidget(0, 2, 0.05))
  wAudioTransientDensity: number = 1.0;

  @input
  @hint("Weight of hand agitation. STUB in this build, contributes nothing.")
  @widget(new SliderWidget(0, 2, 0.05))
  wHandAgitation: number = 0.5;

  @input
  @hint("Weight of optical flow. STUB in this build, contributes nothing.")
  @widget(new SliderWidget(0, 2, 0.05))
  wOpticalFlow: number = 0.6;
  @ui.group_end

  // -- fusion dynamics ---------------------------------------------------
  @ui.group_start("Fusion dynamics")
  @input
  @hint("Smoothing time constant in seconds. Larger is calmer and slower to react.")
  @widget(new SliderWidget(0.1, 8.0, 0.1))
  smoothingSeconds: number = 2.0;

  @input
  @hint("Index at which the state becomes ELEVATED.")
  @widget(new SliderWidget(0.05, 1.0, 0.01))
  thresholdElevated: number = 0.30;

  @input
  @hint("Index at which the state becomes FLOODING.")
  @widget(new SliderWidget(0.05, 1.0, 0.01))
  thresholdFlooding: number = 0.55;

  @input
  @hint("Index at which the state becomes ESCAPE.")
  @widget(new SliderWidget(0.05, 1.0, 0.01))
  thresholdEscape: number = 0.80;

  @input
  @hint("How far below its entry threshold the index must fall to leave a state. Prevents oscillation.")
  @widget(new SliderWidget(0.0, 0.3, 0.01))
  hysteresis: number = 0.08;

  @input
  @hint("Extra per-frame easing on the visual attenuation, in seconds. Stacks with fusion smoothing so a state change is felt over seconds, never as a cut.")
  @widget(new SliderWidget(0.2, 4.0, 0.1))
  attenuationEaseSeconds: number = 1.2;
  @ui.group_end

  // -- demo override -----------------------------------------------------
  @ui.group_start("Demo override")
  @input
  @hint("Bypass the sensors and drive the index from the slider below. For demos.")
  manualOverrideEnabled: boolean = false;

  @input
  @hint("Forced overload index when the override is enabled. Still eased, never cut.")
  @widget(new SliderWidget(0, 1, 0.01))
  manualOverrideValue: number = 0.0;
  @ui.group_end

  // -- anchor line -------------------------------------------------------
  @ui.group_start("Anchor line")
  @input
  @hint("Show the horizontal vestibular anchor.")
  anchorEnabled: boolean = true;

  @input
  @hint("Distance ahead of the wearer, in scene units.")
  @widget(new SliderWidget(50, 1200, 10))
  anchorDistance: number = 400;

  @input
  @hint("Height relative to eye level. Slightly below is less intrusive.")
  @widget(new SliderWidget(-120, 120, 1))
  anchorVerticalOffset: number = -18;

  @input
  @hint("Seconds for the anchor's heading to catch up. Higher feels more world-locked.")
  @widget(new SliderWidget(0.1, 5.0, 0.1))
  anchorYawLagSeconds: number = 1.1;

  @input
  @hint("Anchor opacity when calm.")
  @widget(new SliderWidget(0, 1, 0.01))
  anchorOpacityCalm: number = 0.10;

  @input
  @hint("Anchor opacity at full index.")
  @widget(new SliderWidget(0, 1, 0.01))
  anchorOpacityFlooding: number = 0.55;

  @input
  @hint("Anchor opacity in ESCAPE. The one thing that gets brighter, not dimmer.")
  @widget(new SliderWidget(0, 1, 0.01))
  anchorOpacityEscape: number = 0.95;
  @ui.group_end

  // -- volatility map ----------------------------------------------------
  @ui.group_start("Volatility map")
  @input
  @hint("Per-sector adaptation time constant, in seconds.")
  @widget(new SliderWidget(1, 60, 1))
  volatilityAdaptSeconds: number = 12;

  @input
  @hint("Samples a sector needs before it can be recommended.")
  @widget(new SliderWidget(1, 200, 1))
  volatilityMinSamples: number = 24;

  @input
  @hint("How much calmer another heading must be before NSAM suggests turning.")
  @widget(new SliderWidget(0.0, 0.5, 0.01))
  volatilityRecommendMargin: number = 0.12;
  @ui.group_end

  // -- calibration -------------------------------------------------------
  @ui.group_start("Calibration")
  @input
  @hint("Capture this wearer's resting baseline on first run. Their calm is not a universal constant.")
  calibrateOnFirstRun: boolean = true;

  @input
  @hint("Length of the calibration capture window, in seconds.")
  @widget(new SliderWidget(3, 60, 1))
  calibrationSeconds: number = 10;

  @input
  @hint("Tick to forget the stored profile and recalibrate on the next run.")
  resetCalibration: boolean = false;
  @ui.group_end

  // -- ESCAPE behaviour --------------------------------------------------
  @ui.group_start("ESCAPE behaviour")
  @input
  @hint("Duck the audio component above to this volume multiplier while in ESCAPE.")
  @widget(new SliderWidget(0.0, 1.0, 0.01))
  escapeDuckVolume: number = 0.25;

  @input
  @hint("Seconds over which audio ducks in and out. Never a hard cut.")
  @widget(new SliderWidget(0.2, 5.0, 0.1))
  escapeDuckSeconds: number = 1.5;
  @ui.group_end

  // -- internals ---------------------------------------------------------
  private bus: SensorBus | null = null;
  private overload: OverloadIndex | null = null;
  /** Per-frame eased copy of the index. This is what the shader actually sees. */
  private displayIndex = 0;
  /** Preallocated once. Reused every frame so the driving path allocates nothing. */
  private controlVec: vec4 = new vec4(0, 0, 0, 1);
  private attenuationPass: Pass | null = null;
  private anchor: AnchorController | null = null;
  private volatility: VolatilityMap | null = null;
  private headTransform: Transform | null = null;
  private calibration: Calibration | null = null;
  private duckGain = 1;
  private baseAudioVolume = -1;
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
    this.overload = new OverloadIndex(this.buildOverloadConfig());

    const headTf = head ? head.getTransform() : null;
    this.headTransform = headTf ? headTf : null;

    this.anchor = new AnchorController(
      this.anchorObject ? this.anchorObject : null,
      this.headTransform,
      this.anchorMaterial ? this.anchorMaterial : null,
      this.buildAnchorConfig()
    );
    this.volatility = new VolatilityMap(this.buildVolatilityConfig());

    this.calibration = new Calibration(this.calibrationSeconds);
    if (this.resetCalibration) this.calibration.reset();
    const loaded = this.calibration.tryLoad();
    if (!loaded && this.calibrateOnFirstRun) this.calibration.begin();

    if (this.duckAudio) this.baseAudioVolume = this.duckAudio.volume;
    this.hud = new DebugHUD(this.hudText ? this.hudText : null);
    this.hud.setVisible(this.showHud);

    // Resolve the post-effect pass once. Guarded at every hop: a missing
    // material must degrade to "no attenuation", never to a crash.
    if (this.attenuationMaterial) {
      const pass = this.attenuationMaterial.mainPass;
      if (pass) this.attenuationPass = pass;
    }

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

    this.driveAttenuation(dt);

    if (this.anchor && this.overload) {
      this.anchor.update(this.displayIndex, this.overload.state, dt);
    }

    this.driveAudioDucking(dt);

    this.tickAccum += dt;
    if (this.tickAccum >= NSAM_TICK_INTERVAL) {
      this.tickAccum -= NSAM_TICK_INTERVAL;
      // Guard against a long frame turning into a burst of catch-up ticks.
      if (this.tickAccum > NSAM_TICK_INTERVAL) this.tickAccum = 0;
      if (this.bus) this.bus.tick(this.elapsed);
      if (this.bus && this.calibration) {
        this.calibration.tick(this.bus.snapshot, NSAM_TICK_INTERVAL);
        this.calibration.apply(this.bus.snapshot);
      }
      if (this.bus && this.overload) {
        this.overload.update(this.bus.snapshot, NSAM_TICK_INTERVAL);
      }
      if (this.bus && this.volatility) {
        this.volatility.update(this.currentHeadingDeg(), this.bus.snapshot, NSAM_TICK_INTERVAL);
      }
    }

    this.hudAccum += dt;
    if (this.hudAccum >= NSAM_HUD_INTERVAL) {
      this.hudAccum = 0;
      if (this.hud) {
        if (this.hud.isVisible() !== this.showHud) this.hud.setVisible(this.showHud);
        if (this.bus) this.hud.render(this.bus.snapshot, this.overloadSummary());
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

    if (this.overload) {
      const oc = (this.overload as any).cfg as OverloadConfig;
      if (oc) {
        oc.wHeadAngularVelocity = this.wHeadAngularVelocity;
        oc.wHeadJitter = this.wHeadJitter;
        oc.wFixationInstability = this.wFixationInstability;
        oc.wAudioRms = this.wAudioRms;
        oc.wAudioTransientDensity = this.wAudioTransientDensity;
        oc.wHandAgitation = this.wHandAgitation;
        oc.wOpticalFlow = this.wOpticalFlow;
        oc.smoothingSeconds = this.smoothingSeconds;
        oc.thresholdElevated = this.thresholdElevated;
        oc.thresholdFlooding = this.thresholdFlooding;
        oc.thresholdEscape = this.thresholdEscape;
        oc.hysteresis = this.hysteresis;
        oc.manualOverrideEnabled = this.manualOverrideEnabled;
        oc.manualOverrideValue = this.manualOverrideValue;
      }
    }

    if (this.anchor) {
      const ac = (this.anchor as any).cfg as AnchorConfig;
      if (ac) {
        ac.distance = this.anchorDistance;
        ac.verticalOffset = this.anchorVerticalOffset;
        ac.yawLagSeconds = this.anchorYawLagSeconds;
        ac.opacityCalm = this.anchorOpacityCalm;
        ac.opacityFlooding = this.anchorOpacityFlooding;
        ac.opacityEscape = this.anchorOpacityEscape;
        ac.enabled = this.anchorEnabled;
      }
    }
  }

  /**
   * Per-frame, because this is a visual and it must be smooth. The index itself
   * only moves at 12 Hz, so writing it straight to the shader would step
   * visibly. A second easing stage here turns those steps into a continuous
   * ramp, and stacked with the fusion smoothing it puts a full CALM to ESCAPE
   * transition in the 1.5 to 3 second band the design calls for.
   */
  private driveAttenuation(dt: number): void {
    if (!this.overload) return;

    const tau = this.attenuationEaseSeconds;
    const a = tau > 0 && dt > 0 ? 1 - Math.exp(-dt / tau) : 1;
    this.displayIndex += a * (this.overload.value - this.displayIndex);
    if (this.displayIndex < 0) this.displayIndex = 0;
    if (this.displayIndex > 1) this.displayIndex = 1;

    if (!this.attenuationPass) return;
    this.controlVec.x = this.displayIndex;
    this.attenuationPass.baseColor = this.controlVec;
  }

  /**
   * ESCAPE ducks audio rather than muting it. Muting would remove the wearer's
   * ability to hear a bus, a shout, or a person speaking to them, which trades
   * a sensory problem for a safety one. Ducking lowers the floor while leaving
   * the world audible, and it eases rather than cutting for the same reason
   * every other transition here eases.
   */
  private driveAudioDucking(dt: number): void {
    if (!this.overload) return;
    const target =
      this.overload.state === OverloadState.ESCAPE ? this.escapeDuckVolume : 1;
    const tau = this.escapeDuckSeconds;
    const a = tau > 0 && dt > 0 ? 1 - Math.exp(-dt / tau) : 1;
    this.duckGain += a * (target - this.duckGain);

    if (this.duckAudio && this.baseAudioVolume >= 0) {
      this.duckAudio.volume = this.baseAudioVolume * this.duckGain;
    }
  }

  /** World heading in degrees from the wearer's view direction. 0 looks down -Z.
   *  Uses `back` rather than `forward`: see the note in AnchorLine.update(). */
  private currentHeadingDeg(): number {
    if (!this.headTransform) return 0;
    const f = this.headTransform.back;
    if (!f) return 0;
    return (Math.atan2(f.x, -f.z) * 180) / Math.PI;
  }

  private buildAnchorConfig(): AnchorConfig {
    return {
      distance: this.anchorDistance,
      verticalOffset: this.anchorVerticalOffset,
      yawLagSeconds: this.anchorYawLagSeconds,
      opacityCalm: this.anchorOpacityCalm,
      opacityFlooding: this.anchorOpacityFlooding,
      opacityEscape: this.anchorOpacityEscape,
      enabled: this.anchorEnabled,
    };
  }

  private buildVolatilityConfig(): VolatilityConfig {
    return {
      adaptSeconds: this.volatilityAdaptSeconds,
      minSamples: this.volatilityMinSamples,
      recommendMargin: this.volatilityRecommendMargin,
    };
  }

  private buildOverloadConfig(): OverloadConfig {
    return {
      wHeadAngularVelocity: this.wHeadAngularVelocity,
      wHeadJitter: this.wHeadJitter,
      wFixationInstability: this.wFixationInstability,
      wAudioRms: this.wAudioRms,
      wAudioTransientDensity: this.wAudioTransientDensity,
      wHandAgitation: this.wHandAgitation,
      wOpticalFlow: this.wOpticalFlow,
      smoothingSeconds: this.smoothingSeconds,
      thresholdElevated: this.thresholdElevated,
      thresholdFlooding: this.thresholdFlooding,
      thresholdEscape: this.thresholdEscape,
      hysteresis: this.hysteresis,
      manualOverrideEnabled: this.manualOverrideEnabled,
      manualOverrideValue: this.manualOverrideValue,
    };
  }

  /** Two extra HUD lines: the fused index and the state. */
  private overloadSummary(): string {
    const o = this.overload;
    if (!o) return "";
    let s = "index      " + this.barOf(o.value) + " " + o.value.toFixed(2)
      + "  raw " + o.rawValue.toFixed(2) + (o.overridden ? "  OVERRIDE" : "") + "\n";
    s += "STATE      " + o.stateName() + "   liveWeight " + o.liveWeight.toFixed(2) + "\n";
    s += "shaderIdx  " + this.barOf(this.displayIndex) + " " + this.displayIndex.toFixed(2)
      + (this.attenuationPass ? "" : "  NO MATERIAL") + "\n";
    if (this.anchor) {
      s += "anchor     " + (this.anchor.isReady() ? "ok" : "NOT WIRED")
        + "  opacity " + this.anchor.opacity.toFixed(2) + "\n";
    }
    if (this.calibration) {
      s += "calib      " + this.calibration.stateName()
        + (this.calibration.hasStorage() ? "" : "  (no storage)")
        + "   duck " + this.duckGain.toFixed(2) + "\n";
    }
    if (this.volatility) {
      const v = this.volatility;
      s += "volatility " + v.renderRow() + "  sector " + v.currentSector
        + "  cov " + v.coverage + "/8\n";
      s += "heading    " + this.currentHeadingDeg().toFixed(0) + " deg   "
        + (v.bestSector >= 0
            ? "calmer " + (v.recommendedTurnDeg > 0 ? "right " : "left ")
              + Math.abs(v.recommendedTurnDeg).toFixed(0) + " deg"
            : "no preference yet") + "\n";
    }
    return s;
  }

  private barOf(v: number): string {
    let n = Math.round(v * 10);
    if (n < 0) n = 0;
    if (n > 10) n = 10;
    let out = "[";
    for (let i = 0; i < 10; i++) out += i < n ? "#" : ".";
    return out + "]";
  }

  private onDestroyed(): void {
    if (this.bus) this.bus.stop();
  }
}
