// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import GamesShowcase from '../src/components/GamesShowcase';
import { LangProvider } from '../src/i18n';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../src/components/GameplayVideo', () => ({ default: () => <div /> }));
vi.mock('../src/app/SiteHandContext', () => ({ useSiteHand: () => ({ stopCamera: vi.fn() }) }));

describe('ShowcaseArrow', () => {
  it('leads from each video to the next, alternating direction', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <MemoryRouter>
          <LangProvider>
            <GamesShowcase />
          </LangProvider>
        </MemoryRouter>,
      ),
    );

    const arrows = [...container.querySelectorAll('li')].map((item) => item.querySelector('.showcase-arrow'));
    expect(arrows.map((arrow) => (arrow ? arrow.classList.contains('is-flipped') : null))).toEqual([false, true, null]);

    await act(async () => root.unmount());
  });
});
