// @vitest-environment happy-dom

import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SportActionEvent } from '../src/cv/protocol';
import { ProceduralAudio } from '../src/games/audio';
import { LEARNING_PUNCH_TRAVEL } from '../src/games/boxing/boxingTutorial';
import { PUNCH_THRESHOLDS } from '../src/kinematics/punchDetector';
import type { BoxingGameOptions, BoxingHudState } from '../src/games/boxing/BoxingGame';
import type { BoxingDiagnosticEvent } from '../src/games/boxing/boxingDiagnostics';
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

const STEP_S = 1 / 60;
let wallMs = 0;

beforeEach(() => {
  wallMs = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => wallMs);
});
afterEach(() => vi.restoreAllMocks());

/** With rng 0 the default opponent guards 675 ms, then winds up for 790 ms and resolves 150 ms later. */
function start(options: BoxingGameOptions = {}) {
  let hud: BoxingHudState | undefined;
  const game = new BoxingGame(
    document.createElement('canvas'),
    (state) => {
      hud = state;
    },
    undefined,
    () => 0,
    options,
  );
  const run = (seconds: number) => {
    for (let step = 0; step < Math.round(seconds / STEP_S); step += 1) {
      wallMs += STEP_S * 1000;
      loopState.update!(STEP_S);
    }
  };
  /** setTracking republishes the HUD, so it doubles as the read. */
  const read = (tracking = 'TRACKING') => {
    game.setTracking(tracking);
    return hud!;
  };
  read();
  run(3); // countdown
  const internals = game as unknown as { match: BoxingState };
  /** Fast-forwards the match instead of simulating minutes of fighting. */
  const setMatch = (patch: Partial<BoxingState>) => {
    internals.match = { ...internals.match, ...patch };
  };
  return { game, run, read, setMatch };
}

function punch(peakTimestampMs: number): Extract<SportActionEvent, { type: 'punch' }> {
  return {
    id: 1,
    timestampMs: peakTimestampMs,
    confidence: 1,
    trackingState: 'tracked',
    source: 'cv',
    type: 'punch',
    hand: 'right',
    power01: 1,
    peakTimestampMs,
    onsetTimestampMs: peakTimestampMs - 100,
  };
}

let jabId = 100;
function jab(): SportActionEvent {
  jabId += 1;
  return { ...punch(wallMs), id: jabId, power01: 0.65 };
}

describe('BoxingGame', () => {
  it('does not republish an unchanged HUD on repeated timer ticks', () => {
    const states: BoxingHudState[] = [];
    const game = new BoxingGame(document.createElement('canvas'), (state) => states.push(state));
    const internals = game as unknown as { publishHud: () => void; status: string };
    internals.publishHud();
    expect(states).toHaveLength(1);

    for (let tick = 0; tick < 10; tick += 1) internals.publishHud();
    expect(states).toHaveLength(1);

    internals.status = 'Novo estado';
    internals.publishHud();
    expect(states).toHaveLength(2);
    expect(states[1]!.status).toBe('Novo estado');
    game.dispose();
  });

  it('publishes and holds the final fight result for Iron Man', () => {
    const { game, run, read, setMatch } = start({ holdResult: true });
    expect(read().boxing.winner).toBeUndefined();
    setMatch({ winner: 'draw' });
    expect(read().boxing.winner).toBe('draw');
    run(12);
    expect(read().boxing.winner).toBe('draw');
    game.dispose();
  });

  it('hits a player who stays in the targeted zone', () => {
    const { run, read } = start();
    run(1.95);
    expect(read().label).toBe('90 × 100');
  });

  it('lets a body lean dodge the telegraphed punch', () => {
    const { game, run, read } = start();
    run(1); // the windup has aimed at the center
    game.setDodgeZone(1);
    run(0.95);
    expect(read().label).toBe('100 × 100');
    expect(read().feedback?.text).toBe('ESQUIVOU! AGORA!');
  });

  it('blocks a punch into the guard and lands one during the windup', () => {
    const { game, run, read } = start();
    run(0.3);
    game.onAction(punch(wallMs));
    expect(read().label).toBe('100 × 100');
    expect(read().feedback).toMatchObject({ text: 'BLOQUEADO', kind: 'blocked' });
    run(0.7);
    game.onAction(punch(wallMs));
    expect(read().label).toBe('100 × 88');
    expect(read().feedback).toMatchObject({ text: 'EM CHEIO!', kind: 'good' });
  });

  it('judges the punch at its peak, not at its arrival', () => {
    const { game, run, read } = start();
    run(0.9); // 200 ms into the windup
    game.onAction(punch(wallMs - 350)); // peaked while the guard was still up
    expect(read().label).toBe('100 × 100');
  });

  it('never damages on the unconfirmed onset', () => {
    const { game, run, read } = start();
    run(1);
    game.onAction({
      id: 1,
      timestampMs: wallMs,
      confidence: 1,
      trackingState: 'tracked',
      source: 'cv',
      type: 'punch-start',
      hand: 'left',
    });
    expect(read().label).toBe('100 × 100');
  });

  it('freezes the fight on lost pose and drops punches thrown meanwhile', () => {
    const { game, run, read } = start();
    run(0.1); // RunGate's 1 s grace still runs, so lose the pose before the first impact
    game.setTracking('SEM POSE');
    run(1.1);
    expect(read('SEM POSE').banner?.title).toBe('PAUSA');
    const frozen = read('SEM POSE').boxing;
    const thrownWhilePaused = wallMs;
    game.onAction(punch(thrownWhilePaused));
    run(10);
    expect(read('SEM POSE')).toMatchObject({ label: '100 × 100', boxing: frozen });
    wallMs += STEP_S * 1000;
    read(); // the player is back
    game.onAction(punch(thrownWhilePaused));
    expect(read().label).toBe('100 × 100');
  });

  it('keeps the slow camera warning visible during the tutorial warm-up', () => {
    const { game, run, read } = start({ mode: 'tutorial' });
    const internals = game as unknown as {
      cameraRate: { slow: boolean };
      loop: { simulationClockMs: number };
      tutorial: { index: number };
    };
    internals.loop.simulationClockMs = 0;
    for (let sample = 0; sample < 72; sample += 1) {
      game.setPoseTracking('TRACKING', wallMs);
      run(0.15);
    }

    expect(internals.cameraRate.slow).toBe(true);
    expect(read().notice).toBe('Câmera lenta: feche outros programas');
    game.setLanguage('en');
    internals.tutorial.index = 3;
    internals.loop.simulationClockMs = 20_000;
    expect(read()).toMatchObject({
      banner: { title: 'LEAN RIGHT!' },
      notice: 'Slow camera: close other programs',
    });
    game.dispose();
  });

  describe('at the bell', () => {
    it('judges a punch that peaked before the bell and arrives during the break', () => {
      const { game, run, read, setMatch } = start();
      setMatch({ roundMsLeft: 1000 }); // the bell falls inside the windup
      run(1.05);
      expect(read().banner?.detail).toBe('Intervalo');
      game.onAction(punch(wallMs - 100));
      expect(read().label).toBe('100 × 88');
    });

    it('ignores a punch thrown after the bell, or too long before it', () => {
      const { game, run, read, setMatch } = start();
      setMatch({ roundMsLeft: 1000 });
      run(1.2);
      game.onAction(punch(wallMs));
      game.onAction(punch(wallMs - 800));
      expect(read().label).toBe('100 × 100');
    });

    it('lets a late punch overturn the decision of the final bell', () => {
      const { game, run, read, setMatch } = start();
      setMatch({ round: 3, roundMsLeft: 1000, playerHp: 90 });
      run(1.05);
      expect(read().banner?.title).toBe('Adversário venceu');
      game.onAction(punch(wallMs - 100));
      expect(read()).toMatchObject({ label: '90 × 88', banner: { title: 'VOCÊ VENCEU!' } });
    });

    it('lets a late punch knock out after the final bell', () => {
      const { game, run, read, setMatch } = start();
      setMatch({ round: 3, roundMsLeft: 1000, opponentHp: 5 });
      run(1.05);
      game.onAction(punch(wallMs - 100));
      expect(read().label).toBe('100 × 0');
      expect(read().feedback?.text).toBe('NOCAUTE!');
    });

    it('lands an opponent punch whose impact preceded the bell', () => {
      const { run, read, setMatch } = start();
      setMatch({ round: 3, roundMsLeft: 1733 }); // impact ~1500 ms, resolution ~1650 ms
      run(2.25); // wait for both defense grace and the late-confirmation watermark
      expect(read()).toMatchObject({ label: '90 × 100', banner: { title: 'Adversário venceu' } });
    });

    it('waits for the complete defense window when impact precedes the bell', () => {
      const { game, run, read, setMatch } = start();
      setMatch({ round: 3, roundMsLeft: 1733 });
      run(1.74);
      expect(read().label).toBe('100 × 100');
      game.setGuard(true);
      run(0.5);
      expect(read().label).toBe('99 × 100');
      expect(read().feedback?.text).toBe('DEFENDEU');
      run(0.2);
      expect(read().label).toBe('99 × 100');
    });

    it('warns to dodge throughout the preparation', () => {
      const { run, read } = start();
      run(1);
      expect(read().banner).toMatchObject({ title: 'SAIA DE LADO!' });
    });

    it('saves the player when the bell precedes the impact', () => {
      const { run, read, setMatch } = start();
      setMatch({ roundMsLeft: 1400 });
      run(2);
      expect(read().label).toBe('100 × 100');
    });
  });
});

