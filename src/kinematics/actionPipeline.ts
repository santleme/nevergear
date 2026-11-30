import type {
  CalibrationProfile,
  ContinuousControls,
  Hand,
  PoseSnapshot,
  PunchMeasurement,
  SportActionEvent,
  TrackingState,
} from '@nevergear/spatial-core';
import { LateralDashTracker, PunchInFlight } from './boxingLocomotion';
import { LocomotionAnalyzer, type LocomotionReading } from './locomotion';
import { upsideDown } from './framing';
import { IntensityMeter } from './intensity';
import { JumpDetector } from './jumpDetector';
import {
  DodgeZoneTracker,
  LanePositionTracker,
  REFERENCE_VETO_SPEED_SW_PER_S,
  RingDepthTracker,
  ShoulderLineVerticalSpeed,
} from './postureSignals';
import { ArmPoseReader } from './avatarPose';
import { BodyDodgeDetector } from './bodyDodge';
import { isGuardingPose, PunchDetector, type PunchDiagnostics } from './punchDetector';
import { classifyPunch } from './punchClassifier';
import { type ArmMotion, ArmMotionDetector } from './armMotion';
import { SWING_MAX_DURATION_MS, SwingDetector, type SwingSignal } from './swingDetector';
import { TorsoVerticalChannel } from './torsoVertical';
import { LOST_AFTER_MS, TrackingGate } from './trackingGate';

/**
 * Coasting through a tracking blackout, after the Meta First Steps hand-tracking algorithm:
 * never drop the input in a step function and never interpolate toward bad data — carry the
 * last measured speed forward with damping instead. The half-life is short because running
 * in place is not ballistic: 150 ms halves the carried speed, so after the 600 ms timeout
 * the runner has glided to a stop rather than frozen mid-stride. Detectors keep their state
 * through the whole window — only a sustained 'lost' (the gate's own 800 ms blackout) resets
 * them, so a blur burst no longer wipes the cadence memory the run depends on.
 */
const UPPER_BODY_ANCHOR = [11, 12] as const;
const COAST_TIMEOUT_MS = 600;
const COAST_HALF_LIFE_MS = 150;
/** Below this the carried speed is indistinguishable from stopped; the coast ends in a clean zero. */
const COAST_MIN_SPEED01 = 0.02;
/** Distinct hand onsets farther apart than this can be a fast one-two, even if peaks overlap. */
const PUNCH_ONSET_ECHO_MS = 80;
/** Peak overlap alone is not enough to suppress a punch: fast one-twos can peak together. */
const PUNCH_ECHO_MS = 150;
const travelOf = (punch: Extract<SportActionEvent, { type: 'punch' }>): number =>
  punch.measurement?.netDisplacement ?? 0;
const comparePunchesByPeak = (
  a: Extract<SportActionEvent, { type: 'punch' }>,
  b: Extract<SportActionEvent, { type: 'punch' }>,
): number =>
  a.peakTimestampMs - b.peakTimestampMs ||
  a.onsetTimestampMs - b.onsetTimestampMs ||
  (a.hand === b.hand ? 0 : a.hand === 'left' ? -1 : 1);

/** MediaPipe extrapolates cropped hips; they anchor the body frame only while the tracker believes them. */
function worldHipsVisible(snapshot: PoseSnapshot): boolean {
  const [left, right] = [snapshot.worldLandmarks[23], snapshot.worldLandmarks[24]];
  return Boolean(
    left && right && Math.min(left.visibility ?? left.presence ?? 0, right.visibility ?? right.presence ?? 0) >= 0.35,
  );
}

export interface SwingTracking {
  scaleReady: boolean;
  wrists: readonly { hand: Hand; tracked: boolean; pending: boolean; arbitrating: boolean }[];
}

type SwingDisposition = 'emitted' | 'refractory' | 'arbitration' | 'tracking-loss' | 'calibration-loss';

export interface SwingDiagnosticRecord {
  readonly id: number;
  /** The SportActionEvent id, present only when the confirmed swing reached the game. */
  readonly eventId?: number;
  readonly hand: Hand;
  readonly side: SwingSignal['side'];
  readonly peakTimestampMs: number;
  readonly power01: number;
  readonly measurement: SwingSignal['measurement'];
  readonly disposition: SwingDisposition;
}

