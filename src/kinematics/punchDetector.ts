import type {
  CalibrationProfile,
  Hand,
  Point3,
  PoseSnapshot,
  PunchMeasurement,
  PunchTrajectorySample,
} from '@nevergear/spatial-core';
import { OneEuroFilter } from '@nevergear/spatial-core';
import { BODY_JOINTS } from './bodyFeatures';
import { bodyLocalPoint, bodyBasis, type BodyBasis } from './bodyFrame';
import { clamp, isFinitePoint, landmarkConfidence } from './math';

interface PunchSignal {
  power01: number;
  confidence: number;
  peakTimestampMs: number;
  /** Frame where the onset conditions were met. */
  onsetTimestampMs: number;
  measurement: PunchMeasurement;
}

export interface PunchDiagnostics {
  readonly onsets: number;
  /** Ready-state frames where three-axis wrist speed crossed its bar but elbow opening did not. */
  readonly onsetSpeedOnly: number;
  /** Ready-state frames where elbow opening crossed its bar but wrist speed did not. */
  readonly onsetElbowOnly: number;
  /** Ready-state frames where both onset cues crossed on the same sample. */
  readonly onsetBothCues: number;
  /** Onsets whose speed and elbow cues arrived on different samples inside the timing window. */
  readonly onsetTemporalMatches: number;
  /** Both onset cues were present, but torso motion suppressed the onset. */
  readonly onsetSuppressed: number;
  /** Both onset cues were present, but the detector was still in its refractory period. */
  readonly onsetRefractory: number;
  readonly confirmed: number;
  readonly timedOut: number;
  readonly missingExtension: number;
  readonly missingTravel: number;
  readonly sampleGaps: number;
  readonly invalidSamples: number;
  /** Effective resets that discarded the detector's sampled history. */
  readonly resets: number;
  /** Resets that discarded a punch which had already entered confirmation. */
  readonly resetsWithPendingPunch: number;
  /** Last per-axis body-relative wrist velocity evaluated while the detector was ready. */
  readonly lastOnsetSignal?: {
    readonly atMs: number;
    readonly lateralSpeed: number;
    readonly verticalSpeed: number;
    readonly forwardSpeed: number;
    readonly elbowOpeningRate: number;
  };
}

/**
 * Same contract as SwingOutput: `onset` is the unconfirmed real-time notice, for animation only;
 * `confirmed` is emitted after a straight, lateral, or rising trajectory passes its shape gate.
 */
export type PunchOutput =
  /** `elbowOpeningRate` is how hard the arm is extending, to tell it from the other arm's echo. */
  | { kind: 'onset'; timestampMs: number; elbowOpeningRate: number }
  | { kind: 'rejected'; reason: 'reach' | 'extension'; onsetTimestampMs: number; measurement: PunchMeasurement }
  | ({ kind: 'confirmed' } & PunchSignal);

/**
 * Punch thresholds. Speed and distance are in shoulder widths (per second and per trajectory);
 * elbow values are the articulation cosine, +1 meaning a straight arm. The forward extension
 * floor has offline UTD-MHAD coverage; the lateral and vertical gates are new and need validation
 * against labeled hooks, uppercuts, and non-punch arm movements from multiple people.
 */