/** Dodges the first punch (impact ~1650 ms, resolved ~1800 ms) and leaves the fight just after it. */
function dodgeFirst(options: BoxingGameOptions = {}) {
  const fight = start(options);
  fight.run(1);
  fight.game.setDodgeZone(1);
  fight.run(0.85);
  return fight;
}

describe('BoxingGame counter window', () => {
  it('boosts the first punch after a dodge, once', () => {
    const { game, read } = dodgeFirst();
    game.onAction(punch(wallMs));
    expect(read()).toMatchObject({ label: '100 × 82', feedback: { text: 'CONTRA-ATAQUE!' } });
    game.onAction(punch(wallMs));
    expect(read()).toMatchObject({ label: '100 × 70', feedback: { text: 'EM CHEIO!' } });
  });

  it('gives a same-frame one-two bonus to the earlier physical peak', () => {
    const diagnostics: BoxingDiagnosticEvent[] = [];
    const { game } = dodgeFirst({ onDiagnosticEvent: (event) => diagnostics.push(event) });
    const event = (id: number, hand: 'left' | 'right', power01: number, peakTimestampMs: number): SportActionEvent => ({
      ...punch(peakTimestampMs),
      id,
      timestampMs: wallMs,
      hand,
      power01,
      onsetTimestampMs: peakTimestampMs - 120,
    });

    game.onAction(event(1, 'left', 0.625, wallMs - 53));
    game.onAction(event(2, 'right', 1, wallMs - 20));

    const verdicts = diagnostics.filter((entry) => entry.type === 'verdict');
    expect(
      verdicts.map(
        (entry) =>
          entry.type === 'verdict' && {
            hand: entry.hand,
            damage: entry.damage,
            counter: entry.counter,
          },
      ),
    ).toEqual([
      { hand: 'left', damage: 14, counter: true },
      { hand: 'right', damage: 12, counter: false },
    ]);
    game.dispose();
  });

  it('goes through the guard while the window lasts, and not after it', () => {
    const inside = dodgeFirst();
    inside.run(0.8); // the opponent has recovered and covered up again
    inside.game.onAction(punch(wallMs));
    expect(inside.read().label).toBe('100 × 82');

    const outside = dodgeFirst();
    outside.run(1.2);
    outside.game.onAction(punch(wallMs));
    expect(outside.read().label).toBe('100 × 100');
  });
});