export interface SwingDiagnostics {
  readonly confirmed: number;
  readonly emitted: number;
  readonly suppressedByRefractory: number;
  readonly suppressedByArbitration: number;
  readonly droppedByTrackingLoss: number;
  readonly droppedByCalibration: number;
  readonly pendingAbortedByTrackingLoss: number;
  readonly pendingAbortedByCalibration: number;
  readonly recent: readonly SwingDiagnosticRecord[];
}

export interface PunchSuppressionDiagnostic {
  type: 'onset-echo' | 'confirmation-echo';
  hand: Hand;
  pairedHand: Hand;
  onsetTimestampMs: number;
  peakTimestampMs?: number;
  onsetDeltaMs: number;
  peakDeltaMs?: number;
}

interface MutableSwingDiagnostics {
  confirmed: number;
  emitted: number;
  suppressedByRefractory: number;
  suppressedByArbitration: number;
  droppedByTrackingLoss: number;
  droppedByCalibration: number;
  pendingAbortedByTrackingLoss: number;
  pendingAbortedByCalibration: number;
}

interface SwingCandidate {
  swing: SwingSignal;
  hand: Hand;
}

export class ActionPipeline {
  /** Shoulder-anchored: hips sit at the bottom edge of a laptop webcam frame or behind the swinging arms. */
  private readonly bodyGate = new TrackingGate(UPPER_BODY_ANCHOR);
  /** One gate and one vertical channel for the torso core: cadence and jump read the same frame's sample. */
  private readonly torsoGate = new TrackingGate(UPPER_BODY_ANCHOR);
  private readonly torsoChannel = new TorsoVerticalChannel();
  private readonly locomotionAnalyzer = new LocomotionAnalyzer();
  private readonly jump = new JumpDetector();
  private readonly intensity = new IntensityMeter();
  private readonly lanePosition = new LanePositionTracker();
  private readonly dodge = new DodgeZoneTracker();
  /** Boxing's footwork measures the whole torso, which the shared torso gate no longer requires. */
  private readonly footworkGate = new TrackingGate([11, 12, 23, 24]);
  private readonly ringDepth = new RingDepthTracker();
  private readonly lateralDash = new LateralDashTracker();
  private readonly bodyDodge = new BodyDodgeDetector();
  private readonly shoulderSpeed = new ShoulderLineVerticalSpeed();
  /** Frames where the torso reference moved fast, trimmed to the longest punch window: confirmation
   * evidence measured while the reference itself moved is torso motion, not arm motion — so a punch
   * whose onset raced ahead of the veto is still discarded at confirmation, the same adjudication
   * pattern as the tennis contact. */
  private referenceVetoAtMs: number[] = [];
  private readonly punchInFlight = new PunchInFlight();
  /** The latest punch reported, to drop its echo on the other arm. */
  private lastPunch: { hand: Hand; onsetMs: number; peakMs: number } | undefined;
  private lastOnset: { hand: Hand; atMs: number; opening: number } | undefined;
  private readonly armPoses = new ArmPoseReader();
  /** One detector per wrist: whichever arm swings is the racket hand. */
  private readonly swings = (
    [
      ['right', 16],
      ['left', 15],
    ] as const
  ).map(([hand, wrist]) => ({ hand, wrist, gate: new TrackingGate([], 'world'), detector: new SwingDetector(hand) }));
  /** One detector per arm. No cross-hand arbitration: a one-two is two real punches. */
  private readonly punches = (
    [
      ['right', 14, 16],
      ['left', 13, 15],
    ] as const
  ).map(([hand, elbow, wrist]) => ({
    hand,
    elbow,
    wrist,
    gate: new TrackingGate([], 'world'),
    detector: new PunchDetector(hand),
  }));
  private lastSwingAt = Number.NEGATIVE_INFINITY;
  private readonly arms = [new ArmMotionDetector('right'), new ArmMotionDetector('left')];
  /** Confirmed swing held back while the other wrist still has one in flight, so the stronger wins. */
  private heldSwing?: SwingCandidate & { heldSince: number };
  private readonly swingDiagnosticCounts: MutableSwingDiagnostics = {
    confirmed: 0,
    emitted: 0,
    suppressedByRefractory: 0,
    suppressedByArbitration: 0,
    droppedByTrackingLoss: 0,
    droppedByCalibration: 0,
    pendingAbortedByTrackingLoss: 0,
    pendingAbortedByCalibration: 0,
  };
  private readonly recentSwingDiagnostics: SwingDiagnosticRecord[] = [];
  private nextSwingDiagnosticId = 1;
  private nextId = 1;
  /** True while the last emitted sprint event left the game moving. */
  private sprinting = false;
  /** Last moving sprint measurement and when it was taken — the input coasting decays from. */
  private coast?: { speed01: number; cadenceSpm: number; measuredAt: number };
  /** True once torsoGate has confirmed tracking, until tracking is lost or reset. */
  private torsoConfirmed = false;
  /** A confident landmark can still yield an unusable shoulder geometry. */
  private torsoSampleMissingSince?: number;

