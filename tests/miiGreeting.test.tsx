import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import MiiGreeting from '../src/components/MiiGreeting';
import { createMiiModel } from '../src/miis/miiMesh';
import { DEFAULT_MII_FACE_SPEC } from '../src/mii/miiSpec';

describe('home Mii welcome', () => {
  it('reserves the whole text before typing and shows it at once when not staged', () => {
    const lines = ['Hello', 'Name it'] as const;
    const staged = renderToStaticMarkup(<MiiGreeting lines={lines} staged arrived={false} onDone={() => {}} />);
    expect(staged).toContain('<span class="mii-untyped">Hello</span>');
    const still = renderToStaticMarkup(<MiiGreeting lines={lines} staged={false} arrived onDone={() => {}} />);
    expect(still).toContain('<span class="mii-untyped"></span>');
    expect(still).not.toContain('mii-caret');
  });

  it('raises one arm to wave and returns it to rest', () => {
    const model = createMiiModel({
      name: 'Mii',
      face: DEFAULT_MII_FACE_SPEC,
      shirtColor: '#0088cc',
      height: 0.5,
      build: 0.5,
      isCpu: false,
      skill: 0.5,
    });
    const body = model.root.children[0];
    const arm = body.children.filter((child) => child.type === 'Group')[3];
    const rest = arm.rotation.z;
    model.wave(0.5);
    expect(arm.rotation.z).toBeGreaterThan(rest + 1.5);
    model.wave(1);
    expect(arm.rotation.z).toBeCloseTo(rest);
  });
});
