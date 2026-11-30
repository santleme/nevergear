import type { Hand, SportActionEvent } from '../protocol';
import type { PunchDiagnostics } from '../../kinematics/punchDetector';
import type { PunchSuppressionDiagnostic } from '../../kinematics/actionPipeline';
import type { BoxingDiagnosticEvent } from '../../games/boxing/boxingDiagnostics';

export const BOXING_TRACE_SCHEMA_VERSION = 3;
export const BOXING_TRACE_WINDOW_MS = 20_000;
export const BOXING_TRACE_MAX_EVENTS = 512;

type PipelineTraceEvent =
  | { stream: 'pipeline'; type: 'punch-start'; observedAtMs: number; captureAtMs: number; actionId: number; hand: Hand }
  | {
      stream: 'pipeline';
      type: 'punch';
      observedAtMs: number;
      captureAtMs: number;
      actionId: number;
      hand: Hand;
      onsetAtMs: number;
      peakAtMs: number;
      power01: number;
      punchKind?: string;
      targetZone?: string;
    }
  | {
      stream: 'pipeline';
      type: 'punch-rejected';
      observedAtMs: number;
      captureAtMs: number;
      actionId: number;
      hand: Hand;
      onsetAtMs: number;
      reason: string;
    };

type SuppressionTraceEvent = {
  stream: 'suppression';
  type: PunchSuppressionDiagnostic['type'];
  observedAtMs: number;
  captureAtMs: number;
  hand: Hand;
  pairedHand: Hand;
  onsetDeltaMs: number;
  peakDeltaMs?: number;
};

const COUNTER_KEYS = [
  'onsets',
  'onsetSpeedOnly',
  'onsetElbowOnly',
  'onsetBothCues',
  'onsetTemporalMatches',
  'onsetSuppressed',
  'onsetRefractory',
  'confirmed',
  'timedOut',
  'missingExtension',
  'missingTravel',
  'sampleGaps',
  'invalidSamples',
  'resets',
  'resetsWithPendingPunch',
] as const satisfies readonly (keyof PunchDiagnostics)[];

type CounterKey = (typeof COUNTER_KEYS)[number];
type CounterSnapshot = Readonly<Record<CounterKey, number>>;

type DetectorTraceEvent = {
  stream: 'detector';
  type: 'counters';
  observedAtMs: number;
  /** Null for lifecycle changes that have no corresponding camera frame. */
  captureAtMs: number | null;
  hand: Hand;
  epoch: number;
  counters: CounterSnapshot;
};

type GameTraceEvent = { stream: 'game'; event: BoxingDiagnosticEvent };

export type BoxingTraceEvent = PipelineTraceEvent | SuppressionTraceEvent | DetectorTraceEvent | GameTraceEvent;

const observedAt = (event: BoxingTraceEvent): number =>
  event.stream === 'game' ? event.event.observedAtMs : event.observedAtMs;

export interface BoxingTraceRecording {
  schemaVersion: typeof BOXING_TRACE_SCHEMA_VERSION;
  sport: 'boxing';
  clock: 'performance.now';
  exportedAtMs: number;
  windowMs: typeof BOXING_TRACE_WINDOW_MS;
  events: readonly BoxingTraceEvent[];
}

/**
 * A bounded, local-only event trace for diagnosing punch feedback. It deliberately accepts
 * semantic events and counter snapshots, never poses, landmarks, measurements, photos or HUD state.
 */
export class BoxingTraceRecorder {
  private readonly events: BoxingTraceEvent[] = [];
  private readonly previousCounters: Partial<Record<Hand, CounterSnapshot>> = {};
  private readonly counterBaselines: Partial<Record<Hand, CounterSnapshot>> = {};
  private readonly previousSessionCounters: Partial<Record<Hand, CounterSnapshot>> = {};
  private readonly epochs: Record<Hand, number> = { left: 0, right: 0 };

  get size(): number {
    return this.events.length;
  }

  recordAction(event: SportActionEvent, observedAtMs: number): void {
    if (event.type === 'punch-start') {
      this.append({
        stream: 'pipeline',
        type: event.type,
        observedAtMs,
        captureAtMs: event.timestampMs,
        actionId: event.id,
        hand: event.hand,
      });
    } else if (event.type === 'punch') {
      this.append({
        stream: 'pipeline',
        type: event.type,
        observedAtMs,
        captureAtMs: event.timestampMs,
        actionId: event.id,
        hand: event.hand,
        onsetAtMs: event.onsetTimestampMs,
        peakAtMs: event.peakTimestampMs,
        power01: event.power01,
        ...(event.punchKind === undefined ? {} : { punchKind: event.punchKind }),
        ...(event.punchTargetZone === undefined ? {} : { targetZone: event.punchTargetZone }),
      });
    } else if (event.type === 'punch-rejected') {
      this.append({
        stream: 'pipeline',
        type: event.type,
        observedAtMs,
        captureAtMs: event.timestampMs,
        actionId: event.id,
        hand: event.hand,
        onsetAtMs: event.onsetTimestampMs,
        reason: event.reason,
      });
    }
  }

  recordSuppression(event: PunchSuppressionDiagnostic, observedAtMs: number): void {
    this.append({
      stream: 'suppression',
      type: event.type,
      observedAtMs,
      captureAtMs: event.onsetTimestampMs,
      hand: event.hand,
      pairedHand: event.pairedHand,
      onsetDeltaMs: event.onsetDeltaMs,
      ...(event.peakDeltaMs === undefined ? {} : { peakDeltaMs: event.peakDeltaMs }),
    });
  }

