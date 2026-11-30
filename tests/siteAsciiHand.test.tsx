// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SiteAsciiHand from '../src/components/SiteAsciiHand';
import { registerMiiPicker } from '../src/miis/miiPick';
import { HAND_IDLE, type HandCursorInput } from '../src/ui/handCursorTypes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const harness = vi.hoisted(() => ({
  input: undefined as unknown,
  camera: 'on' as 'off' | 'on',
  webglFails: true,
  presence: 0,
  smoothers: 0,
  asciiRenders: 0,
}));

vi.mock('../src/app/SiteHandContext', () => ({
  useSiteHand: () => ({ camera: harness.camera, subscribe: () => () => undefined }),
  useSiteHandInput: () => harness.input,
}));

vi.mock('../src/lib/handRig', async (original) => ({
  ...(await original<typeof import('../src/lib/handRig')>()),
  HandRigSmoother: class {
    constructor() {
      harness.smoothers += 1;
    }
    observe() {}
    presence() {
      return harness.presence;
    }
    sample(_now: number, idle: import('../src/lib/handRig').HandRigPose) {
      return idle;
    }
    reset() {}
  },
}));

vi.mock('../src/components/handAsciiPass', () => ({
  ASCII_FRAME_INTERVAL_MS: 1000 / 30,
  MAX_ASCII_PIXEL_RATIO: 1,
  createAsciiPass: () => ({
    setSize: () => undefined,
    setLight: () => undefined,
    render: () => {
      harness.asciiRenders += 1;
    },
    dispose: () => undefined,
  }),
}));

// No WebGL here: the pointer must keep working without the drawing.
vi.mock('three', async (original) => ({
  ...(await original<typeof import('three')>()),
  WebGLRenderer: class {
    constructor() {
      if (harness.webglFails) throw new Error('no WebGL');
    }
    setPixelRatio() {}
    setSize() {}
    dispose() {}
    forceContextLoss() {}
  },
}));

let root: Root;
let container: HTMLDivElement;
const tracked: HandCursorInput = { ...HAND_IDLE, visible: true, synced: true, x: 40, y: 50 };

const render = (onProduct: boolean, input: HandCursorInput, onBack: () => void) => {
  harness.input = input;
  return act(async () => {
    root.render(<SiteAsciiHand onProduct={onProduct} onBack={onBack} />);
  });
};

function mockAnimationFrames() {
  const callbacks = new Map<number, FrameRequestCallback>();
  let next = 1;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = next;
    next += 1;
    callbacks.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    callbacks.delete(id);
  });
  return {
    pending: () => callbacks.size,
    step(now: number) {
      const pending = [...callbacks.values()];
      callbacks.clear();
      for (const callback of pending) callback(now);
    },
  };
}

beforeEach(() => {
  document.elementFromPoint = () => null;
  harness.camera = 'on';
  harness.webglFails = true;
  harness.presence = 0;
  harness.smoothers = 0;
  harness.asciiRenders = 0;
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('SiteAsciiHand', () => {
  it('ignores the fist back gesture on /product only', async () => {
    const onBack = vi.fn();
    await render(true, { ...tracked, backProgress: 1 }, onBack);
    expect(onBack).not.toHaveBeenCalled();
    expect(container.querySelector('.site-tip-ring')).toBeNull();
    await render(false, tracked, onBack);
    await render(false, { ...tracked, backProgress: 1 }, onBack);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('draws no second hand: only feedback around the fingertip', async () => {
    await render(false, tracked, () => undefined);
    expect(container.querySelector('.site-tip')?.childElementCount).toBe(1);
    expect(container.querySelector('.site-tip-cross')?.textContent).toBe('+');
    await render(false, { ...tracked, pinching: true }, () => undefined);
    expect(container.querySelector('.site-tip-pulse')).not.toBeNull();
    await render(false, { ...tracked, pinching: true, pinchRelease: true }, () => undefined);
    expect(container.querySelector('.site-tip-flash')).not.toBeNull();
  });

  it('renders the empty overlay on demand instead of running a blank animation loop', async () => {
    harness.webglFails = false;
    const frames = mockAnimationFrames();

    await render(false, HAND_IDLE, () => undefined);
    expect(frames.pending()).toBe(1);
    await act(async () => frames.step(16));
    expect(harness.asciiRenders).toBe(1);
    expect(frames.pending()).toBe(0);

    harness.presence = 1;
    await render(false, tracked, () => undefined);
    expect(frames.pending()).toBe(1);
    await act(async () => frames.step(32));
    expect(harness.asciiRenders).toBe(2);
    // The DOM hit-test loop remains active for the settled pointer, but the WebGL pass sleeps.
    expect(frames.pending()).toBe(1);
    await act(async () => frames.step(48));
    expect(harness.asciiRenders).toBe(2);
    expect(frames.pending()).toBe(1);
  });

  it('wakes the WebGL overlay when the camera changes without a new input sample', async () => {
    harness.webglFails = false;
    harness.camera = 'off';
    harness.presence = 1;
    const frames = mockAnimationFrames();

    await render(false, tracked, () => undefined);
    await act(async () => frames.step(16));
    expect(harness.asciiRenders).toBe(1);
    expect(frames.pending()).toBe(0);

    harness.camera = 'on';
    await render(false, tracked, () => undefined);
    expect(frames.pending()).toBe(2); // WebGL wake + DOM hit-test loop.
    await act(async () => frames.step(32));
    expect(harness.asciiRenders).toBe(2);
    expect(frames.pending()).toBe(1);
    await act(async () => frames.step(48));
    expect(harness.asciiRenders).toBe(2);
  });

  it('does not click while the hand is still rising', async () => {
    harness.webglFails = false;
    harness.presence = 0.97;
    const frames = mockAnimationFrames();
    const button = document.createElement('button');
    document.body.appendChild(button);
    const click = vi.spyOn(button, 'click');
    document.elementFromPoint = vi.fn(() => button);

    await render(false, tracked, () => undefined);
    await act(async () => frames.step(16));
    await render(false, { ...tracked, pinchRelease: true }, () => undefined);
    expect(click).not.toHaveBeenCalled();
    expect(button.hasAttribute('data-hand-hover')).toBe(false);

    await render(false, tracked, () => undefined);
    harness.presence = 0.98;
    await act(async () => frames.step(50));
    // Hover follows on the next display frame, once the hand has settled.
    await act(async () => frames.step(66));
    expect(button.getAttribute('data-hand-hover')).toBe('true');
    await render(false, { ...tracked, pinchRelease: true }, () => undefined);
    expect(click).toHaveBeenCalledTimes(1);
    expect(harness.smoothers).toBe(1);
  });

  it('passes pinches over non-clickable content to the plaza picker', async () => {
    const picker = vi.fn();
    const unregister = registerMiiPicker(picker);
    const plain = document.createElement('div');
    document.body.appendChild(plain);
    document.elementFromPoint = vi.fn(() => plain);

    await render(false, tracked, () => undefined);
    await render(false, { ...tracked, pinchRelease: true }, () => undefined);
    expect(picker).toHaveBeenCalledWith(40, 50, plain);
    unregister();
  });
});