describe('BoxingGame guard', () => {
  it('takes the camera guard and forgets it when the camera has no opinion', () => {
    const { game, run, read } = start();
    game.setGuard(true);
    run(1.95);
    expect(read().label).toBe('99 × 100');
    game.setGuard(undefined);
    run(2.45);
    expect(read().label).toBe('89 × 100');
  });

  it('opens no counter window for a guarded punch', () => {
    const { game, run, read } = start();
    game.setGuard(true);
    run(2.65); // blocked, then the opponent is back in guard
    game.onAction(punch(wallMs));
    expect(read().label).toBe('99 × 100');
  });

  it('publishes the scoreboard', () => {
    const { run, read } = start();
    run(1.95);
    expect(read().boxing).toEqual({
      streak: 0,
      playerHp: 90,
      opponentHp: 100,
      maxHp: 100,
      round: 1,
      rounds: 3,
      secondsLeft: 59,
      segmentRound: 1,
    });
  });
});

describe('BoxingGame before tracking starts', () => {
  it('waits for the player instead of letting the opponent hit an undefended boxer', () => {
    let state: BoxingHudState | undefined;
    const game = new BoxingGame(
      document.createElement('canvas'),
      (next) => {
        state = next;
      },
      undefined,
      () => 0,
    );
    const run = (seconds: number) => {
      for (let step = 0; step < Math.round(seconds / STEP_S); step += 1) {
        wallMs += STEP_S * 1000;
        loopState.update!(STEP_S);
      }
    };
    game.setTracking('SEM POSE');
    run(20);
    expect(state!.boxing).toMatchObject({ playerHp: 100, secondsLeft: 60 });
    expect(state!.banner).toMatchObject({ title: 'CÂMERA', detail: 'Entre no quadro para começar' });
    game.setLanguage('en');
    run(0.1);
    expect(state!.banner).toMatchObject({ title: 'CAMERA', detail: 'Step into frame to start' });
    game.setTracking('TRACKING');
    run(0.1);
    expect(state!.banner?.title).toBe('3');
    run(5);
    expect(state!.boxing.secondsLeft).toBeLessThan(60);
    game.dispose();
  });
});

describe('BoxingGame footwork', () => {
  type Spot = { x: number; z: number };
  const spots = (game: object) => game as unknown as { playerPos: Spot; opponentPos: Spot };
  const gap = (game: object) => {
    const { playerPos, opponentPos } = spots(game);
    return Math.hypot(playerPos.x - opponentPos.x, playerPos.z - opponentPos.z);
  };
  const walk = (fight: ReturnType<typeof start>, speed: number, seconds: number) => {
    fight.game.setDepthSpeed(speed);
    fight.run(seconds);
    fight.game.setDepthSpeed(undefined);
  };

  it('walks in and back while the body keeps stepping', () => {
    const fight = start();
    walk(fight, 1, 1);
    expect(gap(fight.game)).toBeLessThan(2.1);
    const close = gap(fight.game);
    walk(fight, -1, 0.6);
    expect(gap(fight.game)).toBeGreaterThan(close + 0.3);
  });

  it('stays inside the ropes and off the opponent', () => {
    const fight = start();
    for (const [depth, lean] of [
      [-1, 0],
      [0, -1],
      [0, 1],
      [1, 0],
    ] as const) {
      fight.game.setDodgeZone(lean);
      walk(fight, depth, 8);
      const { playerPos, opponentPos } = spots(fight.game);
      for (const value of [playerPos.x, playerPos.z, opponentPos.x, opponentPos.z]) {
        expect(Math.abs(value)).toBeLessThanOrEqual(2.55);
      }
      expect(gap(fight.game)).toBeGreaterThanOrEqual(1.45 - 1e-6);
    }
  });

  it('misses from out of range, until the opponent walks in', () => {
    const fight = start();
    const state = fight.game as unknown as { playerPos: Spot; opponentMotion: { position: Spot } };
    state.playerPos = { x: 0, z: 2 };
    state.opponentMotion.position = { x: 0, z: -2 };
    fight.run(0.1);
    expect(gap(fight.game)).toBeGreaterThan(2.95);
    fight.game.onAction(jab());
    expect(fight.read()).toMatchObject({ label: '100 × 100', feedback: { text: 'LONGE DEMAIS' } });
    fight.run(2);
    expect(gap(fight.game)).toBeLessThanOrEqual(2.95);
  });

  it('lets the player step out of an opponent punch', () => {
    const fight = start();
    fight.run(0.8); // first windup has begun
    fight.game.setDepthSpeed(-1);
    fight.run(1);
    expect(fight.read()).toMatchObject({ label: '100 × 100', feedback: { text: 'LONGE DEMAIS' } });
  });

  it('circles only on a lean that is held, and stops when the camera loses its opinion', () => {
    const fight = start();
    fight.game.setDodgeZone(1);
    fight.run(0.3);
    expect(spots(fight.game).playerPos.x).toBe(0);
    fight.run(0.5);
    const { x } = spots(fight.game).playerPos;
    expect(x).toBeGreaterThan(0.1);
    fight.game.setDodgeZone(undefined);
    fight.run(0.5);
    expect(spots(fight.game).playerPos.x).toBe(x);
  });

  it('follows the camera depth step', () => {
    const fight = start();
    fight.game.setDepthMove(1);
    fight.run(0.5);
    expect(gap(fight.game)).toBeLessThan(2.5);
  });

  it('recenters both fighters for the next round', () => {
    const fight = start();
    fight.game.setDodgeZone(1);
    fight.run(0.8);
    expect(spots(fight.game).playerPos.x).toBeGreaterThan(0.1);
    fight.game.setDodgeZone(0);
    fight.setMatch({ roundMsLeft: 100 });
    fight.run(3.2); // bell and break
    expect(spots(fight.game)).toMatchObject({ playerPos: { x: 0, z: 1.85 } });
    expect(gap(fight.game)).toBeCloseTo(2.7);
  });
});