export const PUNCH_THRESHOLDS = {
  /** 3D wrist speed and elbow opening rate that must both cross to start a punch. */
  onsetWristSpeed: 1.5,
  onsetElbowCosineRatePerSec: 0.25,
  /** Pair speed and extension cues across sparse camera samples without lowering either bar. */
  onsetCueWindowMs: 250,
  /** Peak 3D wrist speed that reads as power 1. */
  fullPowerWristSpeed: 6,
  /** Straight-punch extension and travel thresholds. Travel sits below a 0.35-width short jab: at 15 fps
   * the first moving sample is slower than the onset speed and falls outside the measure.
   * The cosine bar is what an extended arm MEASURES at production conditions, not what it
   * geometrically is: punching toward the camera is the worst case of monocular reconstruction
   * (the arm foreshortens along the optical axis and depth noise collapses the angle), so real
   * full extensions peak at 0.2-0.4 in the raw signal of the 11 fps reference recording. The
   * threshold sweep against the floors — user recording, UTD positives, UTD negatives — showed
   * identical false-positive counts at 0.65, 0.2 and none at all, with recall doubling at 0.2:
   * the speed onset, the travel bar and the retraction close are what guard precision. */
  confirmElbowCosine: 0.2,
  /** Minimum one-direction shoulder-width reach for lateral hooks and rising uppercuts. Players found
   * punching strict: this, the forward floor, the onset elbow rate and the re-arm were loosened
   * together. On five scripted recordings punches confirmed in punch windows rose from 134 to about
   * 200, and those outside them from 26 to about 36. */
  confirmLateralReach: 0.2,
  confirmVerticalRise: 0.2,
  /** An uppercut never ends this straight; a raised or reaching arm does. */
  uppercutMaxElbowCosine: 0.9,
  /** How far back a hesitating straight punch may have started, and how straight it must end. */
  hesitationLookbackMs: 900,
  hesitationElbowCosine: 0.97,
  /** A straight punch shorter than this must also move more forward than sideways. */
  shortStraightTravel: 0.2,
  /** An uppercut ends around the chin, in shoulder widths above its shoulder; a fist passing well
   * above that is an arm being raised. Across five sessions this removed 4 of 27 ghosts and lost no window. */
  uppercutMaxHeight: 0.75,
  /** Hooks keep the elbow bent; an almost straight arm is adjudicated as a straight punch. */
  hookMaxElbowCosine: 0.72,
  confirmForwardTravel: 0.15,
  maxDurationMs: 350,
  /** The punch ends once speed falls to this share of its peak, or the wrist returns toward origin this fast. */
  deceleratedPeakRatio: 0.65,
  stoppedPeakRatio: 0.15,
  retractingRadialSpeed: -0.5,
  /** Re-arm by retraction: elbow bent past this for the dwell. */
  retractedElbowCosine: 0.4,
  retractedDwellMs: 80,
  /** Re-arm by rest, for players who barely retract: wrist speed below this for the dwell. */
  restWristSpeed: 1.0,
  restDwellMs: 250,
  refractoryMs: 150,
  /** A longer gap between samples restarts the detector. */
  maxSampleGapMs: 350,
  /** The onset fires once the wrist is already fast, so the first part of the course happened
   * before it. The measurement walks back this far looking for where motion started. */
  originWalkBackMs: 300,
  /** Noise tolerance while walking the motion series backwards. */
  originWalkBackEpsilon: 0.02,
  /** The walk-back never crosses a sample this extended: punches start chambered, elbow bent. */
  walkBackMaxElbowCosine: 0.5,
  /** Maximal extension physically coincides with the start of the retraction, and the filtered
   * signals lag it by a frame or two: an unconfirmed punch is granted this long past the first
   * retracting sample before its window is evaluated. Confirmed punches still close at once. */
  retractionGraceMs: 120,
} as const;
// Much lighter than SwingDetector's smoothing: a jab spans only 2-5 samples, and a 1 Hz cutoff
// would lag it below both confirmation thresholds.
const FILTER_OPTIONS = { minCutoff: 4, beta: 1, derivativeCutoff: 1 };

interface PendingPunch {
  /** Least forward wrist position in the hesitation look-back, as of the onset. */
  slowFrom: number;
  startedAt: number;
  /** Body basis frozen at onset: shape features are measured in it, immune to torso rotation. */
  frozenBasis?: BodyBasis;
  /** The onset sample's index inside `samples` — the walked-back origin samples come before it. */
  onsetIndex: number;
  /** First sample retracting fast; set once, never cleared — a second extension is another punch. */
  retractingSinceMs?: number;
  peak: { speed: number; confidence: number; timestampMs: number; sample: PunchTrajectorySample };
  /** Extension and travel were both met on one sample inside the window. */
  reached: boolean;
  sawExtension: boolean;
  sawTravel: boolean;
  samples: PunchTrajectorySample[];
}

interface TrajectoryMetrics {
  origin: PunchTrajectorySample;
  contact: PunchTrajectorySample;
  motionPeak: PunchTrajectorySample;
  forwardTravel: number;
  lateralReach: number;
  lateralExcursion: number;
  verticalRise: number;
  downwardTravel: number;
  pathLength: number;
  netDisplacement: number;
  maxElbowCosine: number;
}

