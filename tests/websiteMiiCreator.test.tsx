// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LangProvider } from '../src/i18n';
import { DEFAULT_PLAYER_MII } from '../src/miis/miiCatalog';
import type { MiiProfile } from '../src/miis/miiTypes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  suggestMiiFromImage: vi.fn(),
  handInit: vi.fn(async () => undefined),
  handBeginCapture: vi.fn(),
  handPauseCapture: vi.fn(),
  handDispose: vi.fn(),
}));

vi.mock('../src/components/MiiPreview', () => ({
  default: () => createElement('div', { className: 'mii-preview-stub' }),
}));

vi.mock('../src/miis/faceSuggestClient', () => ({
  suggestMiiFromImage: mocks.suggestMiiFromImage,
}));

vi.mock('../src/cv/handClient', () => ({
  HandClient: class {
    static warmVisionAssets() {}
    init = mocks.handInit;
    beginCapture = mocks.handBeginCapture;
    pauseCapture = mocks.handPauseCapture;
    dispose = mocks.handDispose;
  },
}));

const { SiteHandProvider, useSiteHand } = await import('../src/app/SiteHandContext');
const { default: MiiCreator } = await import('../src/components/MiiCreator');

function SiteCameraEnabler() {
  const { camera, enableCamera } = useSiteHand();
  return createElement(
    'button',
    { type: 'button', 'data-site-cam': camera, onClick: () => void enableCamera() },
    camera,
  );
}

describe('website MiiCreator', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('nevergear-lang', 'pt');
    mocks.suggestMiiFromImage.mockReset();
    mocks.handInit.mockClear();
    mocks.handBeginCapture.mockClear();
    mocks.handPauseCapture.mockClear();
    mocks.handDispose.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('preserves user height, build, and shirtColor fallback when applying a photo suggestion', async () => {
    const fakeBitmap = { close: vi.fn(), width: 64, height: 64 } as unknown as ImageBitmap;
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => fakeBitmap),
    );

    mocks.suggestMiiFromImage.mockImplementationOnce(async (_source: unknown, baseProfile: MiiProfile) => ({
      draft: {
        ...baseProfile,
        headShape: 'square',
        hairStyle: 'spiky',
      },
      confidence: 0.9,
    }));

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(createElement(LangProvider, null, createElement(MiiCreator)));
      });

      const heightInput = container.querySelector('.mii-size-controls input[type="range"]') as HTMLInputElement;
      const buildInput = container.querySelectorAll('.mii-size-controls input[type="range"]')[1] as HTMLInputElement;
      const shirtSwatch = container.querySelectorAll(
        '.mii-colors fieldset:last-of-type button',
      )[2] as HTMLButtonElement;
      expect(heightInput).not.toBeNull();
      expect(buildInput).not.toBeNull();
      expect(shirtSwatch).not.toBeNull();

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(heightInput, '0.9');
        heightInput.dispatchEvent(new Event('input', { bubbles: true }));
        heightInput.dispatchEvent(new Event('change', { bubbles: true }));
        setter.call(buildInput, '0.15');
        buildInput.dispatchEvent(new Event('input', { bubbles: true }));
        buildInput.dispatchEvent(new Event('change', { bubbles: true }));
        shirtSwatch.click();
      });

      const fileInput = container.querySelector('.mii-file input[type="file"]') as HTMLInputElement;
      const fakeFile = new File(['x'], 'face.png', { type: 'image/png' });
      await act(async () => {
        Object.defineProperty(fileInput, 'files', { configurable: true, value: [fakeFile] });
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        await vi.dynamicImportSettled();
      });

      await vi.waitFor(() => expect(mocks.suggestMiiFromImage).toHaveBeenCalledTimes(1));
      const passedBase = mocks.suggestMiiFromImage.mock.calls[0]![1] as MiiProfile;
      expect(passedBase.height).toBe(0.9);
      expect(passedBase.build).toBe(0.15);
      expect(passedBase.shirtColor).not.toBe(DEFAULT_PLAYER_MII.shirtColor);

      expect(heightInput.value).toBe('0.9');
      expect(buildInput.value).toBe('0.15');
      expect(shirtSwatch.getAttribute('aria-pressed')).toBe('true');
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('reuses the live SiteHandContext webcam stream without stopping its tracks on cancel', async () => {
    const track = {
      readyState: 'live',
      stop: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as MediaStreamTrack;
    const stream = new MediaStream();
    Object.assign(stream, {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    });
    const getUserMedia = vi.fn(async () => stream);
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <LangProvider>
            <SiteHandProvider inArena={false}>
              <SiteCameraEnabler />
              <MiiCreator />
            </SiteHandProvider>
          </LangProvider>,
        );
      });

      const siteBtn = container.querySelector('[data-site-cam]') as HTMLButtonElement;
      await act(async () => {
        siteBtn.click();
      });
      await vi.waitFor(() => expect(siteBtn.getAttribute('data-site-cam')).toBe('on'));
      expect(getUserMedia).toHaveBeenCalledTimes(1);

      const useWebcamBtn = [...container.querySelectorAll('.mii-capture-controls button')].find((b) =>
        b.textContent?.includes('Usar webcam'),
      ) as HTMLButtonElement;
      expect(useWebcamBtn).toBeDefined();
      await act(async () => {
        useWebcamBtn.click();
      });

      // Must reuse the SiteHandContext stream without opening a competing getUserMedia stream.
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(container.querySelector('video.mii-camera')).not.toBeNull();

      const cancelBtn = [...container.querySelectorAll('.mii-capture-controls button')].find((b) =>
        b.textContent?.includes('Cancelar'),
      ) as HTMLButtonElement;
      expect(cancelBtn).toBeDefined();
      await act(async () => {
        cancelBtn.click();
      });

      expect(track.stop as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
      expect(siteBtn.getAttribute('data-site-cam')).toBe('on');
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