describe('BoxingGame body controls and animation', () => {
  type Spot = { x: number; z: number };
  const internals = (game: object) =>
    game as unknown as {
      playerPos: Spot;
      opponentPos: Spot;
      opponentMotion: { position: Spot; velocity: Spot; clockS: number };
      opponentBoxer: { setState(state: string, hand?: string): void };
      camera: { position: Spot };
    };
  const gap = (game: object) => {
    const { playerPos, opponentPos } = internals(game);
    return Math.hypot(playerPos.x - opponentPos.x, playerPos.z - opponentPos.z);
  };
  /** Arc length of the player around the (motionless, in bag mode) opponent. */
  const arc = (game: object) => {
    const { playerPos, opponentPos } = internals(game);
    return Math.atan2(playerPos.x - opponentPos.x, playerPos.z - opponentPos.z) * gap(game);
  };

  it('walks in proportionally to the depth speed, which overrides the depth step', () => {
    const advance = (speed: number) => {
      const fight = start({ mode: 'bag' });
      const before = gap(fight.game);
      fight.game.setDepthMove(-1);
      fight.game.setDepthSpeed(speed);
      fight.run(0.3);
      return before - gap(fight.game);
    };
    expect(advance(0.5)).toBeGreaterThan(0.05);
    expect(advance(1)).toBeCloseTo(2 * advance(0.5), 5);
    expect(advance(0)).toBe(0);
  });

  it('falls back to the depth step once the depth speed has no opinion', () => {
    const fight = start({ mode: 'bag' });
    const before = gap(fight.game);
    fight.game.setDepthSpeed(1);
    fight.game.setDepthSpeed(undefined);
    fight.game.setDepthMove(-1);
    fight.run(0.3);
    expect(gap(fight.game)).toBeGreaterThan(before + 0.1);
  });

  it.each([-1, 1] as const)('sidesteps once per dash rising edge (%s)', (side) => {
    const fight = start({ mode: 'bag' });
    const distance = gap(fight.game);
    const hold = (seconds: number) => {
      for (let step = 0; step < Math.round(seconds / STEP_S); step += 1) {
        fight.game.setLateralDash(side);
        fight.run(STEP_S);
      }
    };
    hold(1);
    expect(arc(fight.game)).toBeCloseTo(side * 0.6, 5);
    expect(gap(fight.game)).toBeCloseTo(distance, 5);

    fight.game.setLateralDash(0);
    hold(0.5);
    expect(arc(fight.game)).toBeCloseTo(side * 1.2, 5);
  });

  it('ignores a second hop inside the refractory', () => {
    const fight = start({ mode: 'bag' });
    fight.game.setLateralDash(1);
    fight.run(0.2);
    fight.game.setLateralDash(0);
    fight.game.setLateralDash(1);
    fight.run(0.5);
    expect(arc(fight.game)).toBeCloseTo(0.6, 5);
  });

  it('winds up and punches with the hand the AI chose', () => {
    const { game, run } = start(); // rng 0 picks the left hand
    const setState = vi.spyOn(internals(game).opponentBoxer, 'setState');
    run(1);
    expect(setState).toHaveBeenLastCalledWith('windup', 'left', 'straight');
    run(0.4);
    expect(setState).toHaveBeenLastCalledWith('punch', 'left', 'straight');
  });

  it('shows the recover pose while the AI recovers', () => {
    const { game, run } = start();
    const setState = vi.spyOn(internals(game).opponentBoxer, 'setState');
    run(1.8);
    expect(setState).toHaveBeenLastCalledWith('recover', undefined, undefined);
  });

  it('starts the next round with a fresh opponent motion', () => {
    const { game, run, setMatch } = start();
    run(0.3);
    setMatch({ roundMsLeft: 100 });
    run(0.2);
    expect(internals(game).opponentMotion.clockS).toBeGreaterThan(0);
    run(2.89); // stop right as the break ends
    for (let step = 0; step < 20 && internals(game).opponentMotion.clockS > 0; step += 1) run(STEP_S);
    expect(internals(game).opponentMotion).toMatchObject({
      position: { x: 0, z: -0.85 },
      velocity: { x: 0, z: 0 },
      clockS: 0,
    });
  });

  it('eases the camera after the player instead of snapping to it', () => {
    const { game, run } = start({ mode: 'bag' });
    const before = internals(game).camera.position.z;
    internals(game).playerPos = { x: 0, z: 2.4 };
    run(STEP_S);
    expect(internals(game).camera.position.z).toBeGreaterThan(before);
    expect(internals(game).camera.position.z).toBeLessThan(4.25);
    run(1);
    // 1.85 m behind the player.
    expect(internals(game).camera.position.z).toBeCloseTo(4.25, 3);
  });

  it('shows the player boxer between a higher camera and the opponent, and moves it with the dodge', () => {
    const { game, run } = start();
    const view = game as unknown as {
      playerBoxer: { root: { position: { x: number; y: number; z: number } } };
      camera: { position: { x: number; y: number; z: number } };
      opponentMotion: { position: { z: number } };
    };
    run(1);
    const body = view.playerBoxer.root.position;
    const standing = { x: body.x, y: body.y };
    expect(view.camera.position.z).toBeGreaterThan(body.z + 1);
    expect(body.z).toBeGreaterThan(view.opponentMotion.position.z);
    expect(view.camera.position.y - body.y).toBeGreaterThan(2);
    game.setDodgeZone(1);
    game.setDuck(true);
    run(0.5);
    expect(Math.abs(body.x - standing.x)).toBeGreaterThan(0.4);
    expect(body.y).toBeLessThan(standing.y - 0.3);
    expect(Math.abs(view.camera.position.x - body.x)).toBeGreaterThan(0.2);
  });

  it('freezes the glove at impact without freezing the fight clock', () => {
    const { game, run } = start();
    const state = game as unknown as { fightMs: number; animTimeS: number };
    run(1);
    const { fightMs, animTimeS } = state;
    game.onAction(jab()); // lands during the windup
    run(0.2);
    expect(state.fightMs - fightMs).toBeCloseTo(200, 5);
    expect(state.animTimeS - animTimeS).toBeCloseTo(0.2 - 0.06, 5);
  });

  it('sparks and flashes the struck boxer on the frame the glove arrives, not when it is thrown', () => {
    const { game, run } = start();
    run(1);
    const internals = game as unknown as {
      opponentBoxer: { flashHit(strength01?: number): void };
      sparks: { spawn(...args: unknown[]): void };
    };
    const flash = vi.spyOn(internals.opponentBoxer, 'flashHit');
    const spark = vi.spyOn(internals.sparks, 'spawn');
    const audio = new ProceduralAudio(); // never unlocked, so silent
    Object.assign(game, { audio });
    const sound = vi.spyOn(audio, 'punchImpact');
    game.onAction(jab()); // the glove needs PUNCH_OUT_S to reach the face
    run(0.02);
    expect(spark).not.toHaveBeenCalled();
    expect(flash).not.toHaveBeenCalled();
    expect(sound).not.toHaveBeenCalled();
    run(0.1);
    expect(spark).toHaveBeenCalledTimes(1);
    expect(flash).toHaveBeenCalledTimes(1);
    expect(sound).toHaveBeenCalledTimes(1);
  });

  it('does not lose a travelling blow when another impact replaces it', () => {
    const { game, run } = start();
    run(1);
    const internals = game as unknown as {
      sparks: { spawn(...args: unknown[]): void };
      feelImpact(kind: string, struck: string): void;
    };
    const spark = vi.spyOn(internals.sparks, 'spawn');
    game.onAction(jab());
    internals.feelImpact('taken', 'player'); // a punch taken while the glove is still on its way
    expect(spark).toHaveBeenCalledTimes(1);
  });
});