function trajectoryMetrics(samples: readonly PunchTrajectorySample[]): TrajectoryMetrics {
  const origin = samples[0]!;
  // Judge the arm relative to its shoulder in the current body frame. A frozen camera-frame
  // projection turns a slip or torso twist into apparent wrist travel.
  const point = (sample: PunchTrajectorySample) => sample;
  const originPoint = point(origin);
  let contact = origin;
  let motionPeak = origin;
  let maxDistance = 0;
  for (const sample of samples) {
    const current = point(sample);
    const forwardDistance = current.forward - originPoint.forward;
    const radialDistance = Math.hypot(
      current.lateral - originPoint.lateral,
      current.vertical - originPoint.vertical,
      forwardDistance,
    );
    if (current.forward > point(contact).forward) contact = sample;
    if (radialDistance > maxDistance) {
      maxDistance = radialDistance;
      motionPeak = sample;
    }
  }

  const course = samples.slice(0, samples.indexOf(motionPeak) + 1);
  let pathLength = 0;
  let minLateral = originPoint.lateral;
  let maxLateral = originPoint.lateral;
  let maxVertical = originPoint.vertical;
  let minVertical = originPoint.vertical;
  let lateralReach = 0;
  let maxElbowCosine = -1;
  for (let index = 0; index < course.length; index += 1) {
    const sample = course[index]!;
    const current = point(sample);
    const lateralDelta = current.lateral - originPoint.lateral;
    minLateral = Math.min(minLateral, current.lateral);
    maxLateral = Math.max(maxLateral, current.lateral);
    maxVertical = Math.max(maxVertical, current.vertical);
    minVertical = Math.min(minVertical, current.vertical);
    lateralReach = Math.max(lateralReach, Math.abs(lateralDelta));
    maxElbowCosine = Math.max(maxElbowCosine, sample.rawElbowCosine ?? sample.elbowCosine);
    if (index > 0) {
      const previous = point(course[index - 1]!);
      pathLength += Math.hypot(
        current.lateral - previous.lateral,
        current.vertical - previous.vertical,
        current.forward - previous.forward,
      );
    }
  }
  const contactPoint = point(contact);
  const motionPoint = point(motionPeak);
  return {
    origin,
    contact,
    motionPeak,
    forwardTravel: contactPoint.forward - originPoint.forward,
    lateralReach,
    lateralExcursion: maxLateral - minLateral,
    verticalRise: maxVertical - originPoint.vertical,
    downwardTravel: originPoint.vertical - minVertical,
    pathLength,
    netDisplacement: Math.hypot(
      motionPoint.lateral - originPoint.lateral,
      motionPoint.vertical - originPoint.vertical,
      motionPoint.forward - originPoint.forward,
    ),
    maxElbowCosine,
  };
}

function radialSpeed(samples: readonly PunchTrajectorySample[], dt: number): number {
  if (samples.length < 2) return 0;
  const point = (sample: PunchTrajectorySample) => sample;
  const origin = point(samples[0]!);
  const previous = point(samples.at(-2)!);
  const current = point(samples.at(-1)!);
  const offset = {
    lateral: current.lateral - origin.lateral,
    vertical: current.vertical - origin.vertical,
    forward: current.forward - origin.forward,
  };
  const velocity = {
    lateral: (current.lateral - previous.lateral) / dt,
    vertical: (current.vertical - previous.vertical) / dt,
    forward: (current.forward - previous.forward) / dt,
  };
  const radius = Math.hypot(offset.lateral, offset.vertical, offset.forward);
  if (radius < 0.01) return Math.hypot(velocity.lateral, velocity.vertical, velocity.forward);
  return (
    (offset.lateral * velocity.lateral + offset.vertical * velocity.vertical + offset.forward * velocity.forward) /
    radius
  );
}

/**
 * `closing` says the trajectory is complete. Hooks and uppercuts are only judged then: any arm
 * opening passes through a bent elbow on the way, and one that ends straight was neither.
 */
function confirmsTrajectory(metrics: TrajectoryMetrics, minForwardTravel: number, closing: boolean): boolean {
  const extended = metrics.maxElbowCosine >= PUNCH_THRESHOLDS.confirmElbowCosine;
  const straight =
    metrics.forwardTravel >= minForwardTravel &&
    extended &&
    // A short one is judged only once complete: an arm about to sweep wide also starts forward.
    (metrics.forwardTravel >= PUNCH_THRESHOLDS.shortStraightTravel ||
      (closing && metrics.forwardTravel >= metrics.lateralReach));
  const hook =
    metrics.lateralReach >= PUNCH_THRESHOLDS.confirmLateralReach &&
    metrics.lateralExcursion >= PUNCH_THRESHOLDS.confirmLateralReach &&
    metrics.pathLength >= PUNCH_THRESHOLDS.confirmLateralReach &&
    metrics.forwardTravel < metrics.lateralReach * 1.5 &&
    // A hook swings across: an arm dropping or lifting more than that is doing something else.
    metrics.lateralReach >= Math.max(metrics.verticalRise, metrics.downwardTravel) &&
    metrics.maxElbowCosine <= PUNCH_THRESHOLDS.hookMaxElbowCosine;
  const uppercut =
    metrics.verticalRise >= PUNCH_THRESHOLDS.confirmVerticalRise &&
    metrics.pathLength >= PUNCH_THRESHOLDS.confirmVerticalRise &&
    metrics.maxElbowCosine >= 0.05 &&
    metrics.maxElbowCosine <= PUNCH_THRESHOLDS.uppercutMaxElbowCosine &&
    metrics.motionPeak.vertical <= PUNCH_THRESHOLDS.uppercutMaxHeight;
  return straight || (closing && (uppercut || hook));
}