  /** How long a wrist movement must be to count as a stroke; undefined restores the default. */
  setStrokeTravel(travel: number): void {
    for (const { detector } of this.swings) detector.minTravel = travel;
  }

  /** How far a wrist must travel forward to confirm a punch; the boxing tutorial may tune each hand. */
  setPunchTravel(travel: number, hand?: Hand): void {
    for (const punch of this.punches) {
      if (hand === undefined || punch.hand === hand) punch.detector.minTravel = travel;
    }
  }

  resetSwings(): void {
    for (const { gate, detector } of this.swings) {
      gate.reset();
      detector.reset();
    }
    this.lastSwingAt = Number.NEGATIVE_INFINITY;
    this.heldSwing = undefined;
  }

  /** Per-session swing outcomes, including candidates the cross-hand arbiter discarded. */
  get swingDiagnostics(): SwingDiagnostics {
    return {
      ...this.swingDiagnosticCounts,
      recent: this.recentSwingDiagnostics.map((record) => ({
        ...record,
        measurement: { ...record.measurement, direction: { ...record.measurement.direction } },
      })),
    };
  }

  /** Starts a clean tennis diagnostics session without changing the detector or its calibration. */
  resetSwingDiagnostics(): void {
    this.swingDiagnosticCounts.confirmed = 0;
    this.swingDiagnosticCounts.emitted = 0;
    this.swingDiagnosticCounts.suppressedByRefractory = 0;
    this.swingDiagnosticCounts.suppressedByArbitration = 0;
    this.swingDiagnosticCounts.droppedByTrackingLoss = 0;
    this.swingDiagnosticCounts.droppedByCalibration = 0;
    this.swingDiagnosticCounts.pendingAbortedByTrackingLoss = 0;
    this.swingDiagnosticCounts.pendingAbortedByCalibration = 0;
    this.recentSwingDiagnostics.length = 0;
    this.nextSwingDiagnosticId = 1;
  }

