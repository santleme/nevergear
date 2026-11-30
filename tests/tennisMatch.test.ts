// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { advanceBall, createBall, type BallState } from '../src/games/tennis/ballistics';
import { TennisGame } from '../src/games/tennis/TennisGame';
import { NET_HEIGHT } from '../src/games/tennis/court';
import type { ContactOutcome } from '../src/games/tennis/contactAdjudicator';
import type { TennisScoreState } from '../src/games/tennis/tennisScore';
import type { GameHudState } from '../src/games/core/hud';

vi.mock('../src/games/core/GameLoop', () => ({
  GameLoop: class {
    dispose() {}
  },
}));

function match() {
  const game = new TennisGame(document.createElement('canvas'), () => {});
  const state = game as unknown as {
    ball: BallState;
    score: TennisScoreState;
    faults: number;
    servingFlight: boolean;
    phase: { kind: string; idealHitMs?: number };
    tape: { tMs: number; ball: BallState }[];
    tossAtMs: number;
    pendingPoint?: { deadAt: number };
    ballAtTapedTime(tMs: number): BallState | null;
    startPoint(now: number): void;
    stepBall(dt: number, now: number): void;
    stepPhase(dt: number, now: number, wallNow?: number): void;
    resolveSwing(
      swing: {
        hand?: 'left' | 'right';
        side: 'forehand';
        power01: number;
        verticalSpeed: number;
        contactY: number;
        peakTimestampMs: number;
      },
      eventId?: number,
      source?: 'pose-event' | 'arm-motion-assist' | 'tutorial',
    ): void;
    applyPlayerOutcome(
      outcome: ContactOutcome,
      ballAtPeak: BallState,
      peakMs: number,
      now: number,
      isServe?: boolean,
      wallNow?: number,
      struckAtMs?: number,
    ): void;
  };
  return { game, state };
}

