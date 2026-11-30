// @vitest-environment happy-dom
/**
 * Auto-upgrade segments end after each boxing round (docs/auto-upgrade.md). The HUD is the only
 * channel the recorder reads, so the round it reports must only advance once the bell break is
 * over; otherwise the segment is cut at the bell and the round it belongs to never arrives.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BoxingHudState } from '../src/games/boxing/BoxingGame';
import type { BoxingState } from '../src/games/boxing/boxingRules';

type UpdateFn = (dt: number) => void;
const loopState = vi.hoisted(() => ({ update: undefined as UpdateFn | undefined }));

vi.mock('../src/games/core/GameLoop', () => ({
  GameLoop: class {
    constructor(...args: unknown[]) {
      loopState.update = args[3] as UpdateFn;
    }
    dispose(): void {}
  },
}));

const { BoxingGame } = await import('../src/games/boxing/BoxingGame');
const { ROUND_MS } = await import('../src/games/boxing/boxingRules');
/** Matches BoxingGame's break constant; a break starts with the bell and is long enough to read. */
const ROUND_BREAK_MS = 3000;

const STEP_S = 1 / 60;
let wallMs = 0;

beforeEach(() => {
  wallMs = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => wallMs);
});
afterEach(() => vi.restoreAllMocks());

function fight() {
  const states: BoxingHudState[] = [];
  const game = new BoxingGame(
    document.createElement('canvas'),
    (state) => states.push(state),
    undefined,
    () => 0,
    { mode: 'fight' },
  );
  const run = (seconds: number) => {
    for (let step = 0; step < Math.round(seconds / STEP_S); step += 1) {
      wallMs += STEP_S * 1000;
      loopState.update!(STEP_S);
    }
  };
  game.setTracking('TRACKING'); // boxing waits for the player before counting down
  run(3); // countdown
  const internals = game as unknown as { match: BoxingState; breakMsLeft: number };
  // The recorder keys on `segmentRound`, which is what the UI compares between publishes.
  const roundsShown = () => states.map((state) => state.boxing?.segmentRound).filter((round) => round !== undefined);
  return { game, run, internals, roundsShown };
}

it('holds the previous round on the HUD until the bell break ends', () => {
  const { game, run, internals, roundsShown } = fight();
  try {
    internals.match = { ...internals.match, roundMsLeft: 1000 };
    run(1.05);
    // The bell rang: the next round starts internally, but its break is still running.
    expect(internals.match.round).toBe(2);
    expect(internals.breakMsLeft).toBeGreaterThan(0);
    expect(roundsShown().at(-1)).toBe(1);

    // A HUD publish during the break (a tracking blip republishes) must still say round 1.
    game.setTracking('SEM POSE');
    expect(roundsShown().at(-1)).toBe(1);
    game.setTracking('TRACKING');

    run(ROUND_BREAK_MS / 1000 + 0.1);
    expect(internals.breakMsLeft).toBe(0);
    expect(roundsShown().at(-1)).toBe(2);
  } finally {
    game.dispose();
  }
});

it('keeps the final round visible through the match result', () => {
  const { game, run, internals, roundsShown } = fight();
  try {
    // Last round, about to end on time: the result names the winner, never a next round.
    internals.match = { ...internals.match, round: 3, roundMsLeft: 500, roundMs: ROUND_MS } as BoxingState;
    run(0.6);
    expect(internals.match.winner).toBeDefined();
    expect(roundsShown().at(-1)).toBe(3);
  } finally {
    game.dispose();
  }
});
