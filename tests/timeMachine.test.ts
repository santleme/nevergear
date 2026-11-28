import { describe, expect, it } from 'vitest';
import { installTimeMachine, type TimeMachineTarget } from '../scripts/capture/timeMachine';

const START_MS = 1_000;
const FRAME_MS = 1_000 / 60;

function createTarget(): TimeMachineTarget {
  return {
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    performance: { now: () => 0 },
    Date: { now: () => 0 },
    Math: { random: () => 0 },
  };
}

describe('installTimeMachine', () => {
  it('runs queued animation callbacks in order with exact virtual frame timestamps', () => {
    const target = createTarget();
    const machine = installTimeMachine(7, target);
    const seen: { name: string; time: number }[] = [];

    target.requestAnimationFrame((time) => seen.push({ name: 'first', time }));
    target.requestAnimationFrame((time) => seen.push({ name: 'second', time }));
    target.requestAnimationFrame((time) => seen.push({ name: 'third', time }));
    expect(seen).toEqual([]);

    machine.pump();

    expect(seen.map(({ name }) => name)).toEqual(['first', 'second', 'third']);
    expect(seen.map(({ time }) => time)).toEqual([START_MS + FRAME_MS, START_MS + FRAME_MS, START_MS + FRAME_MS]);
  });

  it('runs rescheduled callbacks on the next pump, not in the current one', () => {
    const target = createTarget();
    const machine = installTimeMachine(7, target);
    const seen: number[] = [];

    target.requestAnimationFrame(() => {
      seen.push(machine.now());
      target.requestAnimationFrame((time) => seen.push(time));
    });

    machine.pump();
    expect(seen).toEqual([START_MS + FRAME_MS]);

    machine.pump();
    expect(seen).toEqual([START_MS + FRAME_MS, START_MS + FRAME_MS * 2]);
  });

  it('moves performance.now and Date.now with the virtual clock', () => {
    const target = createTarget();
    const machine = installTimeMachine(7, target);

    expect(machine.now()).toBe(START_MS);
    expect(target.performance.now()).toBe(START_MS);
    expect(target.Date.now()).toBe(START_MS);

    machine.pump();
    machine.pump();

    expect(target.performance.now()).toBe(START_MS + FRAME_MS * 2);
    expect(target.Date.now()).toBe(START_MS + FRAME_MS * 2);
  });

  it('produces reproducible seeded random sequences in separate installations', () => {
    const targetA = createTarget();
    const targetB = createTarget();
    const machineA = installTimeMachine(42, targetA);
    const machineB = installTimeMachine(42, targetB);
    const sequenceA = Array.from({ length: 12 }, () => machineA.random());
    const sequenceB = Array.from({ length: 12 }, () => machineB.random());

    expect(sequenceA).toEqual(sequenceB);
    expect(sequenceA.every((value) => value >= 0 && value < 1)).toBe(true);

    const targetPatchedA = Array.from({ length: 12 }, () => targetA.Math.random());
    const targetPatchedB = Array.from({ length: 12 }, () => targetB.Math.random());
    expect(targetPatchedA).toEqual(targetPatchedB);

    const otherSeed = installTimeMachine(43, createTarget());
    const different = Array.from({ length: 12 }, () => otherSeed.random());
    expect(different).not.toEqual(sequenceA);
  });

  it('cancelAnimationFrame prevents execution of a queued callback', () => {
    const target = createTarget();
    const machine = installTimeMachine(7, target);
    const seen: string[] = [];

    target.requestAnimationFrame(() => seen.push('kept'));
    const cancelled = target.requestAnimationFrame(() => seen.push('cancelled'));
    target.cancelAnimationFrame(cancelled);
    machine.pump();

    expect(seen).toEqual(['kept']);
  });
});