/** Wrist position projected onto the frozen onset basis, in shoulder widths; forward toward camera. */
function projectFrozen(
  wrist: Point3,
  shoulder: Point3,
  basis: BodyBasis,
  scale: number,
): { lateral: number; vertical: number; forward: number } {
  const relative = { x: wrist.x - shoulder.x, y: wrist.y - shoulder.y, z: wrist.z - shoulder.z };
  const dot = (axis: Point3) => relative.x * axis.x + relative.y * axis.y + relative.z * axis.z;
  return {
    lateral: dot(basis.side) / scale,
    vertical: dot(basis.up) / scale,
    forward: -dot(basis.depth) / scale,
  };
}

function measurePunch(pending: PendingPunch): PunchMeasurement {
  const samples = [...pending.samples];
  const end = samples.at(-1)!;
  const metrics = trajectoryMetrics(samples);
  return {
    samples,
    onsetIndex: pending.onsetIndex,
    origin: metrics.origin,
    speedPeak: pending.peak.sample,
    motionPeak: metrics.motionPeak,
    contact: metrics.contact,
    end,
    durationMs: end.timestampMs - metrics.origin.timestampMs,
    forwardTravel: metrics.forwardTravel,
    lateralExcursion: metrics.lateralExcursion,
    verticalRise: metrics.verticalRise,
    pathLength: metrics.pathLength,
    netDisplacement: metrics.netDisplacement,
    maxElbowCosine: metrics.maxElbowCosine,
  };
}

function elbowCosine(shoulder: Point3, elbow: Point3, wrist: Point3): number | undefined {
  const upper = { x: elbow.x - shoulder.x, y: elbow.y - shoulder.y, z: elbow.z - shoulder.z };
  const fore = { x: wrist.x - elbow.x, y: wrist.y - elbow.y, z: wrist.z - elbow.z };
  const lengths = Math.hypot(upper.x, upper.y, upper.z) * Math.hypot(fore.x, fore.y, fore.z);
  if (lengths <= 1e-8) return undefined;
  return clamp((upper.x * fore.x + upper.y * fore.y + upper.z * fore.z) / lengths, -1, 1);
}

/**
 * Guard stance limits, relative to each wrist's own shoulder in shoulder widths. Tunable guesses,
 * checked only against synthetic poses.
 */
const GUARD_THRESHOLDS = {
  /** Wrist height window: from just below the shoulder up to around the forehead. */
  minWristHeight: -0.35,
  maxWristHeight: 0.9,
  /** Sideways distance from the shoulder; wider than this the fist is not covering anything. */
  maxWristSide: 0.8,
  /** The arm must be folded: an extended arm at shoulder height is a punch, not a guard. */
  maxElbowCosine: 0.3,
  minConfidence: 0.5,
} as const;

/** True when both fists are up near shoulder or chin height with the arms folded. */
export function isGuardingPose(snapshot: PoseSnapshot, calibration: CalibrationProfile): boolean {
  const world = snapshot.worldLandmarks;
  const [leftShoulder, rightShoulder, leftHip, rightHip] = [world[11], world[12], world[23], world[24]];
  if (!leftShoulder || !rightShoulder || !leftHip || !rightHip) return false;
  return BODY_JOINTS.slice(0, 2).every(([, shoulderIndex, elbowIndex, wristIndex]) => {
    const shoulder = world[shoulderIndex];
    const elbow = world[elbowIndex];
    const wrist = world[wristIndex];
    if (!shoulder || !elbow || !wrist) return false;
    if (landmarkConfidence(shoulder, elbow, wrist) < GUARD_THRESHOLDS.minConfidence) return false;
    const local = bodyLocalPoint(
      wrist,
      shoulder,
      leftShoulder,
      rightShoulder,
      leftHip,
      rightHip,
      calibration.world.shoulderWidth,
    );
    const cosine = elbowCosine(shoulder, elbow, wrist);
    return (
      local !== undefined &&
      cosine !== undefined &&
      local.y >= GUARD_THRESHOLDS.minWristHeight &&
      local.y <= GUARD_THRESHOLDS.maxWristHeight &&
      Math.abs(local.x) <= GUARD_THRESHOLDS.maxWristSide &&
      cosine <= GUARD_THRESHOLDS.maxElbowCosine
    );
  });
}

export class PunchDetector {
  /** How far the wrist must travel forward to confirm; override after measuring the player. */
  minTravel: number = PUNCH_THRESHOLDS.confirmForwardTravel;
  constructor(private readonly hand: Hand) {}

