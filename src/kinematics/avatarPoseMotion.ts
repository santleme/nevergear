import type { ContinuousControls } from '@nevergear/spatial-core';

type AvatarPose = NonNullable<ContinuousControls['avatar']>;
type ArmPose = NonNullable<AvatarPose['left']>;
type ArmHand = 'left' | 'right';
type ArmChannel = 'raise' | 'side';
type PoseChannel = 'lean' | 'drop01' | 'left.raise' | 'left.side' | 'right.raise' | 'right.side';

interface TimedPose {
  atMs: number;
  pose: AvatarPose;
  velocity?: ReadonlyMap<PoseChannel, number>;
  reversedChannels: ReadonlySet<PoseChannel>;
}

/** Provisional guard rails for visual prediction, exposed so replay reports record what they compare. */
export const AVATAR_POSE_MOTION_CONFIG = {
  minSampleIntervalMs: 24,
  maxSampleIntervalMs: 220,
  maxLeadMs: 55,
  maxNormalizedChannelSpeedPerSecond: 6,
  maxArmPositionSpeedSwPerSecond: 8,
} as const;

const LEAD_RAMP_MS = AVATAR_POSE_MOTION_CONFIG.maxLeadMs;

interface ChannelLimits {
  min: number;
  max: number;
  maxSpeedPerSecond: number;
}

const CHANNEL_LIMITS = {
  lean: { min: -1, max: 1, maxSpeedPerSecond: AVATAR_POSE_MOTION_CONFIG.maxNormalizedChannelSpeedPerSecond },
  drop01: { min: 0, max: 1, maxSpeedPerSecond: AVATAR_POSE_MOTION_CONFIG.maxNormalizedChannelSpeedPerSecond },
  raise: { min: -1.6, max: 1.2, maxSpeedPerSecond: AVATAR_POSE_MOTION_CONFIG.maxArmPositionSpeedSwPerSecond },
  side: { min: -1, max: 1.4, maxSpeedPerSecond: AVATAR_POSE_MOTION_CONFIG.maxArmPositionSpeedSwPerSecond },
} satisfies Record<string, ChannelLimits>;

type AvatarPoseReversalPolicy = 'suppress-one-sample' | 'predict-through-reversal';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function copyArm(arm: ArmPose | undefined): ArmPose | undefined {
  if (!arm || ![arm.raise, arm.side, arm.extend01].every(Number.isFinite)) return undefined;
  if (arm.confidence01 !== undefined && !Number.isFinite(arm.confidence01)) return undefined;
  return {
    raise: clamp(arm.raise, -1.6, 1.2),
    side: clamp(arm.side, -1, 1.4),
    extend01: clamp(arm.extend01, 0, 1),
    ...(arm.confidence01 === undefined ? {} : { confidence01: clamp(arm.confidence01, 0, 1) }),
  };
}

function copyPose(pose: AvatarPose): AvatarPose | undefined {
  if (!Number.isFinite(pose.lean) || !Number.isFinite(pose.drop01)) return undefined;
  const left = copyArm(pose.left);
  const right = copyArm(pose.right);
  return {
    lean: clamp(pose.lean, -1, 1),
    drop01: clamp(pose.drop01, 0, 1),
    ...(left ? { left } : {}),
    ...(right ? { right } : {}),
  };
}

function armChannelKey(hand: ArmHand, channel: ArmChannel): PoseChannel {
  return `${hand}.${channel}` as PoseChannel;
}

function leadMs(ageMs: number): number {
  return AVATAR_POSE_MOTION_CONFIG.maxLeadMs * (1 - Math.exp(-Math.max(0, ageMs) / LEAD_RAMP_MS));
}

function channelValues(pose: AvatarPose): Map<PoseChannel, number> {
  const values = new Map<PoseChannel, number>([
    ['lean', pose.lean],
    ['drop01', pose.drop01],
  ]);
  for (const hand of ['left', 'right'] as const) {
    const arm = pose[hand];
    if (!arm) continue;
    values.set(armChannelKey(hand, 'raise'), arm.raise);
    values.set(armChannelKey(hand, 'side'), arm.side);
  }
  return values;
}

function estimateVelocity(
  previous: AvatarPose,
  current: AvatarPose,
  intervalMs: number,
): Map<PoseChannel, number> | undefined {
  if (
    intervalMs < AVATAR_POSE_MOTION_CONFIG.minSampleIntervalMs ||
    intervalMs > AVATAR_POSE_MOTION_CONFIG.maxSampleIntervalMs
  )
    return undefined;
  const previousValues = channelValues(previous);
  const currentValues = channelValues(current);
  const seconds = intervalMs / 1000;
  return new Map(
    [...currentValues].flatMap(([channel, value]) => {
      const before = previousValues.get(channel);
      return before === undefined ? [] : [[channel, (value - before) / seconds] as const];
    }),
  );
}

function findReversals(
  previous: ReadonlyMap<PoseChannel, number> | undefined,
  current: ReadonlyMap<PoseChannel, number> | undefined,
): ReadonlySet<PoseChannel> {
  if (!previous || !current) return new Set();
  return new Set(
    [...current].flatMap(([channel, speed]) => {
      const priorSpeed = previous.get(channel);
      return priorSpeed !== undefined && priorSpeed * speed < 0 ? [channel] : [];
    }),
  );
}

