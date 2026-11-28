export interface TimeMachine {
  now(): number;
  pump(): void;
  random(): number;
}

/**
 * The exact surface the machine patches. In the browser this is `window` itself; tests pass a
 * structural fake with these five objects, so no DOM is needed.
 */
export interface TimeMachineTarget {
  requestAnimationFrame: (callback: FrameRequestCallback) => number;
  cancelAnimationFrame: (handle: number) => void;
  performance: { now(): number };
  Date: { now(): number };
  Math: { random(): number };
}

const START_MS = 1_000;
const FRAME_MS = 1_000 / 60;

/** mulberry32: a small 32-bit PRNG, seeded here so captures are bit-reproducible. */
export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function replace(object: object, key: string, value: unknown): void {
  Object.defineProperty(object, key, { configurable: true, writable: true, value });
}

export function installTimeMachine(
  seed: number,
  target: TimeMachineTarget = globalThis as unknown as TimeMachineTarget,
): TimeMachine {
  let virtualNow = START_MS;
  let nextHandle = 1;
  const pending = new Map<number, FrameRequestCallback>();
  const random = createSeededRandom(seed);
  const now = () => virtualNow;

  replace(target, 'requestAnimationFrame', (callback: FrameRequestCallback) => {
    const handle = nextHandle;
    nextHandle += 1;
    pending.set(handle, callback);
    return handle;
  });
  replace(target, 'cancelAnimationFrame', (handle: number) => {
    pending.delete(handle);
  });
  replace(target.performance, 'now', now);
  replace(target.Date, 'now', now);
  replace(target.Math, 'random', random);

  return {
    now,
    random,
    pump(): void {
      virtualNow += FRAME_MS;
      const batch = [...pending.entries()];
      for (const [handle, callback] of batch) {
        // Entries added by this batch stay pending for the next frame; a cancelled entry is gone.
        if (!pending.delete(handle)) continue;
        callback(virtualNow);
      }
    },
  };
}