  private readonly lateralFilter = new OneEuroFilter(FILTER_OPTIONS);
  private readonly verticalFilter = new OneEuroFilter(FILTER_OPTIONS);
  private readonly forwardFilter = new OneEuroFilter(FILTER_OPTIONS);
  private readonly elbowFilter = new OneEuroFilter(FILTER_OPTIONS);
  private previous?: {
    lateral: number;
    vertical: number;
    forward: number;
    cosine: number;
    time: number;
    sample?: PunchTrajectorySample;
  };
  /** Recent filtered samples, oldest first, for walking the punch's origin back before its onset. */
  private recent: {
    position: { lateral: number; vertical: number; forward: number };
    time: number;
    sample: PunchTrajectorySample;
    worldWrist: Point3;
    worldShoulder: Point3;
  }[] = [];
  private mode: 'ready' | 'punch' | 'return' = 'ready';
  private pending?: PendingPunch;
  private lastPunchAt = Number.NEGATIVE_INFINITY;
  private onsets = 0;
  private onsetSpeedOnly = 0;
  private onsetElbowOnly = 0;
  private onsetBothCues = 0;
  private onsetTemporalMatches = 0;
  private onsetSuppressed = 0;
  private onsetRefractory = 0;
  private confirmed = 0;
  private timedOut = 0;
  private missingExtension = 0;
  private missingTravel = 0;
  private sampleGaps = 0;
  private invalidSamples = 0;
  private resets = 0;
  private resetsWithPendingPunch = 0;
  private retractedSince?: number;
  /** Forward wrist positions over the longer hesitation look-back. */
  private slow: { forward: number; time: number }[] = [];
  private restSince?: number;
  private speedCueAtMs?: number;
  private elbowCueAtMs?: number;
  private speedCueActive = false;
  private elbowCueActive = false;
  private lastOnsetSignal?: PunchDiagnostics['lastOnsetSignal'];

