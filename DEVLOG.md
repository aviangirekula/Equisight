# DEVLOG

Chronological and honest. Times are local (America/New_York), 2026-08-17 into
2026-08-18.

---

## 22:05 to 22:20 - Stage 0 recon

**Built.** Environment inventory. Confirmed Lens Studio 5.22.1.26062503.

**Found immediately.** The `.mcp.json` in the repo pointed at port 50041, which
was dead. The live Lens Studio instance was listening on 50040. Wrote a
self-contained MCP client at `scripts/ls.py` that reads its URL and token from a
gitignored `.lsenv`, so no secret sits in tracked code and no shell-state
assumptions leak between calls.

**Broke.** First `ExecuteEditorCode` call invented `Editor.getEditor()` and
`plugin.app.project.path`. The compiler rejected all of it. That was me
pattern-matching from memory, which is exactly the failure mode the brief warns
about. Recovered by reading the real interfaces instead of guessing.

**Decided.** All API verification goes through, in order: the local
`StudioLib_Public.d.ts` shipped with this exact build, the project's own
`Support/editor.d.ts`, and the `API-Definition` tool. The documentation RAG tool
is unavailable, see BLOCKERS.md, so the local type definitions are the ground
truth for the whole night.

**The significant find.** The open project was a pristine "Specs Base Template"
that had never been saved, living in
`/private/var/folders/.../T/LensStudio_Yczigf/`. Everything built there would
have been one temp purge away from gone. Confirmed the path two independent ways
(a `.virtual-scene.json` written by the read command, then
`Editor.Model.IModel.project.projectFile`) before touching anything, because my
own memory notes said port 50040 was previously the Checkpoint project and I was
not willing to risk writing into someone else's work.

Relocated with the documented `project.saveTo()` to
`/Users/avilash/arfullproject/nsam/lens/NSAM.esproj`. Bridge survived, scene
intact, 119 objects and 44 assets all present. Temp original left untouched.

**Verified green.** Compile succeeded, preview ran, zero errors. Snapshot 00.

---

## 22:20 to 22:26 - Stage 1 design and implementation

**Decided (architecture change from the initial sketch).** The first plan had one
ScriptComponent per subsystem, cross-wired through the Inspector. Changed to a
single `@component` (`NSAMController`) that owns plain-TypeScript subsystem
classes. Two reasons. First, component-typed `@input` references cannot be wired
by the bulk scene tool at all (documented limitation) and need individual
GraphQL mutations, so every extra component would have been another fragile
wiring step performed blind. Second, it puts every tuning knob in one Inspector
panel, which is what the demo actually needs. ARCHITECTURE.md updated to match.

**Built.** Four files under `Assets/NSAM/`:

- `NSAMTypes.ts` - constants, the `Channel` type carrying an explicit
  LIVE / PROXY / STUB provenance tag, and a `RingBuffer` over a preallocated
  `Float32Array`. Every rolling statistic in NSAM uses this one structure, which
  is what makes the no-unbounded-arrays rule easy to actually keep.
- `SensorBus.ts` - the only file permitted to touch a device sensor.
- `DebugHUD.ts` - fixed-width bars, raw value, and provenance per channel.
- `NSAMController.ts` - the single component, the update loop, all `@input`s.

**Broke (1).** Six compile errors, all: "General UI control decorator is not
attached to any input or ui decorator." I had written `@hint(...)` above
`@input`. Read the error literally rather than theorizing: the ordering is
`@input` first, then `@hint` / `@widget`. Fixed in one pass, compiled clean.
Verified `SliderWidget(min, max, step)` exists in `UIControl.d.ts` before using
it rather than after.

**Broke (2), and this one was a false alarm worth recording.** After wiring, the
log tool reported zero errors and zero NSAM prints, which looked like the script
was not running at all. Everything checked out on inspection: `scriptAsset` set,
component enabled, all nine inputs registered. Reading the raw log file directly
showed the truth: `[NSAM] controller awake. head=wired mic=none hud=wired`
had fired at +590ms, while the log tool's settle window closed at +600ms with a
200ms quiet threshold. The tool was returning before the Lens had finished
starting. Fix is a tooling parameter, not a code change: all later runs use
`settleMinMs: 2500`. Had I "fixed" the code here I would have broken something
that already worked.

