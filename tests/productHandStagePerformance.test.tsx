// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProductHandStage from '../src/components/ProductHandStage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const harness = vi.hoisted(() => ({
  camera: 'off' as 'off' | 'on',
  pixelRatio: 0,
  renders: 0,
  getStream: vi.fn(() => undefined),
}));

vi.mock('../src/app/SiteHandContext', () => ({
  useSiteHand: () => ({
    camera: harness.camera,
    error: undefined,
    enableCamera: vi.fn(),
    stopCamera: vi.fn(),
    warmAssets: vi.fn(),
    getStream: harness.getStream,
  }),
}));

vi.mock('../src/i18n', () => ({
  useLang: () => ({ tr: (portuguese: string) => portuguese }),
}));

vi.mock('../src/components/handAsciiPass', () => ({
  ASCII_FRAME_INTERVAL_MS: 1000 / 30,
  MAX_ASCII_PIXEL_RATIO: 1,
  createAsciiPass: () => ({
    setSize: vi.fn(),
    setLight: vi.fn(),
    render: () => {
      harness.renders += 1;
    },
    dispose: vi.fn(),
  }),
}));

vi.mock('../src/components/handMesh', async () => {
  const THREE = await import('three');
  const createHand = () => ({
    group: new THREE.Group(),
    update: () => new THREE.Vector3(),
    skin: new THREE.MeshStandardMaterial(),
    dorsal: new THREE.MeshStandardMaterial(),
    accent: new THREE.MeshStandardMaterial(),
  });
  return {
    addHandLights(scene: import('three').Scene) {
      const rim = new THREE.DirectionalLight();
      scene.add(new THREE.HemisphereLight(), rim);
      return rim;
    },
    createHand,
    paintHands: () => false,
  };
});

vi.mock('three', async (importOriginal) => {
  const THREE = await importOriginal<typeof import('three')>();
  return {
    ...THREE,
    WebGLRenderer: class {
      domElement: HTMLCanvasElement;
      constructor({ canvas }: { canvas: HTMLCanvasElement }) {
        this.domElement = canvas;
      }
      setPixelRatio(ratio: number) {
        harness.pixelRatio = ratio;
      }
      setSize() {}
      dispose() {}
    },
  };
});

function mockAnimationFrames() {
  const callbacks = new Map<number, FrameRequestCallback>();
  let next = 1;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = next;
    next += 1;
    callbacks.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id));
  return {
    pending: () => callbacks.size,
    step(now: number) {
      const pending = [...callbacks.values()];
      callbacks.clear();
      for (const callback of pending) callback(now);
    },
  };
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  harness.camera = 'off';
  harness.pixelRatio = 0;
  harness.renders = 0;
  harness.getStream.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLCanvasElement.prototype, 'clientHeight', { configurable: true, get: () => 420 });
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('ProductHandStage rendering budget', () => {
  it('caps the idle showcase at 30 fps and stops the extra loop while the camera owns the hand', async () => {
    const frames = mockAnimationFrames();
    await act(async () => root.render(<ProductHandStage />));

    expect(harness.pixelRatio).toBe(1);
    expect(frames.pending()).toBe(1);

    await act(async () => frames.step(0));
    expect(harness.renders).toBe(1);
    await act(async () => frames.step(16));
    expect(harness.renders).toBe(1);
    await act(async () => frames.step(34));
    expect(harness.renders).toBe(2);
    expect(frames.pending()).toBe(1);

    harness.camera = 'on';
    await act(async () => root.render(<ProductHandStage />));
    await act(async () => frames.step(50));
    expect(harness.renders).toBe(3);
    expect(frames.pending()).toBe(0);
  });
});
