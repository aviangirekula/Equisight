# BLOCKERS

Things I could not solve, what I tried, and the best next step for you. Ordered
by how much they cost you.

---

## 1. Microphone asset cannot be created programmatically (30 seconds of your time)

**Status.** Blocked in automation, trivially unblockable by hand. Two channels
(`audioRms`, `audioTransientDensity`) currently report STUB.

**What I tried.**
1. `createAssetFromPreset`. Enumerated all 76 available presets. There is no
   audio preset of any kind.
2. `createNativeAsset` with `AudioTrackAsset`, `AudioFromMicrophone`, and
   `MicrophoneAudio`. All three rejected: "is not a native asset. Try using
   createAssetFromPreset mutation instead." That is a loop between two tools
   that each point at the other.
3. The Editor API directly. This produced the definitive answer rather than
   another failure. `Support/editor.d.ts` line 968, in Snap's own example code:
   `// AudioTrackAsset is abstract - imported via file, not createNativeAsset`.

**Hypothesis.** Microphone capture is a privacy-gated device capability. Snap
appears to require it be introduced through the Asset Browser UI, where the
permission implication is visible to a human, rather than through any scripting
surface. If that is the reason, this is correct behaviour on their part and will
not be worked around.

**Your next step.** In Lens Studio:
1. Asset Browser, `+` button, add an **Audio From Microphone** asset.
2. Select the `NSAM_Mic` object (child of `NSAM`).
3. Drag that asset into the `AudioComponent`'s **Audio Track** slot.

Nothing else. `SensorBus` duck-types the provider at startup, so both audio
channels promote themselves from STUB to LIVE on the next preview run and the
HUD will show it. No code change, no rewiring.

---

## 2. Optical flow needs a shader, not a script (real engineering, not a papercut)

**Status.** STUB, and honestly labelled as such in the HUD.

**Why.** The concept calls for optical-flow magnitude from the camera texture.
`CameraTextureProvider` and its `onNewFrame` event both exist and the project
already ships a `Device Camera Texture` asset, so the input is available. The
problem is the read path. Getting pixels into TypeScript means a per-frame
texture readback and a CPU loop over them, which is exactly the kind of work the
thermal budget in the brief exists to prevent. Doing it badly would have blown
the 30 fps floor and produced a number nobody should trust.

**Mitigating fact.** On a head-mounted display, egomotion dominates global
optical flow. `headAngularVelocity` already captures most of what the optical
flow channel would contribute to the overload estimate. The channel adds real
value for *scene* volatility, meaning a crowd moving while the head is still,
which is a genuine and important case this prototype does not yet detect.

**Your next step.** Implement it as a two-pass shader: downsample the camera
texture hard (32x32 is plenty), keep the previous frame in a render target, and
output mean absolute difference into a 1x1 target that the script samples once
per tick. That keeps it on the GPU and costs one extra tiny pass. Budget it
against the single full-screen attenuation pass already in use.

---

## 3. No eye tracking, and therefore no real foveation (architectural, not fixable here)

**Status.** Permanent for this SDK. Documented in PROXIES.md rather than
"blocked", because it is a hardware fact rather than a bug.

The public SDK surface contains no gaze or eye-tracking class. The only
eye-named symbols are `EyeColorVisual` and the `EyeToRender` enum, neither of
which is a sensor. `fixationInstability` is a head-motion stand-in and is
weighted low in fusion precisely because it is weaker than what it replaces.

**Consequence you should be aware of.** The attenuation in Stage 3 is *radial
from screen centre*, not *foveal from gaze*. On a real foveated system the clear
region would follow the eye. Here it follows the head. For a wearer who scans
with their eyes while holding their head still, the clear region will sit in the
wrong place. That is a real limitation of the prototype and it is the single
biggest gap between this build and the concept.

---

## 4. Verified in Preview only, never on hardware

**Status.** Unresolved, and it limits every performance claim in these docs.

No paired Spectacles was available. Everything reported as green here is green
in Lens Studio Preview on an M-series Mac. The 11.8 Hz tick and the 30 fps floor
are desktop numbers. Spectacles is thermally constrained in a way a laptop is
not, and the honest position is that the frame budget is *designed for* the
device but *unverified on* it.

**Your next step.** Push to device and watch two things specifically: the
measured Hz readout in the HUD, which will tell you immediately if the tick is
starving, and thermal throttling behaviour over a few minutes with the
attenuation pass active.

---

## 5. Documentation RAG tool unavailable

**Status.** Worked around, no ongoing cost.

`QueryLensStudioKnowledgeBase` returns "Please log into your Snapchat account in
Lens Studio". The in-editor AI assistant is not reachable over the bridge either.
The brief suggested using these to verify API existence. Instead every API in
this build was verified against the local `.d.ts` files, which ship with the
installed version and are more authoritative than documentation anyway. Log in
if you want the RAG back, but nothing depends on it.
