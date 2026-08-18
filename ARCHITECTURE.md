# ARCHITECTURE

Written at Stage 0 before implementation, and updated at Stage 5 to match what
was actually built. The rule this document enforces: **no consumer module ever
touches a raw device API.** Everything flows through SensorBus.

**Revision at Stage 1.** The original sketch below had one ScriptComponent per
subsystem, cross-wired through the Inspector. That was changed to a single
`@component` owning plain-TypeScript subsystem classes. Two reasons. Component
-typed `@input` references cannot be wired by the bulk scene tool at all, so
every extra component would have been another fragile blind wiring step. And it
puts every tuning knob on one Inspector panel, which is what the demo needs.

## Scene graph

Existing template scene (119 objects, 6 roots). NSAM adds one root and leaves
everything else untouched.

```
Camera Object                     [Camera, DeviceTracking]   <- head pose source
  |                                renderTarget: Assets/Render/Render Target.renderTarget
  |                                clearColor.mode: None      (passthrough AR)
  +-- NSAM_Attenuation            [PostEffectVisual]          <- Stage 3, the single full-screen pass
  +-- NSAM_AnchorLine             [RenderMeshVisual]          <- Stage 4, world-locked horizon
Lighting
  +-- Ambient Light / Light
SpectaclesInteractionKit           (SIK 0.18.0, untouched)
  +-- [REQUIRED] Core
  |     +-- LeftHandInteractor / RightHandInteractor          <- hand agitation channel
  +-- [OPTIONAL] Visuals
AiPreviewAgent Handler             (template, untouched)
LensConfig-EventDispatcher         (template, untouched)
animate-EventDispatcher            (template, untouched)

NSAM                              <- new root
  +-- [ScriptComponent] NSAMController   <- THE single component. All @inputs.
  +-- NSAM_Mic                    [AudioComponent]  mic holder, see BLOCKERS 1

NSAM_AnchorLine                   <- scene root, NOT parented to the camera.
                                     World-locked by construction. renderOrder 1500.
```

### As-built scene, verified against the live runtime

```
Camera Object            [Camera, DeviceTracking]  renderTarget: Render Target
  +-- NSAM_HUD           [Text]              renderOrder 2000  (above the pass,
  |                                           so the instrument stays readable)
  +-- NSAM_TestEnv       36 x [RenderMeshVisual]  demo environment only
  +-- NSAM_Attenuation   [PostEffectVisual]  renderOrder 1000  (draws last)
NSAM_AnchorLine          [RenderMeshVisual]  renderOrder 1500
NSAM                     [ScriptComponent NSAMController]
  +-- NSAM_Mic           [AudioComponent]
```

Render order is load-bearing and was established empirically, not assumed. The
post-effect pass must draw after all scene geometry (1000), the anchor must sit
above the pass so it stays legible in ESCAPE (1500), and the debug HUD must sit
above everything so the instrument never lies about itself while being blurred
(2000). Two real bugs came from getting this wrong, both recorded in DEVLOG.

## Module map

All files live in `lens/Assets/NSAM/`. Only `NSAMController.ts` is a component.

| Module | Owns | Never does |
|---|---|---|
| `SensorBus.ts` | All raw device reads. Normalization to 0..1. Null guards. | Any interpretation, any fusion, any rendering |
| `OverloadIndex.ts` | Weighted fusion, baseline subtraction, smoothing, hysteresis, the four states | Any device read, any rendering |
| `AnchorLine.ts` | Anchor placement, roll and pitch immunity, opacity | Any device read |
| `VolatilityMap.ts` | Per-sector volatility scoring, heading preference | Any device read, any routing claim it cannot back |
| `Calibration.ts` | Personal baseline capture and persistence | Any fusion maths |
| `DebugHUD.ts` | Rendering every channel as text | Any mutation of any channel |
| `NSAMTypes.ts` | Shared types, constants, `RingBuffer`, baseline maths | Any behaviour |
| `NSAMController.ts` | The update loop, all `@input`s, the post-effect drive, audio ducking | Any sensor maths of its own |
| `codeNode.graphShader` | The single full-screen attenuation pass and its safety constants | Any temporal logic |

## Data flow

```
  DEVICE                     SENSORBUS (12 Hz)            FUSION              OUTPUT
  ------                     -----------------            ------              ------

  Camera world rotation ---> headAngularVelocity  --\
  (per tick, differenced)    headJitter            --|
                                                     |
  MicrophoneAudioProvider -> audioRms              --|--> OverloadIndex ---> AttenuationController
  (preallocated Float32)     audioTransientDensity --|    weighted sum       (radial blur,
                                                     |    + EMA smoothing     saturation falloff,
  Device Camera Texture ---> opticalFlowMagnitude  --|    + hysteresis        luminance ceiling)
  (downsampled)              opticalFlowVariance   --|         |                    |
                                                     |         |              one full-screen pass
  SIK hand interactors ----> handAgitation         --/         |
                                                               v
  (no eye tracker)           fixationDwell = PROXY      CALM / ELEVATED   ---> AnchorController
                             derived from head          FLOODING / ESCAPE      (opacity, brightness)
                             stillness, not gaze               |
                                                               v
  Calibration baseline ----> per-channel offsets          DebugHUD (all channels, live)
  (PersistentStorageSystem)  applied inside SensorBus
```

Every channel is a number in 0..1 after normalization. The HUD prints the raw
value, the normalized value, and whether the channel is live or stubbed, so a
missing input module is visible immediately rather than silently reading zero.

Between SensorBus and fusion sits one more step: `Calibration.apply()` writes
each channel's learned personal baseline onto the channel, and
`OverloadIndex.accumulate()` re-expresses the reading relative to that baseline
before weighting it. Fusion therefore never sees an absolute sensor value, only
a deviation from this particular wearer's resting state.

## Threading and budget

There is one `UpdateEvent`. It does two things: it advances the easing on the
attenuation and anchor visuals, which must be smooth and therefore per frame, and
it accumulates a frame counter. The sensor tick runs at 12 Hz off that counter
via elapsed-time accumulation, not off a separate event, so the tick cost is
bounded and predictable.

Allocation policy, enforced by review at each checkpoint:

- The microphone `Float32Array` is allocated once in `onAwake` at `maxFrameSize`.
- All history windows are fixed-length ring buffers allocated once.
- Vectors reused where the API permits. Where a Lens API returns a fresh `vec3`
  or `quat` we accept that allocation and keep the call count low, which is the
  reason for the 12 Hz tick rather than a per-frame poll.
- HUD text is rebuilt only when the HUD is visible, and at 4 Hz, not 12 Hz, and
  not per frame.

## Safety invariants

These are not tunable and are asserted in code:

1. The foveal region always stays clear. Attenuation is radial and starts beyond
   the central cone. A wearer must always be able to see an obstacle in front of
   them.
2. Attenuation is clamped to a hard ceiling below full occlusion.
3. All transitions ease over 1.5 to 3 seconds. A hard cut is itself a sensory
   assault, which would make the device the thing causing the overload.
4. ESCAPE state raises the anchor line brightness rather than dimming everything,
   because the wearer needs a fixed reference to walk out on.

Rationale for each of these is argued in DESIGN.md.
