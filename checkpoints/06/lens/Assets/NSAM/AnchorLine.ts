/**
 * NSAM AnchorLine
 *
 * A horizontal reference bar held at eye level in front of the wearer.
 *
 * Design intent: vestibular grounding. When someone is tipping into overload,
 * one of the things that goes first is a stable sense of which way is level.
 * A fixed horizontal reference that never rolls with the head gives the
 * vestibular system something to agree with, the same trick as fixing your eyes
 * on the horizon at sea.
 *
 * Two deliberate choices worth defending:
 *
 * 1. Orientation is world-horizontal, always. It never inherits head roll and
 *    never inherits head pitch. That is the entire point: if it rolled with the
 *    head it would confirm the disorientation instead of correcting it.
 *
 * 2. Position follows the wearer's yaw, with lag. A strictly world-locked line
 *    would leave the field of view the moment the wearer turned, which makes it
 *    useless exactly when someone is turning around looking for an exit. The lag
 *    means it feels like a stable feature of the room rather than something
 *    glued to the face.
 */

import { OverloadState } from "./OverloadIndex";
import { clamp01 } from "./NSAMTypes";

export interface AnchorConfig {
  /** Distance ahead of the wearer, in scene units. */
  distance: number;
  /** Vertical offset from eye level. Slightly below is less intrusive. */
  verticalOffset: number;
  /** Seconds for the yaw to catch up. Higher feels more world-locked. */
  yawLagSeconds: number;
  /** Opacity when the index is 0. */
  opacityCalm: number;
  /** Opacity when the index is 1. */
  opacityFlooding: number;
  /** Opacity in ESCAPE. Deliberately the brightest value in the system. */
  opacityEscape: number;
  enabled: boolean;
}

export class AnchorController {
  private obj: SceneObject | null = null;
  private tf: Transform | null = null;
  private head: Transform | null = null;
  private pass: Pass | null = null;
  private cfg: AnchorConfig;

  // Preallocated. The per-frame path must not allocate.
  private flatForward = new vec3(0, 0, -1);
  private smoothedForward = new vec3(0, 0, -1);
  private targetPos = new vec3(0, 0, 0);
  private colorVec = new vec4(1, 1, 1, 0);
  private up = new vec3(0, 1, 0);
  private initialized = false;

  /** Current opacity, exposed for the HUD. */
  opacity = 0;

  constructor(
    anchorObject: SceneObject | null,
    headTransform: Transform | null,
    material: Material | null,
    cfg: AnchorConfig
  ) {
    this.cfg = cfg;
    this.head = headTransform;
    if (anchorObject) {
      this.obj = anchorObject;
      const t = anchorObject.getTransform();
      if (t) this.tf = t;
    }
    if (material) {
      const p = material.mainPass;
      if (p) this.pass = p;
    }
  }

  isReady(): boolean {
    return this.tf !== null && this.head !== null;
  }

  update(index: number, state: OverloadState, dt: number): void {
    if (!this.tf || !this.head) return;

    if (this.obj) {
      const want = this.cfg.enabled;
      if (this.obj.enabled !== want) this.obj.enabled = want;
      if (!want) return;
    }

    const headPos = this.head.getWorldPosition();
    // NOTE: verified empirically against the live scene, not assumed. In this
    // SDK `Transform.forward` points opposite the camera's view direction, so
    // using it placed the anchor 400 units BEHIND the wearer. `back` is the
    // direction the wearer is actually looking.
    const fwd = this.head.back;
    if (!headPos || !fwd) return;

    // Flatten the head's forward onto the horizontal plane. This is what strips
    // out pitch and roll and leaves pure heading.
    this.flatForward.x = fwd.x;
    this.flatForward.y = 0;
    this.flatForward.z = fwd.z;
    const lenSq =
      this.flatForward.x * this.flatForward.x + this.flatForward.z * this.flatForward.z;
    if (lenSq < 1e-6) {
      // Looking straight up or straight down. Keep the previous heading rather
      // than snapping to something arbitrary.
      this.flatForward.copyFrom(this.smoothedForward);
    } else {
      const inv = 1 / Math.sqrt(lenSq);
      this.flatForward.x *= inv;
      this.flatForward.z *= inv;
    }

    if (!this.initialized) {
      this.smoothedForward.copyFrom(this.flatForward);
      this.initialized = true;
    } else {
      const tau = this.cfg.yawLagSeconds;
      const a = tau > 0 && dt > 0 ? 1 - Math.exp(-dt / tau) : 1;
      this.smoothedForward.x += a * (this.flatForward.x - this.smoothedForward.x);
      this.smoothedForward.z += a * (this.flatForward.z - this.smoothedForward.z);
      const l2 =
        this.smoothedForward.x * this.smoothedForward.x +
        this.smoothedForward.z * this.smoothedForward.z;
      if (l2 > 1e-6) {
        const iv = 1 / Math.sqrt(l2);
        this.smoothedForward.x *= iv;
        this.smoothedForward.z *= iv;
      }
    }

    this.targetPos.x = headPos.x + this.smoothedForward.x * this.cfg.distance;
    this.targetPos.y = headPos.y + this.cfg.verticalOffset;
    this.targetPos.z = headPos.z + this.smoothedForward.z * this.cfg.distance;
    this.tf.setWorldPosition(this.targetPos);

    // World-horizontal orientation. Because the forward vector has no vertical
    // component and up is world up, this rotation contains no roll and no pitch
    // by construction, not by correction.
    this.tf.setWorldRotation(quat.lookAt(this.smoothedForward, this.up));

    this.opacity = this.opacityFor(index, state);
    if (this.pass) {
      this.colorVec.w = this.opacity;
      this.pass.baseColor = this.colorVec;
    }
  }

  /**
   * Opacity rises with the index, then jumps in ESCAPE. The anchor is the one
   * element that gets *brighter* as everything else is attenuated, because it
   * is the thing the wearer needs in order to leave.
   */
  private opacityFor(index: number, state: OverloadState): number {
    if (state === OverloadState.ESCAPE) return clamp01(this.cfg.opacityEscape);
    const i = clamp01(index);
    return clamp01(this.cfg.opacityCalm + (this.cfg.opacityFlooding - this.cfg.opacityCalm) * i);
  }
}