  update(
    snapshot: PoseSnapshot,
    calibration?: CalibrationProfile,
  ): {
    snapshot: PoseSnapshot;
    events: SportActionEvent[];
    controls: ContinuousControls;
    rawEffort: number;
    effortSampleAtMs: number | null;
    locomotion: LocomotionReading;
    armMotions: ArmMotion[];
    swingTracking: SwingTracking;
    punchSuppressions: PunchSuppressionDiagnostic[];
  } {
    // An impossible skeleton is a frame without a player, so every gate treats it as a blackout.
    if (upsideDown(snapshot)) snapshot = { ...snapshot, landmarks: [], worldLandmarks: [] };
    const body = this.bodyGate.evaluate(snapshot);
    const current = { ...snapshot, trackingState: body.state, bodyConfidence: body.confidence };
    const events: SportActionEvent[] = [];
    let controls: ContinuousControls = { sprintSpeed01: 0, cadenceSpm: 0, trackingState: 'lost' };

    let rawEffort: number;
    let locomotion: LocomotionReading;
    const torsoTracking = this.torsoGate.evaluate(snapshot);
    if (torsoTracking.state === 'tracked') this.torsoConfirmed = true;
    else if (torsoTracking.state === 'lost') this.torsoConfirmed = false;
    controls = { ...controls, trackingState: torsoTracking.state };
    const shouldersConfident = Boolean(
      snapshot.landmarks[11] &&
        snapshot.landmarks[12] &&
        (snapshot.landmarks[11]!.visibility ?? 0) >= 0.7 &&
        (snapshot.landmarks[12]!.visibility ?? 0) >= 0.7 &&
        (snapshot.landmarks[11]!.presence ?? 0) >= 0.7 &&
        (snapshot.landmarks[12]!.presence ?? 0) >= 0.7,
    );
    const oneHipVisible = Boolean(
      snapshot.landmarks[23] &&
        snapshot.landmarks[24] &&
        Math.max(snapshot.landmarks[23]!.visibility ?? 0, snapshot.landmarks[24]!.visibility ?? 0) >= 0.5 &&
        Math.min(snapshot.landmarks[23]!.visibility ?? 0, snapshot.landmarks[24]!.visibility ?? 0) < 0.5,
    );
    // Once tracking has been confirmed, resume feeding the torso channel on the very first clean
    // frame after a brief blur dip instead of throwing away two recovery frames while torsoGate
    // counts back to 'tracked'. Cold start still waits for three consecutive good frames unless
    // both shoulders are already high-confidence with one hip cropped.
    const torsoEligible =
      torsoTracking.state === 'tracked' ||
      (shouldersConfident && oneHipVisible) ||
      (this.torsoConfirmed && torsoTracking.state === 'degraded' && torsoTracking.confidence >= 0.5);
    const sample = torsoEligible ? this.torsoChannel.update(current) : undefined;
    if (sample) {
      this.torsoSampleMissingSince = undefined;
      const jumped = this.jump.update(sample);
      const body = sample.shoulders;
      const analyzed = this.locomotionAnalyzer.update(
        sample,
        current,
        snapshot.timestampMs,
        this.jump.suppressesCadence,
      );
      const cadence = analyzed.cadence;
      locomotion = analyzed.reading;
      rawEffort = this.intensity.update(
        snapshot.timestampMs,
        { ...body, shoulders: (body.left + body.right) / 2 },
        cadence.running,
      );
      controls = { sprintSpeed01: cadence.speed01, cadenceSpm: cadence.cadenceSpm, trackingState: torsoTracking.state };
      const base = this.eventBase(snapshot, Math.max(torsoTracking.confidence, 0.55), torsoTracking.state);
      events.push({
        ...base,
        id: this.nextId++,
        type: 'sprint',
        speed01: cadence.speed01,
        cadenceSpm: cadence.cadenceSpm,
      });
      this.sprinting = cadence.speed01 > 0;
      this.coast =
        cadence.speed01 > 0
          ? { speed01: cadence.speed01, cadenceSpm: cadence.cadenceSpm, measuredAt: snapshot.timestampMs }
          : undefined;
      if (cadence.step) events.push({ ...base, id: this.nextId++, type: 'step', side: cadence.step });
      if (jumped) events.push({ ...base, id: this.nextId++, type: 'jump' });
    } else {
      this.torsoSampleMissingSince ??= snapshot.timestampMs;
      const sampleLost = snapshot.timestampMs - this.torsoSampleMissingSince >= LOST_AFTER_MS;
      const unavailable = {
        ...torsoTracking,
        state: torsoTracking.state === 'lost' || sampleLost ? ('lost' as const) : ('degraded' as const),
      };
      controls = { ...controls, trackingState: unavailable.state };
      rawEffort = this.intensity.update(snapshot.timestampMs);
      locomotion = this.locomotionAnalyzer.update(undefined, current, snapshot.timestampMs).reading;
      const coasted = this.coastSprint(snapshot, unavailable);
      if (coasted) {
        events.push(coasted);
        controls = { sprintSpeed01: coasted.speed01, cadenceSpm: coasted.cadenceSpm, trackingState: unavailable.state };
      } else {
        events.push(...this.stopSprint(snapshot.timestampMs, unavailable.confidence, unavailable.state));
      }
      if (unavailable.state === 'lost') {
        this.torsoConfirmed = false;
        this.locomotionAnalyzer.reset();
        this.jump.reset();
        this.torsoChannel.reset();
        this.coast = undefined;
      }
    }

    // Lane control reads the shoulder line in image space, so it stays active whenever the
    // torso gate is tracked OR both shoulders are clearly visible (even if hips are cropped).
    if (torsoTracking.state === 'tracked' || shouldersConfident) {
      const zone = this.lanePosition.update(current);
      if (zone !== undefined) controls = { ...controls, laneZone: zone };
    }

    const swingScaleReady = calibration !== undefined && (calibration.readiness?.scale01 ?? 1) >= 0.5;
    if (!swingScaleReady && this.heldSwing) {
      this.recordSwing(this.heldSwing, 'calibration-loss');
      this.heldSwing = undefined;
    }
    const results = this.swings.map(({ wrist, gate, detector, hand }) => {
      const swingLandmarks = worldHipsVisible(snapshot) ? [11, 12, 23, 24, wrist] : [11, 12, wrist];
      const tracking = gate.evaluate(snapshot, swingLandmarks, 'world');
      const wasPending = detector.hasPending();
      if (tracking.state === 'lost' || !swingScaleReady) {
        if (wasPending && tracking.state === 'lost') this.swingDiagnosticCounts.pendingAbortedByTrackingLoss += 1;
        else if (wasPending) this.swingDiagnosticCounts.pendingAbortedByCalibration += 1;
        detector.reset();
      }
      // A degraded gate still feeds the detector, which skips weak frames itself: the gate stays degraded
      // for a good half second after one blurred frame, which is a whole stroke.
      const pendingBeforeUpdate = detector.hasPending();
      const output = swingScaleReady && tracking.state !== 'lost' ? detector.update(current) : undefined;
      // The detector also drops a swing in flight on its own, across a hole in the samples.
      if (pendingBeforeUpdate && !detector.hasPending() && output?.kind !== 'confirmed') {
        this.swingDiagnosticCounts.pendingAbortedByTrackingLoss += 1;
      }
      // The onset bypasses arbitration and the refractory on purpose: it is the real-time,
      // unconfirmed channel — the game's cue to start the stroke animation now, not proof of a hit.
      if (output?.kind === 'onset') {
        events.push({
          ...this.eventBase(snapshot, tracking.confidence, tracking.state),
          id: this.nextId++,
          type: 'swing-start',
          hand,
          side: output.side,
        });
      }
      const swing = output?.kind === 'confirmed' ? output : undefined;
      if (swing) this.swingDiagnosticCounts.confirmed += 1;
      return {
        hand,
        tracked: tracking.state === 'tracked',
        state: tracking.state,
        pending: detector.hasPending(),
        swing,
      };
    });
    // A held swing whose own wrist is no longer tracked is stale: discard it rather than
    // release a "tracked" hit into a dead pose. Losing only the rival is different — it
    // resolves the arbitration and the held swing goes out.
    const held = this.heldSwing;
    if (held && results.some((result) => result.hand === held.hand && !result.tracked)) {
      this.recordSwing(held, 'tracking-loss');
      this.heldSwing = undefined;
    }
    // The strongest swing wins, not the first to confirm: confirmations inside the 400 ms
    // refractory are discarded at admission, and while a wrist still has a swing in flight
    // the rival's confirmation waits for it — bounded by the rival's own max duration.
    const eligible = snapshot.timestampMs - this.lastSwingAt >= 400;
    for (const result of results) {
      if (result.swing && !eligible) {
        this.swingDiagnosticCounts.suppressedByRefractory += 1;
        this.recordSwing({ hand: result.hand, swing: result.swing }, 'refractory');
      }
    }
    const pool = [
      ...(this.heldSwing ? [{ swing: this.heldSwing.swing, hand: this.heldSwing.hand }] : []),
      ...results.flatMap((result) => (result.swing && eligible ? [{ swing: result.swing, hand: result.hand }] : [])),
    ];
    const [best] = pool.sort((a, b) => b.swing.power01 - a.swing.power01);
    if (best) {
      for (const candidate of pool) {
        if (candidate !== best) {
          this.swingDiagnosticCounts.suppressedByArbitration += 1;
          this.recordSwing(candidate, 'arbitration');
        }
      }
      const rivalInFlight = this.swings.some(({ detector }) => detector.hasPending());
      const holdExpired =
        this.heldSwing !== undefined && snapshot.timestampMs - this.heldSwing.heldSince >= SWING_MAX_DURATION_MS;
      if (rivalInFlight && !holdExpired) {
        this.heldSwing = {
          swing: best.swing,
          hand: best.hand,
          heldSince: this.heldSwing?.heldSince ?? snapshot.timestampMs,
        };
      } else {
        this.heldSwing = undefined;
        this.lastSwingAt = snapshot.timestampMs;
        this.swingDiagnosticCounts.emitted += 1;
        const eventId = this.nextId++;
        this.recordSwing(best, 'emitted', eventId);
        const { confidence, peakTimestampMs, ...action } = best.swing;
        delete (action as { kind?: unknown }).kind; // runtime-only detector discriminant, not protocol
        const bestState = results.find((result) => result.hand === best.hand)?.state ?? 'tracked';
        events.push({
          ...this.eventBase(snapshot, confidence, bestState),
          id: eventId,
          type: 'swing',
          hand: best.hand,
          ...action,
          peakTimestampMs,
        });
      }
    }

    const footworkTracked = this.footworkGate.evaluate(snapshot).state === 'tracked';
    // Guard is upper body only: cropped hips must not turn blocking off.
    if (calibration && swingScaleReady) {
      controls = { ...controls, guard: isGuardingPose(current, calibration) };
    }

    // The torso reference in fast vertical motion manufactures wrist-relative motion that is
    // not punching — ducking reads exactly like a rising uppercut. Veto onsets while it lasts.
    const shoulderNow = this.shoulderSpeed.update(current);
    // Only the descent manufactures the observed phantom: fists resting in world while the
    // shoulders drop read as a rising extended arm — an uppercut. The speed estimate lags the
    // drop by a frame, so the veto is also enforced retroactively at confirmation below.
    const vetoOnset = shoulderNow !== undefined && shoulderNow >= REFERENCE_VETO_SPEED_SW_PER_S;
    if (vetoOnset) this.referenceVetoAtMs.push(snapshot.timestampMs);
    while (this.referenceVetoAtMs[0] && snapshot.timestampMs - this.referenceVetoAtMs[0] > 600)
      this.referenceVetoAtMs.shift();
    const confirmed: Extract<SportActionEvent, { type: 'punch' }>[] = [];
    const punchSuppressions: PunchSuppressionDiagnostic[] = [];
    const onsets: { hand: Hand; opening: number; confidence: number; state: TrackingState }[] = [];
    const rejectPunch = (
      hand: Hand,
      confidence: number,
      state: TrackingState,
      onsetTimestampMs: number,
      reason: Extract<SportActionEvent, { type: 'punch-rejected' }>['reason'],
      measurement: PunchMeasurement,
    ): void => {
      events.push({
        ...this.eventBase(snapshot, confidence, state),
        id: this.nextId++,
        type: 'punch-rejected',
        hand,
        onsetTimestampMs,
        reason,
        measurement,
      });
    };
    for (const { hand, elbow, wrist, gate, detector } of this.punches) {
      const tracking = gate.evaluate(
        snapshot,
        worldHipsVisible(snapshot) ? [11, 12, 23, 24, elbow, wrist] : [11, 12, elbow, wrist],
        'world',
      );
      if (tracking.state === 'lost' || !swingScaleReady) detector.reset();
      else if (tracking.state === 'degraded') detector.interruptRearm();
      if (!calibration || !swingScaleReady || tracking.state === 'lost') continue;
      const output = detector.update(current, calibration, vetoOnset);
      if (output?.kind === 'onset') {
        this.punchInFlight.start(hand, snapshot.timestampMs);
        onsets.push({ hand, opening: output.elbowOpeningRate, confidence: tracking.confidence, state: tracking.state });
      } else if (output?.kind === 'rejected') {
        this.punchInFlight.end(hand);
        const vetoed = this.referenceVetoAtMs.some(
          (at) => at >= output.onsetTimestampMs - 100 && at <= output.onsetTimestampMs + 150,
        );
        rejectPunch(
          hand,
          tracking.confidence,
          tracking.state,
          output.onsetTimestampMs,
          vetoed ? 'torso-motion' : output.reason,
          output.measurement,
        );
      } else if (output?.kind === 'confirmed') {
        const { power01, confidence, peakTimestampMs, onsetTimestampMs, measurement } = output;
        const classification = classifyPunch(measurement);
        this.punchInFlight.end(hand);
        // The shoulder speed lags a drop by about a frame, so the onset race is judged here too.
        if (this.referenceVetoAtMs.some((at) => at >= onsetTimestampMs - 100 && at <= onsetTimestampMs + 150)) {
          rejectPunch(hand, confidence, tracking.state, onsetTimestampMs, 'torso-motion', measurement);
          continue;
        }
        confirmed.push({
          ...this.eventBase(snapshot, confidence, tracking.state),
          id: 0,
          type: 'punch',
          hand,
          power01,
          peakTimestampMs,
          onsetTimestampMs,
          punchKind: classification.punchKind,
          punchTargetZone: classification.targetZone,
          measurement,
        });
      }
    }
    // A second arm only replaces an onset from the same sample when its extension is stronger.
    onsets.sort((a, b) => b.opening - a.opening);
    for (const onset of onsets) {
      const last = this.lastOnset;
      if (
        last &&
        last.hand !== onset.hand &&
        snapshot.timestampMs - last.atMs < PUNCH_ONSET_ECHO_MS &&
        onset.opening <= last.opening
      ) {
        punchSuppressions.push({
          type: 'onset-echo',
          hand: onset.hand,
          pairedHand: last.hand,
          onsetTimestampMs: snapshot.timestampMs,
          onsetDeltaMs: snapshot.timestampMs - last.atMs,
        });
        continue;
      }
      this.lastOnset = { hand: onset.hand, atMs: snapshot.timestampMs, opening: onset.opening };
      events.push({
        ...this.eventBase(snapshot, onset.confidence, onset.state),
        id: this.nextId++,
        type: 'punch-start',
        hand: onset.hand,
      });
    }
    // A punch can twist the trunk enough to produce a cross-arm confirmation. Similar onset and
    // peak times identify that echo; a one-two with separated starts keeps both events.
    confirmed.sort((a, b) => travelOf(b) - travelOf(a));
    const accepted: typeof confirmed = [];
    for (const punch of confirmed) {
      const { hand, onsetTimestampMs, peakTimestampMs } = punch;
      const last = this.lastPunch;
      // Peak overlap alone would erase fast one-twos; require matching starts as well.
      const sharedPeak = last !== undefined && Math.abs(peakTimestampMs - last.peakMs) < PUNCH_ECHO_MS;
      const sharedOnset = last !== undefined && Math.abs(onsetTimestampMs - last.onsetMs) < PUNCH_ONSET_ECHO_MS;
      if (last && last.hand !== hand && sharedPeak && sharedOnset) {
        punchSuppressions.push({
          type: 'confirmation-echo',
          hand,
          pairedHand: last.hand,
          onsetTimestampMs,
          peakTimestampMs,
          onsetDeltaMs: onsetTimestampMs - last.onsetMs,
          peakDeltaMs: peakTimestampMs - last.peakMs,
        });
        continue;
      }
      this.lastPunch = { hand, onsetMs: onsetTimestampMs, peakMs: peakTimestampMs };
      accepted.push(punch);
    }
    // Travel decides which arm wins echo arbitration; physical peak time decides game order.
    accepted.sort(comparePunchesByPeak);
    const latest = accepted.at(-1);
    if (latest)
      this.lastPunch = { hand: latest.hand, onsetMs: latest.onsetTimestampMs, peakMs: latest.peakTimestampMs };
    for (const punch of accepted) {
      events.push({ ...punch, id: this.nextId++ });
    }

    // Read after the punch detectors, so the frame of a punch onset is already frozen.
    const punching = this.punchInFlight.active(snapshot.timestampMs);
    // Boxing's footwork signals need the calibrated neutral, and read the torso the vertical channel does.
    if (calibration && (calibration.readiness?.neutral01 ?? 1) >= 0.65 && footworkTracked) {
      this.dodge.update(current, calibration);
      const depth = this.ringDepth.update(current, calibration, punching);
      if (depth !== undefined) controls = { ...controls, ringDepthMove: depth, ringDepth01: this.ringDepth.approach01 };
      const dash = this.lateralDash.update(current, punching);
      if (dash !== undefined) controls = { ...controls, lateralDash: dash };
    }

    // Dodges are judged against the body itself; the position tracker above only gives calibration context.
    const dodging = this.bodyDodge.update(current, punching);
    if (dodging) controls = { ...controls, dodgeZone: dodging.zone, duck: dodging.duck };
    const progress = dodging ? this.bodyDodge.progress : { lean: 0, drop01: 0 };
    controls = { ...controls, avatar: { ...progress, ...this.armPoses.read(current) } };

    return {
      snapshot: current,
      events,
      controls,
      rawEffort,
      locomotion,
      effortSampleAtMs: this.intensity.sampleAtMs,
      armMotions: this.arms.flatMap((arm) => arm.update(current) ?? []),
      swingTracking: {
        scaleReady: swingScaleReady,
        wrists: results.map(({ hand, tracked, pending }) => ({
          hand,
          tracked,
          pending,
          arbitrating: this.heldSwing?.hand === hand,
        })),
      },
      punchSuppressions,
    };
  }

