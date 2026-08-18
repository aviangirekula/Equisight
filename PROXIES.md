# PROXIES

Every place NSAM simulates hardware it does not have. The rule: a proxy is
labelled at its definition, labelled at its implementation, and labelled in the
HUD at runtime, so that nobody, including me at 3am, can mistake a stand-in for
the real thing.

Provenance tags used throughout the code and the HUD:

- **LIVE** - a real device sensor.
- **PROXY** - a real sensor standing in for a *different* sensor we do not have.
- **STUB** - not implemented. Reports 0. Fusion must ignore it.

---

## P1. Head-pose differencing stands in for an IMU angular-rate sensor

| | |
|---|---|
| Fakes | Head-mounted IMU angular velocity |
| Channels | `headAngularVelocity`, `headJitter` |
| Status | PROXY |
| Swap at | `SensorBus.readHead()` |

**Why a proxy is needed.** This SDK's `Gyroscope` class is a shell. It declares
exactly two members, `invertRotation` and `invertOnFrontCamera`, both marked
`@deprecated`, and no sample accessor of any kind. There is no way to read a
rate from it. I checked this before writing any motion code specifically because
assuming otherwise would have cost hours.

**What it does instead.** Differences the tracked camera's world rotation
between fusion ticks using `quat.angleBetween`, divided by the measured tick
interval.

**How good is it.** Good. The camera pose on Spectacles *is* head pose, and it is
already filtered by the tracker. The differencing adds one tick of latency
(about 83ms) and inherits any tracker smoothing, so it will slightly understate
very fast transients. For overload detection, which operates on a multi-second
timescale, that is irrelevant.

**Caveat that matters.** `quat.angleBetween` has no documented unit in this SDK
build. I did not guess. The HUD prints the raw value so it can be calibrated
against a known head turn, and all normalization runs through an
Inspector-tunable reference. Set `headAngularVelocityRef` by turning your head at
what you consider "agitated" speed and reading the raw number off the HUD.

---

## P2. Head re-orientation rate stands in for eye-tracked fixation dwell

| | |
|---|---|
| Fakes | Gaze fixation dwell stability from an eye tracker |
| Channel | `fixationInstability` |
| Status | PROXY |
| Swap at | `SensorBus.readFixationProxy()` |

**Why a proxy is needed.** There is no eye tracking or gaze API in this SDK. Not
hidden, not gated: absent. See ENVIRONMENT.md for how that was established.

**What it does instead.** Measures the fraction of the recent 3-second window in
which head speed exceeded `fixationBreakSpeed`. Frequent re-orientation is
treated as unstable attention.

**How good is it.** This is the weakest proxy in the system and it is weighted
accordingly in fusion. It genuinely detects head-scanning and hypervigilant
sweeping, which are real overload behaviours. It completely misses the case it
most needs to catch: a person holding their head still while their eyes dart,
which is a very common freeze response. It will also false-positive on someone
calmly looking around a museum.

**Consequence.** Do not read `fixationInstability` as a measure of attention. It
is a measure of head restlessness that correlates loosely with it.

---

## P3. Fragment-shader attenuation stands in for polarized liquid-crystal lenses

| | |
|---|---|
| Fakes | Physical LC dimming and optical low-pass filtering in the lens stack |
| Subsystem | Stage 3 attenuation pass |
| Status | PROXY |
| Swap at | `AttenuationController`, when a hardware dimming API exists |

**Why a proxy is needed.** The original concept calls for polarized LC lenses
that physically attenuate incoming light. No such API exists, and no consumer
Spectacles hardware exposes per-region optical dimming.

**What it does instead.** One full-screen post-process pass over the render
target: radial peripheral blur, saturation falloff, and a luminance ceiling, all
driven by the OverloadIndex.

**How good is it, honestly.** This is the largest gap in the project, and it is a
gap of *kind*, not degree. A real LC lens attenuates the actual photons reaching
the eye, including everything the camera never sees. A shader can only attenuate
what is drawn into the render target. On an optical-see-through display like
Spectacles the physical world arrives through the glass regardless of what the
shader does.

**What that means in practice.** On this hardware the effect attenuates rendered
content and can *add* a dimming veil, but it cannot blur the actual street.
Anyone evaluating this prototype should understand that the demo shows the
control system and the perceptual design working end to end, and that the
photon-level attenuation it is designed to drive requires hardware that does not
ship yet. The control signal is the transferable part. The optics are not.

---

## P4. Head angular velocity partially stands in for global optical flow

| | |
|---|---|
| Fakes | Optical-flow magnitude from the camera texture |
| Channel | `opticalFlow` (STUB), partially covered by `headAngularVelocity` |
| Status | STUB, with a documented partial substitute |
| Swap at | see BLOCKERS.md item 2 for the shader design |

On a head-mounted display, egomotion dominates global optical flow, so head
angular velocity already captures most of the same variance. What it cannot
capture is scene motion while the head is still, which is exactly the crowded
platform case. The channel is left as an explicit STUB reporting 0 rather than
being quietly aliased onto head motion, because pretending one signal is another
is how a system ends up lying to its wearer.

---

## P5. Local heading preference stands in for sensory-aware routing

| | |
|---|---|
| Fakes | Route planning biased toward low sensory volatility |
| Subsystem | Stage 4 volatility map |
| Status | PROXY, scope-limited |

`DeviceLocationTrackingComponent` exists, but there is no route-planning or
navigation API in this SDK. NSAM therefore cannot route you around a loud
street. It scores volatility in the directions it can currently observe and
expresses a *heading preference*, which is a meaningfully smaller claim than
routing. DESIGN.md is explicit that the routing argument is an argument about
what this class of system should do, not a description of what this build does.