**Verified green.** Live preview screenshot shows the HUD rendering all seven
channels. Driving the preview camera through eight rotations pushed
`headJitter` to saturation (norm 1.00, raw 2.02) and `fixInstab` to 0.03, then
both decayed cleanly back to zero at rest. Tick rate measured 11.8 Hz against a
12 Hz target at rest. It dips to ~7.3 Hz while the editor is servicing
screenshot and camera-control calls, which is editor load rather than Lens cost.
Snapshot 01.

**Decided (fallback, after three failed approaches).** The microphone channels
are STUB. A microphone `AudioTrackAsset` cannot be created programmatically:
`createAssetFromPreset` has no audio preset among its 76, and `createNativeAsset`
rejects every audio type name with "is not a native asset". The SDK's own
`editor.d.ts:968` settles it: "AudioTrackAsset is abstract, imported via file,
not createNativeAsset". Rather than loop, I built the `NSAM_Mic` object with a
real `AudioComponent` and wired it to the controller, so the outstanding manual
step is a single drag. `SensorBus` duck-types the provider and promotes both
audio channels from STUB to LIVE by itself the moment a track is attached. No
code change needed. See BLOCKERS.md.

**Note on units.** `quat.angleBetween` has no documented unit in this SDK build.
Rather than assume, the HUD prints the raw value so it can be calibrated against
a known head turn, and normalization goes through an Inspector reference. The
system is correct either way, the reference just needs to match reality.

---

## 22:35 to 22:38 : Stage 2, OverloadIndex

**Built.** Weighted fusion over non-STUB channels with renormalization,
exponential smoothing, and an asymmetric hysteretic state machine across
CALM / ELEVATED / FLOODING / ESCAPE. All weights, thresholds, the smoothing
constant, and a demo override exposed as Inspector sliders.

**Caught in review before it shipped.** My first `fuse()` passed a callback per
channel, allocating seven closures every tick, 84 per second, in a file whose
own header claims it allocates nothing. Rewrote it with member accumulators.
Small thing, but the no-allocation rule is only real if it survives the moment
it is inconvenient.

**Verified green, and the numbers were exact.** `liveWeight` read **2.20**,
which is 0.8 + 1.0 + 0.4, precisely the three non-STUB channels, with all four
STUB weights correctly excluded. Driving the override to 0.90 gave 0.28 at tick
9. The EMA closed form predicts 0.9 x (1 - e^-0.375) = 0.28. Then it settled at
0.90 in ESCAPE. Snapshot 02.

---

## 22:38 to 22:53 : Stage 3, the attenuation pass

This stage was most of the night's real debugging, and none of it was in the
shader maths.

**Built.** A `CodeNodeMaterialPreset` material, its embedded GLSL rewritten as
the attenuation pass: radial peripheral mask, 9-tap blur, saturation falloff,
luminance ceiling, veil. Safety constants hard-coded, not exposed.

**Decided.** Before writing GLSL I created a stock `GaussianBlurMaterialPreset`
purely to read how Snap wires a post effect in this version, then deleted it.
That one lookup gave me the `Type: ItemIndex 1` switch for Post Effect, the
`ScreenTexture` asset type, and `system.getScreenUVCoord()`, all verified rather
than guessed. Worth the two minutes.

**Broke (1): magenta checkerboard.** Renaming the shader's parameters from
`baseTex` to `screenTexture` left the material in a half-updated state, exposing
a stale `baseTex` that accepted writes and a new hidden `screenTexture` that the
shader actually read and that had no value, so it fell back to the preset's UV
reference texture. Reverted the rename. The names were cosmetic and the binding
was not.

**Broke (2): the test geometry vanished.** After building a 36-block environment
to have something to attenuate, nothing rendered, while the HUD still did. Cause:
my post-effect material had `depthWrite: true`, where the stock post-effect
preset uses false. It was writing depth at the near plane and culling every
object drawn after it.

