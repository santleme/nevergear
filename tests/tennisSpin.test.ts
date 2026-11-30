import { describe, expect, it } from 'vitest';
import { advanceBall, createBall, solveOutgoing } from '../src/games/tennis/ballistics';
import { adjudicateContact } from '../src/games/tennis/contactAdjudicator';
import { groundImpact } from '../src/games/tennis/court';

describe('tennis spin physics', () => {
  it('keeps flat-ball motion identical and makes topspin dip more than slice', () => {
    const position = { x: 0, y: 1, z: 2 };
    const velocity = { x: 0, y: 2, z: -12 };
    const legacy = advanceBall(createBall(position, velocity, 'player'), 0.3);
    const flat = advanceBall(createBall(position, velocity, 'player', 0), 0.3);
    const top = advanceBall(createBall(position, velocity, 'player', 1), 0.3);
    const slice = advanceBall(createBall(position, velocity, 'player', -1), 0.3);

    expect(flat).toEqual(legacy);
    expect(top.position.y).toBeLessThan(flat.position.y);
    expect(slice.position.y).toBeGreaterThan(flat.position.y);
  });

  it('changes both forward speed and rebound height at the bounce', () => {
    const initial = { x: 0, y: 0.1, z: 1 };
    const velocity = { x: 0, y: -1, z: -10 };
    const top = advanceBall(createBall(initial, velocity, 'player', 1), 0.15);
    const slice = advanceBall(createBall(initial, velocity, 'player', -1), 0.15);

    expect(top.bounces).toBe(1);
    expect(slice.bounces).toBe(1);
    expect(top.velocity.z).toBeLessThan(slice.velocity.z);
    expect(top.velocity.y).toBeLessThan(slice.velocity.y);
    expect(top.spin01).toBeGreaterThan(0);
    expect(top.spin01).toBeLessThan(1);
  });

  it('solves a spin-adjusted flight to the target landing time', () => {
    const from = { x: 0, y: 1.1, z: 7.2 };
    const target = { x: -1, z: -8 };
    const duration = 0.9;
    const velocity = solveOutgoing(from, target, duration, undefined, 1);
    const landed = advanceBall(createBall(from, velocity, 'player', 1), duration);

    expect(landed.position.x).toBeCloseTo(target.x, 8);
    expect(landed.position.z).toBeCloseTo(target.z, 8);
    expect(landed.position.y).toBeCloseTo(0, 8);
  });

  it.each([1, -1])('predicts where a spinning ball (%i) actually bounces', (spin) => {
    const ball = createBall({ x: 0, y: 1.1, z: 7 }, { x: 1, y: 4, z: -14 }, 'player', spin);
    const impact = groundImpact(ball);
    expect(advanceBall(ball, impact.seconds - 0.001).bounces).toBe(0);
    const landed = advanceBall(ball, impact.seconds + 0.001);
    expect(landed.bounces).toBe(1);
    expect(landed.position.z).toBeCloseTo(impact.z, 1);
  });

  it.each([2, 0, -2])('never sends a strong high finish slower than a medium one (brush %i)', (verticalSpeed) => {
    const ball = { ...createBall({ x: 0, y: 0.644, z: 5.5 }, { x: 0, y: -1, z: 9.418 }, 'opponent'), bounces: 1 };
    const pace = (power01: number) => {
      const out = adjudicateContact({
        ballAtPeak: ball,
        playerX: 0,
        movementPenalty01: 0,
        swing: { side: 'forehand', power01, verticalSpeed, contactY: 1.6 },
      });
      if (out.kind !== 'contact') throw new Error('expected contact');
      return Math.abs(out.outgoing.z);
    };
    expect(pace(1)).toBeGreaterThanOrEqual(pace(0.6) - 1e-3);
    expect(pace(0.6)).toBeGreaterThanOrEqual(pace(0.2) - 1e-3);
  });
});
