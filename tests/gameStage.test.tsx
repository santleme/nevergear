// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LangProvider } from '../src/i18n';
import GameStage from '../src/ui/GameStage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type ObserverTarget = Element;

class MockIntersectionObserver {
  private readonly callback: IntersectionObserverCallback;
  private readonly targets: ObserverTarget[] = [];

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    observerInstances.push(this);
  }

  observe(target: ObserverTarget) {
    this.targets.push(target);
  }

  unobserve(target: ObserverTarget) {
    const index = this.targets.indexOf(target);
    if (index >= 0) this.targets.splice(index, 1);
  }

  disconnect() {
    this.targets.length = 0;
  }

  trigger(isIntersecting: boolean) {
    const entries = this.targets.map((target) => ({ target, isIntersecting }) as IntersectionObserverEntry);
    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

const observerInstances: MockIntersectionObserver[] = [];
let playMock: ReturnType<typeof vi.fn>;
let pauseMock: ReturnType<typeof vi.fn>;

function mockMotionPreference(reduced: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reduced : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

async function renderStage() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <LangProvider>
        <GameStage />
      </LangProvider>,
    );
  });
  return { container, root };
}

async function unmount(root: Root) {
  await act(async () => {
    root.unmount();
  });
}

async function setStageVisible(isIntersecting = true) {
  await act(async () => {
    observerInstances[0]?.trigger(isIntersecting);
  });
}

function frontVideo(container: HTMLElement): HTMLVideoElement {
  const video = container.querySelector<HTMLVideoElement>('video.game-stage-video.is-front');
  expect(video).toBeTruthy();
  return video!;
}

function backVideo(container: HTMLElement): HTMLVideoElement {
  const video = container.querySelector<HTMLVideoElement>('video.game-stage-video.is-back');
  expect(video).toBeTruthy();
  return video!;
}

function firstSource(video: HTMLVideoElement): string | null {
  return video.querySelector('source')?.getAttribute('src') ?? null;
}

function setPlaybackPosition(video: HTMLVideoElement, duration: number, currentTime: number, ended = false) {
  Object.defineProperty(video, 'duration', { configurable: true, value: duration });
  Object.defineProperty(video, 'currentTime', { configurable: true, value: currentTime });
  Object.defineProperty(video, 'ended', { configurable: true, value: ended });
}

async function fireMediaEvent(video: HTMLVideoElement, type: 'ended' | 'error' | 'timeupdate') {
  await act(async () => {
    video.dispatchEvent(new Event(type, { bubbles: true }));
  });
}

describe('GameStage', () => {
  beforeEach(() => {
    observerInstances.length = 0;
    localStorage.clear();
    localStorage.setItem('wii-lang', 'en');
    mockMotionPreference(false);
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    playMock = vi.fn().mockResolvedValue(undefined);
    pauseMock = vi.fn();
    Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: playMock });
    Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, value: pauseMock });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.body.innerHTML = '';
  });

  it('renders the first poster lazily before the stage enters the viewport', async () => {
    const { container, root } = await renderStage();

    expect(container.querySelector('video')).toBeNull();
    expect(container.querySelector<HTMLImageElement>('.game-stage-poster')?.getAttribute('src')).toBe(
      '/palco/atletismo.jpg',
    );
    expect(container.textContent).toContain('Athletics');

    await setStageVisible(true);

    expect(frontVideo(container)).toBeTruthy();
    expect(firstSource(frontVideo(container))).toBe('/palco/atletismo.webm');
    expect(frontVideo(container).getAttribute('poster')).toBe('/palco/atletismo.jpg');
    expect(playMock).toHaveBeenCalled();

    await unmount(root);
  });

  it('rotates from athletics to tennis when the active clip ends and crossfades between them', async () => {
    vi.useFakeTimers();
    const { container, root } = await renderStage();
    await setStageVisible(true);

    await fireMediaEvent(frontVideo(container), 'ended');

    expect(container.querySelector('.game-stage-tag')?.textContent).toContain('Tennis');
    expect(firstSource(frontVideo(container))).toBe('/palco/tenis.webm');
    expect(container.querySelector('.game-stage-frame')?.className).toContain('is-crossfading');

    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    expect(container.querySelector('.game-stage-frame')?.className).not.toContain('is-crossfading');

    await unmount(root);
  });

  it('also rotates on the final timeupdate when ended is not delivered', async () => {
    const { container, root } = await renderStage();
    await setStageVisible(true);
    const video = frontVideo(container);
    setPlaybackPosition(video, 8, 8);

    await fireMediaEvent(video, 'timeupdate');

    expect(container.querySelector('.game-stage-tag')?.textContent).toContain('Tennis');
    expect(firstSource(frontVideo(container))).toBe('/palco/tenis.webm');

    await unmount(root);
  });

  it('prepares the following sport when the preloaded next clip fails', async () => {
    const { container, root } = await renderStage();
    await setStageVisible(true);

    await fireMediaEvent(backVideo(container), 'error');
    expect(firstSource(backVideo(container))).toBe('/palco/boxe.webm');

    await fireMediaEvent(frontVideo(container), 'ended');
    expect(container.querySelector('.game-stage-tag')?.textContent).toContain('Boxing');
    expect(firstSource(frontVideo(container))).toBe('/palco/boxe.webm');

    await unmount(root);
  });

  it('skips failed clips and shows the static archival frame when every video fails', async () => {
    const { container, root } = await renderStage();
    await setStageVisible(true);

    await fireMediaEvent(frontVideo(container), 'error');
    expect(container.querySelector('.game-stage-tag')?.textContent).toContain('Tennis');

    await fireMediaEvent(frontVideo(container), 'error');
    expect(container.querySelector('.game-stage-tag')?.textContent).toContain('Boxing');

    await fireMediaEvent(frontVideo(container), 'error');
    expect(container.querySelector('.game-stage-fallback')).toBeTruthy();
    expect(container.textContent).toContain('living archive is resting');
    expect(container.querySelector('video')).toBeNull();

    await unmount(root);
  });

  it('does not autoplay under reduced motion and exposes a visible play control', async () => {
    mockMotionPreference(true);
    const { container, root } = await renderStage();
    await setStageVisible(true);

    const control = container.querySelector<HTMLButtonElement>('.game-stage-control');
    expect(control).toBeTruthy();
    expect(control?.textContent).toContain('Play');
    expect(playMock).not.toHaveBeenCalled();

    await act(async () => {
      control!.click();
    });
    expect(playMock).toHaveBeenCalled();
    expect(control?.textContent).toContain('Pause');

    await unmount(root);
  });

  it('pauses playback when the stage leaves the viewport', async () => {
    const { root } = await renderStage();
    await setStageVisible(true);
    expect(playMock).toHaveBeenCalled();

    await setStageVisible(false);

    expect(pauseMock).toHaveBeenCalled();

    await unmount(root);
  });

  it('pauses playback while the tab is hidden', async () => {
    const { root } = await renderStage();
    await setStageVisible(true);
    expect(playMock).toHaveBeenCalled();

    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(pauseMock).toHaveBeenCalled();

    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    await unmount(root);
  });
});