**Broke (3), the good one: the effect appeared to do nothing.** At index 1.0 the
scene was unchanged. Since index 0 is an identity pass, "working correctly" and
"not running at all" look identical, so instead of theorising I made the shader
output solid red. The screen went red **behind** the blocks and the HUD. That
single test answered everything: the pass was running, and it was drawing before
the geometry despite being last in the hierarchy. Fixed with
`renderOrder: 1000`. Later gave the HUD `renderOrder: 2000` so the instrument
stays sharp while the world behind it is attenuated.

**Verified green.** Side-by-side captures at index 0 and index 1 show clear
peripheral desaturation, blur, and darkening with a visibly protected sharp
centre. Then wired the script drive with a second per-frame easing stage, and
confirmed the full closed loop: `index 0.93 / STATE ESCAPE / shaderIdx 0.93`
with the attenuation visibly applied. Snapshot 03.

**Note on method.** Rule 4 in the brief says stop after three failed attempts.
The three failures above were not three attempts at one problem, they were three
distinct bugs each identified from direct evidence, which is why I kept going
rather than writing the stage off. The rule is about not looping on a hypothesis,
and I did not loop on one.

---

## 22:53 to 23:00 : Stage 4, anchor line and volatility map

**Built.** `AnchorLine.ts`, a horizontal bar that holds world-horizontal
regardless of head roll or pitch, follows heading with deliberate lag, and
brightens as the index rises. `VolatilityMap.ts`, eight fixed world sectors, each
holding an EMA of environmental volatility, with unvisited sectors excluded from
recommendation.

**Broke, and this is a genuine SDK gotcha worth remembering.** The anchor was
nowhere on screen. Rather than guess, I queried the live runtime for its bounds
and found it at **z = +400**, exactly 400 units behind the wearer. In this SDK
`Transform.forward` points *opposite* the camera's view direction. The view
direction is `Transform.back`. Fixed in both the anchor and the heading maths,
and commented at the site with the empirical evidence so the next person does not
re-derive it.

**Verified green.** Anchor renders as a bright horizontal reference at the
horizon, `opacity 0.95` in ESCAPE while the rest of the scene is attenuated,
which is the design thesis made literally visible. Volatility reports
`sector 0  cov 1/8` and `no preference yet`, correctly refusing to recommend a
direction on one sector of evidence. Snapshot 04.

---

## 23:00 to 23:06 : Stage 5, calibration and ESCAPE behaviour

**Built.** `Calibration.ts`, capturing a per-channel resting baseline over a
configurable window and persisting it to `PersistentStorageSystem`. Added
`baseline` to the `Channel` type and an `applyBaseline()` helper, so fusion now
reads deviation-from-this-wearer rather than absolute sensor level. ESCAPE now
also ducks audio, eased, never muted.

**Decided.** Baselines are stored as individual named floats rather than an
opaque blob, and capped at 0.6. A baseline near 1 would mean nothing can ever
register, which would silently disable the system while appearing to work.

**Verified green.** Calibration ran, logged `calibration complete: all baselines
zero`, which is the correct answer for a motionless preview camera. After a full
Lens reset the HUD read `calib loaded profile`, confirming the round trip through
persistent storage. Snapshot 05.

---

## Closing state

All five stages are green in Lens Studio Preview. The project opens clean,
compiles clean, and previews with zero console errors. Six checkpoints in
`checkpoints/00` through `checkpoints/05`, each containing the full project
source minus the 57 MB cache.

What I would do first tomorrow, in order:

1. Add the microphone asset by hand. Thirty seconds, and it turns two channels
   from STUB to LIVE and roughly doubles `liveWeight`. BLOCKERS.md item 1.
2. Implement optical flow as the two-pass downsample shader described in
   BLOCKERS.md item 2. It is the one channel that would let NSAM detect a moving
   crowd while the wearer stands still, which is the canonical case it currently
   misses.
3. Get it on hardware. Every performance number in these documents is a laptop
   number and should be treated as unverified until it is not.
