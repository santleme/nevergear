// @vitest-environment happy-dom
/**
 * docs/auto-upgrade.md: a segment is sent after each tennis point, each boxing round, and at the
 * end of a race or a match — including boxing training, which is where a player spends their first
 * sessions and has no rounds at all. This tests the pure key the UI compares between publishes.
 */
import { describe, expect, it } from 'vitest';
import { checkpointKey } from '../src/ui/gameCheckpoint';
import type { GameHudState } from '../src/games/core/hud';

const base: GameHudState = { score: 0, label: '', speed01: 0, status: '' };

describe('checkpointKey', () => {
  it('is empty until there is a result to send', () => {
    expect(checkpointKey(base)).toBe('');
    expect(checkpointKey({ ...base, boxing: { segmentRound: 1 } })).toBe('1');
  });

  it('advances with the tennis scoreboard and names the winner', () => {
    const tennis = (points: string, winner: 'player' | null) => ({
      ...base,
      tennis: {
        points: { player: points, opponent: '0' },
        games: { player: 0, opponent: 0 },
        server: 'player' as const,
        winner,
        secondServe: false,
        restart01: 0,
      },
    });
    expect(checkpointKey(tennis('15', null))).toBe(
      JSON.stringify([{ player: '15', opponent: '0' }, { player: 0, opponent: 0 }, null]),
    );
    expect(checkpointKey(tennis('15', 'player'))).toContain('"player"');
  });

  it('reports a finished race and a finished boxing training mode', () => {
    expect(checkpointKey({ ...base, finished: { restart01: 0 } as never })).toBe('finished');
    const training = (score: number, selectionOpen: boolean) => ({
      ...base,
      boxing: { segmentRound: 1, selectionOpen, training: { kind: 'bag' as const, score } },
    });
    // A running drill is not a result; a finished one is, and reports its final score.
    expect(checkpointKey(training(10, false))).toBe('');
    expect(checkpointKey(training(10, true))).toBe('training bag 10');
    expect(checkpointKey(training(12, true))).not.toBe(checkpointKey(training(10, true)));
  });
});
