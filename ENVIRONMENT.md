# ENVIRONMENT

Recorded at Stage 0 by direct inspection. Every entry below was verified against
the installed SDK or the live editor, not from memory. Where something could not
be verified it is marked UNVERIFIED and treated as unavailable.

## Host and tooling

| Item | Value | How verified |
|---|---|---|
| Lens Studio | 5.22.1.26062503 | `CFBundleShortVersionString` in `/Applications/Lens Studio.app/Contents/Info.plist` |
| Platform | macOS (Darwin 25.5.0), Apple silicon | `uname` / environment |
| Editor bridge | Lens Studio MCP over HTTP, `127.0.0.1:50040` | `lsof` shows LS pid 66563 listening, `tools/list` returns 38 tools |
| Scripting language | TypeScript | Project ships `Support/StudioLib.d.ts` and `Support/editor.d.ts`, TypeScript importer plugin present, `RecompileTypeScriptTool` returns `succeeded` |
| SDK type surface | `StudioLib_Public.d.ts` (772 KB) | `/Applications/Lens Studio.app/Contents/Plugins/Es_LensDtsProvider.bundle/` |
| Editor API surface | `Support/editor.d.ts` (in project) | used for `Editor.Model.IModel`, verified by execution |

## Project

| Item | Value |
|---|---|
| Name | NSAM |
| File | `/Users/avilash/arfullproject/nsam/lens/NSAM.esproj` |
| Origin | Snap "Specs Base Template", pristine, opened 22:01 on 2026-08-17 |
| Device target | **Spectacles** (wearable AR), not Camera Kit, not mobile preview |
| Scene | 119 scene objects, 44 assets, 6 roots |
| Camera | `Camera Object` with `Camera` + `DeviceTracking`, renders to `Assets/Render/Render Target.renderTarget`, `clearColor.mode = None` (passthrough) |
| Packages | Spectacles Interaction Kit (runtime reports SIK 0.18.0), Spectacles UI Kit |
| Baseline health | Compiles clean, previews clean, zero errors, zero warnings |

### Relocation, and why it happened

The project was found open from a **macOS temp directory**:

```
/private/var/folders/m_/.../T/LensStudio_Yczigf/Template/Specs Base Template/
```

It had never been saved. Anything built there would have been lost to a temp
purge or a reboot. Before writing a single line of code I relocated it using the
documented `Editor.Model.Project.saveTo()` API to
`/Users/avilash/arfullproject/nsam/lens/NSAM.esproj`. The bridge survived the
move and the scene is intact. The original temp copy is untouched as a fallback.

## Sensor and rendering APIs actually available

Verified by grepping class declarations in `StudioLib_Public.d.ts` for this exact
SDK build. "Available" means the class is declared in the shipped public surface.

| Capability | API | Status | Notes |
|---|---|---|---|
| Head pose | `Camera` transform + `DeviceTracking` component | AVAILABLE | This is the head-motion source. Derive angular velocity by differencing world rotation across ticks. |
| Gyroscope | `Gyroscope` | **UNUSABLE** | Class exists but exposes only `invertRotation` and `invertOnFrontCamera`, both marked `@deprecated`. No sample accessor. Do not use it. Head motion comes from the camera transform instead. |
| Microphone | `MicrophoneAudioProvider` | AVAILABLE | `getAudioFrame(Float32Array): vec3`, plus `sampleRate` and `maxFrameSize` inherited from `AudioTrackProvider`. Buffer is caller-allocated, so it can be preallocated once and reused with no per-frame garbage. |
| Camera texture | `CameraTextureProvider` with `onNewFrame` event, and the project's `Device Camera Texture` asset | AVAILABLE | Basis for the optical-flow proxy. |
| Post processing | `PostEffectVisual` (extends `MaterialMeshVisual`) | AVAILABLE | One full-screen pass, per the performance budget. |
| Persistence | `PersistentStorageSystem.store` (a `GeneralDataStore`) | AVAILABLE | Used for the Stage 5 personal-baseline calibration. |
| Hand tracking | SIK 0.18.0 interactors present in scene | AVAILABLE | `LeftHandInteractor` / `RightHandInteractor` script components already wired. |
| World meshing | `DeviceTracking.raycastWorldMesh`, `getPointCloud` | AVAILABLE | Not needed for Stages 1 to 3. |
| **Eye tracking / gaze** | none | **NOT AVAILABLE** | No `EyeTrack`, `GazeState`, or equivalent class in the public surface. The only eye-named classes are `EyeColorVisual` and the `EyeToRender` enum, both unrelated. |
| **Polarized LC lens control** | none | **NOT AVAILABLE** | No hardware attenuation API exists. There is no such thing to call. |
| **GPS / navigation routing** | `DeviceLocationTrackingComponent` exists, routing does not | PARTIAL | Location tracking is declared, but there is no route-planning API. Stage 4 guidance is therefore local heading preference only. See PROXIES.md. |

The two headline capabilities in the original NSAM concept, high-speed eye
tracking and polarized liquid-crystal lenses, are both confirmed absent. They are
not "not found yet". They are not in the SDK. Everything that stands in for them
is documented in PROXIES.md and labelled in code.

## Tooling that is NOT available

| Tool | Status | Consequence |
|---|---|---|
| `QueryLensStudioKnowledgeBase` (docs RAG) | **BLOCKED** | Returns "Please log into your Snapchat account in Lens Studio". API verification falls back to the local `.d.ts` files, which are authoritative for this build anyway, plus the `API-Definition` tool. |
| Lens Studio built-in AI assistant | Not reachable over the bridge | Same fallback as above. |
| `osascript` window inspection | Not permitted (no assistive access) | Project identity was established through the Editor API instead. |
| On-device deploy | Not attempted | No paired Spectacles confirmed. All verification is Lens Studio Preview. This is a real limitation, see BLOCKERS.md. |

## Performance budget in force

Spectacles is thermally constrained. Constraints applied throughout:

- 30 fps floor.
- Exactly one full-screen post-process pass.
- Sensor fusion on a throttled tick at 12 Hz, not per frame.
- No per-frame allocation. Audio buffer, vectors, and strings are preallocated
  or reused. No per-frame string building. No unbounded arrays, all history
  windows are fixed-size ring buffers.