  /** Emits only on changes; epoch records an explicit rollback of diagnostic counters. */
  recordDetectorCounters(
    diagnostics: Readonly<Record<Hand, PunchDiagnostics>>,
    observedAtMs: number,
    captureAtMs: number | null,
  ): void {
    for (const hand of ['left', 'right'] as const) {
      const rawCounters = Object.fromEntries(
        COUNTER_KEYS.map((key) => [key, diagnostics[hand][key]]),
      ) as CounterSnapshot;
      const previousRaw = this.previousCounters[hand];
      const rolledBack = previousRaw !== undefined && COUNTER_KEYS.some((key) => rawCounters[key] < previousRaw[key]);
      if (!this.counterBaselines[hand] || rolledBack) {
        this.counterBaselines[hand] = rawCounters;
        if (rolledBack) this.epochs[hand] += 1;
      }

      const baseline = this.counterBaselines[hand]!;
      const counters = Object.fromEntries(
        COUNTER_KEYS.map((key) => [key, rawCounters[key] - baseline[key]]),
      ) as CounterSnapshot;
      const previousSession = this.previousSessionCounters[hand];
      this.previousCounters[hand] = rawCounters;
      if (previousSession && !rolledBack && COUNTER_KEYS.every((key) => previousSession[key] === counters[key]))
        continue;
      this.previousSessionCounters[hand] = counters;
      this.append({
        stream: 'detector',
        type: 'counters',
        observedAtMs,
        captureAtMs,
        hand,
        epoch: this.epochs[hand],
        counters,
      });
    }
  }

  recordGameEvent(event: BoxingDiagnosticEvent): void {
    const base = {
      observedAtMs: event.observedAtMs,
      actionId: event.actionId,
      hand: event.hand,
      source: event.source,
      captureAtMs: event.captureAtMs,
      ...(event.onsetCaptureAtMs === undefined ? {} : { onsetCaptureAtMs: event.onsetCaptureAtMs }),
      ...(event.peakCaptureAtMs === undefined ? {} : { peakCaptureAtMs: event.peakCaptureAtMs }),
    };

    switch (event.type) {
      case 'start':
        this.append({
          stream: 'game',
          event: {
            ...base,
            type: event.type,
            accepted: event.accepted,
            ...(event.reason ? { reason: event.reason } : {}),
          },
        });
        break;
      case 'rejection':
        this.append({
          stream: 'game',
          event: { ...base, type: event.type, accepted: event.accepted, reason: event.reason },
        });
        break;
      case 'queued':
        this.append({ stream: 'game', event: { ...base, type: event.type, queue: event.queue } });
        break;
      case 'ignored':
        this.append({ stream: 'game', event: { ...base, type: event.type, reason: event.reason } });
        break;
      case 'verdict':
        this.append({
          stream: 'game',
          event: {
            ...base,
            type: event.type,
            outcome: event.outcome,
            ...(event.reason ? { reason: event.reason } : {}),
            fightAtMs: event.fightAtMs,
            power01: event.power01,
            damage: event.damage,
            ...(event.opening ? { opening: event.opening } : {}),
            ...(event.opponentPhase ? { opponentPhase: event.opponentPhase } : {}),
            counter: event.counter,
          },
        });
        break;
      case 'impact':
        this.append({
          stream: 'game',
          event: { ...base, type: event.type, outcome: event.outcome, fightAtMs: event.fightAtMs },
        });
        break;
    }
  }

  /** Starts a session from current detector totals so first-frame changes remain observable. */
  beginSession(diagnostics: Readonly<Record<Hand, PunchDiagnostics>>, observedAtMs: number): void {
    this.clear();
    this.recordDetectorCounters(diagnostics, observedAtMs, null);
  }

  clear(): void {
    this.events.length = 0;
    delete this.previousCounters.left;
    delete this.previousCounters.right;
    delete this.counterBaselines.left;
    delete this.counterBaselines.right;
    delete this.previousSessionCounters.left;
    delete this.previousSessionCounters.right;
    this.epochs.left = 0;
    this.epochs.right = 0;
  }

  serialize(exportedAtMs: number): string {
    this.prune(exportedAtMs);
    const recording: BoxingTraceRecording = {
      schemaVersion: BOXING_TRACE_SCHEMA_VERSION,
      sport: 'boxing',
      clock: 'performance.now',
      exportedAtMs,
      windowMs: BOXING_TRACE_WINDOW_MS,
      events: this.events.map((event) =>
        event.stream === 'game'
          ? { stream: 'game', event: { ...event.event } }
          : event.stream === 'detector'
            ? { ...event, counters: { ...event.counters } }
            : { ...event },
      ),
    };
    return JSON.stringify(recording, null, 2);
  }

  private append(event: BoxingTraceEvent): void {
    const observedAtMs = observedAt(event);
    if (!Number.isFinite(observedAtMs)) return;
    this.events.push(event);
    this.prune(observedAtMs);
    while (this.events.length > BOXING_TRACE_MAX_EVENTS) this.events.shift();
  }

  private prune(nowMs: number): void {
    const cutoff = nowMs - BOXING_TRACE_WINDOW_MS;
    for (let index = this.events.length - 1; index >= 0; index -= 1) {
      if (observedAt(this.events[index]!) < cutoff) this.events.splice(index, 1);
    }
  }
}
