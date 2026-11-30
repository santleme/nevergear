import { describe, expect, it } from 'vitest';
import type { PoseSnapshot } from '../src/cv/protocol';
import { ArmPoseReader, readArmPose } from '../src/kinematics/avatarPose';

type P = [number, number, number];
/** Right arm only: shoulder, elbow, wrist; the left shoulder sits to the image's other side. */
function pose(elbow: P, wrist: P, visibility = 1): PoseSnapshot {
  const points = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
  const put = (index: number, [x, y, z]: P) => {
    points[index] = { x, y, z, visibility };
  };
  put(11, [0.6, 0.4, 0]);
  put(12, [0.4, 0.4, 0]);
  put(14, elbow);
  put(16, wrist);
  points[11]!.visibility = points[12]!.visibility = 1;
  return {
    timestampMs: 0,
    landmarks: points,
    worldLandmarks: points,
    trackingState: 'tracked',
    bodyConfidence: 1,
    frameWidth: 640,
    frameHeight: 640,
  };
}

describe('readArmPose', () => {
  it('reads a hanging straight arm as low and extended', () => {
    const arm = readArmPose(pose([0.4, 0.55, 0], [0.4, 0.7, 0]), 'right')!;
    expect(arm.raise).toBeLessThan(-1);
    expect(arm.extend01).toBe(1);
  });

  it('reads a fist by the chin as raised and folded', () => {
    const arm = readArmPose(pose([0.4, 0.55, 0], [0.42, 0.38, 0]), 'right')!;
    expect(arm.raise).toBeGreaterThan(0);
    expect(arm.extend01).toBeLessThan(0.1);
  });

  it('reads a fist away from the body as positive side', () => {
    expect(readArmPose(pose([0.3, 0.4, 0], [0.2, 0.4, 0]), 'right')!.side).toBeCloseTo(1);
  });

  it('has no opinion about a hidden wrist', () => {
    expect(readArmPose(pose([0.4, 0.55, 0], [0.4, 0.7, 0], 0.2), 'right')).toBeUndefined();
  });

  it('carries the weakest measured arm landmark confidence to the visual pose', () => {
    const original = pose([0.4, 0.55, 0], [0.4, 0.7, 0]);
    const snapshot = {
      ...original,
      landmarks: original.landmarks.map((point, index) =>
        index === 14 ? { ...point, visibility: 0.8, presence: 0.42 } : point,
      ),
    };

    expect(readArmPose(snapshot, 'right')?.confidence01).toBe(0.42);
  });
});

describe('ArmPoseReader', () => {
  it('keeps measuring in the same widths while the trunk turns side-on', () => {
    const reader = new ArmPoseReader();
    const facing = pose([0.3, 0.4, 0], [0.2, 0.4, 0]);
    const before = reader.read(facing).right!.side;
    const turned = {
      ...facing,
      timestampMs: 100,
      landmarks: facing.landmarks.map((point, index) => (index === 11 ? { ...point, x: 0.42 } : point)),
    };
    expect(reader.read(turned).right!.side).toBeCloseTo(before, 1);
  });

  it('does not shrink its shoulder ruler on a low-confidence shoulder sample', () => {
    const reader = new ArmPoseReader();
    const facing = pose([0.3, 0.4, 0], [0.2, 0.4, 0]);
    const before = reader.read(facing).right!.side;
    const weakShoulders = {
      ...facing,
      timestampMs: 100,
      landmarks: facing.landmarks.map((point, index) => {
        if (index === 11) return { ...point, x: 0.55, visibility: 0.2, presence: 0.2 };
        if (index === 12) return { ...point, x: 0.45, visibility: 0.2, presence: 0.2 };
        if (index === 16) return { ...point, x: 0.25 };
        return point;
      }),
    };
    expect(reader.read(weakShoulders).right!.side).toBe(before);
  });
});