describe('BoxingGame opponent profiles', () => {
  it.each([
    ['rookie', 0.25],
    ['aggressive', 0.55],
    ['technical', 0.85],
  ] as const)('uses the %s skill in fight mode', (opponent, skill) => {
    const { game } = start({ opponent });
    expect((game as unknown as { ai: { skill: number } }).ai.skill).toBe(skill);
  });
});

describe('BoxingGame training modes', () => {
  it('scores a punching-bag punch on the rhythm and publishes precision, combo and score', () => {
    const { game, run, read } = start({ mode: 'bag' });
    run(1 - STEP_S); // the countdown's final fixed step is already the first running step

    game.onAction(punch(wallMs));

    const training = read().boxing.training;
    expect(training).toMatchObject({ kind: 'bag', score: 200, combo: 1 });
    expect(training?.precision01).toBeCloseTo(1, 5);
    expect(read().feedback?.text).toBe('100% · +200');
  });

  it('reports missed punching-bag beats while the training clock runs', () => {
    const { run, read } = start({ mode: 'bag' });
    run(2);

    expect(read().boxing.training).toMatchObject({ kind: 'bag', score: 0, combo: 0 });
    expect(read().feedback?.text).toBe('PERDEU O RITMO');
  });

  it('lets ring displacement count as the safe lane in the dodge challenge', () => {
    const fight = start({ mode: 'dodge' });
    fight.game.setLateralDash(-1);
    fight.run(1.2);

    expect(fight.read().boxing.training).toMatchObject({
      kind: 'dodge',
      score: 100,
      attacksResolved: 1,
      attacksRemaining: 5,
      hitsTaken: 0,
    });
    expect(fight.read().feedback?.text).toBe('ESQUIVOU!');
  });

  it('counts a hit and the remaining attacks when the player stays in the threatened lane', () => {
    const { run, read } = start({ mode: 'dodge' });
    run(1.2);

    expect(read().boxing.training).toMatchObject({
      kind: 'dodge',
      score: 0,
      attacksResolved: 1,
      attacksRemaining: 5,
      hitsTaken: 1,
      hitsRemaining: 2,
    });
    expect(read().feedback?.text).toBe('LEVOU UM SOCO');
  });
});

describe('BoxingGame review fixes', () => {
  /** Small deterministic generator, so the AI sees a non-constant roll sequence. */
  const seeded = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const attacks = (punching: boolean) => {
    let hud: BoxingHudState | undefined;
    const game = new BoxingGame(
      document.createElement('canvas'),
      (state) => {
        hud = state;
      },
      undefined,
      seeded(7),
      {
        opponent: 'technical',
        motionRng: () => 0.999, // always rolls a dash when one is eligible
      },
    );
    game.setTracking('TRACKING');
    const internals = game as unknown as { ai: { phase: { kind: string; hand?: string } } };
    const seen: string[] = [];
    for (let step = 0; step < 60 * 20; step += 1) {
      wallMs += STEP_S * 1000;
      if (punching && step % 40 === 0) {
        game.onAction({
          id: step,
          timestampMs: wallMs,
          confidence: 1,
          trackingState: 'tracked',
          source: 'cv',
          type: 'punch-start',
          hand: 'left',
        });
      }
      loopState.update!(STEP_S);
      const { kind, hand } = internals.ai.phase;
      const label = `${kind}:${hand ?? ''}`;
      if (seen.at(-1) !== label) seen.push(label);
    }
    expect(hud).toBeDefined();
    return seen;
  };

  it('keeps the opponent attack sequence independent of player punches', () => {
    expect(attacks(true)).toEqual(attacks(false));
  });

  it('drops a dash in progress at the bell, so the camera does not stay rolled', () => {
    const fight = start();
    fight.setMatch({ roundMsLeft: 100 });
    fight.game.setLateralDash(1);
    fight.run(0.2);
    expect((fight.game as unknown as { dash?: unknown }).dash).toBeUndefined();
  });
});

