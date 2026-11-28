// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import VisionNerveGear from '../src/components/VisionNerveGear';
import { LangProvider } from '../src/i18n';

const rendererState = vi.hoisted(() => ({ fail: false, render: vi.fn(), dispose: vi.fn() }));

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class MockWebGLRenderer {
    shadowMap = { enabled: false, type: 0 };
    toneMapping = 0;
    outputColorSpace = '';
    constructor() {
      if (rendererState.fail) throw new Error('WebGL unavailable');
    }
    setPixelRatio() {}
    setSize() {}
    setClearColor() {}
    render = rendererState.render;
    dispose = rendererState.dispose;
  }
  return { ...actual, WebGLRenderer: MockWebGLRenderer };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  rendererState.fail = false;
  rendererState.render.mockClear();
  rendererState.dispose.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function stubBrowser() {
  let frame: FrameRequestCallback | undefined;
  let frameCount = 0;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(element: Element) { this.callback([{ isIntersecting: true, target: element } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frame = callback; frameCount += 1; return frameCount; });
  vi.stubGlobal('cancelAnimationFrame', () => { frame = undefined; });
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList);
  localStorage.setItem('nevergear-lang', 'pt');
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 520, height: 416 } as DOMRect);
  return { runFrame: (now: number) => act(() => frame?.(now)), scheduled: () => frameCount };
}

async function mountGear() {
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  await act(async () => {
    root.render(<LangProvider><VisionNerveGear /></LangProvider>);
  });
  return { mount, root };
}

it('falls back instead of breaking the page when WebGL cannot initialize', async () => {
  stubBrowser();
  rendererState.fail = true;
  const { mount, root } = await mountGear();
  expect(mount.querySelector('.vision-gear-fallback')).not.toBeNull();
  expect(mount.textContent).toContain('modelo 3D indisponível');
  await act(async () => root.unmount());
});

it('creates an accessible interactive canvas when WebGL initializes', async () => {
  stubBrowser();
  const { mount, root } = await mountGear();
  const canvas = mount.querySelector('canvas');
  expect(canvas?.getAttribute('tabindex')).toBe('0');
  expect(canvas?.getAttribute('aria-label')).toContain('Gire o NerveGear');
  expect(canvas?.getAttribute('role')).toBe('img');
  await act(async () => root.unmount());
});

it('stops scheduling frames after unmount', async () => {
  const browser = stubBrowser();
  const { root } = await mountGear();
  const beforeUnmount = browser.scheduled();
  await act(async () => root.unmount());
  browser.runFrame(1000);
  expect(browser.scheduled()).toBe(beforeUnmount);
});