  /**
   * `suppressOnset` vetoes only the ready→punch transition: the torso reference frame is in
   * fast motion (a duck, a fast rise), so wrist-relative measurements are torso-dominated.
   * The series keeps flowing so in-flight windows still close on their own evidence.
   */
  update(snapshot: PoseSnapshot, calibration: CalibrationProfile, suppressOnset = false): PunchOutput | undefined {
    const world = snapshot.worldLandmarks;
    const [, shoulderIndex, elbowIndex, wristIndex] = BODY_JOINTS[this.hand === 'right' ? 1 : 0];
    const shoulder = world[shoulderIndex];
    const elbow = world[elbowIndex];
    const wrist = world[wristIndex];
    const leftShoulder = world[11];
    const rightShoulder = world[12];
    const leftHip = world[23];
    const rightHip = world[24];
    if (
      !isFinitePoint(shoulder) ||
      !isFinitePoint(elbow) ||
      !isFinitePoint(wrist) ||
      !isFinitePoint(leftShoulder) ||
      !isFinitePoint(rightShoulder) ||
      !isFinitePoint(leftHip) ||
      !isFinitePoint(rightHip)
    ) {
      this.invalidSamples += 1;
      this.reset();
      return undefined;
    }
    const localWrist = bodyLocalPoint(
      wrist,
      shoulder,
      leftShoulder,
      rightShoulder,
      leftHip,
      rightHip,
      calibration.world.shoulderWidth,
    );
    const rawCosine = elbowCosine(shoulder, elbow, wrist);
    if (!localWrist || rawCosine === undefined) {
      this.invalidSamples += 1;
      this.reset();
      return undefined;
    }

    const time = snapshot.timestampMs;
    // Velocity across a long gap is meaningless: restart the chain and demand a fresh re-arm.
    if (this.previous && time - this.previous.time > PUNCH_THRESHOLDS.maxSampleGapMs) {
      this.sampleGaps += 1;
      this.reset();
    }
    const confidence = landmarkConfidence(leftShoulder, rightShoulder, leftHip, rightHip, elbow, wrist);
    const armConfidence = landmarkConfidence(shoulder, elbow, wrist);
    const current = {
      lateral: this.lateralFilter.filter(localWrist.x, time),
      vertical: this.verticalFilter.filter(localWrist.y, time),
      // Body depth points away from the camera when facing it, so forward is decreasing local z.
      forward: this.forwardFilter.filter(-localWrist.z, time),
      cosine: this.elbowFilter.filter(rawCosine, time),
      time,
      sample: undefined as PunchTrajectorySample | undefined,
    };
    current.sample = {
      timestampMs: time,
      lateral: current.lateral,
      vertical: current.vertical,
      forward: current.forward,
      elbowCosine: current.cosine,
      rawElbowCosine: rawCosine,
      confidence,
    };
    const sample = current.sample;
    const previous = this.previous;
    this.previous = current;
    this.recent.push({
      position: { lateral: current.lateral, vertical: current.vertical, forward: current.forward },
      time,
      sample,
      worldWrist: wrist,
      worldShoulder: shoulder,
    });
    while (this.recent[0] && time - this.recent[0].time > PUNCH_THRESHOLDS.originWalkBackMs) this.recent.shift();
    this.slow.push({ forward: current.forward, time });
    while (this.slow[0] && time - this.slow[0].time > PUNCH_THRESHOLDS.hesitationLookbackMs) this.slow.shift();
    if (!previous?.sample) return undefined;

    const dt = Math.max((time - previous.time) / 1000, 1 / 120);
    const lateralSpeed = (current.lateral - previous.lateral) / dt;
    const verticalSpeed = (current.vertical - previous.vertical) / dt;
    const forwardSpeed = (current.forward - previous.forward) / dt;
    const speed = Math.hypot(lateralSpeed, verticalSpeed, forwardSpeed);

    if (this.mode === 'ready') {
      const elbowOpeningRate = (current.cosine - previous.cosine) / dt;
      const extending = elbowOpeningRate >= PUNCH_THRESHOLDS.onsetElbowCosineRatePerSec;
      const fastEnough = speed >= PUNCH_THRESHOLDS.onsetWristSpeed;
      this.lastOnsetSignal = { atMs: time, lateralSpeed, verticalSpeed, forwardSpeed, elbowOpeningRate };
      if (fastEnough && !extending) this.onsetSpeedOnly += 1;
      if (extending && !fastEnough) this.onsetElbowOnly += 1;
      const cueWindowMs = PUNCH_THRESHOLDS.onsetCueWindowMs;
      if (this.speedCueAtMs !== undefined && time - this.speedCueAtMs > cueWindowMs) this.speedCueAtMs = undefined;
      if (this.elbowCueAtMs !== undefined && time - this.elbowCueAtMs > cueWindowMs) this.elbowCueAtMs = undefined;
      if (fastEnough && (!this.speedCueActive || this.speedCueAtMs === undefined)) this.speedCueAtMs = time;
      if (extending && (!this.elbowCueActive || this.elbowCueAtMs === undefined)) this.elbowCueAtMs = time;
      this.speedCueActive = fastEnough;
      this.elbowCueActive = extending;
      const cuesPaired =
        this.speedCueAtMs !== undefined &&
        this.elbowCueAtMs !== undefined &&
        Math.abs(this.speedCueAtMs - this.elbowCueAtMs) <= cueWindowMs;
      if (!cuesPaired) return undefined;
      if (fastEnough && extending) this.onsetBothCues += 1;
      else this.onsetTemporalMatches += 1;
      if (suppressOnset) {
        this.onsetSuppressed += 1;
        this.clearOnsetCues();
        return undefined;
      }
      if (time - this.lastPunchAt < PUNCH_THRESHOLDS.refractoryMs) {
        this.onsetRefractory += 1;
        this.clearOnsetCues();
        return undefined;
      }
      this.onsets += 1;
      const slowFrom = Math.min(...this.slow.map((entry) => entry.forward));
      // Onset can be sideways or rising, not just forward. Walk back along the onset direction
      // until the movement reverses or the elbow was already extended in an earlier action.
      const direction = {
        lateral: lateralSpeed / speed,
        vertical: verticalSpeed / speed,
        forward: forwardSpeed / speed,
      };
      const originSamples: PunchTrajectorySample[] = [];
      let walkIndex = this.recent.length - 1;
      while (walkIndex >= 0) {
        const entry = this.recent[walkIndex]!;
        originSamples.unshift(entry.sample);
        const earlier = this.recent[walkIndex - 1];
        if (!earlier || time - earlier.time > PUNCH_THRESHOLDS.originWalkBackMs) break;
        const elbowAtEarlier = earlier.sample.rawElbowCosine ?? earlier.sample.elbowCosine;
        if (elbowAtEarlier > PUNCH_THRESHOLDS.walkBackMaxElbowCosine) break;
        const delta = {
          lateral: entry.position.lateral - earlier.position.lateral,
          vertical: entry.position.vertical - earlier.position.vertical,
          forward: entry.position.forward - earlier.position.forward,
        };
        const alongOnset =
          delta.lateral * direction.lateral + delta.vertical * direction.vertical + delta.forward * direction.forward;
        if (alongOnset < -PUNCH_THRESHOLDS.originWalkBackEpsilon) break;
        walkIndex -= 1;
      }
      const scale = calibration.world.shoulderWidth;
      const frozenBasis = bodyBasis(leftShoulder, rightShoulder, leftHip, rightHip);
      if (frozenBasis) {
        for (const entry of this.recent) {
          if (originSamples.includes(entry.sample))
            entry.sample.frozen = projectFrozen(entry.worldWrist, entry.worldShoulder, frozenBasis, scale);
        }
        sample.frozen = projectFrozen(wrist, shoulder, frozenBasis, scale);
      }
      const initialMetrics = trajectoryMetrics(originSamples);
      this.pending = {
        slowFrom,
        startedAt: time,
        frozenBasis,
        onsetIndex: originSamples.length - 1,
        peak: { speed, confidence, timestampMs: time, sample },
        reached: false,
        sawExtension: initialMetrics.maxElbowCosine >= PUNCH_THRESHOLDS.confirmElbowCosine,
        sawTravel:
          initialMetrics.forwardTravel >= this.minTravel ||
          initialMetrics.lateralReach >= PUNCH_THRESHOLDS.confirmLateralReach ||
          initialMetrics.verticalRise >= PUNCH_THRESHOLDS.confirmVerticalRise,
        samples: originSamples,
      };
      this.mode = 'punch';
      this.lastPunchAt = time;
      this.clearOnsetCues();
      return { kind: 'onset', timestampMs: time, elbowOpeningRate };
    }

    this.clearOnsetCues();

    if (this.mode === 'punch' && this.pending) {
      const pending = this.pending;
      if (pending.frozenBasis)
        sample.frozen = projectFrozen(wrist, shoulder, pending.frozenBasis, calibration.world.shoulderWidth);
      pending.samples.push(sample);
      const ageMs = time - pending.startedAt;
      const radialVelocity = radialSpeed(pending.samples, dt);
      const retracting = radialVelocity <= PUNCH_THRESHOLDS.retractingRadialSpeed;
      // The event timestamp adjudicates whether the punch happened before the bell. Retraction
      // can be faster than extension, so only outward samples may replace the trajectory peak.
      if (!retracting && speed > pending.peak.speed) pending.peak = { speed, confidence, timestampMs: time, sample };
      const metrics = trajectoryMetrics(pending.samples);
      const extended = metrics.maxElbowCosine >= PUNCH_THRESHOLDS.confirmElbowCosine;
      const travelled =
        metrics.forwardTravel >= this.minTravel ||
        metrics.lateralReach >= PUNCH_THRESHOLDS.confirmLateralReach ||
        metrics.verticalRise >= PUNCH_THRESHOLDS.confirmVerticalRise;
      pending.sawExtension ||= extended;
      pending.sawTravel ||= travelled;
      if (ageMs <= PUNCH_THRESHOLDS.maxDurationMs && confirmsTrajectory(metrics, this.minTravel, false))
        pending.reached = true;
      if (retracting) pending.retractingSinceMs ??= time;
      // A hook or uppercut is only judged complete: a wrist that has all but stopped completes it.
      const slowed = speed <= pending.peak.speed * PUNCH_THRESHOLDS.deceleratedPeakRatio;
      if (!pending.reached && speed <= pending.peak.speed * PUNCH_THRESHOLDS.stoppedPeakRatio) {
        pending.reached = confirmsTrajectory(metrics, this.minTravel, true);
      }
      const decelerated = pending.reached && slowed;
      // A confirmed punch ends as soon as it physically does; an unconfirmed one is granted the
      // retraction grace, because its extension peak only shows in the lagged filters then.
      const graceOver =
        pending.retractingSinceMs !== undefined &&
        time - pending.retractingSinceMs >= PUNCH_THRESHOLDS.retractionGraceMs;
      const closedOnRetraction = pending.reached ? retracting : graceOver;
      if (!closedOnRetraction && !decelerated && ageMs < PUNCH_THRESHOLDS.maxDurationMs) return undefined;

      if (!pending.reached) {
        // The same axis-aware trajectory gate is evaluated at closure to admit peaks between frames.
        pending.reached = confirmsTrajectory(metrics, this.minTravel, true);
        // A hesitation hides the first half of a straight punch from the short window: accept it
        // only when the arm ends fully straight and travelled twice the usual floor in all.
        pending.reached ||=
          metrics.maxElbowCosine >= PUNCH_THRESHOLDS.hesitationElbowCosine &&
          metrics.contact.forward - pending.slowFrom >= 2 * this.minTravel &&
          // Straight means mostly forward: an arm opening aside or upward is neither.
          metrics.contact.forward - pending.slowFrom >= Math.max(metrics.lateralReach, metrics.verticalRise);
      }
      if (ageMs >= PUNCH_THRESHOLDS.maxDurationMs && !pending.reached) this.timedOut += 1;
      if (!pending.sawExtension) this.missingExtension += 1;
      if (!pending.sawTravel) this.missingTravel += 1;
      const measurement = measurePunch(pending);
      this.pending = undefined;
      this.retractedSince = undefined;
      this.restSince = undefined;
      this.mode = 'return';
      if (!pending.reached) {
        return {
          kind: 'rejected',
          reason: metrics.maxElbowCosine < PUNCH_THRESHOLDS.confirmElbowCosine ? 'extension' : 'reach',
          onsetTimestampMs: pending.startedAt,
          measurement,
        };
      }
      this.confirmed += 1;
      return {
        kind: 'confirmed',
        power01: clamp(
          (pending.peak.speed - PUNCH_THRESHOLDS.onsetWristSpeed) /
            (PUNCH_THRESHOLDS.fullPowerWristSpeed - PUNCH_THRESHOLDS.onsetWristSpeed),
        ),
        confidence: pending.peak.confidence,
        peakTimestampMs: pending.peak.timestampMs,
        onsetTimestampMs: pending.startedAt,
        measurement,
      };
    }

    // Forward punches measure artificially bent along the optical axis, so the raw angle only
    // shortcuts the dwell when it is strongly folded; otherwise the lagged filtered angle decides.
    const stronglyFolded = rawCosine < 0 && armConfidence >= 0.5 && Number.isFinite(this.lastPunchAt);
    if (stronglyFolded || current.cosine < PUNCH_THRESHOLDS.retractedElbowCosine) this.retractedSince ??= time;
    else this.retractedSince = undefined;
    if (speed < PUNCH_THRESHOLDS.restWristSpeed) this.restSince ??= time;
    else this.restSince = undefined;
    const retracted =
      stronglyFolded ||
      (this.retractedSince !== undefined && time - this.retractedSince >= PUNCH_THRESHOLDS.retractedDwellMs);
    const rested = this.restSince !== undefined && time - this.restSince >= PUNCH_THRESHOLDS.restDwellMs;
    if (retracted || rested) {
      this.mode = 'ready';
      this.interruptRearm();
    }
    return undefined;
  }