  /**
   * The lane zone the tracker currently believes the body occupies. Calibration uses it as
   * context: while the zone is center no lane is held, so band displacements are stance rather
   * than control input. One frame stale by the time the next calibration update consumes it,
   * which is meaningless for a statistical admission decision.
   */
  /** Aggregated punch confirmation diagnostics, keyed by hand, for evaluation harnesses. */
  get punchDiagnostics(): Readonly<Record<Hand, PunchDiagnostics>> {
    return Object.fromEntries(this.punches.map(({ hand, detector }) => [hand, detector.diagnostics])) as Record<
      Hand,
      PunchDiagnostics
    >;
  }

  private recordSwing(candidate: SwingCandidate, disposition: SwingDisposition, eventId?: number): void {
    if (disposition === 'tracking-loss') this.swingDiagnosticCounts.droppedByTrackingLoss += 1;
    if (disposition === 'calibration-loss') this.swingDiagnosticCounts.droppedByCalibration += 1;
    this.recentSwingDiagnostics.push({
      id: this.nextSwingDiagnosticId++,
      ...(eventId === undefined ? {} : { eventId }),
      hand: candidate.hand,
      side: candidate.swing.side,
      peakTimestampMs: candidate.swing.peakTimestampMs,
      power01: candidate.swing.power01,
      measurement: candidate.swing.measurement,
      disposition,
    });
    if (this.recentSwingDiagnostics.length > 100) this.recentSwingDiagnostics.shift();
  }

