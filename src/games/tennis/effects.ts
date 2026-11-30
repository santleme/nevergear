import * as THREE from 'three';
import { prefersReducedMotion } from '../../lib/motionPreference';
import type { QualityTier } from '../core/qualityGovernor';

const SHAKE_S = 0.18;
const FLASH_S = 0.22;
const TRAIL = 9;
/** From this power on a stroke freezes the picture for an instant and punches the view in. */
const HEAVY_POWER01 = 0.82;
const HITSTOP_S = 0.045;
const ZOOM_DEG = 2.2;
const ZOOM_S = 0.18;

/** What makes a stroke felt and timed: the "hit now" ring, the impact flash, camera shake and ball trail. */
export function createTennisEffects(scene: THREE.Scene) {
  // Live copy: `setReducedMotion` keeps it current when the player changes the preference.
  let reducedMotion = prefersReducedMotion();
  const flat = (color: number, opacity: number) =>
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.64, 36), flat(0xffffff, 0.85));
  ring.rotation.x = -Math.PI / 2;
  const target = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.52, 36), flat(0xfff27a, 0.9));
  target.rotation.x = -Math.PI / 2;
  const flash = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.55, 12), flat(0xfff6b0, 1));
  const trail = Array.from({ length: TRAIL }, (_, i) => {
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.17 * (1 - i / (TRAIL + 2)), 8, 6),
      flat(0xffffff, 0.7 * (1 - i / TRAIL)),
    );
    dot.visible = false;
    scene.add(dot);
    return dot;
  });
  ring.visible = target.visible = flash.visible = false;
  scene.add(ring, target, flash);

  const history: THREE.Vector3[] = [];
  let trailCount = TRAIL;
  let flashAge = FLASH_S;
  let shake = 0;
  let strength = 0;
  let hitstopS = 0;
  let zoomAge = ZOOM_S;
  /** Offset applied since the last restore; `render` places the camera again on every sub-step. */
  let shakeX = 0;
  let shakeY = 0;

  return {
    setReducedMotion(reduced: boolean): void {
      reducedMotion = reduced;
    },
    setQuality(tier: QualityTier): void {
      trailCount = tier === 0 ? TRAIL : tier === 1 ? Math.ceil(TRAIL / 2) : 0;
      history.length = Math.min(history.length, trailCount * 2);
      for (let i = trailCount; i < trail.length; i += 1) trail[i]!.visible = false;
    },
    get reducedMotion(): boolean {
      return reducedMotion;
    },
    /** Time the picture still holds on the latest heavy contact. */
    get hitstopS(): number {
      return hitstopS;
    },
    /** Field of view to take away from the camera right now. */
    get zoomDeg(): number {
      return reducedMotion ? 0 : ZOOM_DEG * Math.max(0, 1 - zoomAge / ZOOM_S);
    },
    impact(position: { x: number; y: number; z: number }, power01: number): void {
      flash.position.set(position.x, Math.max(0.3, position.y), position.z);
      flashAge = 0;
      shake = SHAKE_S;
      strength = 0.05 + 0.1 * power01;
      if (power01 >= HEAVY_POWER01) {
        hitstopS = HITSTOP_S;
        zoomAge = 0;
      }
    },
    /** `secondsToContact` undefined hides the ring; it closes onto the target as the ball arrives. */
    timing(x: number, z: number, secondsToContact: number | undefined, windowS: number): void {
      const show = secondsToContact !== undefined && secondsToContact < 1.6 && secondsToContact > -windowS;
      ring.visible = target.visible = show;
      if (!show) return;
      ring.position.set(x, 0.04, z);
      target.position.set(x, 0.035, z);
      ring.scale.setScalar(1 + Math.max(0, secondsToContact) * 2.4);
      ring.material.color.setHex(Math.abs(secondsToContact) <= windowS * 0.7 ? 0x5dff6a : 0xffffff);
    },
    /**
     * Call after the camera is placed, once per sub-step rather than once per rendered frame.
     * `render` places the camera again on every sub-step, so the previous offset is removed
     * before the next one is applied — otherwise a catch-up frame compounds the shake.
     */
    step(dt: number, ball: THREE.Vector3 | undefined, camera: THREE.Camera): void {
      if (ball && trailCount > 0) history.unshift(ball.clone());
      else history.length = 0;
      history.length = Math.min(history.length, trailCount * 2);
      for (let i = 0; i < trailCount; i += 1) {
        const dot = trail[i]!;
        const point = history[(i + 1) * 2 - 1];
        dot.visible = point !== undefined;
        if (point) dot.position.copy(point);
      }
      flashAge += dt;
      flash.visible = flashAge < FLASH_S;
      flash.scale.setScalar(1 + flashAge * 9);
      flash.material.opacity = Math.max(0, 1 - flashAge / FLASH_S);
      flash.quaternion.copy(camera.quaternion);
      shake = Math.max(0, shake - dt);
      hitstopS = Math.max(0, hitstopS - dt);
      zoomAge = Math.min(ZOOM_S, zoomAge + dt);
      // Remove the offset applied since the last restore before placing a fresh one: `render`
      // repositions the camera on every sub-step, so without this a catch-up frame compounded it.
      camera.position.x -= shakeX;
      camera.position.y -= shakeY;
      const amount = reducedMotion ? 0 : strength * (shake / SHAKE_S);
      shakeX = Math.sin(shake * 190) * amount;
      shakeY = Math.cos(shake * 150) * amount * 0.7;
      camera.position.x += shakeX;
      camera.position.y += shakeY;
    },
  };
}
