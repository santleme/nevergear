import { describe, expect, it } from 'vitest';
import { HINT_AFTER_S, LEARNING_TRAVEL, TennisTutorial } from '../src/games/tennis/tutorial';

const stroke = (side: 'forehand' | 'backhand', travel = 3, hand: 'left' | 'right' = 'right') => ({
  hand,
  side,
  travel,
});

describe('tennis warm-up', () => {
  it('updates tutorial text when the game language changes', () => {
    const tutorial = new TennisTutorial('en');
    expect(tutorial.text.title).toBe('Swing the racket 3 times');
    expect(tutorial.text.detail).toContain('of 3');
    tutorial.setLanguage('pt');
    expect(tutorial.text.title).toBe('Dê 3 raquetadas');
  });

  it('reports how far along the warm-up is and which movement it asks for', () => {
    const tutorial = new TennisTutorial();
    expect([tutorial.stepIndex, tutorial.stepCount, tutorial.progress01]).toEqual([0, 4, 0]);
    tutorial.swing(stroke('forehand'));
    expect(tutorial.progress01).toBeCloseTo(1 / 3);
    tutorial.swing(stroke('forehand'));
    tutorial.swing(stroke('forehand'));
    expect(tutorial.stepIndex).toBe(1);
    expect(tutorial.text.cue).toBe('swing-backhand');
    tutorial.skip();
    expect([tutorial.stepIndex, tutorial.progress01]).toEqual([3, 1]);
  });

  it('mirrors the guide for a left-handed racket', () => {
    const tutorial = new TennisTutorial();
    expect(tutorial.text.mirror).toBe(false);
    tutorial.swing(stroke('forehand', 3, 'left'));
    expect(tutorial.text.mirror).toBe(true);
  });

  it('mirrors the live serve guide to the hand opposite the current toss', () => {
    const tutorial = new TennisTutorial();
    for (let i = 0; i < 3; i += 1) tutorial.swing(stroke('forehand', 3, 'right'));
    tutorial.swing(stroke('backhand', 3, 'right'));
    tutorial.swing(stroke('backhand', 3, 'right'));
    tutorial.toss();
    tutorial.toss();

    expect(tutorial.racketHand).toBe('right');
    expect(tutorial.text.mirror).toBe(false);
    expect(tutorial.toss('right')).toBe(true);
    expect(tutorial.serveRacketHand).toBe('left');
    expect(tutorial.text.mirror).toBe(true);

    tutorial.missToss();
    expect(tutorial.toss('right')).toBe(true);
    expect(tutorial.text.mirror).toBe(true);
  });

  it('walks through the four steps as the movements are recognised', () => {
    const tutorial = new TennisTutorial();
    for (let i = 0; i < 3; i += 1) tutorial.swing(stroke('forehand'));
    expect(tutorial.step).toBe('other-side');
    expect(tutorial.swing(stroke('forehand'))).toBe(false);
    tutorial.swing(stroke('backhand'));
    tutorial.swing(stroke('backhand'));
    tutorial.toss();
    tutorial.toss();
    expect(tutorial.step).toBe('serve');
    expect(tutorial.swing(stroke('forehand'))).toBe(false); // no toss yet
    for (let i = 0; i < 2; i += 1) {
      tutorial.toss('left');
      expect(tutorial.swing(stroke('forehand', 3, 'left'))).toBe(false); // the throwing arm
      tutorial.swing(stroke('forehand', 3, 'right'));
    }
    expect(tutorial.done).toBe(true);
  });

  it('learns the serving hand from the hand that strikes opposite each toss', () => {
    const tutorial = new TennisTutorial();
    for (let i = 0; i < 3; i += 1) tutorial.swing(stroke('forehand', 3, 'right'));
    tutorial.swing(stroke('backhand', 3, 'right'));
    tutorial.swing(stroke('backhand', 3, 'right'));
    tutorial.toss();
    tutorial.toss();

    tutorial.toss('right');
    expect(tutorial.swing(stroke('forehand', 3, 'right'))).toBe(false);
    expect(tutorial.swing(stroke('forehand', 3, 'left'))).toBe(true);
    tutorial.toss('right');
    expect(tutorial.swing(stroke('forehand', 3, 'left'))).toBe(true);

    expect(tutorial.done).toBe(true);
    expect(tutorial.racketHand).toBe('left');
  });

  it('learns a left-handed racket and a short stroke, within safe limits', () => {
    const tutorial = new TennisTutorial();
    expect(tutorial.strokeTravel).toBe(1.9);
    for (let i = 0; i < 3; i += 1) tutorial.swing(stroke('forehand', 2.2, 'left'));
    expect(tutorial.racketHand).toBe('left');
    expect(tutorial.strokeTravel).toBeCloseTo(1.65);
    const short = new TennisTutorial();
    for (let i = 0; i < 3; i += 1) short.swing(stroke('forehand', 1.6));
    expect(short.strokeTravel).toBe(LEARNING_TRAVEL);
  });

  it('explains while the player is seen, never moves on by itself, and can be skipped', () => {
    const tutorial = new TennisTutorial();
    tutorial.tick(60, false);
    expect(tutorial.step).toBe('swings');
    tutorial.tick(HINT_AFTER_S, true);
    expect(tutorial.text.detail).toContain('braço');
    tutorial.tick(300, true);
    expect(tutorial.step).toBe('swings');
    for (let i = 0; i < 3; i += 1) tutorial.swing(stroke('forehand'));
    expect(tutorial.step).toBe('other-side');
    tutorial.skip();
    expect(tutorial.done).toBe(true);
  });
});