  get laneZone(): -1 | 0 | 1 {
    return this.lanePosition.currentZone;
  }

  get dodgeZone(): -1 | 0 | 1 {
    return this.dodge.currentZone;
  }

  /**
   * The sprint event a blackout frame still owes the game: the last measured speed carried
   * forward with exponential damping, or nothing once the coast has run out — the final
   * stop is emitted by the caller through stopSprint, exactly once.
   */
  private coastSprint(
    snapshot: PoseSnapshot,
    torsoTracking: { state: TrackingState; confidence: number },
  ): (SportActionEvent & { type: 'sprint' }) | undefined {
    if (!this.coast || !this.sprinting) return undefined;
    const sinceMeasured = snapshot.timestampMs - this.coast.measuredAt;
    const speed01 = this.coast.speed01 * 0.5 ** (sinceMeasured / COAST_HALF_LIFE_MS);
    if (sinceMeasured > COAST_TIMEOUT_MS || speed01 < COAST_MIN_SPEED01) return undefined;
    const cadenceSpm = this.coast.cadenceSpm * 0.5 ** (sinceMeasured / COAST_HALF_LIFE_MS);
    return {
      timestampMs: snapshot.timestampMs,
      confidence: torsoTracking.confidence,
      trackingState: torsoTracking.state,
      source: 'cv',
      id: this.nextId++,
      type: 'sprint',
      speed01,
      cadenceSpm,
    };
  }

