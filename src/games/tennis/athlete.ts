import * as THREE from 'three';
import type { Hand } from '../../cv/protocol';

/** Frame-rate independent approach of `current` to `target`. */
export function expDamp(current: number, target: number, lambda: number, dtS: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dtS));
}

const SPEED_RATE = 12;
const SETTLE_RATE = 14;
const handSide = (hand: Hand): -1 | 1 => (hand === 'left' ? -1 : 1);
const oppositeHand = (hand: Hand): Hand => (hand === 'left' ? 'right' : 'left');

/** A Nevergear-style player: big head, tapered shirt, short legs and floating hands. */
export function createAthlete(shirt: number, facing: number) {
  const root = new THREE.Group();
  root.rotation.y = facing;
  const material = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.65 });
  const fabric = material(shirt);
  // Palette shared with the athletics runner.
  const skin = material(0xf2c29a);
  const hair = material(0x4a2f22);
  const band = material(0x2f9be8);
  const trousers = material(0xe9edf0);
  const shoe = material(0xfbfbf4);
  const dark = material(0x222831);
  const add = (
    parent: THREE.Object3D,
    geometry: THREE.BufferGeometry,
    paint: THREE.Material,
    x: number,
    y: number,
    z = 0,
  ) => {
    const mesh = new THREE.Mesh(geometry, paint);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  const group = (parent: THREE.Object3D, x: number, y: number, z = 0) => {
    const node = new THREE.Group();
    node.position.set(x, y, z);
    parent.add(node);
    return node;
  };

  const shadow = add(
    root,
    new THREE.CircleGeometry(0.46, 20),
    new THREE.MeshBasicMaterial({ color: 0x10301c, transparent: true, opacity: 0.35, depthWrite: false }),
    0,
    0.022,
  );
  shadow.rotation.x = -Math.PI / 2;

  const torso = group(root, 0, 0.6);
  const profile = [
    [0, -0.04],
    [0.2, 0],
    [0.24, 0.2],
    [0.29, 0.46],
    [0.24, 0.62],
    [0.1, 0.7],
    [0, 0.72],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  add(torso, new THREE.LatheGeometry(profile, 20), fabric, 0, 0);
  add(torso, new THREE.SphereGeometry(0.43, 24, 18), skin, 0, 1.1);
  // Hair wraps the back of the head, which is what the player's camera sees.
  add(
    torso,
    new THREE.SphereGeometry(0.445, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.55),
    hair,
    0,
    1.12,
    0.03,
  ).rotation.x = 0.35;
  add(torso, new THREE.CylinderGeometry(0.437, 0.437, 0.08, 24, 1, true), band, 0, 1.24);
  for (const x of [-0.15, 0.15]) add(torso, new THREE.SphereGeometry(0.04, 8, 6), dark, x, 1.12, -0.41);

  const legs = [-1, 1].map((side) => {
    const leg = group(root, side * 0.13, 0.6);
    add(leg, new THREE.CapsuleGeometry(0.095, 0.26, 4, 10), trousers, 0, -0.22);
    add(leg, new THREE.CapsuleGeometry(0.1, 0.14, 4, 10), shoe, 0, -0.5, -0.07).rotation.x = Math.PI / 2;
    return leg;
  });

  const hand = (side: -1 | 1) => {
    const node = group(torso, side * 0.46, 0.2, -0.06);
    add(node, new THREE.SphereGeometry(0.105, 12, 10), skin, 0, 0);
    const grip = group(node, 0, 0, 0);
    grip.rotation.z = -1.1;
    return { node, grip };
  };
  const left = hand(-1);
  const right = hand(1);
  const hands: Record<Hand, THREE.Group> = { left: left.node, right: right.node };
  const grips: Record<Hand, THREE.Group> = { left: left.grip, right: right.grip };
  grips.left.visible = false;

  // The streak the racket head leaves behind during a stroke.
  const swoosh = add(
    root,
    new THREE.RingGeometry(0.75, 1.25, 32, 1, 0, Math.PI * 1.1),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    0,
    0.95,
  );
  swoosh.rotation.x = -Math.PI / 2;
  swoosh.visible = false;
  const swooshPaint = swoosh.material as THREE.MeshBasicMaterial;
  // Warm for the forehand side, cool for the backhand, so the two never look alike.
  const tint = (side: number) => swooshPaint.color.setHex(side > 0 ? 0xffd34d : 0x59d7ff);

  let smoothedSpeed = 0;
  let clockS = 0;
  const handTarget = new THREE.Vector3();

  return {
    root,
    /** Right-hand alias retained for existing callers that attach a single racket. */
    grip: grips.right,
    /** Separate racket mounts let the player switch hands without drawing a racket on both arms. */
    grips,
    /**
     * `direction` is the side of the body the stroke starts from (1 right, -1 left); `ready` draws the
     * racket back to a side before the ball arrives; `serve` is the toss and the overhead strike.
     */
    animate(
      stride: number,
      speed: number,
      swing: number,
      direction: number,
      ready: -1 | 0 | 1 = 0,
      serve?: 'hold' | 'toss' | 'strike',
      lift: -1 | 0 | 1 = 0,
      dtS = 1 / 60,
      power01 = 0.6,
      handedness: Hand = 'right',
    ) {
      const racketHand = hands[handedness];
      const freeHand = hands[oppositeHand(handedness)];
      const grip = grips[handedness];
      const racketSide = handSide(handedness);
      const freeSide = handSide(oppositeHand(handedness));
      grips.left.visible = handedness === 'left';
      grips.right.visible = handedness === 'right';
      clockS += dtS;
      // Legs and lean wind up and down instead of switching with the position.
      smoothedSpeed = expDamp(smoothedSpeed, speed, SPEED_RATE, dtS);
      const pace = Math.abs(smoothedSpeed);
      const step = Math.sin(stride * 9) * Math.min(1, pace / 3);
      const swinging = swing < 1;
      const overhead = serve === 'strike' && swinging;
      // Fast through the ball, slower on the follow-through.
      const eased = 1 - (1 - swing) ** 2;
      // Angle around the body, 0 straight ahead: starts behind on the stroke side and wraps across.
      const angle = (2.3 - 4.2 * eased) * direction;
      // Breathing and a light bounce while waiting, fading out as the run takes over.
      const idle = swinging || serve ? 0 : Math.sin(clockS * 4.2) * 0.018 * Math.max(0, 1 - pace);
      torso.position.y = 0.6 + Math.abs(step) * 0.07 + idle;
      const bank = -smoothedSpeed * 0.04;
      const lean = -Math.min(0.12, pace * 0.025);
      legs[0]!.rotation.x = step * 0.7;
      legs[1]!.rotation.x = -step * 0.7;
      freeHand.position.set(freeSide * 0.46, 0.2 + step * 0.08, -0.06 - step * 0.12);
      if (overhead) {
        // Overhead: from behind the head, up and down in front.
        const reach = -1.4 + 3.2 * eased;
        torso.rotation.set(-0.25 * Math.sin(Math.PI * swing), 0, 0);
        racketHand.position.set(racketSide * 0.3, 0.75 + Math.cos(reach) * 0.55, -Math.sin(reach) * 0.55);
        racketHand.rotation.set(-reach, 0, 0);
        grip.rotation.set(0, 0, 0);
        swoosh.position.set(racketSide * 0.3, 1.35, 0);
        swoosh.rotation.set(0, Math.PI / 2, -reach);
      } else if (swinging) {
        torso.rotation.set(0, -angle * 0.4, bank);
        // A high stroke climbs from the knee to over the head; a low one stays down; between, a gentle rise.
        const [from, to] = lift > 0 ? [-0.15, 1.45] : lift < 0 ? [0.25, -0.25] : [0.22, 0.52];
        racketHand.position.set(Math.sin(angle) * 0.62, from + (to - from) * eased, -Math.cos(angle) * 0.62);
        // The streak sits at the height of the stroke and tilts with it.
        swoosh.position.set(0, 0.6 + from + (to - from) * eased, 0);
        swoosh.rotation.set(
          -Math.PI / 2 + (lift > 0 ? 0.5 : 0),
          0,
          Math.PI / 2 - angle - (direction > 0 ? 0 : Math.PI * 1.1),
        );
        // Lay the racket out radially, pointing away from the body.
        racketHand.rotation.set(0, -angle, 0);
        grip.rotation.set(-Math.PI / 2, 0, 0);
      } else {
        // Out of a stroke the arm and trunk glide to their place instead of snapping there.
        // Ready: racket drawn back on the side the ball is coming to, forehand open, backhand across,
        // its head tipped up so the face shows from behind.
        const back = 1.35 * ready;
        if (ready !== 0) handTarget.set(Math.sin(back) * 0.72, 0.4, -Math.cos(back) * 0.72);
        else handTarget.set(racketSide * 0.46, 0.2, -0.06);
        const settle = (current: number, target: number) => expDamp(current, target, SETTLE_RATE, dtS);
        torso.rotation.set(lean, settle(torso.rotation.y, -ready * 0.55), bank);
        racketHand.position.lerp(handTarget, 1 - Math.exp(-SETTLE_RATE * dtS));
        racketHand.rotation.set(
          settle(racketHand.rotation.x, 0),
          settle(racketHand.rotation.y, -back),
          settle(racketHand.rotation.z, 0),
        );
        grip.rotation.set(
          settle(grip.rotation.x, ready !== 0 ? -Math.PI / 4 : 0),
          settle(grip.rotation.y, 0),
          settle(grip.rotation.z, ready !== 0 ? 0 : -1.1),
        );
      }
      // Ball held out to the side; the arm follows it up while the racket is cocked behind the head.
      if (serve === 'hold') freeHand.position.set(freeSide * 0.85, 0.42, -0.2);
      if (serve === 'toss') {
        freeHand.position.set(freeSide * 0.62, 1.45, -0.2);
        torso.rotation.set(racketSide * 0.18, -racketSide * 0.35, racketSide * 0.12);
        racketHand.position.set(racketSide * 0.7, 0.95, 0.15);
        racketHand.rotation.set(0, 0, 0);
        grip.rotation.set(racketSide * 0.25, 0, -racketSide * 0.5);
      }
      swoosh.visible = swinging;
      swoosh.scale.setScalar(0.8 + 0.35 * power01);
      tint(direction);
      swooshPaint.opacity = (0.4 + 0.5 * power01) * Math.sin(Math.PI * swing);
    },
  };
}

/** Oversized oval head with strings, so the stroke reads from across the court. */
export function createRacket(frame: number): THREE.Group {
  const group = new THREE.Group();
  const handle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.045, 0.36, 8),
    new THREE.MeshStandardMaterial({ color: 0x24282e }),
  );
  handle.position.y = 0.12;
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(0.25, 0.028, 8, 28),
    new THREE.MeshStandardMaterial({ color: frame, roughness: 0.35 }),
  );
  rim.position.y = 0.6;
  rim.scale.y = 1.25;
  const strings: number[] = [];
  for (let i = -3; i <= 3; i += 1) {
    const offset = i * 0.065;
    const reach = Math.sqrt(0.25 ** 2 - offset ** 2);
    strings.push(offset, 0.6 - reach * 1.25, 0, offset, 0.6 + reach * 1.25, 0);
    strings.push(-reach, 0.6 + offset * 1.25, 0, reach, 0.6 + offset * 1.25, 0);
  }
  const mesh = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(strings, 3)),
    new THREE.LineBasicMaterial({ color: 0xf4f6f0 }),
  );
  group.add(handle, rim, mesh);
  return group;
}
