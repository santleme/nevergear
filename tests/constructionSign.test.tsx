// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import ConstructionSign from '../src/components/ConstructionSign';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('ConstructionSign', () => {
  it('falls back to the SVG digger when the GIF fails', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(<ConstructionSign />));

    expect(container.querySelector('source[media="(prefers-reduced-motion: reduce)"]')?.getAttribute('srcset')).toBe(
      '/images/under-construction-still.png',
    );

    await act(async () => {
      container.querySelector('img')?.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();

    await act(async () => root.unmount());
  });
});
