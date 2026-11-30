import { describe, expect, it } from 'vitest';
import { createMiiRunner } from '../src/games/athletics/miiRunner';
import { disposeObjectTree } from '../src/games/core/GameLoop';
import type { RunnerForm } from '../src/kinematics/locomotion';

function values(runner: ReturnType<typeof createMiiRunner>): number[] {
  const out: number[] = [];
  runner.root.traverse((part) =>
    out.push(part.rotation.x, part.rotation.y, part.rotation.z, part.position.x, part.position.y),
  );
  return out;
}

function neutral(): RunnerForm {
  return { verticalBounce01: 0, lateralSway01: 0, armSwing01: 0, kneeLift01: 0, elbowBend01: 0, torsoTwist: 0 };
}

function object(runner: ReturnType<typeof createMiiRunner>, name: string) {
  const found = runner.root.getObjectByName(name);
  if (!found) throw new Error(`missing runner part ${name}`);
  return found;
}

function animated(form: RunnerForm): ReturnType<typeof createMiiRunner> {
  const runner = createMiiRunner();
  runner.animate(1, 0.8, 0, 0, form);
  return runner;
}

function compare(form: RunnerForm): { plain: number[]; measured: number[] } {
  const plain = createMiiRunner();
  const measured = createMiiRunner();
  // Neutral measured form is the correct baseline: it already rescales channels away from the
  // speed-derived legacy pose. Comparing against it isolates the channel under test.
  plain.animate(1, 0.8, 0, 0, neutral());
  measured.animate(1, 0.8, 0, 0, form);
  const result = { plain: values(plain), measured: values(measured) };
  disposeObjectTree(plain.root);
  disposeObjectTree(measured.root);
  return result;
}

describe('Mii runner measured form', () => {
  it.each([
    ['armSwing01', { ...neutral(), armSwing01: 1 }],
    ['kneeLift01', { ...neutral(), kneeLift01: 1 }],
    ['verticalBounce01', { ...neutral(), verticalBounce01: 1 }],
    ['lateralSway01', { ...neutral(), lateralSway01: 1 }],
    ['torsoTwist', { ...neutral(), torsoTwist: 1 }],
    ['elbowBend01', { ...neutral(), elbowBend01: 1 }],
  ] as const)('changes the procedural pose when %s is measured', (_name, form) => {
    const { plain, measured } = compare(form);
    expect(measured).not.toEqual(plain);
    expect(measured.every(Number.isFinite)).toBe(true);
  });

  it('scales shoulder swing from measured armSwing01 on the shoulder joints', () => {
    const base = animated(neutral());
    const measured = animated({ ...neutral(), armSwing01: 1 });
    const ratio =
      Math.abs(object(measured, 'leftShoulder').rotation.x) / Math.abs(object(base, 'leftShoulder').rotation.x);
    expect(ratio).toBeCloseTo((0.45 + 1.1) / 0.45, 5);
    disposeObjectTree(base.root);
    disposeObjectTree(measured.root);
  });

  it('scales leg swing from measured kneeLift01 on the leg joints', () => {
    const base = animated(neutral());
    const measured = animated({ ...neutral(), kneeLift01: 1 });
    const ratio = Math.abs(object(measured, 'leftHip').rotation.x) / Math.abs(object(base, 'leftHip').rotation.x);
    expect(ratio).toBeCloseTo((0.45 + 1.1) / 0.45, 5);
    disposeObjectTree(base.root);
    disposeObjectTree(measured.root);
  });

  it('scales body bob and sway from verticalBounce01 and lateralSway01', () => {
    const base = animated(neutral());
    const bounced = animated({ ...neutral(), verticalBounce01: 1 });
    const swayed = animated({ ...neutral(), lateralSway01: 1 });
    const bounceRatio = object(bounced, 'runnerBody').position.y / object(base, 'runnerBody').position.y;
    const swayRatio =
      Math.abs(object(swayed, 'runnerBody').rotation.z) / Math.abs(object(base, 'runnerBody').rotation.z);
    expect(bounceRatio).toBeCloseTo((0.35 + 1.3) / 0.35, 5);
    expect(swayRatio).toBeCloseTo((0.35 + 1.3) / 0.35, 5);
    disposeObjectTree(base.root);
    disposeObjectTree(bounced.root);
    disposeObjectTree(swayed.root);
  });

  it('adds measured elbow bend and torso twist by their documented magnitudes', () => {
    const base = animated(neutral());
    const bent = animated({ ...neutral(), elbowBend01: 1 });
    const twisted = animated({ ...neutral(), torsoTwist: 1 });
    expect(object(bent, 'leftElbow').rotation.x - object(base, 'leftElbow').rotation.x).toBeCloseTo(0.65, 5);
    expect(object(twisted, 'runnerBody').rotation.y - object(base, 'runnerBody').rotation.y).toBeCloseTo(0.28, 5);
    disposeObjectTree(base.root);
    disposeObjectTree(bent.root);
    disposeObjectTree(twisted.root);
  });

  it('keeps the legacy pose when measured form is omitted', () => {
    const plain = createMiiRunner();
    const neutralRunner = createMiiRunner();
    plain.animate(1, 0.8, 0);
    neutralRunner.animate(1, 0.8, 0);
    expect(values(neutralRunner)).toEqual(values(plain));
    disposeObjectTree(plain.root);
    disposeObjectTree(neutralRunner.root);
  });
  it('falls back to speed-derived legs and arms when those channels are not visible', () => {
    const legacy = createMiiRunner();
    const hiddenRunner = createMiiRunner();
    legacy.animate(1, 0.8, 0);
    hiddenRunner.animate(1, 0.8, 0, 0, {
      ...neutral(),
      kneeLift01: 0,
      armSwing01: 0,
      visibility: { torso01: 0, arms01: 0, legs01: 0 },
    });
    expect(values(hiddenRunner)).toEqual(values(legacy));
    disposeObjectTree(legacy.root);
    disposeObjectTree(hiddenRunner.root);
  });
});