  get diagnostics(): PunchDiagnostics {
    return {
      onsets: this.onsets,
      onsetSpeedOnly: this.onsetSpeedOnly,
      onsetElbowOnly: this.onsetElbowOnly,
      onsetBothCues: this.onsetBothCues,
      onsetTemporalMatches: this.onsetTemporalMatches,
      onsetSuppressed: this.onsetSuppressed,
      onsetRefractory: this.onsetRefractory,
      confirmed: this.confirmed,
      timedOut: this.timedOut,
      missingExtension: this.missingExtension,
      missingTravel: this.missingTravel,
      sampleGaps: this.sampleGaps,
      invalidSamples: this.invalidSamples,
      resets: this.resets,
      resetsWithPendingPunch: this.resetsWithPendingPunch,
      lastOnsetSignal: this.lastOnsetSignal,
    };
  }

  resetDiagnostics(): void {
    this.onsets = 0;
    this.onsetSpeedOnly = 0;
    this.onsetElbowOnly = 0;
    this.onsetBothCues = 0;
    this.onsetTemporalMatches = 0;
    this.onsetSuppressed = 0;
    this.onsetRefractory = 0;
    this.confirmed = 0;
    this.timedOut = 0;
    this.missingExtension = 0;
    this.missingTravel = 0;
    this.sampleGaps = 0;
    this.invalidSamples = 0;
    this.resets = 0;
    this.resetsWithPendingPunch = 0;
    this.lastOnsetSignal = undefined;
  }

  /** Explicitly rejected/degraded samples break re-arm continuity even when no valid sample reaches this detector. */
  interruptRearm(): void {
    this.retractedSince = undefined;
    this.restSince = undefined;
  }

  private clearOnsetCues(): void {
    this.speedCueAtMs = undefined;
    this.elbowCueAtMs = undefined;
    this.speedCueActive = false;
    this.elbowCueActive = false;
  }

  reset(): void {
    // ActionPipeline can reset every frame while tracking is lost; count only resets that clear
    // history so one dropout produces one trace increment, not one event per camera frame.
    if (this.previous !== undefined) {
      this.resets += 1;
      if (this.pending !== undefined) this.resetsWithPendingPunch += 1;
    }
    this.lateralFilter.reset();
    this.verticalFilter.reset();
    this.forwardFilter.reset();
    this.elbowFilter.reset();
    this.previous = undefined;
    this.recent = [];
    this.slow = [];
    this.mode = 'return';
    this.pending = undefined;
    this.lastPunchAt = Number.NEGATIVE_INFINITY;
    this.clearOnsetCues();
    this.interruptRearm();
  }
}
