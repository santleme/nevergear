import type { Delegate, Hand, Point3, TrackingState } from '../types';
import type { GpuFallbackReason, WorkerFailure } from './providerStatus';

export type { Delegate, Hand, Point3, PoseSnapshot, TrackingState } from '../types';
export type {
  GpuFallbackReason,
  PerceptionProvider,
  ProviderErrorReason,
  ProviderStatusDetail,
  WorkerFailure,
} from './providerStatus';
export interface CalibrationProfile {
  version: 3;
  completedAtMs: number;
  world: {
    shoulderWidth: number;
  };
  image: {
    /**
     * Neutral shoulder-center x in normalized image coordinates, from the player's dominant
     * posture. Lane control measures lateral displacement against it: in raw camera coordinates
     * the player's own right is toward image left, so displacement rightward is centerX0 − x.
     */
    shoulderCenterX0: number;
    /**
     * Neutral shoulder width as a share of frame width, anchored at the first publication so a
     * step toward or away from the camera stays visible instead of being absorbed.
     */
    shoulderWidth0?: number;
  };
  quality: { validFrameRatio: number; medianConfidence: number };
  /**
   * Per-control convergence, when the profile comes from an online estimator. Missing means
   * a traditionally completed profile, so consumers treat every control as ready.
   */
  readiness?: { scale01: number; neutral01: number };
}

export type PunchKind = 'unknown' | 'straight' | 'hook' | 'uppercut';
export type PunchTargetZone = 'unknown' | 'head' | 'body';
export type PunchRejectionReason = 'reach' | 'extension' | 'torso-motion';

/** Confirmed racket-arm trajectory from the start of its measured window to the speed peak. */
export interface SwingMeasurement {
  /** Body-relative displacement: x points from the racket side across the body; y is up. */
  direction: Point3;
  /** Confidence shared by the onset and peak wrist/shoulder samples (0..1). */
  directionConfidence: number;
  /** Number of observed samples in the confirmed swing window. */
  sampleCount: number;
  /** Elapsed time from detected onset to the physical speed peak, in milliseconds. */
  durationMs: number;
}

/** One wrist trajectory sample in shoulder widths, in the body frame used by punch detection. */
export interface PunchTrajectorySample {
  timestampMs: number;
  /** Sideways position relative to the punching shoulder. */
  lateral: number;
  /** Vertical position relative to the punching shoulder, up positive. */
  vertical: number;
  /** Forward extension toward the camera/opponent. */
  forward: number;
  /** Elbow articulation cosine; +1 is straight. */
  elbowCosine: number;
  /** Unfiltered articulation cosine: the filtered one lags brief extensions below their peak. */
  rawElbowCosine?: number;
  confidence: number;
}

/** Compact trajectory measurement captured from punch onset through confirmation. */
export interface PunchMeasurement {
  readonly samples: readonly PunchTrajectorySample[];
  readonly origin: PunchTrajectorySample;
  /** Sample with the highest 3D wrist speed. */
  readonly speedPeak: PunchTrajectorySample;
  /** Furthest point from the movement origin, used for hooks and uppercuts. */
  readonly motionPeak?: PunchTrajectorySample;
  /** Sample with the greatest forward extension, the contact proxy. */
  readonly contact: PunchTrajectorySample;
  readonly end: PunchTrajectorySample;
  /** Index of the onset sample inside `samples`; shape features live between it and contact. */
  readonly onsetIndex?: number;
  readonly durationMs: number;
  readonly forwardTravel: number;
  readonly lateralExcursion: number;
  readonly verticalRise: number;
  readonly pathLength: number;
  readonly netDisplacement: number;
  readonly maxElbowCosine: number;
}

export interface WorkerInit {
  type: 'INIT';
  wasmBaseUrl: string;
  modelUrl: string;
  cpuModelUrl?: string;
  delegate: Delegate;
}