  /** A new run: the player may be standing somewhere else, so the lane center is measured again. */
  recenterLane(): void {
    this.lanePosition.reset();
  }

  /** Returns the events the game still needs, such as stopping a sprint in progress. */
  reset(timestampMs: number): SportActionEvent[] {
    const stopped = this.stopSprint(timestampMs, 0, 'lost');
    if (this.heldSwing) this.recordSwing(this.heldSwing, 'tracking-loss');
    this.swingDiagnosticCounts.pendingAbortedByTrackingLoss += this.swings.filter(({ detector }) =>
      detector.hasPending(),
    ).length;
    this.bodyGate.reset();
    this.torsoGate.reset();
    this.swings.forEach(({ gate }) => {
      gate.reset();
    });
    this.punches.forEach(({ gate }) => {
      gate.reset();
    });
    this.resetDetectors();
    this.coast = undefined;
    this.torsoConfirmed = false;
    this.torsoSampleMissingSince = undefined;
    return stopped;
  }

  private stopSprint(timestampMs: number, confidence: number, trackingState: TrackingState): SportActionEvent[] {
    if (!this.sprinting) return [];
    this.sprinting = false;
    return [
      {
        timestampMs,
        confidence,
        trackingState,
        source: 'cv',
        id: this.nextId++,
        type: 'sprint',
        speed01: 0,
        cadenceSpm: 0,
      },
    ];
  }

  private eventBase(snapshot: PoseSnapshot, confidence: number, trackingState: TrackingState) {
    return { timestampMs: snapshot.timestampMs, confidence, trackingState, source: 'cv' as const };
  }

  private resetDetectors(): void {
    this.arms.forEach((arm) => {
      arm.reset();
    });
    this.locomotionAnalyzer.reset();
    this.jump.reset();
    this.intensity.reset();
    this.torsoChannel.reset();
    this.lanePosition.reset();
    this.dodge.reset();
    this.footworkGate.reset();
    this.ringDepth.reset();
    this.lateralDash.reset();
    this.bodyDodge.reset();
    this.lastPunch = undefined;
    this.lastOnset = undefined;
    this.armPoses.reset();
    this.shoulderSpeed.reset();
    this.referenceVetoAtMs = [];
    this.punchInFlight.reset();
    this.punches.forEach(({ detector }) => {
      detector.reset();
    });
    this.swings.forEach(({ detector }) => {
      detector.reset();
    });
    this.lastSwingAt = Number.NEGATIVE_INFINITY;
    this.heldSwing = undefined;
  }
}
