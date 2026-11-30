import { describe, expect, it } from 'vitest';
import type { Hand, SportActionEvent } from '../src/cv/protocol';
import { PunchDetector, type PunchDiagnostics } from '../src/kinematics/punchDetector';
import {
  BOXING_TRACE_MAX_EVENTS,
  BOXING_TRACE_SCHEMA_VERSION,
  BoxingTraceRecorder,
  type BoxingTraceRecording,
} from '../src/cv/diagnostics/boxingTrace';
import { calibration, pose } from './fixtures/syntheticPose';

function counters(confirmed: number): PunchDiagnostics {
  return {
    onsets: confirmed,
    onsetSpeedOnly: 0,
    onsetElbowOnly: 0,
    onsetBothCues: 0,
    onsetTemporalMatches: 0,
    onsetSuppressed: 0,
    onsetRefractory: 0,
    confirmed,
    timedOut: 0,
    missingExtension: 0,
    missingTravel: 0,
    sampleGaps: 0,
    invalidSamples: 0,
    resets: 0,
    resetsWithPendingPunch: 0,
    lastOnsetSignal: { atMs: 10, lateralSpeed: 9, verticalSpeed: 8, forwardSpeed: 7, elbowOpeningRate: 6 },
  };
}

function gameEvent(observedAtMs: number) {
  return {
    type: 'ignored',
    observedAtMs,
    actionId: null,
    hand: 'right' as const,
    source: 'camera' as const,
    captureAtMs: observedAtMs,
    reason: 'inactive',
  } as const;
}