describe('BoxingGame tutorial mode', () => {
  const warmup = () => {
    const travels: number[] = [];
    let finished = 0;
    const fight = start({
      mode: 'tutorial',
      onPunchTravel: (travel) => travels.push(travel),
      onTutorialDone: () => {
        finished += 1;
      },
    });
    return { ...fight, travels, finished: () => finished };
  };

  it('never attacks the player and shows how far along each step is', () => {
    const { game, run, read } = warmup();
    game.setGuard(true);
    run(1.6);
    const hud = read();
    expect(hud.label).toBe('100 × 100');
    expect(hud.banner).toMatchObject({ title: 'DEFENDA!', cue: 'guard', tone: 'defense' });
    expect(hud.learn).toMatchObject({ step: 1, steps: 6, skip01: 0 });
    expect(hud.learn!.progress01).toBeGreaterThan(0);
  });

  it('holds a step until the player does it, then celebrates', () => {
    const idle = warmup();
    idle.run(40);
    expect(idle.read().learn).toMatchObject({ step: 1 });
    expect(idle.read().feedback).toBeUndefined();
    const doing = warmup();
    doing.game.setGuard(true);
    doing.run(2.5);
    expect(doing.read().feedback?.text).toBe('APRENDI!');
  });

  it('says why nothing counts while the hips are out of view', () => {
    const { game, run, read } = warmup();
    run(5);
    game.setHipsHidden(true, 0);
    game.setHipsHidden(true, 5000);
    run(0.5);
    expect(read().banner).toMatchObject({
      title: 'DEFENDA!',
      detail: 'Afaste-se um pouco: mostre os quadris',
      lost: true,
    });
  });

  it('pauses the guide, keeping the step, when the camera loses the player', () => {
    const { game, run, read } = warmup();
    game.setTracking('TRACKING');
    run(5);
    game.setTracking('SEM POSE');
    run(3);
    expect(read('SEM POSE').banner).toMatchObject({ title: 'PAUSA', cue: 'guard', lost: true });
    expect(read('SEM POSE').learn).toBeUndefined();
  });

  it('skips from the button with the same hand-over as the gesture', () => {
    const { game, run, travels, finished } = warmup();
    run(0.5);
    game.skipTutorial();
    run(10);
    expect(travels).toEqual([LEARNING_PUNCH_TRAVEL, PUNCH_THRESHOLDS.confirmForwardTravel]);
    expect(finished()).toBeGreaterThanOrEqual(1);
  });

  it('hands over to the fight once, after skipping, with the untuned punch travel', () => {
    const { game, run, travels, finished } = warmup();
    expect(travels).toEqual([LEARNING_PUNCH_TRAVEL]);
    for (let i = 0; i < 25; i += 1) {
      game.setHandsRaised(false, performance.now());
      run(0.1);
    }
    for (let i = 0; i < 40; i += 1) {
      game.setHandsRaised(true, performance.now());
      run(0.1);
    }
    run(5);
    expect(travels).toEqual([LEARNING_PUNCH_TRAVEL, PUNCH_THRESHOLDS.confirmForwardTravel]);
    expect(finished()).toBeGreaterThanOrEqual(1);
  });
});

describe('opponent evasion and perception', () => {
  it('makes the same confirmed punch miss only when the opponent moved off its aimed line', () => {
    const result = (lateral: number) => {
      const fight = start();
      fight.run(1);
      const state = fight.game as unknown as { fightMs: number; zoneHistory: unknown[] };
      const entry = (atMs: number, x: number) => ({
        atMs,
        zone: 0,
        guarded: false,
        ducked: false,
        inRange: true,
        playerPos: { x: 0, z: 2 },
        opponentPos: { x, z: -0.5 },
        playerPunching: false,
        guardKnown: true,
        zoneKnown: true,
        duckKnown: true,
      });
      state.zoneHistory = [entry(state.fightMs - 100, 0), entry(state.fightMs, lateral)];
      fight.game.onAction(punch(wallMs));
      return fight.read();
    };
    expect(result(0)).toMatchObject({ label: '100 × 88' });
    expect(result(0.3)).toMatchObject({
      label: '100 × 100',
      feedback: { text: 'ADVERSÁRIO ESQUIVOU', kind: 'evaded' },
    });
  });

  it('does not react to a punch until the observation delay has elapsed', () => {
    let rolls = 0;
    const fight = start({
      opponent: 'technical',
      motionRng: () => {
        rolls += 1;
        return 0.999;
      },
    });
    fight.run(0.3);
    fight.game.onAction({
      id: 1,
      timestampMs: wallMs,
      confidence: 1,
      trackingState: 'tracked',
      source: 'cv',
      type: 'punch-start',
      hand: 'left',
    });
    fight.run(0.15);
    expect(rolls).toBe(0);
    fight.run(0.12);
    expect(rolls).toBe(1);
  });
});

it('does not accept a pose sample from before tracking was lost after reacquisition', () => {
  const fight = start();
  const capturedAt = wallMs;
  fight.game.setDodgeZone(1, capturedAt);
  fight.game.setTracking('PROCURANDO');
  wallMs += 100;
  fight.game.setTracking('SEM POSE');
  wallMs += 100;
  fight.game.setTracking('TRACKING');
  fight.game.setDodgeZone(-1, capturedAt);
  const state = fight.game as unknown as { cameraZoneValid: boolean; cameraZone: number };
  expect(state.cameraZoneValid).toBe(false);
  fight.game.setDodgeZone(-1, wallMs);
  expect(state.cameraZoneValid).toBe(true);
  expect(state.cameraZone).toBe(-1);
});

it.each([
  [30, 'player'],
  [70, 'opponent'],
] as const)(
  'orders pre-bell knockouts by their impact timestamps when confirmation is late (%i ms)',
  (playerPeakMs, winner) => {
    const fight = start();
    const internal = fight.game as unknown as { fightMs: number; ai: { phase: unknown; phaseStartedMs: number } };
    const begin = internal.fightMs;
    const beginWall = wallMs;
    internal.ai = {
      ...internal.ai,
      phaseStartedMs: begin,
      phase: {
        kind: 'windup',
        hand: 'right',
        targetZone: 0,
        impactAtMs: begin + 50,
        attackKind: 'straight',
        target: 'head',
      },
    };
    fight.setMatch({ round: 3, roundMsLeft: 100, playerHp: 10, opponentHp: 10 });
    fight.run(0.3); // past the 150 ms defense grace but inside the confirmation watermark
    fight.game.onAction(punch(beginWall + playerPeakMs));
    fight.run(0.3);
    expect(fight.read().banner?.title).toBe(winner === 'player' ? 'VOCÊ VENCEU!' : 'Adversário venceu');
  },
);

it('rejects an old punch onset delivered after a tracking pause', () => {
  const fight = start();
  fight.run(0.1);
  const oldAt = wallMs;
  fight.game.setTracking('SEM POSE');
  fight.run(1.1);
  fight.game.setTracking('TRACKING');
  const state = fight.game as unknown as { punchVisual: { age(hand: 'left'): number } };
  const before = state.punchVisual.age('left');
  fight.game.onAction({
    id: 99,
    timestampMs: oldAt,
    confidence: 1,
    trackingState: 'tracked',
    source: 'cv',
    type: 'punch-start',
    hand: 'left',
  });
  expect(state.punchVisual.age('left')).toBe(before);
});

