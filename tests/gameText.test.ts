import { describe, expect, it } from 'vitest';
import type { PoseSnapshot } from '../src/cv/protocol';
import { gameText, localizedFramingAdvice, placeLabel } from '../src/gameText';
import { framingAdvice } from '../src/kinematics/framing';
import { BOXING_TRAINING_CONTROLS, HUD_TEXT } from '../src/ui/hudText';
import { pose } from './fixtures/syntheticPose';

function patched(
  base: PoseSnapshot,
  patches: Record<number, Partial<{ x: number; y: number; visibility: number }>>,
): PoseSnapshot {
  return {
    ...base,
    landmarks: base.landmarks.map((point, index) => (patches[index] ? { ...point, ...patches[index] } : point)),
  };
}

/** One snapshot per wording the production framing check can produce. */
function advicesProducedByFraming(): (string | undefined)[] {
  const base = pose(1000);
  return [
    framingAdvice(patched(base, { 11: { visibility: 0 }, 12: { visibility: 0 } })),
    framingAdvice(patched(base, { 0: { y: 0.3 }, 11: { x: 0.2 }, 12: { x: 0.7 } })),
    framingAdvice(patched(base, {})),
    framingAdvice(patched(base, { 0: { y: 0.3 }, 11: { x: 0.46 }, 12: { x: 0.54 } })),
    framingAdvice(patched(base, { 0: { y: 0.3 }, 11: { x: 0.1 }, 12: { x: 0.24 } })),
    framingAdvice(patched(base, { 0: { y: 0.3 } })),
  ];
}

describe('gameText', () => {
  it('selects the string for the active language', () => {
    expect(gameText('pt', 'corra', 'run')).toBe('corra');
    expect(gameText('en', 'corra', 'run')).toBe('run');
  });
});

describe('localizedFramingAdvice', () => {
  it('returns every wording the framing check produces in English, not just the ones hardcoded when written', () => {
    const advices = advicesProducedByFraming().filter((advice): advice is string => advice !== undefined);
    expect(advices.length).toBeGreaterThanOrEqual(5);
    for (const advice of advices) {
      const english = localizedFramingAdvice('en', advice);
      expect(english, `missing English translation for "${advice}"`).toBeDefined();
      expect(english).not.toBe(advice);
    }
  });

  it('is the identity in Portuguese and for a well-framed picture', () => {
    for (const advice of advicesProducedByFraming()) {
      expect(localizedFramingAdvice('pt', advice)).toBe(advice);
    }
  });

  it('passes an unknown wording through unchanged instead of hiding it', () => {
    expect(localizedFramingAdvice('en', 'um aviso novo')).toBe('um aviso novo');
    expect(localizedFramingAdvice('en', undefined)).toBeUndefined();
  });
});

describe('placeLabel', () => {
  it('uses English ordinal suffixes, including the teens exception', () => {
    expect(placeLabel(1, 'en')).toBe('1st');
    expect(placeLabel(2, 'en')).toBe('2nd');
    expect(placeLabel(3, 'en')).toBe('3rd');
    expect(placeLabel(4, 'en')).toBe('4th');
    expect(placeLabel(11, 'en')).toBe('11th');
    expect(placeLabel(12, 'en')).toBe('12th');
    expect(placeLabel(13, 'en')).toBe('13th');
    expect(placeLabel(21, 'en')).toBe('21st');
    expect(placeLabel(22, 'en')).toBe('22nd');
    expect(placeLabel(23, 'en')).toBe('23rd');
    expect(placeLabel(111, 'en')).toBe('111th');
  });

  it('uses the Portuguese ordinal in Portuguese', () => {
    expect(placeLabel(1, 'pt')).toBe('1º lugar');
    expect(placeLabel(8, 'pt')).toBe('8º lugar');
  });
});

describe('HUD_TEXT', () => {
  it('has non-empty bilingual score, speed and controls for every sport', () => {
    for (const sport of ['track', 'athletics', 'tennis', 'boxing'] as const) {
      for (const field of ['score', 'speed', 'controls'] as const) {
        const text = HUD_TEXT[sport][field];
        expect(text.pt.length, `${sport}.${field}.pt`).toBeGreaterThan(0);
        expect(text.en.length, `${sport}.${field}.en`).toBeGreaterThan(0);
      }
    }
  });

  it('has bilingual controls for both boxing training modes', () => {
    for (const mode of ['bag', 'dodge'] as const) {
      expect(BOXING_TRAINING_CONTROLS[mode].pt.length).toBeGreaterThan(0);
      expect(BOXING_TRAINING_CONTROLS[mode].en.length).toBeGreaterThan(0);
    }
  });
});
