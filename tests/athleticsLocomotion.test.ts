import { describe, expect, it, vi } from 'vitest';
import {
  AthleticsGame,
  freshLocomotion,
  measuredPhaseAt,
  playerStridePhase,
} from '../src/games/athletics/AthleticsGame';
import type { LocomotionReading } from '../src/kinematics/locomotion';

function reading(overrides: Partial<LocomotionReading> = {}): LocomotionReading {
  return {
    measuredAtMs: 1000,
    gait: 'run',
    cadenceSpm: 175,
    cadenceConfidence01: 0.9,
    stepPhaseRad: 3.2,
    phaseRateSpm: 150,
    phaseUpdatedAtMs: 1000,
    intensity01: 0.82,
    form: {
      verticalBounce01: 0.7,
      lateralSway01: 0.4,
      armSwing01: 0.8,
      kneeLift01: 0.9,
      elbowBend01: 0.6,
      torsoTwist: 0.2,
    },
    visibility: { torso01: 1, arms01: 1, legs01: 1 },
    coasting: false,
    ...overrides,
  };
}

describe('Athletics locomotion integration', () => {
  it('forwards locomotion intensity and sample time as race effort', () => {
    const game = Object.create(AthleticsGame.prototype) as AthleticsGame;
    const setEffort = vi.fn();
    (game as unknown as { race: { setEffort: typeof setEffort } }).race = { setEffort };
    game.setLocomotion(reading());
    expect(setEffort).toHaveBeenCalledWith(0.82, 1000, { warmupEligible: true, normalized01: true });
  });

  it('marks walking as race input but not sprint warm-up evidence', () => {
    const game = Object.create(AthleticsGame.prototype) as AthleticsGame;
    const setEffort = vi.fn();
    (game as unknown as { race: { setEffort: typeof setEffort } }).race = { setEffort };
    game.setLocomotion(reading({ gait: 'walk', intensity01: 0.43 }));
    expect(setEffort).toHaveBeenCalledWith(0.43, 1000, { warmupEligible: false, normalized01: true });
  });

  it('expires stale locomotion for animation after the input coasting window', () => {
    expect(freshLocomotion(reading({ measuredAtMs: 1000 }), 1500)).toBeDefined();
    expect(freshLocomotion(reading({ measuredAtMs: 1000 }), 1701)).toBeUndefined();
  });

  it('extrapolates the measured phase smoothly between pose frames', () => {
    const phase = measuredPhaseAt(
      reading({ measuredAtMs: 900, phaseUpdatedAtMs: 1000, stepPhaseRad: 1, phaseRateSpm: 120 }),
      1100,
    );
    expect(phase).toBeCloseTo(1 + Math.PI * 2 * 0.1, 5);
  });

  it('uses measured stride phase when present and speed-driven phase as fallback', () => {
    expect(playerStridePhase(1, 1 / 60, 5, 3.2)).toBe(3.2);
    expect(playerStridePhase(1, 1 / 60, 5)).toBeGreaterThan(1);
    expect(playerStridePhase(1, 1 / 60, 0)).toBe(1);
  });
});