it('does not restore depth movement from a pose captured before loss', () => {
  const fight = start();
  const old = wallMs;
  fight.game.setDepthMove(1, old);
  fight.game.setDepthSpeed(1, old);
  wallMs += 10;
  fight.game.setTracking('SEM POSE');
  wallMs += 10;
  fight.game.setTracking('TRACKING');
  fight.game.setDepthMove(1, old);
  fight.game.setDepthSpeed(1, old);
  const internal = fight.game as unknown as { cameraDepth: number; cameraDepthSpeed?: number };
  expect(internal.cameraDepth).toBe(0);
  expect(internal.cameraDepthSpeed).toBeUndefined();
});

it('does not restart the animation from a duplicate punch onset', () => {
  const fight = start();
  fight.run(0.1);
  const event = {
    id: 42,
    timestampMs: wallMs,
    confidence: 1,
    trackingState: 'tracked' as const,
    source: 'cv' as const,
    type: 'punch-start' as const,
    hand: 'left' as const,
  };
  fight.game.onAction(event);
  fight.run(0.1);
  const internal = fight.game as unknown as { punchVisual: { age(hand: 'left'): number } };
  const progress = internal.punchVisual.age('left');
  fight.game.onAction(event);
  expect(internal.punchVisual.age('left')).toBe(progress);
});

it('resolves a mid-round knockout after an earlier opponent impact in physical order', () => {
  const fight = start();
  const internal = fight.game as unknown as { fightMs: number; ai: { phase: unknown; phaseStartedMs: number } };
  const begin = internal.fightMs;
  const beginWall = wallMs;
  internal.ai = {
    ...internal.ai,
    phaseStartedMs: begin,
    phase: {
      kind: 'windup',
      hand: 'right',
      targetZone: 0,
      impactAtMs: begin + 50,
      attackKind: 'straight',
      target: 'head',
    },
  };
  fight.setMatch({ playerHp: 10, opponentHp: 10 });
  fight.run(0.1);
  fight.game.onAction(punch(beginWall + 70));
  fight.run(0.5);
  expect(fight.read().banner?.title).toBe('Adversário venceu');
});

it('asks the player to step back when the hips stay out of view, and stops once they return', () => {
  const { game, run, read } = start();
  run(0.1);
  game.setHipsHidden(true, 1000);
  game.setHipsHidden(true, 3000);
  expect(read().banner?.title).toBe('Afaste-se um pouco');
  game.setHipsHidden(false, 3100);
  expect(read().banner?.title).not.toBe('Afaste-se um pouco');
});

describe('BoxingGame counter signal and trail', () => {
  const trailShown = (game: object) =>
    (game as unknown as { punchTrail: { root: { children: { visible: boolean }[] } } }).punchTrail.root.children.some(
      (dot) => dot.visible,
    );

  it('flags the counter window until the counter lands', () => {
    const { game, read } = dodgeFirst();
    expect(read().boxing.counterActive).toBe(true);
    game.onAction(punch(wallMs));
    expect(read().boxing.counterActive).toBeUndefined();
  });

  it('drops the flag when the window runs out', () => {
    const { run, read } = dodgeFirst();
    run(1.2);
    expect(read().boxing.counterActive).toBeUndefined();
  });

  it('trails the glove of a counter only while it travels', () => {
    const { game, run } = dodgeFirst();
    game.onAction(jab());
    run(0.02);
    expect(trailShown(game)).toBe(true);
    run(0.3);
    expect(trailShown(game)).toBe(false);
  });

  it('leaves no trail behind an ordinary punch', () => {
    const { game, run } = start();
    run(1);
    game.onAction(jab()); // below the heavy power, no counter window
    run(0.02);
    expect(trailShown(game)).toBe(false);
  });

  it('gives a tutorial punch the same impact as a fight', () => {
    const { game } = start({ mode: 'tutorial' });
    const internals = game as unknown as { tutorial: { punch(): string }; feelImpact(...args: unknown[]): void };
    vi.spyOn(internals.tutorial, 'punch').mockReturnValue('counted');
    const impact = vi.spyOn(internals, 'feelImpact');
    game.onAction(punch(wallMs));
    expect(impact).toHaveBeenCalledWith('hit', 'opponent', 'right', undefined, expect.any(Function));
  });
});

describe('BoxingGame final polish', () => {
  type Internals = {
    audio: ProceduralAudio;
    playerPos: { x: number; z: number };
    opponentMotion: { position: { x: number; z: number } };
    punchTrail: { root: { children: { visible: boolean }[] } };
    camera: { getWorldDirection(target: THREE.Vector3): THREE.Vector3 };
    trail: { hand: 'left' | 'right'; tone: 'heavy' | 'counter' };
  };
  const internalsOf = (game: object) => game as unknown as Internals;

  it('swishes the air when the punch is thrown from too far', () => {
    const { game, run } = start();
    const internals = internalsOf(game);
    internals.playerPos = { x: 0, z: 2 };
    internals.opponentMotion.position = { x: 0, z: -2 };
    run(0.1);
    const audio = new ProceduralAudio(); // never unlocked, so silent
    Object.assign(game, { audio });
    const whoosh = vi.spyOn(audio, 'whoosh');
    game.onAction(jab());
    expect(whoosh).toHaveBeenCalledWith(0.45);
  });

  it.each([
    ['heavy', true],
    ['counter', false],
  ] as const)('keeps a %s trail after the glove arrives: %s', (tone, shown) => {
    const { game, run } = start();
    run(1);
    game.onAction(jab());
    const internals = internalsOf(game);
    internals.trail = { hand: 'right', tone };
    run(0.2); // past PUNCH_OUT_S, hitstop included, but before the arm is back
    expect(internals.punchTrail.root.children.some((dot) => dot.visible)).toBe(shown);
    run(0.3);
    expect(internals.punchTrail.root.children.some((dot) => dot.visible)).toBe(false);
  });

  it('tips the view down after a player knockout', () => {
    const { game, run, setMatch } = start();
    run(1);
    const pitch = () => internalsOf(game).camera.getWorldDirection(new THREE.Vector3()).y;
    const standing = pitch();
    setMatch({ opponentHp: 1 });
    game.onAction(jab()); // knocks out during the windup
    run(2);
    expect((game as unknown as { match: BoxingState }).match.winner).toBe('player');
    expect(pitch()).toBeLessThan(standing - 0.05);
  });
});

