// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import GameplayVideo from '../src/components/GameplayVideo';
import { LangProvider } from '../src/i18n';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('showcase arrow pause', () => {
  it('exposes the video pause state the arrow styles follow', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <LangProvider>
          <GameplayVideo sport="tennis" name={{ pt: 'Tênis', en: 'Tennis' }} />
        </LangProvider>,
      ),
    );

    const button = container.querySelector<HTMLButtonElement>('.gameplay-video-control');
    expect(button?.dataset.paused).toBe('false');
    await act(async () => button?.click());
    expect(button?.dataset.paused).toBe('true');

    await act(async () => root.unmount());
    vi.restoreAllMocks();
  });
});
