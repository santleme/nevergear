// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import App from '../src/app/App';
import { LangProvider } from '../src/i18n';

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

async function renderRoute(path: string): Promise<RenderedRoute> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <LangProvider>
          <App />
        </LangProvider>
      </MemoryRouter>,
    ),
  );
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
});