function predictValue(
  previous: number,
  current: number,
  sampleIntervalMs: number,
  horizonMs: number,
  limits: ChannelLimits,
): number {
  if (
    sampleIntervalMs < AVATAR_POSE_MOTION_CONFIG.minSampleIntervalMs ||
    sampleIntervalMs > AVATAR_POSE_MOTION_CONFIG.maxSampleIntervalMs
  )
    return current;
  const measuredSpeed = (current - previous) / (sampleIntervalMs / 1000);
  const speed = clamp(measuredSpeed, -limits.maxSpeedPerSecond, limits.maxSpeedPerSecond);
  return clamp(current + speed * (horizonMs / 1000), limits.min, limits.max);
}

function armConfidence(arm: ArmPose): number {
  return arm.confidence01 ?? 1;
}

function predictArm(
  previous: ArmPose | undefined,
  current: ArmPose | undefined,
  hand: ArmHand,
  intervalMs: number,
  horizonMs: number,
  reversedChannels: ReadonlySet<PoseChannel>,
  reversalPolicy: AvatarPoseReversalPolicy,
): ArmPose | undefined {
  if (!current) return undefined;
  if (!previous) return copyArm(current);
  const confidenceScale = Math.min(armConfidence(previous), armConfidence(current));
  const predict = (channel: ArmChannel, limits: ChannelLimits) => {
    const key = armChannelKey(hand, channel);
    const reversalScale = reversalPolicy === 'suppress-one-sample' && reversedChannels.has(key) ? 0 : 1;
    return predictValue(
      previous[channel],
      current[channel],
      intervalMs,
      horizonMs * confidenceScale * reversalScale,
      limits,
    );
  };
  return {
    raise: predict('raise', CHANNEL_LIMITS.raise),
    side: predict('side', CHANNEL_LIMITS.side),
    // Elbow fold is nonlinear and noisier than wrist position; the boxer spring already smooths it.
    extend01: current.extend01,
    ...(current.confidence01 === undefined ? {} : { confidence01: current.confidence01 }),
  };
}

/** Samples the visual avatar between sparse camera results. The prediction never drives scoring. */
export class AvatarPoseMotion {
  private previous?: TimedPose;
  private latest?: TimedPose;
  private lastInputAtMs = Number.NEGATIVE_INFINITY;

  constructor(private readonly reversalPolicy: AvatarPoseReversalPolicy = 'suppress-one-sample') {}

  /** Returns false for invalid or out-of-order samples. An absent pose clears visible motion. */
  update(pose: AvatarPose | undefined, atMs: number): boolean {
    if (!Number.isFinite(atMs) || atMs <= this.lastInputAtMs) return false;
    this.lastInputAtMs = atMs;
    if (!pose) {
      this.previous = undefined;
      this.latest = undefined;
      return true;
    }

    const copied = copyPose(pose);
    if (!copied) {
      this.previous = undefined;
      this.latest = undefined;
      return false;
    }
    const intervalMs = this.latest ? atMs - this.latest.atMs : Number.POSITIVE_INFINITY;
    const velocity = this.latest ? estimateVelocity(this.latest.pose, copied, intervalMs) : undefined;
    const reversedChannels = findReversals(this.latest?.velocity, velocity);
    this.previous = intervalMs <= AVATAR_POSE_MOTION_CONFIG.maxSampleIntervalMs ? this.latest : undefined;
    this.latest = { atMs, pose: copied, velocity, reversedChannels };
    return true;
  }

  /** Predicts a bounded visual pose; after the lead caps, the latest measurement is held. */
  sample(nowMs: number): AvatarPose | undefined {
    const latest = this.latest;
    if (!latest || !Number.isFinite(nowMs)) return undefined;
    const previous = this.previous;
    const currentCopy = copyPose(latest.pose);
    if (!currentCopy || !previous || nowMs <= latest.atMs) return currentCopy;

    const intervalMs = latest.atMs - previous.atMs;
    const horizonMs = leadMs(nowMs - latest.atMs);
    const predictBody = (channel: 'lean' | 'drop01', limits: ChannelLimits) => {
      const reversalScale =
        this.reversalPolicy === 'suppress-one-sample' && latest.reversedChannels.has(channel) ? 0 : 1;
      return predictValue(previous.pose[channel], latest.pose[channel], intervalMs, horizonMs * reversalScale, limits);
    };
    const left = predictArm(
      previous.pose.left,
      latest.pose.left,
      'left',
      intervalMs,
      horizonMs,
      latest.reversedChannels,
      this.reversalPolicy,
    );
    const right = predictArm(
      previous.pose.right,
      latest.pose.right,
      'right',
      intervalMs,
      horizonMs,
      latest.reversedChannels,
      this.reversalPolicy,
    );
    return {
      lean: predictBody('lean', CHANNEL_LIMITS.lean),
      drop01: predictBody('drop01', CHANNEL_LIMITS.drop01),
      ...(left ? { left } : {}),
      ...(right ? { right } : {}),
    };
  }

  reset(): void {
    this.previous = undefined;
    this.latest = undefined;
    this.lastInputAtMs = Number.NEGATIVE_INFINITY;
  }
}