export interface WorkerFrame {
  type: 'FRAME';
  /** Monotonic within a PoseClient; identifies this inference request. */
  requestId: number;
  /** Changes for each capture session; stale replies must not reach the active session. */
  captureEpoch: number;
  timestampMs: number;
  bitmap: ImageBitmap;
}

export type WorkerRequest = WorkerInit | WorkerFrame | { type: 'DISPOSE' };

export type WorkerReply =
  | { type: 'READY'; delegate: Delegate }
  | {
      type: 'POSE';
      requestId: number;
      captureEpoch: number;
      timestampMs: number;
      landmarks: Point3[];
      worldLandmarks: Point3[];
      /** Pixel dimensions of the frame the normalized landmarks were measured on. */
      frameWidth: number;
      frameHeight: number;
      /**
       * Delegate that ran this frame's inference. On the fallback transition frame the result is
       * GPU-produced even though the POSE reply is posted after the FALLBACK notice, so ordering
       * alone cannot attribute it. Optional because the field is an additive protocol change.
       */
      delegate?: Delegate;
    }
  | { type: 'FALLBACK'; from: 'GPU'; to: 'CPU'; reason: GpuFallbackReason; medianMs?: number }
  | { type: 'ERROR'; stage: 'init'; fatal: true; failure: WorkerFailure }
  | {
      type: 'ERROR';
      stage: 'detect';
      fatal: boolean;
      failure: WorkerFailure;
      requestId: number;
      captureEpoch: number;
    };

export type SportActionEvent =
  | (ActionBase & { type: 'sprint'; speed01: number; cadenceSpm: number })
  | (ActionBase & { type: 'step'; side: Hand })
  | (ActionBase & { type: 'jump' })
  /**
   * Unconfirmed real-time notice that a wrist crossed the swing onset threshold — emitted on the
   * crossing frame, ~100-400 ms before the swing confirms (if it ever does). Backswings and
   * aborted motions fire it too: use it for animation, never for adjudication.
   */
  | (ActionBase & { type: 'swing-start'; hand: Hand; side: 'forehand' | 'backhand' })
  | (ActionBase & {
      type: 'swing';
      /** How far the wrist travelled, in shoulder widths. */
      travel?: number;
      /** The wrist that made the stroke. */
      hand: Hand;
      side: 'forehand' | 'backhand';
      power01: number;
      peakTimestampMs?: number;
      /** Frame where the onset threshold was crossed; the stroke's physical start. */
      onsetTimestampMs?: number;
      /** Wrist height relative to its shoulder at the speed peak, in shoulder widths, up positive. */
      contactY: number;
      /** Vertical wrist speed at the peak in shoulder widths/s, up positive — topspin/slice proxy. */
      verticalSpeed: number;
      /** Immutable body-relative trajectory evidence captured from onset through the peak. */
      measurement?: SwingMeasurement;
    })
  /**
   * Unconfirmed real-time notice that an arm began a fast trajectory while the elbow opened.
   * Feints and aborted punches fire it too: use it for animation, never for adjudication.
   */
  | (ActionBase & { type: 'punch-start'; hand: Hand })
  /** Confirmed punch: the arm completed a sufficiently large straight, lateral, or rising trajectory. */
  | (ActionBase & {
      type: 'punch';
      hand: Hand;
      /** Peak 3D wrist speed mapped to 0..1. */
      power01: number;
      /** Frame with the highest 3D wrist speed. */
      peakTimestampMs: number;
      /** Frame where the onset conditions were met; the punch's physical start. */
      onsetTimestampMs: number;
      /** Geometric punch family; `straight` is named jab/cross only when stance is known. */
      punchKind?: PunchKind;
      /** Intended vertical target inferred from the contact proxy. */
      punchTargetZone?: PunchTargetZone;
      /** Trajectory evidence behind the classification, compact enough for tests and tutorial feedback. */
      measurement?: PunchMeasurement;
    })
  /** A punch-like attempt that did not meet the shape gate; used for tutorial feedback only. */
  | (ActionBase & {
      type: 'punch-rejected';
      hand: Hand;
      onsetTimestampMs: number;
      reason: PunchRejectionReason;
      measurement: PunchMeasurement;
    });