describe('BoxingGame two-phase punch', () => {
  const onset = (): SportActionEvent => ({
    id: 7,
    timestampMs: wallMs,
    confidence: 1,
    trackingState: 'tracked',
    source: 'cv',
    type: 'punch-start',
    hand: 'right',
  });
  const glove = (game: object) =>
    (game as unknown as { punchVisual: { age(hand: 'right'): number; held(hand: 'right'): boolean } }).punchVisual;

  it('keeps the glove out until a late confirmation lands on it', () => {
    const { game, run } = start();
    run(1);
    game.onAction(onset());
    run(0.3);
    expect(glove(game).age('right')).toBeCloseTo(0.08);
    const impact = vi.spyOn(game as unknown as { triggerImpulse(...args: unknown[]): void }, 'triggerImpulse');
    game.onAction(punch(wallMs - 100));
    expect(impact).toHaveBeenCalledTimes(1);
    expect(glove(game).held('right')).toBe(false);
    game.dispose();
  });

  it('records the adjudication immediately and the impact when the glove reaches the target', () => {
    const diagnostics: BoxingDiagnosticEvent[] = [];
    const { game, run } = start({ onDiagnosticEvent: (event) => diagnostics.push(event) });
    run(1);
    game.onAction(onset());
    game.onAction({ ...punch(wallMs), id: 8 });

    expect(diagnostics.map(({ type }) => type)).toEqual(['start', 'verdict']);
    expect(diagnostics[1]).toMatchObject({ type: 'verdict', outcome: 'hit', damage: 12 });

    run(0.02);
    expect(diagnostics.map(({ type }) => type)).not.toContain('impact');
    run(0.1);
    expect(diagnostics.map(({ type }) => type)).toEqual(['start', 'verdict', 'impact']);
    expect(diagnostics[2]).toMatchObject({ type: 'impact', outcome: 'hit', actionId: 8 });
    game.dispose();
  });

  it('answers an unconfirmed punch with air, once', () => {
    const { game, run } = start();
    run(0.1);
    const audio = new ProceduralAudio(); // never unlocked, so silent
    Object.assign(game, { audio });
    const whoosh = vi.spyOn(audio, 'whoosh');
    game.onAction(onset());
    run(1);
    expect(whoosh.mock.calls.filter(([power]) => power === 0.2)).toHaveLength(1);
    expect(glove(game).age('right')).toBeCloseTo(0.26);
    game.dispose();
  });
});

describe('BoxingGame defense by attack', () => {
  // With rng 0 the default opponent throws a straight.
  it('names the dodge the punch asks for and rejects the other', () => {
    const { game, run, read } = start();
    run(1);
    expect(read().banner?.title).toBe('SAIA DE LADO!');
    game.setDuck(true);
    run(0.95);
    expect(read().feedback?.text).toBe('ERA PARA O LADO');
    expect(read().label).toBe('90 × 100');
    game.dispose();
  });

  it('accepts any dodge from the rookie', () => {
    const { game, run, read } = start({ opponent: 'rookie' });
    run(1.2);
    game.setDuck(true);
    run(1.2);
    expect(read().label).toBe('100 × 100');
    game.dispose();
  });
});

describe('BoxingGame rejected punches in a fight', () => {
  const onset = (id: number): SportActionEvent => ({
    id,
    timestampMs: wallMs,
    confidence: 1,
    trackingState: 'tracked',
    source: 'cv',
    type: 'punch-start',
    hand: 'right',
  });
  const rejected = (reason: 'reach' | 'extension' | 'torso-motion' = 'reach'): SportActionEvent => ({
    id: 90,
    timestampMs: wallMs,
    confidence: 1,
    trackingState: 'tracked',
    source: 'cv',
    type: 'punch-rejected',
    hand: 'right',
    reason,
    onsetTimestampMs: wallMs,
    measurement: {} as never,
  });

  it('explains the first rejected attempt and drops its waiting glove', () => {
    const { game, run, read } = start();
    run(0.1);
    game.onAction(onset(1));
    game.onAction(rejected());
    expect(read().feedback).toMatchObject({ text: 'NÃO CONTOU · ALCANCE MAIS', kind: 'bad' });
    const internals = game as unknown as { punchVisual: { held(hand: 'right'): boolean } };
    expect(internals.punchVisual.held('right')).toBe(false);
    game.dispose();
  });

  it('reports torso motion even when onset was suppressed before an animation started', () => {
    const { game, run, read } = start();
    run(0.1);
    game.onAction(rejected('torso-motion'));
    expect(read().feedback).toMatchObject({ text: 'TRONCO EM MOVIMENTO · REPITA FIRME', kind: 'bad' });
    game.dispose();
  });

  it.each([
    ['pt', 'extension', 'NÃO CONTOU · ESTIQUE MAIS'],
    ['en', 'reach', 'NOT COUNTED · REACH FARTHER'],
    ['en', 'extension', 'NOT COUNTED · EXTEND MORE'],
    ['en', 'torso-motion', 'KEEP YOUR TORSO STEADY · TRY AGAIN'],
  ] as const)('shows the %s translation for a %s rejection', (language, reason, text) => {
    const { game, run, read } = start();
    run(0.1);
    game.setLanguage(language);
    game.onAction(rejected(reason));
    expect(read().feedback).toMatchObject({ text, kind: 'bad' });
    game.dispose();
  });
});

describe('BoxingGame punch feedback', () => {
  it('keeps the first glove alive when the other hand starts a fast one-two', () => {
    const { game, run } = start();
    const punchStart = (id: number, hand: 'left' | 'right'): SportActionEvent => ({
      id,
      timestampMs: wallMs,
      confidence: 1,
      trackingState: 'tracked',
      source: 'cv',
      type: 'punch-start',
      hand,
    });
    run(0.1);
    game.onAction(punchStart(1, 'left'));
    run(0.1);
    game.onAction(punchStart(2, 'right'));

    const internals = game as unknown as { punchVisual: { held(hand: 'left' | 'right'): boolean } };
    expect(internals.punchVisual.held('left')).toBe(true);
    expect(internals.punchVisual.held('right')).toBe(true);
    game.dispose();
  });
});
