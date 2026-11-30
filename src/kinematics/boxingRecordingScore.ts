import type { Hand, PunchKind, PunchTargetZone } from '@nevergear/spatial-core';

type PunchSequenceResult = 'expected' | 'wrong-hand' | 'extra' | 'false-positive';

interface PunchConfirmationTime {
  hand: Hand;
  timestampMs: number;
  peakTimestampMs?: number;
}

type ScoredPunch<T extends PunchConfirmationTime> = T & {
  matchesExpectedHand: boolean;
  sequenceResult: PunchSequenceResult;
};

interface PunchSequenceScore<T extends PunchConfirmationTime> {
  punches: ScoredPunch<T>[];
  nextExpectedHandIndex: number;
  /** Confirmations credited toward the cue, including cues that allow either hand. */
  expectedSequenceConfirmations: number;
  /** Hand matches only; cues without an expected hand contribute zero. */
  correctHandConfirmations: number;
}

interface PunchCueAgreementScore {
  criterion: 'punch-kind' | 'target-zone';
  expected: 'straight' | 'hook' | 'uppercut' | 'body';
  basis: 'script-prompt';
  expectedReps: number;
  matchingConfirmations: number;
  mismatchedConfirmations: number;
  missedConfirmations: number;
  agreement01: number;
}

/** Scores physical peak order against the expected hand sequence or repetition count. */
export function scorePunchSequence<T extends PunchConfirmationTime>(
  expectedHands: readonly Hand[],
  expectedReps: number,
  confirmations: readonly T[],
): PunchSequenceScore<T> {
  const ordered = confirmations
    .map((confirmation, index) => ({ confirmation, index }))
    .sort((a, b) => {
      const aAt = a.confirmation.peakTimestampMs ?? a.confirmation.timestampMs;
      const bAt = b.confirmation.peakTimestampMs ?? b.confirmation.timestampMs;
      return aAt - bAt || a.index - b.index;
    });

  let nextExpectedHandIndex = 0;
  let expectedUnspecifiedHandReps = 0;
  const punches = ordered.map(({ confirmation }) => {
    if (expectedHands.length === 0) {
      if (expectedReps === 0) {
        return { ...confirmation, matchesExpectedHand: false, sequenceResult: 'false-positive' as const };
      }
      if (expectedUnspecifiedHandReps >= expectedReps) {
        return { ...confirmation, matchesExpectedHand: true, sequenceResult: 'extra' as const };
      }
      expectedUnspecifiedHandReps += 1;
      return { ...confirmation, matchesExpectedHand: true, sequenceResult: 'expected' as const };
    }

    const expectedHand = expectedHands[nextExpectedHandIndex];
    if (expectedHand === confirmation.hand) {
      nextExpectedHandIndex += 1;
      return { ...confirmation, matchesExpectedHand: true, sequenceResult: 'expected' as const };
    }

    if (expectedHand === undefined && expectedHands.includes(confirmation.hand)) {
      return { ...confirmation, matchesExpectedHand: true, sequenceResult: 'extra' as const };
    }

    return { ...confirmation, matchesExpectedHand: false, sequenceResult: 'wrong-hand' as const };
  });

  const expectedSequenceConfirmations = punches.filter(({ sequenceResult }) => sequenceResult === 'expected').length;
  return {
    punches,
    nextExpectedHandIndex,
    expectedSequenceConfirmations,
    correctHandConfirmations: expectedHands.length > 0 ? expectedSequenceConfirmations : 0,
  };
}

/** Compares expected sequence slots with the recording prompt; this is not labeled classifier accuracy. */
export function scorePunchCueAgreement<T extends PunchConfirmationTime & { kind: PunchKind; target: PunchTargetZone }>(
  cue: string,
  expectedReps: number,
  punches: readonly ScoredPunch<T>[],
): PunchCueAgreementScore | undefined {
  let criterion: PunchCueAgreementScore['criterion'];
  let expected: PunchCueAgreementScore['expected'];
  switch (cue) {
    case 'jab':
    case 'cross':
      criterion = 'punch-kind';
      expected = 'straight';
      break;
    case 'hook':
      criterion = 'punch-kind';
      expected = 'hook';
      break;
    case 'uppercut':
      criterion = 'punch-kind';
      expected = 'uppercut';
      break;
    case 'bodyshot':
      criterion = 'target-zone';
      expected = 'body';
      break;
    default:
      return undefined;
  }

  const expectedPunches = punches.filter(({ sequenceResult }) => sequenceResult === 'expected');
  const matchingConfirmations = expectedPunches.filter((punch) =>
    criterion === 'punch-kind' ? punch.kind === expected : punch.target === expected,
  ).length;
  const mismatchedConfirmations = expectedPunches.length - matchingConfirmations;
  const missedConfirmations = Math.max(0, expectedReps - expectedPunches.length);
  return {
    criterion,
    expected,
    basis: 'script-prompt',
    expectedReps,
    matchingConfirmations,
    mismatchedConfirmations,
    missedConfirmations,
    agreement01: expectedReps > 0 ? matchingConfirmations / expectedReps : 0,
  };
}