describe('BoxingTraceRecorder', () => {
  it('serializes only allowlisted punch fields, never attached pose or measurement data', () => {
    const recorder = new BoxingTraceRecorder();
    const action = {
      id: 7,
      timestampMs: 100,
      confidence: 1,
      trackingState: 'tracked',
      source: 'cv',
      type: 'punch',
      hand: 'left',
      power01: 0.8,
      peakTimestampMs: 90,
      onsetTimestampMs: 60,
      measurement: { worldLandmarks: [{ x: 1, y: 2, z: 3 }], privatePayload: 'must not be copied' },
      photos: ['must not be copied'],
    } as unknown as SportActionEvent;

    recorder.recordAction(action, 110);
    const text = recorder.serialize(120);
    const recording = JSON.parse(text) as BoxingTraceRecording;

    expect(recording).toMatchObject({
      schemaVersion: BOXING_TRACE_SCHEMA_VERSION,
      sport: 'boxing',
      clock: 'performance.now',
    });
    expect(recording.events).toHaveLength(1);
    expect(recording.events[0]).toMatchObject({
      stream: 'pipeline',
      type: 'punch',
      actionId: 7,
      hand: 'left',
      peakAtMs: 90,
    });
    expect(text).not.toContain('measurement');
    expect(text).not.toContain('worldLandmarks');
    expect(text).not.toContain('privatePayload');
    expect(text).not.toContain('photos');
  });

  it('keeps only the rolling 20-second window and caps event growth', () => {
    const recorder = new BoxingTraceRecorder();
    for (let time = 0; time < BOXING_TRACE_MAX_EVENTS + 20; time += 1) recorder.recordGameEvent(gameEvent(time));

    const recording = JSON.parse(recorder.serialize(531)) as BoxingTraceRecording;
    expect(recording.events).toHaveLength(BOXING_TRACE_MAX_EVENTS);
    expect(recording.events[0]?.stream === 'game' && recording.events[0].event.observedAtMs).toBeGreaterThanOrEqual(20);
    expect(recording.events.every((event) => event.stream !== 'game' || event.event.observedAtMs >= 20)).toBe(true);

    const rolling = new BoxingTraceRecorder();
    rolling.recordGameEvent(gameEvent(0));
    rolling.recordGameEvent(gameEvent(20_001));
    const afterWindow = JSON.parse(rolling.serialize(20_001)) as BoxingTraceRecording;
    expect(afterWindow.events).toHaveLength(1);
    expect(afterWindow.events[0]?.stream === 'game' && afterWindow.events[0].event.observedAtMs).toBe(20_001);
  });

  it('emits detector counters only when they change and tracks counter epochs', () => {
    const recorder = new BoxingTraceRecorder();
    const diagnostics = (left: number, right: number) =>
      ({ left: counters(left), right: counters(right) }) satisfies Readonly<Record<Hand, PunchDiagnostics>>;

    recorder.recordDetectorCounters(diagnostics(0, 0), 100, 100);
    recorder.recordDetectorCounters(diagnostics(0, 0), 110, 110);
    recorder.recordDetectorCounters(diagnostics(1, 0), 120, 120);
    recorder.recordDetectorCounters(diagnostics(0, 0), 130, 130);

    const recording = JSON.parse(recorder.serialize(140)) as BoxingTraceRecording;
    const left = recording.events.filter((event) => event.stream === 'detector' && event.hand === 'left');
    expect(left.map((event) => (event.stream === 'detector' ? event.epoch : -1))).toEqual([0, 0, 1]);
    expect(recording.events.filter((event) => event.stream === 'detector' && event.hand === 'right')).toHaveLength(1);
    expect(JSON.stringify(recording)).not.toContain('lastOnsetSignal');
    expect(JSON.stringify(recording)).not.toContain('forwardSpeed');
  });

  it('records a detector reset even when punch counters stay unchanged', () => {
    const recorder = new BoxingTraceRecorder();
    const detector = new PunchDetector('right');
    detector.update(pose(0), calibration());
    const snapshot = () =>
      ({ left: counters(0), right: detector.diagnostics }) satisfies Readonly<Record<Hand, PunchDiagnostics>>;
    recorder.recordDetectorCounters(snapshot(), 100, 100);
    detector.reset();
    recorder.recordDetectorCounters(snapshot(), 110, null);

    const recording = JSON.parse(recorder.serialize(120)) as BoxingTraceRecording;
    const right = recording.events.filter((event) => event.stream === 'detector' && event.hand === 'right');
    expect(right).toHaveLength(2);
    expect(right[1]).toMatchObject({
      epoch: 0,
      captureAtMs: null,
      counters: { confirmed: 0, resets: 1, resetsWithPendingPunch: 0 },
    });
  });

  it('seeds each boxing session before its first frame so initial counter changes are retained', () => {
    const recorder = new BoxingTraceRecorder();
    const diagnostics = (left: number, right: number) =>
      ({ left: counters(left), right: counters(right) }) satisfies Readonly<Record<Hand, PunchDiagnostics>>;

    recorder.recordDetectorCounters(diagnostics(2, 1), 100, 100);
    recorder.beginSession(diagnostics(7, 4), 200);
    recorder.recordDetectorCounters(diagnostics(8, 5), 300, 300);
    recorder.beginSession(diagnostics(8, 5), 400);
    recorder.recordDetectorCounters(diagnostics(9, 6), 500, 500);

    const recording = JSON.parse(recorder.serialize(510)) as BoxingTraceRecording;
    const left = recording.events.filter((event) => event.stream === 'detector' && event.hand === 'left');
    const right = recording.events.filter((event) => event.stream === 'detector' && event.hand === 'right');
    expect(left).toHaveLength(2);
    expect(right).toHaveLength(2);
    expect(left.map((event) => (event.stream === 'detector' ? event.counters.confirmed : -1))).toEqual([0, 1]);
    expect(right.map((event) => (event.stream === 'detector' ? event.counters.confirmed : -1))).toEqual([0, 1]);
    expect(left[0]).toMatchObject({ captureAtMs: null, epoch: 0, counters: { onsets: 0, confirmed: 0 } });
    expect(left[1]).toMatchObject({ epoch: 0, counters: { onsets: 1, confirmed: 1 } });
    expect(right[0]).toMatchObject({ captureAtMs: null, epoch: 0, counters: { onsets: 0, confirmed: 0 } });
    expect(right[1]).toMatchObject({ epoch: 0, counters: { onsets: 1, confirmed: 1 } });
  });
});
