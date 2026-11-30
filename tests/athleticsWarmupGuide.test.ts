// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { AthleticsGame, type AthleticsHudState } from '../src/games/athletics/AthleticsGame';
import { NO_BODY_ADVICE, type Race } from '../src/games/athletics/race';

vi.mock('../src/games/core/GameLoop', () => ({
  GameLoop: class {
    simulationClockMs = 0;
    dispose() {}
  },
}));

function warmup() {
  const huds: AthleticsHudState[] = [];
  const game = new AthleticsGame(document.createElement('canvas'), (hud) => huds.push(hud));
  const state = game as unknown as { race: Race; introTime: number; publishHud(immediate: boolean): void };
  state.introTime = 10;
  const clock = (game as unknown as { loop: { simulationClockMs: number } }).loop;
  // The publisher is rate-limited on the simulation clock.
  const read = () => {
    clock.simulationClockMs += 100;
    state.publishHud(true);
    return huds.at(-1)!;
  };
  return { game, race: state.race, read };
}

it('shows only the running guide and its instruction, and pauses it when the player leaves', () => {
  const { game, race, read } = warmup();
  try {
    expect(read().banner).toMatchObject({ cue: 'run', tone: 'defense', lost: true });
    race.setFraming(undefined);
    expect(read().banner).toMatchObject({ title: 'Boa posição', tone: 'defense' });
    race.phase = 'warmup';
    race.setFraming(undefined);
    expect(read().banner).toMatchObject({
      title: 'Corra no lugar!',
      detail: 'Repita o movimento.',
      cue: 'run',
      lost: false,
    });
    game.setFraming(undefined, true);
    expect(read().banner).toMatchObject({ detail: 'Mostre as mãos na câmera', lost: true });
    game.setFraming(NO_BODY_ADVICE);
    game.setLanguage('en');
    expect(read().banner).toMatchObject({ title: 'Run in place!', detail: 'Step into the camera view', lost: true });
  } finally {
    game.dispose();
  }
});

it('praises a warm-up the camera read, not one that ran out of retries', () => {
  const { game, race, read } = warmup();
  try {
    race.phase = 'countdown';
    expect(read().banner).toMatchObject({ title: '3' });
    expect(read().banner?.done).toBeUndefined();
    race.calibrated = true;
    expect(read().banner).toMatchObject({ title: 'Muito bem!', done: true });
    race.countdown = 1.5;
    expect(read().banner).toMatchObject({ title: '2' });
  } finally {
    game.dispose();
  }
});
