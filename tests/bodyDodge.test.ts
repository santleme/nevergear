import type { PoseSnapshot } from '@nevergear/spatial-core';
import { describe, expect, it } from 'vitest';
import { BODY_DODGE, BodyDodgeDetector } from '../src/kinematics/bodyDodge';

const WIDTH = 0.2;
let clock = 0;

/** A body at `x`, its shoulders `lean` and its head `drop` shoulder widths off the rest pose. */
function body({ x = 0.5, lean = 0, drop = 0, scale = 1 } = {}): PoseSnapshot {
  clock += 90;
  const width = WIDTH * scale;
  const point = (px: number, y: number) => ({ x: px, y, z: 0, visibility: 1 });
  const landmarks = Array.from({ length: 33 }, () => point(0, 0));
  const top = x + lean * width;
  landmarks[0] = point(top, 0.3 + drop * width);
  landmarks[11] = point(top + width / 2, 0.45 + drop * width);
  landmarks[12] = point(top - width / 2, 0.45 + drop * width);
  landmarks[23] = point(x + width / 3, 0.75);
  landmarks[24] = point(x - width / 3, 0.75);
  return { timestampMs: clock, landmarks, worldLandmarks: [] } as unknown as PoseSnapshot;
}

function hold(detector: BodyDodgeDetector, pose: Parameters<typeof body>[0], seconds = 0.4, punching = false) {
  let out = detector.update(body(pose), punching);
  for (let i = 1; i < (seconds * 1000) / 90; i += 1) out = detector.update(body(pose), punching);
  return out;
}

function rested() {
  const detector = new BodyDodgeDetector();
  hold(detector, {}, 1.5);
  return detector;
}

describe('BodyDodgeDetector', () => {
  it('reads a lean to each side and a duck', () => {
    const detector = rested();
    expect(hold(detector, { lean: 0.6 })).toEqual({ zone: -1, duck: false });
    expect(hold(detector, {})).toEqual({ zone: 0, duck: false });
    expect(hold(detector, { lean: -0.6 })).toEqual({ zone: 1, duck: false });
    hold(detector, {});
    expect(hold(detector, { drop: 0.9 })).toEqual({ zone: 0, duck: true });
  });

  it('reads a half-shoulder-width duck on a 4:3 camera', () => {
    const detector = new BodyDodgeDetector();
    // Landmarks are normalized per axis, so a vertical distance in shoulder widths is stretched by width / height.
    const camera = (drop = 0) => {
      const snapshot = body({ drop: (drop * 640) / 480 });
      return { ...snapshot, frameWidth: 640, frameHeight: 480 };
    };
    for (let i = 0; i < 16; i += 1) detector.update(camera());
    detector.update(camera(0.5));
    expect(detector.update(camera(0.5))).toMatchObject({ duck: true });
    expect(detector.update(camera(0.25))).toMatchObject({ duck: true });
    expect(detector.update(camera(0.2))).toMatchObject({ duck: false });
  });

  it('is not fooled by stepping aside or away', () => {
    const detector = rested();
    for (let i = 0; i <= 20; i += 1)
      expect(detector.update(body({ x: 0.5 + i * 0.01 }))).toEqual({ zone: 0, duck: false });
    expect(hold(detector, { x: 0.7, scale: 0.8 }, 4)).toEqual({ zone: 0, duck: false });
  });

  it('takes a pose held longer than any dodge as the new rest', () => {
    const detector = rested();
    expect(hold(detector, { lean: 0.6 })).toMatchObject({ zone: -1 });
    expect(hold(detector, { lean: 0.6 }, BODY_DODGE.maxHoldMs / 1000 + 0.5)).toEqual({ zone: 0, duck: false });
  });

  it('measures whoever comes back from scratch', () => {
    const detector = rested();
    clock += BODY_DODGE.forgetMs + 500;
    expect(detector.update(body({ lean: 0.6 }))).toBeUndefined();
    expect(hold(detector, { lean: 0.6 }, 1.5)).toEqual({ zone: 0, duck: false });
  });

  it('starts no dodge while a punch twists the shoulders, and needs more than one frame', () => {
    const detector = rested();
    expect(hold(detector, { lean: 0.6 }, 0.4, true)).toMatchObject({ zone: 0 });
    hold(detector, {});
    expect(detector.update(body({ lean: 0.6 }))).toMatchObject({ zone: 0 });
  });

  it('requires consecutive frames on the same side rather than accumulating across sign flips', () => {
    const detector = rested();
    expect(detector.update(body({ lean: 0.6 }))).toEqual({ zone: 0, duck: false });
    expect(detector.update(body({ lean: -0.6 }))).toEqual({ zone: 0, duck: false });
    expect(detector.update(body({ lean: -0.6 }))).toEqual({ zone: 1, duck: false });
  });

  it('scales vertical shoulder tilt and head drop by frame aspect ratio', () => {
    const detector = new BodyDodgeDetector();
    const widescreen = (opts: Parameters<typeof body>[0] = {}, tiltDeg = 0) => {
      const snap = body(opts);
      const frameWidth = 1280;
      const frameHeight = 720;
      const aspect = frameHeight / frameWidth;
      const cx = (snap.landmarks[11]!.x + snap.landmarks[12]!.x) / 2;
      const cy = (snap.landmarks[11]!.y + snap.landmarks[12]!.y) / 2;
      const rad = (tiltDeg * Math.PI) / 180;
      const landmarks = snap.landmarks.map((pt, index) => {
        if (index === 0) return { ...pt, y: 0.3 + ((opts.drop ?? 0) * WIDTH) / aspect };
        if (index === 11 || index === 12) {
          const dx = pt.x - cx;
          return {
            ...pt,
            x: cx + dx * Math.cos(rad),
            y: cy + (dx * Math.sin(rad)) / aspect,
          };
        }
        return pt;
      });
      return { ...snap, frameWidth, frameHeight, landmarks } as PoseSnapshot;
    };

    for (let i = 0; i < 16; i += 1) detector.update(widescreen());
    // A pure 30 deg tilt in 16:9 image space keeps shoulder width constant and does not duck.
    expect(detector.update(widescreen({}, 30))).toEqual({ zone: 0, duck: false });
    // True vertical drop of 0.9 shoulder widths triggers duck on 16:9.
    expect(detector.update(widescreen({ drop: 0.9 }))).toEqual({ zone: 0, duck: false });
    expect(detector.update(widescreen({ drop: 0.9 }))).toEqual({ zone: 0, duck: true });
  });
});
