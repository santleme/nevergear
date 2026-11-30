/**
 * Where each arm is right now, for drawing the player's own boxer. Looser than any detector on
 * purpose: nothing is scored from it, so a rough reading every frame beats a certain one. Pure.
 */
import type { ContinuousControls, PoseSnapshot } from '@nevergear/spatial-core';
import { clamp } from './math';

type ArmPose = NonNullable<NonNullable<ContinuousControls['avatar']>['left']>;

const MIN_VISIBILITY = 0.5;
/** Elbow cosines read as a fully folded and a fully extended arm. */
const FOLDED_COSINE = -0.2;
const STRAIGHT_COSINE = 0.9;
/** Keep the body-relative ruler from shrinking because of one weak shoulder observation. */
const MIN_RULER_CONFIDENCE = 0.7;

const aspectOf = (snapshot: PoseSnapshot): number =>
  snapshot.frameHeight && snapshot.frameWidth ? snapshot.frameHeight / snapshot.frameWidth : 0.75;

function shoulderWidth(snapshot: PoseSnapshot): number {
  const [left, right] = [snapshot.landmarks[11], snapshot.landmarks[12]];
  return left && right ? Math.hypot(left.x - right.x, (left.y - right.y) * aspectOf(snapshot)) : 0;
}

function landmarkConfidence(point: NonNullable<PoseSnapshot['landmarks'][number]>): {
  value: number;
  measured: boolean;
} {
  const scores = [point.visibility, point.presence].filter((score): score is number => Number.isFinite(score));
  return scores.length ? { value: Math.min(...scores), measured: true } : { value: 1, measured: false };
}

/** `undefined` for an arm that cannot be seen: the boxer keeps its own stance there. */
export function readArmPose(
  snapshot: PoseSnapshot,
  hand: 'left' | 'right',
  ruler = shoulderWidth(snapshot),
): ArmPose | undefined {
  const [shoulderIndex, elbowIndex, wristIndex] = hand === 'right' ? [12, 14, 16] : [11, 13, 15];
  const [left, right, shoulder, elbow, wrist] = [11, 12, shoulderIndex!, elbowIndex!, wristIndex!].map(
    (index) => snapshot.landmarks[index],
  );
  const [a, b, c] = [shoulderIndex!, elbowIndex!, wristIndex!].map((index) => snapshot.worldLandmarks[index]);
  if (!left || !right || !shoulder || !elbow || !wrist || !a || !b || !c) return undefined;
  if ((wrist.visibility ?? 0) < MIN_VISIBILITY) return undefined;
  const aspect = aspectOf(snapshot);
  if (!(ruler > 0.03)) return undefined;
  const upper = [b.x - a.x, b.y - a.y, b.z - a.z] as const;
  const fore = [c.x - b.x, c.y - b.y, c.z - b.z] as const;
  const lengths = Math.hypot(...upper) * Math.hypot(...fore);
  if (!(lengths > 1e-8)) return undefined;
  const cosine = (upper[0] * fore[0] + upper[1] * fore[1] + upper[2] * fore[2]) / lengths;
  // Outward is away from the other shoulder, whichever way the image is mirrored.
  const other = hand === 'right' ? left : right;
  const outward = Math.sign(shoulder.x - other.x);
  const landmarkScores = [shoulder, elbow, wrist].map(landmarkConfidence);
  const confidence01 = landmarkScores.some(({ measured }) => measured)
    ? Math.min(...landmarkScores.map(({ value }) => value))
    : undefined;
  return {
    raise: clamp(((shoulder.y - wrist.y) * aspect) / ruler, -1.6, 1.2),
    side: clamp(((wrist.x - shoulder.x) * outward) / ruler, -1, 1.4),
    extend01: clamp((cosine - FOLDED_COSINE) / (STRAIGHT_COSINE - FOLDED_COSINE)),
    ...(confidence01 === undefined ? {} : { confidence01 }),
  };
}

/** Both arms, measured against the widest recent shoulders: a turned trunk looks narrow. */
export class ArmPoseReader {
  private width = 0;

  read(snapshot: PoseSnapshot): { left?: ArmPose; right?: ArmPose } {
    const shoulders = [snapshot.landmarks[11], snapshot.landmarks[12]];
    const reliableWidth = shoulders.every((point) => point && landmarkConfidence(point).value >= MIN_RULER_CONFIDENCE)
      ? shoulderWidth(snapshot)
      : 0;
    if (reliableWidth > 0) this.width = Math.max(reliableWidth, this.width * 0.99);
    return { left: readArmPose(snapshot, 'left', this.width), right: readArmPose(snapshot, 'right', this.width) };
  }

  reset(): void {
    this.width = 0;
  }
}
