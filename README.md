# NSAM : Neuro-Spatial Autonomy Mask

A Snap Spectacles Lens that infers sensory-overload onset from available sensors
and attenuates the visual periphery in response, keeping the centre of vision
clear at all times.

Public architecture is built to a sensory specification: fluorescent and LED
lighting chosen for lumens per watt, hard reflective surfaces chosen for cleaning
cost, transit halls with reverberation times past two seconds, advertising
density set by what the space can be sold for. People outside that specification
are not accommodated by exception, they are excluded by design, and the exclusion
is sequential: spatial, then transit, then employment.

NSAM's claim is narrow. Retrofitting sensory-hostile infrastructure is a capital
project measured in decades. The filtering can be moved to the edge instead, at a
unit cost that is a rounding error against rebuilding a station. That is a claim
about *where* the adaptation happens, not a claim that adaptation is no longer
owed. A wearable is a mitigation, not a substitute for accessible public design.

The full argument is in [DESIGN.md](DESIGN.md).

![NSAM attenuating a high-density scene](docs/images/escape-with-anchor.jpg)

## What it does

| Subsystem | Behaviour |
|---|---|
| **SensorBus** | Polls every available sensor at 12 Hz, normalizes to 0..1, tags each channel LIVE / PROXY / STUB |
| **OverloadIndex** | Weighted fusion with per-wearer baselines, EMA smoothing, asymmetric hysteresis, four states |
| **Attenuation** | One full-screen pass: radial peripheral blur, saturation falloff, luminance ceiling |
| **Anchor line** | World-horizontal bar, immune to head roll and pitch, brightens as everything else dims |
| **Volatility map** | Eight world sectors scored for environmental volatility, expressing a heading preference |
| **Calibration** | Captures this wearer's resting baseline per channel, persisted across sessions |

States are `CALM`, `ELEVATED`, `FLOODING`, `ESCAPE`.

## Three design constraints that are not negotiable

These are hard-coded constants, not sliders, and each is commented at its site:

1. **The foveal centre is never attenuated.** Someone in ESCAPE is a person
   trying to leave a room. Obscuring the centre of their vision would trade a
   sensory problem for a safety one.
2. **Total attenuation is ceilinged at 0.80.** An assistive device must never be
   able to fully occlude its wearer.
3. **Every transition eases over 1.5 to 3 seconds.** A hard cut is itself a
   sudden large sensory change, which is the thing the system exists to prevent.

## Honest status

Built in a single overnight session. All five stages are green **in Lens Studio
Preview only. This has never run on hardware.** Every performance number in these
documents is a laptop number.

The largest gap is one of kind, not degree: **Spectacles is an optical
see-through display.** The shader attenuates the render target. Photons arriving
through the glass are unaffected. What is demonstrated is the control system that
would drive a polarized liquid-crystal lens, not the lens. That control signal is
the transferable part. The optics are not.

There is also no gaze API on this hardware, so the clear region follows the head
rather than the eye. For a wearer who holds their head still and scans with their
eyes, it will sit in the wrong place.

Three of seven sensor channels are live. The rest are stubs, and the HUD says so
at runtime rather than reporting a confident zero. See
[BLOCKERS.md](BLOCKERS.md) and [PROXIES.md](PROXIES.md).

No neurodivergent user has evaluated this. Every threshold default is inference,
not anyone's reported experience.

## Documentation

| File | Contents |
|---|---|
| [DESIGN.md](DESIGN.md) | The disability-justice and policy argument, and the rationale for each technical choice |
| [ENVIRONMENT.md](ENVIRONMENT.md) | Exact versions, device target, and every API verified present or absent |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Scene graph, module map, data flow |
| [PROXIES.md](PROXIES.md) | Every hardware simulation, what it fakes, and how to swap it |
| [BLOCKERS.md](BLOCKERS.md) | What is unsolved, what was tried, and the next step |
| [DEVLOG.md](DEVLOG.md) | Chronological build log, including the bugs and the false alarms |
| [DEMO.md](DEMO.md) | 90-second walkthrough keyed to Inspector sliders |

## Running it

Requires **Lens Studio 5.22.1** or compatible.

1. Open `lens/NSAM.esproj`.
2. Press play in the Preview panel.
3. Select the `NSAM` object. Every control is on its `NSAMController` component.

Follow [DEMO.md](DEMO.md) for the walkthrough. To promote the two audio channels
from STUB to LIVE, add an *Audio From Microphone* asset in the Asset Browser and
drop it on `NSAM_Mic`'s Audio Track slot. This cannot be done programmatically:
`AudioTrackAsset` is abstract and file-imported only.

## Repository layout

```
lens/Assets/NSAM/     the Lens source: 8 TypeScript modules + the attenuation shader
lens/                 the Lens Studio project (NSAM.esproj)
checkpoints/00..06    per-stage source snapshots taken as each stage went green
scripts/              Lens Studio MCP client used to build this headlessly
docs/images/          captures referenced by the docs
```

## SDK notes worth keeping

Three things cost real time and are now commented at their call sites:

- `Transform.forward` points **opposite** the camera's view direction. Use `.back`.
- `Gyroscope` is a deprecated shell with no sample accessor. Head motion comes
  from differencing the tracked camera's world rotation.
- Post-effect materials need `depthWrite: false`, `depthTest: false`, and an
  explicit high `renderOrder`, or the pass draws *before* scene geometry and gets
  painted over.

## License

MIT. See [LICENSE](LICENSE).
