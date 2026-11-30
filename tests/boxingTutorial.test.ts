import { describe, expect, it } from 'vitest';
import {
  BoxingTutorial,
  DODGE_HOLD_S,
  PROOF_WARN_S,
  PUNCHES_NEEDED,
  SETTLE_S,
  type TutorialFrame,
} from '../src/games/boxing/boxingTutorial';

const STILL: TutorialFrame = { dtS: 0.05, seen: true, guard: false, zone: 0, ducked: false };

function run(tutorial: BoxingTutorial, seconds: number, frame: Partial<TutorialFrame> = {}) {
  for (let i = 0; i < Math.round(seconds / 0.05); i += 1) tutorial.tick({ ...STILL, ...frame });
}

const DODGES = [{ zone: -1 as const }, { zone: 1 as const }, { ducked: true }];

function reachProof(tutorial: BoxingTutorial) {
  run(tutorial, SETTLE_S + 1, { guard: true });
  for (let i = 0; i < PUNCHES_NEEDED; i += 1) tutorial.punch();
  for (const dodge of DODGES) run(tutorial, SETTLE_S + DODGE_HOLD_S + 0.1, dodge);
}

describe('BoxingTutorial', () => {
  it('updates tutorial text when the game language changes', () => {
    const tutorial = new BoxingTutorial('en');
    expect(tutorial.text.title).toBe('GUARD!');
    expect(tutorial.text.detail).toBe('Fists by your face');
    tutorial.setLanguage('pt');
    expect(tutorial.text.title).toBe('DEFENDA!');
  });

  it('counts nothing while the instruction is being read, nor off camera', () => {
    const tutorial = new BoxingTutorial();
    run(tutorial, SETTLE_S - 0.1, { guard: true });
    run(tutorial, 10, { guard: true, seen: false });
    expect(tutorial.step).toBe('guard');
  });

  it('asks for each side on its own: the wrong one does not count', () => {
    const tutorial = new BoxingTutorial();
    run(tutorial, SETTLE_S + 1, { guard: true });
    for (let i = 0; i < PUNCHES_NEEDED; i += 1) tutorial.punch();
    run(tutorial, SETTLE_S + 2, { zone: 1 });
    expect(tutorial.step).toBe('left');
    run(tutorial, DODGE_HOLD_S + 0.1, { zone: -1 });
    expect(tutorial.step).toBe('right');
  });

  it('passes the test with two dodged attacks', () => {
    const tutorial = new BoxingTutorial();
    reachProof(tutorial);
    expect(tutorial.step).toBe('proof');
    run(tutorial, SETTLE_S + 0.1);
    expect(tutorial.attackInS).toBeGreaterThan(0);
    expect(tutorial.attackInS).toBeLessThan(PROOF_WARN_S);
    for (let i = 0; i < 200 && !tutorial.done; i += 1) run(tutorial, 0.1, { ducked: true });
    expect(tutorial.done).toBe(true);
    expect(tutorial.learned).toBe(6);
  });

  it('has the dodges practised once more every time the test fails', () => {
    const tutorial = new BoxingTutorial();
    reachProof(tutorial);
    for (let i = 0; i < 400 && tutorial.step === 'proof'; i += 1) run(tutorial, 0.1);
    expect(tutorial.step).toBe('left');
    for (const dodge of DODGES) run(tutorial, SETTLE_S + DODGE_HOLD_S + 0.1, dodge);
    for (let i = 0; i < 400 && tutorial.step === 'proof'; i += 1) run(tutorial, 0.1);
    expect(tutorial.step).toBe('left');
  });

  it('waits for the movement however long it takes, explaining it, until done or skipped', () => {
    const tutorial = new BoxingTutorial();
    run(tutorial, 300);
    expect(tutorial.step).toBe('guard');
    expect(tutorial.text.detail).toBe('Levante os dois punhos até o queixo');
    run(tutorial, 1, { guard: true });
    expect(tutorial.step).toBe('punch');
    tutorial.skip();
    expect(tutorial.done).toBe(true);
  });
});

describe('BoxingTutorial alternation', () => {
  it('stops insisting on the other arm when it keeps not being read', () => {
    const tutorial = new BoxingTutorial();
    run(tutorial, SETTLE_S + 1, { guard: true });
    expect(tutorial.punch('left')).toBe('counted');
    expect([tutorial.punch('left'), tutorial.punch('left'), tutorial.punch('left')]).toEqual([
      'wrong-hand',
      'wrong-hand',
      'counted',
    ]);
  });
});

describe('BoxingTutorial guide state', () => {
  it('reports matching only while the pose is held, though progress stays', () => {
    const tutorial = new BoxingTutorial();
    run(tutorial, SETTLE_S + 0.3, { guard: true });
    expect(tutorial.matching).toBe(true);
    run(tutorial, 0.2);
    expect(tutorial.matching).toBe(false);
    expect(tutorial.progress01).toBeGreaterThan(0);
    run(tutorial, 0.1, { guard: true });
    run(tutorial, 0.1, { guard: true, seen: false });
    expect(tutorial.matching).toBe(false);
  });

  it('mirrors the punch guide for the hand expected next', () => {
    const tutorial = new BoxingTutorial();
    run(tutorial, SETTLE_S + 1, { guard: true });
    expect(tutorial.text.mirror).toBe(false);
    tutorial.punch('right');
    expect(tutorial.text.mirror).toBe(true);
    tutorial.punch('left');
    expect(tutorial.text.mirror).toBe(false);
  });
});
