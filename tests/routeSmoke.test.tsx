// @vitest-environment happy-dom
import { act, StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import App from '../src/app/App';
import { LangProvider, useLang, type Lang } from '../src/i18n';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The arena warms the MediaPipe HTTP cache on mount; the smoke test is about routing, not
// the network, so fetch stays offline and quiet instead of hitting happy-dom's loopback.
vi.stubGlobal(
  'fetch',
  vi.fn(() => Promise.reject(new Error('offline in the route smoke test'))),
);

interface RenderedRoute {
  container: HTMLElement;
  unmount: () => Promise<void>;
}

function LanguageSelection({ lang }: { lang: Lang }) {
  const { setLang } = useLang();
  useEffect(() => setLang(lang), [lang, setLang]);
  return null;
}

async function renderRoute(path: string, lang?: Lang, strict = false): Promise<RenderedRoute> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const app = (
    <MemoryRouter initialEntries={[path]}>
      <LangProvider>
        {lang && <LanguageSelection lang={lang} />}
        <App />
      </LangProvider>
    </MemoryRouter>
  );
  await act(async () => root.render(strict ? <StrictMode>{app}</StrictMode> : app));
  // Lazy routes and the lazy arena resolve through real dynamic imports.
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

describe('site routes', () => {
  it.each([
    ['/', 'main.home-stage'],
    ['/vision', 'main.vision-page'],
    ['/papers', 'main.papers'],
    ['/papers/01', 'main.article'],
    ['/product', 'main.product-page'],
  ])('%s renders its page instead of the loading fallback', async (path, marker) => {
    const { container, unmount } = await renderRoute(path);
    try {
      expect(container.querySelector(marker), `${path} renders ${marker}`).not.toBeNull();
      expect(container.querySelector('main.route-loading')).toBeNull();
    } finally {
      await unmount();
    }
  });

  it('/app renders the arena shell', async () => {
    const { container, unmount } = await renderRoute('/app');
    try {
      expect(container.querySelector('.arena-page')).not.toBeNull();
    } finally {
      await unmount();
    }
  });

  it('renders a not-found page for an unknown route', async () => {
    const { container, unmount } = await renderRoute('/no-such-route');
    try {
      expect(container.querySelector('main.not-found')).not.toBeNull();
      expect(container.querySelector('main.home-stage')).toBeNull();
    } finally {
      await unmount();
    }
  });

  it('sets the correct title for a valid trailing-slash route', async () => {
    const { container, unmount } = await renderRoute('/vision/', 'en');
    try {
      expect(container.querySelector('main.vision-page')).not.toBeNull();
      expect(document.title).toBe('How Nevergear reads movement — Nevergear');
    } finally {
      await unmount();
    }
  });

  it('updates the document title after client navigation in the selected language', async () => {
    const { container, unmount } = await renderRoute('/papers', 'pt');
    try {
      expect(document.title).toBe('Biblioteca de pesquisa — Nevergear');
      const visionLink = container.querySelector<HTMLAnchorElement>('a[href="/vision"]');
      expect(visionLink).not.toBeNull();
      await act(async () => visionLink?.click());
      expect(document.title).toBe('Como o Nevergear lê movimento — Nevergear');
    } finally {
      await unmount();
    }
  });

  it('localizes the arena document title in Portuguese', async () => {
    const { unmount } = await renderRoute('/app', 'pt', true);
    try {
      expect(document.title).toBe('Arena esportiva Nevergear — Arena');
    } finally {
      await unmount();
    }
  });
});