/** One arm as it is now, in shoulder widths relative to its own shoulder. For drawing only. */
export interface ArmPose {
  /** Wrist height above the shoulder. */
  raise: number;
  /** Wrist distance outward from the shoulder; negative crosses the body. */
  side: number;
  extend01: number;
  /** Minimum visibility/presence confidence of the shoulder, elbow and wrist, when available. */
  confidence01?: number;
}

/** The player's body as it is now, for drawing their avatar. Rules never read it. */
export interface AvatarPose {
  /** -1..1 of the way into a lean dodge, signed like `dodgeZone`. */
  lean: number;
  /** 0..1 of the way into a duck. */
  drop01: number;
  left?: ArmPose;
  right?: ArmPose;
}

export interface ContinuousControls {
  avatar?: AvatarPose;
  /**
   * Decays smoothly through brief tracking blackouts (coasting) instead of dropping in a
   * step; neutral only once the coast has run out or the sprint never started.
   */
  sprintSpeed01: number;
  cadenceSpm: number;
  trackingState: TrackingState;
  /**
   * Authoritative body lane zone from camera input: the position the player's torso actually
   * occupies, not a step to interpret. Undefined while the camera has no opinion (unready
   * calibration or untracked torso) — keyboard lane control owns the lane in the meantime.
   * Because the zone is restated every frame, it survives countdowns, pauses and remounts
   * without the dropped-step desync that relative lane events had.
   */
  laneZone?: -1 | 0 | 1;
  /** Boxing's lean-to-dodge reading, apart from lane control. */
  dodgeZone?: -1 | 0 | 1;
  /**
   * Both fists are currently raised in front of the upper body. Restated every frame like the lane
   * zone; undefined while the camera has no opinion, which consumers must read as not guarding.
   */
  guard?: boolean;
  /**
   * Boxing's duck: the shoulder line has dropped well below the player's standing baseline.
   * Restated every frame; undefined while the camera has no opinion (no baseline yet or
   * shoulders unreadable) — consumers must read that as not ducking.
   */
  duck?: boolean;
  /**
   * Step in depth relative to the calibrated distance: 1 toward the camera, -1 away, 0 neutral.
   * Restated every frame; undefined while the camera has no opinion.
   */
  ringDepthMove?: -1 | 0 | 1;
  /**
   * Signed continuous approach speed from apparent body size, -1..1: positive toward the camera,
   * zero inside the dead band. Held at its last value while a punch is in flight, so torso yaw
   * cannot read as a step back. Undefined while the camera has no opinion.
   */
  ringDepth01?: number;
  /**
   * A fast sideways hop of the trunk+hip center: ±1 (player's right positive) for the frames of a
   * detected hop, at most ~250 ms, then 0. Consumers act on the rising edge. Undefined while the
   * camera has no opinion.
   */
  lateralDash?: -1 | 0 | 1;
}

interface ActionBase {
  id: number;
  /**
   * 'tracked' events carry the video-frame timestamp that confirmed the action; swing also carries its estimated
   * peak-frame timestamp. Control events — emitted because the action's landmarks could not be confirmed — are
   * stamped with the frame that revealed the loss, or the capture-stop time when no frame exists. Injected
   * 'keyboard' events carry their injection time.
   */
  timestampMs: number;
  /** Confidence is the minimum visibility/presence for landmarks used by this action; 0 when no frame contributed. */
  confidence: number;
  /**
   * 'tracked' marks an action measured on a tracked pose; any other state marks a control event emitted because
   * the action's landmarks could not be confirmed — sprint coasting and the final stop are 'degraded'/'lost'
   * when tracking decays or capture stops. Calibration absence gates calibration-dependent controls, never
   * torso cadence itself.
   */
  trackingState: TrackingState;
  /** 'cv' events come from the pose pipeline; 'keyboard' events are injected controls, not pose measurements. */
  source: 'cv' | 'keyboard';
}
