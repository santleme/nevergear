const HOVER_YAW = 0.32;
const HOVER_PITCH = 0.18;
const DRAG_YAW_PER_PX = 0.0105;
const DRAG_PITCH_PER_PX = 0.0075;
const YAW_LIMIT = 0.72;
const PITCH_LIMIT = 0.48;
const INERTIA_DAMPING = 5.2;
const VELOCITY_LIMIT = 8;
const HOVER_EASE = 12;
const ACTIVITY_EASE = 5;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const damp = (dtSec: number, rate: number) => 1 - Math.exp(-dtSec * rate);

export type OrbitSample = { yaw: number; pitch: number; activity01: number };

/**
 * Pointer orbit state for the Vision helmet. Inputs are centered normalized coordinates
 * (-0.5..0.5 on each axis); all integration depends only on the caller-supplied dt.
 */
export class NerveGearOrbit {
  private userYaw = 0;
  private userPitch = 0;
  private velocityYaw = 0;
  private velocityPitch = 0;
  private dragging = false;
  private hasHover = false;
  private hoverTargetYaw = 0;
  private hoverTargetPitch = 0;
  private hoverYaw = 0;
  private hoverPitch = 0;
  private activity = 0;
  private activityTarget = 0;

  setHover(nx: number, ny: number): void {
    this.hasHover = true;
    this.hoverTargetYaw = clamp(nx, -0.5, 0.5) * 2 * HOVER_YAW;
    this.hoverTargetPitch = clamp(ny, -0.5, 0.5) * 2 * HOVER_PITCH;
    if (!this.dragging) this.activityTarget = Math.max(this.activityTarget, 0.42);
  }

  clearHover(): void {
    this.hasHover = false;
    this.hoverTargetYaw = 0;
    this.hoverTargetPitch = 0;
    if (!this.dragging) this.activityTarget = 0;
  }

  beginDrag(): void {
    this.dragging = true;
    this.velocityYaw = 0;
    this.velocityPitch = 0;
    this.activityTarget = 1;
  }

  dragBy(dxPx: number, dyPx: number, elapsedMs: number): void {
    if (!this.dragging) return;
    const beforePitch = this.userPitch;
    const dyaw = dxPx * DRAG_YAW_PER_PX;
    this.userYaw = clamp(this.userYaw + dyaw, -YAW_LIMIT, YAW_LIMIT);
    this.userPitch = clamp(this.userPitch + dyPx * DRAG_PITCH_PER_PX, -PITCH_LIMIT, PITCH_LIMIT);
    const dpitch = this.userPitch - beforePitch;
    const dtSec = Math.max(1, elapsedMs) / 1000;
    this.velocityYaw = clamp(dyaw / dtSec, -VELOCITY_LIMIT, VELOCITY_LIMIT);
    this.velocityPitch = clamp(dpitch / dtSec, -VELOCITY_LIMIT, VELOCITY_LIMIT);
    this.activityTarget = 1;
  }

  endDrag(): void {
    this.dragging = false;
    this.activityTarget = this.hasHover ? 0.42 : 0;
  }

  nudge(yawStep: number, pitchStep: number): void {
    this.userYaw = clamp(this.userYaw + yawStep, -YAW_LIMIT, YAW_LIMIT);
    this.userPitch = clamp(this.userPitch + pitchStep, -PITCH_LIMIT, PITCH_LIMIT);
    this.velocityYaw = 0;
    this.velocityPitch = 0;
    this.activity = Math.max(this.activity, 0.65);
  }

  step(dtSec: number): OrbitSample {
    const dt = Math.max(0, dtSec);
    if (dt > 0) {
      if (!this.dragging) {
        // Exact integral of exponential damping: long frames do not invent extra travel.
        const decay = Math.exp(-dt * INERTIA_DAMPING);
        this.userYaw = clamp(this.userYaw + (this.velocityYaw * (1 - decay)) / INERTIA_DAMPING, -YAW_LIMIT, YAW_LIMIT);
        if (this.userYaw === -YAW_LIMIT || this.userYaw === YAW_LIMIT) this.velocityYaw = 0;
        this.userPitch = clamp(this.userPitch + (this.velocityPitch * (1 - decay)) / INERTIA_DAMPING, -PITCH_LIMIT, PITCH_LIMIT);
        if (this.userPitch === -PITCH_LIMIT || this.userPitch === PITCH_LIMIT) this.velocityPitch = 0;
        this.velocityYaw *= decay;
        this.velocityPitch *= decay;
        if (Math.abs(this.velocityYaw) < 0.0005) this.velocityYaw = 0;
        if (Math.abs(this.velocityPitch) < 0.0005) this.velocityPitch = 0;
      }
      const hoverMix = damp(dt, HOVER_EASE);
      this.hoverYaw += (this.hoverTargetYaw - this.hoverYaw) * hoverMix;
      this.hoverPitch += (this.hoverTargetPitch - this.hoverPitch) * hoverMix;
      this.activity += (this.activityTarget - this.activity) * damp(dt, ACTIVITY_EASE);
      if (!this.dragging && !this.hasHover && this.activity < 0.004) this.activity = 0;
      if (!this.hasHover && Math.abs(this.hoverYaw) < 0.0005) this.hoverYaw = 0;
      if (!this.hasHover && Math.abs(this.hoverPitch) < 0.0005) this.hoverPitch = 0;
    }
    return {
      yaw: this.userYaw + this.hoverYaw,
      pitch: this.userPitch + this.hoverPitch,
      activity01: clamp(this.activity, 0, 1),
    };
  }

  reset(): void {
    this.userYaw = 0;
    this.userPitch = 0;
    this.velocityYaw = 0;
    this.velocityPitch = 0;
    this.dragging = false;
    this.hasHover = false;
    this.hoverTargetYaw = 0;
    this.hoverTargetPitch = 0;
    this.hoverYaw = 0;
    this.hoverPitch = 0;
    this.activity = 0;
    this.activityTarget = 0;
  }
}