it('keeps a confirmed rally swing on the rally outcome path', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const timing = state as typeof state & {
    lastSimulationTimeMs: number;
    lastWallTimeMs: number;
    wallToSimulationOffsetMs: number;
  };
  try {
    timing.lastSimulationTimeMs = 1000;
    timing.lastWallTimeMs = 1000;
    timing.wallToSimulationOffsetMs = 0;
    state.phase = { kind: 'rally' };
    state.ball = createBall({ x: 0, y: 1.1, z: 7.2 }, { x: 0, y: -1, z: 14 }, 'opponent');
    state.tape = [{ tMs: 1000, ball: state.ball }];
    const apply = vi.spyOn(state, 'applyPlayerOutcome');

    state.resolveSwing({ side: 'forehand', power01: 0.7, verticalSpeed: 0, contactY: 0, peakTimestampMs: 1000 }, 21);

    expect(apply).toHaveBeenCalled();
    expect(apply.mock.calls[0]![4]).toBe(false);
    expect(state.servingFlight).toBe(false);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('keeps the serve side on first fault and scores the second fault exactly once', () => {
  const { game, state } = match();
  try {
    state.startPoint(1000);
    const firstX = state.ball.position.x;
    for (const time of [1200, 1400]) {
      state.phase = { kind: 'rally' };
      state.servingFlight = true;
      state.ball = createBall({ x: 2, y: 0.01, z: -4 }, { x: 0, y: -2, z: 0 }, 'player');
      state.stepBall(1 / 60, time);
      if (time === 1200) {
        expect(state.faults).toBe(1);
        expect(state.ball.position.x).toBe(firstX);
        expect(state.score.points.opponent).toBe(0);
      }
    }
    state.stepBall(1 / 60, 1500);
    expect(state.score.points.opponent).toBe(1);
    expect(state.faults).toBe(0);
  } finally {
    game.dispose();
  }
});

it('uses serve swing intensity for pace while timing quality trims it', () => {
  const speed = (powerBand: 'light' | 'medium' | 'strong', quality01: number) => {
    const { game, state } = match();
    try {
      state.startPoint(1000);
      const outcome: ContactOutcome = {
        kind: 'contact',
        outgoing: { x: 0, y: 0, z: -12 },
        direction: 'center',
        aimX: 0,
        timingErrorMs: 0,
        quality01,
        powerBand,
        spin: 0,
        smash: false,
        height: 'normal',
      };
      const contact = createBall({ x: 0.35, y: 2.4, z: 9.75 }, { x: 0, y: -1, z: 0 }, 'player');
      state.applyPlayerOutcome(outcome, contact, 1000, 1000, true, 1000, 1000);
      return Math.abs(state.ball.velocity.z);
    } finally {
      game.dispose();
    }
  };

  expect(speed('strong', 1)).toBeGreaterThan(speed('medium', 1));
  expect(speed('medium', 1)).toBeGreaterThan(speed('light', 1));
  expect(speed('strong', 1)).toBeGreaterThan(speed('strong', 0));
});

it.each([
  ['low on the rise', 0.6, 2],
  ['after the toss falls', 0.6, -2],
  ['at 1.55 units while rising', 1.55, 5.8],
] as const)('keeps stronger serves faster and both bands legal when contact is %s', (_when, height, verticalSpeed) => {
  const serve = (power01: number) => {
    const { game, state } = match();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const timing = state as typeof state & {
      lastSimulationTimeMs: number;
      lastWallTimeMs: number;
      wallToSimulationOffsetMs: number;
      tossAtMs: number;
      tossedWith?: 'left' | 'right';
    };
    try {
      timing.lastSimulationTimeMs = 1000;
      timing.lastWallTimeMs = 1000;
      timing.wallToSimulationOffsetMs = 0;
      timing.tossAtMs = 900;
      timing.tossedWith = 'left';
      state.phase = { kind: 'player-serve', idealHitMs: 1000 };
      const lowToss = createBall({ x: 0.35, y: height, z: 9.75 }, { x: 0, y: verticalSpeed, z: 0 }, 'player');
      state.ball = lowToss;
      state.tape = [{ tMs: 1000, ball: lowToss }];

      state.resolveSwing(
        {
          hand: 'right',
          side: 'forehand',
          power01,
          verticalSpeed: 0,
          contactY: 0,
          peakTimestampMs: 1000,
        },
        84,
      );

      expect(state.phase.kind).toBe('rally');
      expect(state.servingFlight).toBe(true);
      const outgoing = state.ball!;
      const atNet = advanceBall(outgoing, -outgoing.position.z / outgoing.velocity.z);
      expect(atNet.bounces).toBe(0);
      expect(atNet.position.y).toBeGreaterThanOrEqual(NET_HEIGHT + 0.14);

      for (let now = 1017; now < 3500 && state.ball?.bounces === 0 && state.faults === 0; now += 1000 / 60) {
        state.stepBall(1 / 60, now);
      }
      expect(state.faults).toBe(0);
      expect(state.score.points.opponent).toBe(0);
      expect(state.ball?.bounces).toBe(1);
      return {
        pace: Math.hypot(outgoing.velocity.x, outgoing.velocity.z),
        flightSeconds: (-4 - outgoing.position.z) / outgoing.velocity.z,
      };
    } finally {
      clock.mockRestore();
      game.dispose();
    }
  };

  const light = serve(0.1);
  const medium = serve(0.5);
  const strong = serve(0.9);
  expect(strong.pace).toBeGreaterThan(medium.pace);
  expect(medium.pace).toBeGreaterThan(light.pace);
  expect(medium.flightSeconds).toBeGreaterThan(strong.flightSeconds);
  expect(light.flightSeconds).toBeGreaterThan(medium.flightSeconds);
});

it('reports the actual serve target and keeps arm assists out of received events', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const timing = state as typeof state & {
    lastSimulationTimeMs: number;
    lastWallTimeMs: number;
    wallToSimulationOffsetMs: number;
  };
  const swing = { side: 'forehand' as const, power01: 0.7, verticalSpeed: 0, contactY: 0 };
  try {
    timing.lastSimulationTimeMs = 1000;
    timing.lastWallTimeMs = 1000;
    timing.wallToSimulationOffsetMs = 0;
    state.startPoint(1000);
    state.resolveSwing({ ...swing, peakTimestampMs: 1000 }, undefined, 'arm-motion-assist');
    expect(game.getTennisSwingDiagnostics()).toMatchObject({ received: 0, handledPipelineEvents: 0, armAssists: 1 });

    game.setTossHand(undefined, 1000);
    game.setTossHand('left', 1000);
    const idealHitMs = (state.phase as unknown as { idealHitMs: number }).idealHitMs;
    clock.mockReturnValue(idealHitMs);
    timing.lastSimulationTimeMs = idealHitMs;
    timing.lastWallTimeMs = idealHitMs;
    state.resolveSwing({ ...swing, hand: 'right', peakTimestampMs: idealHitMs }, 42);

    const diagnostics = game.getTennisSwingDiagnostics();
    const serve = diagnostics.recent.at(-1)!;
    expect(diagnostics).toMatchObject({
      received: 1,
      handledPipelineEvents: 1,
      contacts: 1,
      armAssists: 1,
      armAssistIgnored: 1,
    });
    expect(serve).toMatchObject({ eventId: 42, result: 'contact', direction: 'serve', serveTarget: { z: -4 } });
    expect(serve.aimX).toBeUndefined();
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('keeps arm-assist contacts out of the pose-event contact rate', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const timing = state as typeof state & {
    lastSimulationTimeMs: number;
    lastWallTimeMs: number;
    wallToSimulationOffsetMs: number;
  };
  try {
    timing.lastSimulationTimeMs = 1000;
    timing.lastWallTimeMs = 1000;
    timing.wallToSimulationOffsetMs = 0;
    state.phase = { kind: 'rally' };
    state.ball = createBall({ x: 0, y: 1.1, z: 7.2 }, { x: 0, y: -1, z: 14 }, 'opponent');
    state.tape = [{ tMs: 1000, ball: state.ball }];

    state.resolveSwing(
      {
        side: 'forehand',
        power01: 0.7,
        verticalSpeed: 0,
        contactY: 0,
        peakTimestampMs: 1000,
      },
      undefined,
      'arm-motion-assist',
    );

    expect(game.getTennisSwingDiagnostics()).toMatchObject({
      received: 0,
      handledPipelineEvents: 0,
      contacts: 0,
      whiffs: 0,
      ignored: 0,
      armAssists: 1,
      armAssistContacts: 1,
    });
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('counts tutorial swings as handled without mixing them into pose-event totals', () => {
  const game = new TennisGame(document.createElement('canvas'), () => {}, undefined, { tutorial: true });
  try {
    game.onAction({
      type: 'swing',
      id: 17,
      timestampMs: 1000,
      confidence: 1,
      trackingState: 'tracked',
      source: 'cv',
      hand: 'right',
      side: 'forehand',
      power01: 0.7,
      contactY: 0,
      verticalSpeed: 0,
    });

    expect(game.getTennisSwingDiagnostics()).toMatchObject({
      received: 0,
      handledPipelineEvents: 1,
      contacts: 0,
      tutorials: 1,
    });
    expect(game.getTennisSwingDiagnostics().recent.at(-1)).toMatchObject({
      eventId: 17,
      source: 'tutorial',
      result: 'tutorial',
    });
  } finally {
    game.dispose();
  }
});

it('accepts a confirmed return from before the second bounce', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1200);
  try {
    const incoming = { ...createBall({ x: 0, y: 0.5, z: 7.2 }, { x: 0, y: -3, z: 5 }, 'opponent'), bounces: 1 };
    state.phase = { kind: 'rally' };
    state.ball = incoming;
    state.tape = [{ tMs: 1000, ball: incoming }];
    state.stepBall(0.15, 1150);
    expect(state.pendingPoint).toBeDefined();
    const swing = { side: 'forehand' as const, power01: 0.5, verticalSpeed: 0, contactY: 0 };
    state.resolveSwing({ ...swing, peakTimestampMs: 999 });
    state.resolveSwing({ ...swing, peakTimestampMs: 1190 });
    expect(state.pendingPoint).toBeDefined();
    state.resolveSwing({ ...swing, peakTimestampMs: 1000 });
    expect(state.pendingPoint).toBeUndefined();
    expect(state.ball.lastHitter).toBe('player');
    expect(state.score.points.opponent).toBe(0);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('plays again when both hands are held up after the match, and not before they come down', () => {
  const huds: { tennis?: { restart01: number } }[] = [];
  const game = new TennisGame(document.createElement('canvas'), (hud) => {
    huds.push(hud as never);
  });
  const state = game as unknown as {
    phase: { kind: string };
    stepPhase(dt: number, now: number, wallTimeMs: number): void;
    publishHud(): void;
  };
  try {
    state.phase = { kind: 'match-over' };
    let atMs = 0;
    const hold = (raised: boolean, seconds: number) => {
      for (let i = 0; i < seconds * 60; i += 1) {
        atMs += 1000 / 60;
        game.setHandsRaised(raised, atMs);
        state.stepPhase(1 / 60, atMs, atMs);
      }
    };
    hold(true, 5); // still swinging after the last point
    state.publishHud();
    expect(huds.at(-1)!.tennis!.restart01).toBe(0);
    hold(false, 2);
    hold(true, 1.6);
    state.publishHud();
    expect(huds.at(-1)!.tennis!.restart01).toBe(1);
  } finally {
    game.dispose();
  }
});

it.each([-900, -300, 0, 400, 1500])('puts any serve stroke in play, %i ms from the apex', (offsetMs) => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  try {
    state.startPoint(1000);
    clock.mockReturnValue(1100);
    game.setTossHand(undefined);
    game.setTossHand('left');
    const { idealHitMs } = state.phase as unknown as { idealHitMs: number };
    state.resolveSwing({
      side: 'forehand',
      power01: 0,
      verticalSpeed: 0,
      contactY: -1,
      peakTimestampMs: idealHitMs + offsetMs,
    });
    expect(state.phase.kind).toBe('rally');
    for (let now = 1100; now < 3500 && state.ball && state.ball.bounces === 0 && state.faults === 0; now += 1000 / 60) {
      state.stepBall(1 / 60, now);
    }
    // First bounce reached on the far side: no net, no fault, no point against.
    expect(state.ball?.bounces).toBe(1);
    expect(state.ball!.position.z).toBeLessThan(0);
    expect(state.faults).toBe(0);
    expect(state.score.points.opponent).toBe(0);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it.each([0, 1])('serves the opponent diagonally into the box, never a fault (point %i)', (points) => {
  const { game, state } = match();
  const opponent = state as unknown as { stepPhase(dt: number, now: number): void };
  try {
    state.score = { ...state.score, server: 'opponent', points: { player: points, opponent: 0 } };
    state.startPoint(1000);
    opponent.stepPhase(1 / 60, 3000);
    for (let now = 3000; now < 6000 && state.ball.bounces === 0 && state.faults === 0; now += 1000 / 60)
      state.stepBall(1 / 60, now);
    expect(state.faults).toBe(0);
    expect(state.ball.bounces).toBe(1);
  } finally {
    game.dispose();
  }
});

it('tosses into the simulation after a long pause in rendering', () => {
  const { game, state } = match();
  const timing = state as unknown as {
    lastSimulationTimeMs: number;
    lastWallTimeMs: number;
    wallToSimulationOffsetMs: number;
  };
  const clock = vi.spyOn(performance, 'now').mockReturnValue(11_000);
  try {
    timing.lastSimulationTimeMs = 1000;
    timing.lastWallTimeMs = 11_000;
    timing.wallToSimulationOffsetMs = -10_000;
    state.startPoint(1000);
    game.setTossHand(undefined);
    game.setTossHand('left');
    state.stepBall(1 / 60, 1017);
    expect(state.ball.velocity.y).toBeGreaterThan(0);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('moves the ideal serve window to the observed free-hand toss apex', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const timing = state as typeof state & {
    lastSimulationTimeMs: number;
    lastWallTimeMs: number;
    wallToSimulationOffsetMs: number;
  };
  try {
    timing.lastSimulationTimeMs = 1000;
    timing.lastWallTimeMs = 1000;
    timing.wallToSimulationOffsetMs = 0;
    state.startPoint(1000);
    game.setTossHand(undefined, 1000);
    game.setTossHand('left', 1000);
    const fallbackIdealMs = (state.phase as unknown as { idealHitMs: number }).idealHitMs;

    [0.25, 0.38, 0.56, 0.76, 0.84, 0.76, 0.62].forEach((heightSw, index) => {
      const timestampMs = 1000 + index * 40;
      clock.mockReturnValue(timestampMs);
      timing.lastSimulationTimeMs = timestampMs;
      timing.lastWallTimeMs = timestampMs;
      game.setTossObservation({
        timestampMs,
        hands: { left: { heightSw, confidence01: 0.95 }, right: undefined },
      });
    });

    const measuredIdealMs = (state.phase as unknown as { idealHitMs: number }).idealHitMs;
    expect(measuredIdealMs).toBeLessThan(fallbackIdealMs - 200);
    expect(measuredIdealMs).toBeGreaterThan(1200);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('keeps the visible toss on the same timeline as the serve cue', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const timing = state as typeof state & {
    lastSimulationTimeMs: number;
    lastWallTimeMs: number;
    wallToSimulationOffsetMs: number;
  };
  const at = (ms: number) => {
    clock.mockReturnValue(ms);
    timing.lastSimulationTimeMs = ms;
    timing.lastWallTimeMs = ms;
  };
  const idealHitMs = () => (state.phase as unknown as { idealHitMs: number }).idealHitMs;
  /** Tosses at startMs, optionally feeding the hand arc, and reports where the drawn ball was. */
  const toss = (startMs: number, observe: boolean) => {
    at(startMs);
    state.startPoint(startMs);
    game.setTossHand(undefined, startMs);
    game.setTossHand('left', startMs);
    const heights = observe ? [0.25, 0.38, 0.56, 0.76, 0.84, 0.76, 0.62] : [];
    const path: { ms: number; y: number; vy: number }[] = [];
    for (let frame = 1; frame <= 60; frame += 1) {
      const now = startMs + (frame * 1000) / 60;
      at(now);
      if (frame % 2 === 0 && heights.length) {
        game.setTossObservation({
          timestampMs: now,
          hands: { left: { heightSw: heights.shift()!, confidence01: 0.95 }, right: undefined },
        });
      }
      state.stepBall(1 / 60, now);
      path.push({ ms: now, y: state.ball.position.y, vy: state.ball.velocity.y });
    }
    const top = path.reduce((best, point) => (point.y > best.y ? point : best));
    return { path, top, cueMs: idealHitMs() };
  };
  const nominalTop = 1.15 + 6.4 ** 2 / 19.6;
  try {
    timing.wallToSimulationOffsetMs = 0;
    // A first, quick toss: the arc catches up once the hand has peaked.
    const first = toss(1000, true);
    expect(first.path.find((point) => point.ms >= first.cueMs)!.y).toBeGreaterThan(nominalTop - 0.15);
    expect(first.top.y).toBeCloseTo(nominalTop, 1);
    toss(3000, true);
    // With the player's rhythm learned, the arc is on time from the release.
    const learned = toss(5000, false);
    expect(Math.abs(learned.top.ms - (learned.cueMs - 120))).toBeLessThan(40);
    expect(learned.top.y).toBeCloseTo(nominalTop, 1);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('strikes the measured toss where it is visible at the personalized serve cue', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const timing = state as typeof state & {
    lastSimulationTimeMs: number;
    lastWallTimeMs: number;
    wallToSimulationOffsetMs: number;
  };
  try {
    timing.wallToSimulationOffsetMs = 0;
    state.startPoint(1000);
    game.setTossHand(undefined, 1000);
    game.setTossHand('left', 1000);
    const heights = [0.25, 0.38, 0.56, 0.76, 0.84, 0.76, 0.62];
    let now = 1000;
    for (let frame = 1; frame <= 60; frame += 1) {
      now = 1000 + (frame * 1000) / 60;
      clock.mockReturnValue(now);
      timing.lastSimulationTimeMs = now;
      timing.lastWallTimeMs = now;
      if (frame % 2 === 0 && heights.length > 0) {
        game.setTossObservation({
          timestampMs: now,
          hands: { left: { heightSw: heights.shift()!, confidence01: 0.95 }, right: undefined },
        });
      }
      state.stepBall(1 / 60, now);
      const cueMs = (state.phase as unknown as { idealHitMs?: number }).idealHitMs;
      if (heights.length === 0 && cueMs !== undefined && now >= cueMs) break;
    }

    const cueMs = (state.phase as unknown as { idealHitMs: number }).idealHitMs;
    const visibleBallAtCue = state.ballAtTapedTime(cueMs);
    expect(visibleBallAtCue).not.toBeNull();
    expect(visibleBallAtCue!.position.y).toBeGreaterThan(3);

    state.resolveSwing({
      hand: 'right',
      side: 'forehand',
      power01: 0.8,
      verticalSpeed: 0,
      contactY: 0,
      peakTimestampMs: cueMs,
    });

    expect(state.phase.kind).toBe('rally');
    expect(state.tape[0]!.ball.position).toEqual(visibleBallAtCue!.position);
    expect(game.getTennisSwingDiagnostics().recent.at(-1)!.timingErrorMs).toBeCloseTo(0, 5);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('lets a missed toss settle on the court and eases it back to the hand before retrying', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const timing = state as typeof state & {
    lastSimulationTimeMs: number;
    lastWallTimeMs: number;
    wallToSimulationOffsetMs: number;
  };
  try {
    timing.lastSimulationTimeMs = 1000;
    timing.lastWallTimeMs = 1000;
    timing.wallToSimulationOffsetMs = 0;
    state.startPoint(1000);
    state.tossAtMs = 1000;
    state.phase = { kind: 'player-serve', idealHitMs: 1773 };
    state.ball = createBall({ x: 0.35, y: 1.15, z: 9.75 }, { x: 0, y: 3, z: 0 }, 'player');
    state.tape = [{ tMs: 1000, ball: state.ball }];

    let now = 1000;
    while (now < 2500 && state.ball.velocity.y !== 0) {
      now += 1000 / 60;
      clock.mockReturnValue(now);
      state.stepBall(1 / 60, now);
    }

    expect(state.ball.position.y).toBeCloseTo(0.18, 2);
    expect(state.ball.velocity).toEqual({ x: 0, y: 0, z: 0 });

    const retryAtMs = state.tossAtMs + 2600;
    clock.mockReturnValue(retryAtMs);
    state.stepPhase(1 / 60, retryAtMs, retryAtMs);
    state.stepBall(1 / 60, retryAtMs);
    expect(state.ball.position.y).toBeCloseTo(0.18, 2);

    const halfwayAtMs = retryAtMs + 125;
    clock.mockReturnValue(halfwayAtMs);
    state.stepBall(0.125, halfwayAtMs);
    expect(state.ball.position.y).toBeGreaterThan(0.45);
    expect(state.ball.position.y).toBeLessThan(0.85);

    const caughtAtMs = retryAtMs + 250;
    clock.mockReturnValue(caughtAtMs);
    state.stepBall(0.125, caughtAtMs);
    expect(state.ball.position.y).toBeCloseTo(1.15, 5);
    expect(state.ball.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(state.tossAtMs).toBe(caughtAtMs + 6000);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('waits for a pending swing before collecting a missed toss and rejects later recovery swings', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(3600);
  const timing = state as typeof state & {
    lastSimulationTimeMs: number;
    lastWallTimeMs: number;
    wallToSimulationOffsetMs: number;
    tossedWith?: 'left' | 'right';
    serveRetake?: { startedAtMs: number };
  };
  try {
    timing.lastSimulationTimeMs = 3600;
    timing.lastWallTimeMs = 3600;
    timing.wallToSimulationOffsetMs = 0;
    state.startPoint(1000);
    state.tossAtMs = 1000;
    timing.tossedWith = 'left';
    state.phase = { kind: 'player-serve', idealHitMs: 1773 };
    state.ball = createBall({ x: 0.35, y: 0.18, z: 9.75 }, { x: 0, y: 0, z: 0 }, 'player');
    state.tape = [{ tMs: 3600, ball: state.ball }];
    game.setSwingTracking({
      scaleReady: true,
      wrists: [{ hand: 'right', tracked: true, pending: true, arbitrating: false }],
    });

    state.stepPhase(1 / 60, 3600, 3600);
    expect(timing.serveRetake).toBeUndefined();

    clock.mockReturnValue(3901);
    timing.lastSimulationTimeMs = 3901;
    timing.lastWallTimeMs = 3901;
    state.stepPhase(1 / 60, 3901, 3901);
    expect(timing.serveRetake?.startedAtMs).toBe(3901);

    state.resolveSwing(
      {
        hand: 'right',
        side: 'forehand',
        power01: 0.7,
        verticalSpeed: 0,
        contactY: 0,
        peakTimestampMs: 3910,
      },
      42,
    );

    expect(state.phase.kind).toBe('player-serve');
    expect(game.getTennisSwingDiagnostics().recent.at(-1)).toMatchObject({
      eventId: 42,
      result: 'ignored',
      reason: 'serve-toss-recovering',
    });
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('does not launch a serve from a toss already resting on the court', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(3000);
  const timing = state as typeof state & {
    lastSimulationTimeMs: number;
    lastWallTimeMs: number;
    wallToSimulationOffsetMs: number;
    tossedWith?: 'left' | 'right';
  };
  try {
    timing.lastSimulationTimeMs = 3000;
    timing.lastWallTimeMs = 3000;
    timing.wallToSimulationOffsetMs = 0;
    state.tossAtMs = 1000;
    timing.tossedWith = 'left';
    state.phase = { kind: 'player-serve', idealHitMs: 1773 };
    state.ball = createBall({ x: 0.35, y: 0.18, z: 9.75 }, { x: 0, y: 0, z: 0 }, 'player');
    state.tape = [{ tMs: 3000, ball: state.ball }];

    state.resolveSwing(
      {
        hand: 'right',
        side: 'forehand',
        power01: 0.7,
        verticalSpeed: 0,
        contactY: 0,
        peakTimestampMs: 3000,
      },
      43,
    );

    expect(state.phase.kind).toBe('player-serve');
    expect(game.getTennisSwingDiagnostics().recent.at(-1)).toMatchObject({
      eventId: 43,
      result: 'ignored',
      reason: 'serve-toss-landed',
    });
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('throws when either hand rises after being lowered, and only the other hand strikes', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const swing = (hand: 'left' | 'right') =>
    state.resolveSwing({
      hand,
      side: 'forehand',
      power01: 0.5,
      verticalSpeed: 0,
      contactY: 0,
      peakTimestampMs: performance.now(),
    });
  try {
    state.startPoint(1000);
    clock.mockReturnValue(1300);
    game.setTossHand('left'); // already up when the serve began: does not count
    game.setTossHand(undefined);
    game.setTossHand('right'); // toss hand is selected for this serve, independent of the learned hand
    swing('right'); // the throwing arm cannot also strike
    expect(state.phase.kind).toBe('player-serve');
    clock.mockReturnValue(2500); // 1.2 s later, as recorded: the ball is still there to be struck
    state.stepBall(1 / 60, 2500);
    swing('left');
    expect(state.phase.kind).toBe('rally');
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('opens with the warm-up and starts the match once it is done', () => {
  const huds: { banner?: { title: string } }[] = [];
  const travels: number[] = [];
  const racketHands: ('left' | 'right')[] = [];
  const game = new TennisGame(document.createElement('canvas'), (hud) => huds.push(hud), undefined, {
    tutorial: true,
    onRacketHand: (hand) => racketHands.push(hand),
    onStrokeTravel: (travel) => travels.push(travel),
  });
  const state = game as unknown as { phase: { kind: string }; publishHud(): void };
  const swing = (side: 'forehand' | 'backhand') =>
    game.onAction({
      type: 'swing',
      id: 1,
      timestampMs: 0,
      confidence: 1,
      trackingState: 'tracked',
      source: 'cv',
      hand: 'right',
      side,
      power01: 0.5,
      travel: 3,
      contactY: 0,
      verticalSpeed: 0,
    });
  try {
    state.publishHud();
    expect(huds.at(-1)?.banner?.title).toBe('Dê 3 raquetadas');
    for (const side of ['forehand', 'forehand', 'forehand', 'backhand', 'backhand'] as const) swing(side);
    for (let i = 0; i < 4; i += 1) {
      game.setTossHand(undefined);
      game.setTossHand('left');
      if (i >= 2) swing('forehand');
    }
    expect(state.phase.kind).toBe('point-over');
    expect(travels).toEqual([1.6, 1.9]);
    expect(racketHands).toEqual(['right']);
  } finally {
    game.dispose();
  }
});

it('seeds a left racket hand for the opening toss and strike', () => {
  const game = new TennisGame(document.createElement('canvas'), () => {}, undefined, { initialRacketHand: 'left' });
  const state = game as unknown as ReturnType<typeof match>['state'];
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  try {
    state.startPoint(1000);
    clock.mockReturnValue(1300);
    game.setTossHand(undefined);
    game.setTossHand('right');
    state.stepBall(1 / 60, 1300);
    expect(state.ball.velocity.y).toBeGreaterThan(0);
    state.resolveSwing({
      hand: 'left',
      side: 'forehand',
      power01: 0.5,
      verticalSpeed: 0,
      contactY: 0,
      peakTimestampMs: 1300,
    });
    expect(state.phase.kind).toBe('rally');
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it.each([
  ['right', 'left', 'right'],
  ['left', 'right', 'right'],
  ['right', 'left', 'left'],
  ['left', 'right', 'left'],
] as const)(
  'lets either learned hand use the opposite pair: toss %s, strike %s (learned %s)',
  (tossHand, racketHand, learnedHand) => {
    const learned: ('left' | 'right')[] = [];
    const game = new TennisGame(document.createElement('canvas'), () => {}, undefined, {
      initialRacketHand: learnedHand,
      onRacketHand: (hand) => learned.push(hand),
    });
    const state = game as unknown as ReturnType<typeof match>['state'] & {
      lastSimulationTimeMs: number;
      lastWallTimeMs: number;
      wallToSimulationOffsetMs: number;
    };
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    try {
      state.lastSimulationTimeMs = 1000;
      state.lastWallTimeMs = 1000;
      state.wallToSimulationOffsetMs = 0;
      state.startPoint(1000);
      game.setTossHand(undefined, 1000);
      game.setTossHand(tossHand, 1000);

      state.stepBall(0.3, 1300);
      clock.mockReturnValue(1300);
      state.lastSimulationTimeMs = 1300;
      state.lastWallTimeMs = 1300;
      state.resolveSwing({
        hand: racketHand,
        side: 'forehand',
        power01: 0.7,
        verticalSpeed: 0,
        contactY: 0,
        peakTimestampMs: 1300,
      });

      expect(state.phase.kind).toBe('rally');
      expect(learned).toEqual([racketHand]);
    } finally {
      clock.mockRestore();
      game.dispose();
    }
  },
);

it('reports the racket hand learned from an accepted return', () => {
  const learned: ('left' | 'right')[] = [];
  const game = new TennisGame(document.createElement('canvas'), () => {}, undefined, {
    onRacketHand: (hand) => learned.push(hand),
  });
  const state = game as unknown as ReturnType<typeof match>['state'];
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1200);
  try {
    const incoming = createBall({ x: 0, y: 1, z: 6 }, { x: 0, y: 1, z: 5 }, 'opponent');
    state.phase = { kind: 'rally' };
    state.ball = incoming;
    state.tape = [{ tMs: 1000, ball: incoming }];
    state.resolveSwing({
      hand: 'left',
      side: 'forehand',
      power01: 0.5,
      verticalSpeed: 0,
      contactY: 0,
      peakTimestampMs: 1000,
    });
    expect(state.ball.lastHitter).toBe('player');
    expect(learned).toEqual(['left']);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('defers assistance while a stroke is pending, and the confirmed stroke controls the return', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const help = state as unknown as { helpWithMotion(now: number): void };
  try {
    const incoming = createBall({ x: 0, y: 0.9, z: 7.2 + 8 * 0.2 }, { x: 0, y: 1, z: 8 }, 'opponent');
    state.phase = { kind: 'rally' };
    state.ball = incoming;
    state.tape = [{ tMs: 700, ball: createBall({ x: 0, y: 0.9, z: 7.2 - 8 * 0.1 }, { x: 0, y: 1, z: 8 }, 'opponent') }];
    game.setArmMotions([{ hand: 'right', sideways: 1 }]);
    game.setSwingTracking({
      scaleReady: true,
      wrists: [
        { hand: 'right', tracked: true, pending: true, arbitrating: false },
        { hand: 'left', tracked: true, pending: false, arbitrating: false },
      ],
    });

    help.helpWithMotion(1000);
    expect(state.ball.lastHitter).toBe('opponent');

    state.resolveSwing({
      hand: 'right',
      side: 'forehand',
      power01: 0.9,
      verticalSpeed: 0,
      contactY: 0,
      peakTimestampMs: 800,
    });
    expect(state.ball.lastHitter).toBe('player');
    expect(Math.abs(state.ball.velocity.z)).toBeGreaterThan(17);
    help.helpWithMotion(1000);
    expect(Math.abs(state.ball.velocity.z)).toBeGreaterThan(17);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('keeps a deferred assist at its original contact time through the second bounce', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1190);
  const help = state as unknown as { helpWithMotion(now: number): void };
  try {
    // First bounce behind the contact plane; the second bounce happens 245 ms after the plane.
    const atPlane = {
      ...createBall({ x: 0, y: 0.4408775, z: 7.2 }, { x: 0, y: -0.599, z: 6.8 }, 'opponent'),
      bounces: 1,
    };
    state.phase = { kind: 'rally' };
    state.ball = advanceBall(atPlane, 0.19);
    state.tape = [{ tMs: 999, ball: atPlane }];
    game.setArmMotions([{ hand: 'right', sideways: 1 }]);
    game.setSwingTracking({
      scaleReady: true,
      wrists: [
        { hand: 'right', tracked: true, pending: true, arbitrating: false },
        { hand: 'left', tracked: true, pending: false, arbitrating: false },
      ],
    });
    help.helpWithMotion(1190);
    expect(state.ball.lastHitter).toBe('opponent');

    for (let step = 1; step <= 4; step += 1) {
      const now = 1190 + (step * 1000) / 60;
      clock.mockReturnValue(now);
      state.stepBall(1 / 60, now);
    }
    expect(state.pendingPoint).toBeDefined();
    const deadAt = state.pendingPoint!.deadAt;
    expect(deadAt).toBeCloseTo(1245, 3);

    clock.mockReturnValue(1550);
    game.setSwingTracking({
      scaleReady: true,
      wrists: [
        { hand: 'right', tracked: true, pending: false, arbitrating: false },
        { hand: 'left', tracked: true, pending: false, arbitrating: false },
      ],
    });
    state.resolveSwing({
      hand: 'right',
      side: 'forehand',
      power01: 0.9,
      verticalSpeed: 0,
      contactY: 0,
      peakTimestampMs: deadAt + 1,
    });
    expect(state.ball.lastHitter).toBe('opponent');

    help.helpWithMotion(1550);
    expect(state.ball.lastHitter).toBe('player');
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('uses assistance after a pending stroke clears without confirming', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  const help = state as unknown as { helpWithMotion(now: number): void };
  try {
    const incoming = createBall({ x: 0, y: 0.9, z: 7.2 + 8 * 0.2 }, { x: 0, y: 1, z: 8 }, 'opponent');
    state.phase = { kind: 'rally' };
    state.ball = incoming;
    state.tape = [{ tMs: 700, ball: createBall({ x: 0, y: 0.9, z: 7.2 - 8 * 0.1 }, { x: 0, y: 1, z: 8 }, 'opponent') }];
    game.setArmMotions([{ hand: 'right', sideways: 1 }]);
    game.setSwingTracking({
      scaleReady: true,
      wrists: [
        { hand: 'right', tracked: true, pending: true, arbitrating: false },
        { hand: 'left', tracked: true, pending: false, arbitrating: false },
      ],
    });
    help.helpWithMotion(1000);
    expect(state.ball.lastHitter).toBe('opponent');

    game.setSwingTracking({
      scaleReady: true,
      wrists: [
        { hand: 'right', tracked: true, pending: false, arbitrating: false },
        { hand: 'left', tracked: true, pending: false, arbitrating: false },
      ],
    });
    help.helpWithMotion(1000);
    expect(state.ball.lastHitter).toBe('player');
    expect(Math.abs(state.ball.velocity.z)).toBeLessThan(17);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('returns an arriving ball on plain arm movement when no stroke was read, and not without it', () => {
  for (const moved of [true, false]) {
    const { game, state } = match();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const help = state as unknown as { helpWithMotion(now: number): void };
    try {
      const incoming = createBall({ x: 0, y: 0.9, z: 7.2 + 8 * 0.2 }, { x: 0, y: 1, z: 8 }, 'opponent');
      state.phase = { kind: 'rally' };
      state.ball = incoming;
      state.tape = [
        { tMs: 700, ball: createBall({ x: 0, y: 0.9, z: 7.2 - 8 * 0.1 }, { x: 0, y: 1, z: 8 }, 'opponent') },
      ];
      if (moved) game.setArmMotions([{ hand: 'right', sideways: 1 }]);
      help.helpWithMotion(1000);
      expect(state.ball.lastHitter).toBe(moved ? 'player' : 'opponent');
    } finally {
      clock.mockRestore();
      game.dispose();
    }
  }
});

it('keeps an out point reversible until the late-swing window closes and commits once', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1200);
  const scoring = state as unknown as {
    finishFlight(winner: 'player' | 'opponent', label: string, now: number, deadAt?: number): void;
  };
  try {
    const incoming = { ...createBall({ x: 0, y: 0.8, z: 7.2 }, { x: 0, y: 0, z: 5 }, 'opponent'), bounces: 1 };
    state.phase = { kind: 'rally' };
    state.ball = incoming;
    state.tape = [{ tMs: 1000, ball: incoming }];
    scoring.finishFlight('player', 'FORA!', 1200, 1200);
    expect(state.score.points.player).toBe(0);
    expect(state.pendingPoint).toBeDefined();
    state.stepBall(0, 1849);
    expect(state.score.points.player).toBe(0);
    state.stepBall(0, 1850);
    expect(state.score.points.player).toBe(1);
    state.stepBall(0, 1900);
    expect(state.score.points.player).toBe(1);
    state.resolveSwing({ side: 'forehand', power01: 0.5, verticalSpeed: 0, contactY: 0, peakTimestampMs: 1000 });
    expect(state.score.points.player).toBe(1);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('accepts a valid pre-out swing before the point is committed', () => {
  const { game, state } = match();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1200);
  const scoring = state as unknown as {
    finishFlight(winner: 'player' | 'opponent', label: string, now: number, deadAt?: number): void;
  };
  try {
    const incoming = { ...createBall({ x: 0, y: 0.8, z: 7.2 }, { x: 0, y: 0, z: 5 }, 'opponent'), bounces: 1 };
    state.phase = { kind: 'rally' };
    state.ball = incoming;
    state.tape = [{ tMs: 1000, ball: incoming }];
    scoring.finishFlight('player', 'FORA!', 1100, 1100);
    state.resolveSwing({ side: 'forehand', power01: 0.5, verticalSpeed: 0, contactY: 0, peakTimestampMs: 1000 });
    expect(state.pendingPoint).toBeUndefined();
    expect(state.ball.lastHitter).toBe('player');
    expect(state.score.points.player).toBe(0);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('uses the net impact instant as the cutoff, rather than the end of its tick', () => {
  const { game, state } = match();
  try {
    state.phase = { kind: 'rally' };
    state.ball = createBall({ x: 0, y: 0.4, z: -0.01 }, { x: 0, y: 0, z: 1 }, 'opponent');
    state.stepBall(0.02, 1020);
    expect(state.pendingPoint?.deadAt).toBeCloseTo(1010, 3);
    expect(state.score.points.player).toBe(0);
    state.stepBall(0, 1660);
    expect(state.score.points.player).toBe(1);
  } finally {
    game.dispose();
  }
});

it('does not carry the fast-serve trail into the next point', () => {
  const { game, state } = match();
  try {
    const serve = state as unknown as { fastServe: boolean };
    serve.fastServe = true;
    state.startPoint(1000);
    expect(serve.fastServe).toBe(false);
  } finally {
    game.dispose();
  }
});

it.each([
  ['player', 'milestone'],
  ['opponent', 'failure'],
] as const)('celebrates a game only when the %s who wins it is the player', (winner, cue) => {
  const audio = { milestone: vi.fn(), failure: vi.fn(), success: vi.fn(), cheer: vi.fn(), crowdReact: vi.fn() };
  const game = new TennisGame(document.createElement('canvas'), () => {}, audio as never);
  const state = game as unknown as {
    score: TennisScoreState;
    endPoint(winner: string, headline: string, now: number): void;
  };
  try {
    for (let point = 0; point < 4; point += 1) state.endPoint(winner, 'PONTO', 1000);
    expect(state.score.games[winner]).toBe(1);
    expect(audio[cue]).toHaveBeenCalled();
    expect(audio.milestone).toHaveBeenCalledTimes(winner === 'player' ? 1 : 0);
  } finally {
    game.dispose();
  }
});

it('draws the player where the point starts, with the ball in the hand', () => {
  const { game, state } = match();
  const drawn = state as unknown as { playerX: number; visualPlayerX: number };
  try {
    drawn.visualPlayerX = -2.5;
    state.startPoint(1000);
    expect(drawn.playerX).not.toBe(0);
    expect(drawn.visualPlayerX).toBe(drawn.playerX);
  } finally {
    game.dispose();
  }
});

it.each([
  [1, 0],
  [2, 1],
])('gasps at a net ball after %i returns: %i time(s)', (returns, gasps) => {
  const audio = { netHit: vi.fn(), crowdReact: vi.fn() };
  const game = new TennisGame(document.createElement('canvas'), () => {}, audio as never);
  const state = game as unknown as {
    ball: BallState;
    phase: { kind: string };
    opponentReturns: number;
    stepBall(dt: number, now: number): void;
  };
  try {
    state.phase = { kind: 'rally' };
    state.opponentReturns = returns;
    state.ball = createBall({ x: 0, y: 0.5, z: 0.05 }, { x: 0, y: 0, z: -10 }, 'player');
    state.stepBall(1 / 60, 1000);
    expect(audio.netHit).toHaveBeenCalledTimes(1);
    expect(audio.crowdReact).toHaveBeenCalledTimes(gasps);
  } finally {
    game.dispose();
  }
});

it('says what was wrong with a warm-up movement instead of ignoring it', () => {
  const huds: GameHudState[] = [];
  const game = new TennisGame(document.createElement('canvas'), (hud) => huds.push(hud), undefined, { tutorial: true });
  const state = game as unknown as { publishHud(): void; feedback?: { text: string } };
  const swing = (side: 'forehand' | 'backhand') =>
    game.onAction({
      type: 'swing',
      id: 1,
      timestampMs: 0,
      confidence: 1,
      trackingState: 'tracked',
      source: 'cv',
      hand: 'right',
      side,
      power01: 0.5,
      travel: 3,
      contactY: 0,
      verticalSpeed: 0,
    });
  try {
    for (let i = 0; i < 3; i += 1) swing('forehand');
    swing('forehand');
    expect(state.feedback?.text).toBe('OUTRO LADO!');
    swing('backhand');
    swing('backhand');
    game.setTossHand('right');
    expect(state.feedback?.text).toBe('ABAIXE A MÃO E LEVANTE DE NOVO!');
    game.setTossHand(undefined);
    game.setTossHand('right');
    expect(state.feedback?.text).toBe('✔ LANÇAMENTO');
    game.setTossHand(undefined);
    game.setTossHand('left');
    game.setTossHand(undefined);
    swing('forehand');
    expect(state.feedback?.text).toBe('LANCE A BOLA PRIMEIRO!');
  } finally {
    game.dispose();
  }
});

it('keeps the live tutorial toss when the striking hand rises before its confirmed swing', () => {
  const game = new TennisGame(document.createElement('canvas'), () => {}, undefined, { tutorial: true });
  const state = game as unknown as {
    tutorial: { step: string; tossed: boolean; progress01: number };
    feedback?: { text: string };
  };
  let id = 0;
  const swing = (hand: 'left' | 'right', side: 'forehand' | 'backhand') =>
    game.onAction({
      type: 'swing',
      id: ++id,
      timestampMs: id,
      confidence: 1,
      trackingState: 'tracked',
      source: 'cv',
      hand,
      side,
      power01: 0.6,
      travel: 2,
      contactY: 0,
      verticalSpeed: 0,
    });
  try {
    for (let i = 0; i < 3; i += 1) swing('right', 'forehand');
    swing('right', 'backhand');
    swing('right', 'backhand');
    for (let i = 0; i < 2; i += 1) {
      game.setTossHand(undefined);
      game.setTossHand('left');
    }

    game.setTossHand(undefined);
    game.setTossHand('left');
    expect(state.tutorial).toMatchObject({ step: 'serve', tossed: true });

    game.setTossHand(undefined);
    game.setTossHand('right'); // High windup/follow-through from the racket arm.
    expect(state.tutorial.tossed).toBe(true);

    swing('right', 'forehand');
    expect(state.feedback?.text).toBe('✔ SAQUE');
    expect(state.tutorial.progress01).toBe(0.5);
  } finally {
    game.dispose();
  }
});

it('clears a landed tutorial toss so the player can retry', () => {
  const game = new TennisGame(document.createElement('canvas'), () => {}, undefined, { tutorial: true });
  const state = game as unknown as {
    tutorial: { step: string; tossed: boolean };
    ball: BallState | null;
    tossedWith?: 'left' | 'right';
    stepTutorial(dt: number, wallNow: number): void;
  };
  const swing = (side: 'forehand' | 'backhand') =>
    game.onAction({
      type: 'swing',
      id: 1,
      timestampMs: 0,
      confidence: 1,
      trackingState: 'tracked',
      source: 'cv',
      hand: 'right',
      side,
      power01: 0.6,
      travel: 2,
      contactY: 0,
      verticalSpeed: 0,
    });
  try {
    for (let i = 0; i < 3; i += 1) swing('forehand');
    swing('backhand');
    swing('backhand');
    for (let i = 0; i < 2; i += 1) {
      game.setTossHand(undefined);
      game.setTossHand('left');
    }
    game.setTossHand(undefined);
    game.setTossHand('left');
    expect(state.tutorial.tossed).toBe(true);

    state.ball = { ...createBall({ x: 0, y: 0.18, z: 9.75 }, { x: 0, y: 0, z: 0 }, 'player'), bounces: 2 };
    state.stepTutorial(0, 1000);
    expect(state.ball).toBeNull();
    expect(state.tutorial.tossed).toBe(false);
    expect(state.tossedWith).toBeUndefined();

    game.setTossHand(undefined);
    game.setTossHand('right');
    expect(state.tutorial.tossed).toBe(true);
  } finally {
    game.dispose();
  }
});

it('learns the hand from an assisted serve without changing rally-assist learning', () => {
  const learned: ('left' | 'right')[] = [];
  const game = new TennisGame(document.createElement('canvas'), () => {}, undefined, {
    initialRacketHand: 'right',
    onRacketHand: (hand) => learned.push(hand),
  });
  const state = game as unknown as ReturnType<typeof match>['state'] & {
    lastSimulationTimeMs: number;
    lastWallTimeMs: number;
    wallToSimulationOffsetMs: number;
    helpWithMotion(now: number): void;
    commitAssist(assist: unknown): void;
    armMotion?: unknown;
    deferredAssist?: unknown;
  };
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  try {
    state.lastSimulationTimeMs = 1000;
    state.lastWallTimeMs = 1000;
    state.wallToSimulationOffsetMs = 0;
    state.startPoint(1000);
    game.setTossHand(undefined, 1000);
    game.setTossHand('right', 1000); // Left hand now owns the racket.

    const idealHitMs = state.phase.idealHitMs!;
    const assistAtMs = idealHitMs + 200;
    clock.mockReturnValue(assistAtMs);
    state.lastSimulationTimeMs = assistAtMs;
    state.lastWallTimeMs = assistAtMs;
    game.setArmMotions([{ hand: 'left', sideways: -1 }]);
    const toss = createBall({ x: 0, y: 2.2, z: 9.75 }, { x: 0, y: 0, z: 0 }, 'player');
    state.ball = toss;
    state.tape = [{ tMs: assistAtMs, ball: toss }];
    state.helpWithMotion(assistAtMs);

    expect(state.phase.kind).toBe('rally');
    expect(learned).toEqual(['left']);

    state.phase = { kind: 'rally' };
    state.ball = createBall({ x: 0, y: 1, z: 7.2 }, { x: 0, y: 1, z: 14 }, 'opponent');
    state.tape = [{ tMs: assistAtMs, ball: state.ball }];
    state.commitAssist({
      hand: 'right',
      swing: { side: 'forehand', power01: 0.35, verticalSpeed: 0, contactY: 0, peakTimestampMs: assistAtMs },
      swingDirection: 1,
    });
    expect(learned).toEqual(['left']);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('returns a missed right-hand toss to that hand and launches it toward the left racket', () => {
  const { game, state } = match();
  const timing = state as typeof state & {
    lastSimulationTimeMs: number;
    lastWallTimeMs: number;
    wallToSimulationOffsetMs: number;
    playerX: number;
    serveTossHand: 'left' | 'right';
    serveRetake?: { startedAtMs: number; from: BallState['position']; tossHand: 'left' | 'right' };
    stepServeRetake(now: number): void;
  };
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  try {
    timing.lastSimulationTimeMs = 1000;
    timing.lastWallTimeMs = 1000;
    timing.wallToSimulationOffsetMs = 0;
    state.startPoint(1000);
    game.setTossHand(undefined, 1000);
    game.setTossHand('right', 1000);
    expect(state.ball.position.x).toBeCloseTo(timing.playerX + 0.85, 5);

    timing.serveRetake = {
      startedAtMs: 2000,
      from: { x: timing.playerX, y: 0.18, z: 9.75 },
      tossHand: 'right',
    };
    timing.stepServeRetake(2125);
    expect(state.ball.position.x).toBeGreaterThan(timing.playerX);
    timing.stepServeRetake(2250);
    expect(timing.serveTossHand).toBe('right');
    expect(state.ball.position.x).toBeCloseTo(timing.playerX + 0.85, 5);

    timing.stepBall(0, state.tossAtMs);
    expect(state.ball.velocity.x).toBeLessThan(0);
  } finally {
    clock.mockRestore();
    game.dispose();
  }
});

it('keeps serve and toss prompts translated through the HUD in both languages', () => {
  const huds: GameHudState[] = [];
  const game = new TennisGame(document.createElement('canvas'), (hud) => huds.push(hud));
  const state = game as unknown as {
    setFeedback(text: string, kind: 'neutral'): void;
    status: string;
    publishHud(): void;
  };
  const prompts = [
    ['Agora bata com a outra mão!', 'Now hit with the other hand!'],
    ['BATA!', 'HIT!'],
    ['✔ SAQUE', '✔ SERVE'],
    ['LANCE A BOLA COM UMA MÃO', 'TOSS THE BALL WITH ONE HAND'],
    ['TOSS PERDIDO — TENTE DE NOVO', 'MISSED TOSS — TRY AGAIN'],
    ['BATA COM A OUTRA MÃO', 'HIT WITH THE OTHER HAND'],
    ['BATA COM A RAQUETE', 'HIT WITH THE RACKET'],
    ['LANCE A BOLA PRIMEIRO!', 'TOSS THE BALL FIRST!'],
    ['ABAIXE A MÃO E LEVANTE DE NOVO!', 'LOWER YOUR HAND AND LIFT AGAIN!'],
    ['Seu saque: lance com uma mão e bata com a outra', 'Your serve: toss with one hand, then hit with the other'],
    ['Saque do adversário…', "Opponent's serve…"],
  ] as const;
  try {
    for (const [portuguese, english] of prompts) {
      state.status = portuguese;
      state.setFeedback(portuguese, 'neutral');
      state.publishHud();
      expect(huds.at(-1)?.status).toBe(portuguese);
      expect(huds.at(-1)?.feedback?.text).toBe(portuguese);

      game.setLanguage('en');
      expect(huds.at(-1)?.status).toBe(english);
      expect(huds.at(-1)?.feedback?.text).toBe(english);
      game.setLanguage('pt');
    }
  } finally {
    game.dispose();
  }
});
