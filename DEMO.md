# DEMO

A 90-second walkthrough. Everything you touch is on **one** Inspector panel:
select the **`NSAM`** object in the Scene Hierarchy. All controls below are on
its `NSAMController` script component, grouped by heading.

## Before you start (30 seconds, once)

1. Open `nsam/lens/NSAM.esproj`.
2. Press play in the Preview panel. You should see coloured blocks filling the
   view and a text HUD in the centre.
3. **Optional but worth it**, this turns two channels from STUB to LIVE:
   - Asset Browser, `+`, add an **Audio From Microphone** asset.
   - Select `NSAM > NSAM_Mic`, drag that asset into the `AudioComponent`'s
     **Audio Track** slot.
   - `audioRms` and `audioTransientDensity` promote themselves on the next run.
     No code change. See BLOCKERS.md item 1.

## What you are looking at

The blocks are a stand-in for a sensory-hostile environment: high colour
saturation, high edge density, filling the periphery. The HUD is the instrument
panel, and every row tells you where its number came from:

```
NSAM SENSOR BUS
tick 306   12.1 Hz              <- fusion tick. Should sit near 12.
headAngVel [..........] 0.00 raw 0.0000  PROXY
headJitter [..........] 0.00 raw 0.0000  PROXY
fixInstab  [..........] 0.00 raw 0.0000  PROXY
audioRms   [..........] 0.00 raw 0.0000  STUB     <- LIVE once the mic is added
audioTrans [..........] 0.00 raw 0.0000  STUB
handAgit   [..........] 0.00 raw 0.0000  STUB
optFlow    [..........] 0.00 raw 0.0000  STUB
index      [..........] 0.00 raw 0.00
STATE      CALM   liveWeight 2.20        <- only non-STUB weights count
shaderIdx  [..........] 0.00
anchor     ok  opacity 0.10
calib      loaded profile   duck 1.00
volatility 0.......  sector 0  cov 1/8
heading    0 deg   no preference yet
```

`PROXY` and `STUB` are not decoration. A STUB channel contributes nothing to
fusion, which is why `liveWeight` reads 2.20 and not the full 5.00 of all seven
weights. That number is the honesty check: it is the total weight of channels
actually feeding the estimate.

---

## The 90 seconds

### 0:00 to 0:15 : CALM, and the system staying out of the way

Do nothing. Point out that the scene is completely unmodified: full saturation,
sharp edges, and the anchor bar along the bottom is barely visible at opacity
0.10.

> "In CALM, NSAM does nothing. That is a design requirement, not an absence of
> features. A filter that is always on is just tinted glasses."

### 0:15 to 0:35 : the sensors are real

Drag inside the Preview panel to swing the view around quickly, or clap once if
you added the microphone.

Watch `headJitter` climb and saturate, `index` follow it, and `STATE` step up to
ELEVATED. Then stop moving and watch everything decay back down over a few
seconds.

> "Nothing is scripted. That is head-pose differencing at 12 Hz, standing in for
> an IMU because this SDK's Gyroscope class is a deprecated shell."

Note that the state fell back to CALM **later** than it rose to ELEVATED. That is
the asymmetric hysteresis: quick to help, slow to withdraw help.

### 0:35 to 1:05 : the attenuation, driven manually

Open **Demo override**:

- Tick **`manualOverrideEnabled`**.
- Drag **`manualOverrideValue`** slowly from `0.00` to `0.95`.

Watch, in order:
1. The periphery **desaturates** first, the colours going chalky while the centre
   stays vivid.
2. Peripheral edges **soften** as the 9-tap blur radius opens up.
3. The whole periphery **darkens** under the luminance ceiling and veil.
4. The centre of view **never changes**. Hold your finger over the middle of the
   screen and the difference is obvious.
5. The **anchor bar brightens** to 0.95 as everything else is turned down.
6. `STATE` reads **ESCAPE**, and `duck` drops toward 0.25.

> "The clear centre is a hard-coded constant, not a slider. Someone in ESCAPE is
> a person trying to leave a room. Blurring the middle of their vision would
> trade a sensory problem for a safety one. Same reason total attenuation is
> ceilinged at 0.80: the system can never blind its wearer."

Now drag `manualOverrideValue` straight back to `0.00` in one flick, and point at
the screen while it eases back over roughly two seconds.

> "Note that a hard yank on the slider still produces a slow fade. A hard cut is
> itself a sudden large sensory change, which is the exact thing we are supposed
> to be preventing. Every transition in this system is on a 1.5 to 3 second
> ramp."

Untick `manualOverrideEnabled` when done.

### 1:05 to 1:20 : the part that makes it assistive

Open **Calibration**. Tick **`resetCalibration`**, then restart the preview.

The HUD shows `calib CALIBRATING 6.0s`, then `calibrated`, and on the next
restart `loaded profile`, read back from `PersistentStorageSystem`.

> "It just learned this wearer's resting level per channel and stored it. Every
> threshold from now on is relative to their calm, not to an average.
>
> This matters more than it sounds. Someone with ADHD can have a resting
> head-motion level that a neurotypically-tuned system reads as agitation, so it
> would sit permanently in ELEVATED, filtering the world constantly, until they
> switched it off. A device built to argue that standard-user assumptions are
> harmful cannot itself assume a standard user."

### 1:20 to 1:30 : the honest close

Point at the `STUB` rows and the `liveWeight 2.20`.

> "Four of seven channels are stubs and the HUD says so. Optical flow needs a
> shader-side implementation to stay inside the thermal budget, and there is no
> eye tracker on this hardware at all, so the clear region follows the head
> rather than the gaze.
>
> And the biggest one: this is an optical see-through display. The shader
> attenuates what the Lens renders. It cannot blur the actual street. What you
> just watched is the control system for a polarized lens that does not ship
> yet. That part is real and transferable. The optics are not."

---

## Sliders worth knowing about

| Group | Control | What it does |
|---|---|---|
| Demo override | `manualOverrideEnabled` / `manualOverrideValue` | Drive the index by hand. Still eased, never cut. |
| Fusion dynamics | `smoothingSeconds` | Lower for a twitchier demo, raise for a calmer one. Default 2.0. |
| Fusion dynamics | `thresholdElevated` / `Flooding` / `Escape` | Where the states switch. Defaults 0.30 / 0.55 / 0.80. |
| Fusion dynamics | `hysteresis` | Raise it to exaggerate the reluctance to withdraw support. |
| Fusion dynamics | `attenuationEaseSeconds` | Visual ramp. Set to 0.2 to show why hard cuts are bad. |
| Sensor normalization | `headAngularVelocityRef` | Lower it to make head motion trigger sooner. Calibrate against the raw HUD value. |
| Anchor line | `anchorOpacityEscape` | The one value that goes up when everything else goes down. |
| Calibration | `resetCalibration` | Forget the stored profile and recalibrate on next run. |
| Debug | `showHud` | Turn the HUD off for a clean capture. |

## If something looks wrong

- **HUD missing**: `showHud` off, or `hudText` unwired. The HUD prints
  `NO MATERIAL` / `NOT WIRED` for its own dependencies rather than failing quietly.
- **Attenuation does nothing**: check `shaderIdx` on the HUD. If it moves but the
  screen does not, the `attenuationMaterial` reference is missing.
- **Tick rate well below 12 Hz**: expected while Lens Studio is servicing editor
  screenshots or camera moves. Check it again at rest before worrying.
- **Everything is a magenta checkerboard**: the post-effect material lost its
  `baseTex` binding to `NSAM_ScreenTexture`. Reassign it in the material Inspector.
