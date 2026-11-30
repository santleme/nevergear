// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LangProvider } from '../src/i18n';
import { SiteHandProvider } from '../src/app/SiteHandContext';
import HomePage from '../src/pages/HomePage';
import PapersPage from '../src/pages/PapersPage';
import ProductPage from '../src/pages/ProductPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Pages under test do not need the network; keep the smoke quiet and deterministic.
vi.stubGlobal(
  'fetch',
  vi.fn(() => Promise.reject(new Error('offline in the page language test'))),
);

async function renderInLang(lang: 'pt' | 'en', page: React.ReactElement) {
  localStorage.setItem('nevergear-lang', lang);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <LangProvider>
          <SiteHandProvider inArena={false}>{page}</SiteHandProvider>
        </LangProvider>
      </MemoryRouter>,
    ),
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

afterEach(() => {
  localStorage.removeItem('nevergear-lang');
});

describe('site pages render in both languages', () => {
  it('HomePage labels the stage in Portuguese and in English', async () => {
    for (const [lang, label] of [
      ['pt', 'Nevergear, início'],
      ['en', 'Nevergear, home'],
    ] as const) {
      const { container, unmount } = await renderInLang(lang, <HomePage />);
      try {
        expect(container.querySelector('main.home-stage')?.getAttribute('aria-label')).toBe(label);
      } finally {
        await unmount();
      }
    }
  });

  it('PapersPage labels the orbit and the cards in both languages', async () => {
    for (const [lang, group, card] of [
      ['pt', 'Artigos', 'Artigo 01:'],
      ['en', 'Papers', 'Paper 01:'],
    ] as const) {
      const { container, unmount } = await renderInLang(lang, <PapersPage />);
      try {
        expect(container.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(group);
        expect(container.querySelector('.papers-card')?.getAttribute('aria-label')).toContain(card);
      } finally {
        await unmount();
      }
    }
  });

  it('ProductPage shows the construction notice in both languages', async () => {
    for (const [lang, notice] of [
      ['pt', 'em construção'],
      ['en', 'under construction'],
    ] as const) {
      const { container, unmount } = await renderInLang(lang, <ProductPage />);
      try {
        expect(container.textContent).toContain(notice);
      } finally {
        await unmount();
      }
    }
  });
});
