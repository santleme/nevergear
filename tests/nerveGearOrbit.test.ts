import { describe, expect, it } from 'vitest';
import { NerveGearOrbit } from '../src/lib/nerveGearOrbit';

describe('NerveGearOrbit', () => {
  it('clamps hover tilt at the canvas edges and eases toward it', () => {
    const orbit = new NerveGearOrbit();
    orbit.setHover(2, -2);
    const first = orbit.step(1 / 60);
    expect(first.yaw).toBeGreaterThan(0);
    expect(first.yaw).toBeLessThan(0.32);
    expect(first.pitch).toBeLessThan(0);
    expect(first.pitch).toBeGreaterThan(-0.18);
    const settled = orbit.step(10);
    expect(settled.yaw).toBeCloseTo(0.32, 5);
    expect(settled.pitch).toBeCloseTo(-0.18, 5);
  });

  it('drag rotation is direct while yaw and pitch stay inside the card-like limits', () => {
    const orbit = new NerveGearOrbit();
    orbit.beginDrag();
    orbit.dragBy(100, 500, 16);
    orbit.dragBy(100, 500, 16);
    const sample = orbit.step(0);
    expect(sample.yaw).toBeCloseTo(0.72, 5);
    expect(sample.pitch).toBe(0.48);
  });

  it('applies inertia only after release and damps it by elapsed time', () => {
    const orbit = new NerveGearOrbit();
    orbit.beginDrag();
    orbit.dragBy(40, 0, 16);
    const whileDragging = orbit.step(0.5);
    expect(whileDragging.yaw).toBeCloseTo(0.42, 5);
    orbit.endDrag();
    const after = orbit.step(0.5);
    expect(after.yaw).toBeGreaterThan(whileDragging.yaw);
    const later = orbit.step(10);
    expect(Math.abs(later.yaw - after.yaw)).toBeLessThan(0.15);
  });

  it('clears hover, tracks interaction activity, and resets deterministically', () => {
    const orbit = new NerveGearOrbit();
    orbit.setHover(0.5, 0);
    expect(orbit.step(0.2).activity01).toBeGreaterThan(0);
    orbit.clearHover();
    for (let i = 0; i < 80; i += 1) orbit.step(1 / 20);
    const quiet = orbit.step(1);
    expect(quiet.activity01).toBeLessThan(0.01);
    orbit.nudge(0.2, 0.1);
    expect(orbit.step(0).yaw).not.toBe(0);
    orbit.reset();
    expect(orbit.step(0)).toEqual({ yaw: 0, pitch: 0, activity01: 0 });
  });
});
