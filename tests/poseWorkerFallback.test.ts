import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HandWorkerReply, HandWorkerRequest } from '../packages/core/src/providers/handProtocol';
import type { WorkerReply, WorkerRequest } from '../packages/core/src/providers/poseProtocol';

const mediaPipe = vi.hoisted(() => {
  const consumedModuleUrls = new Set<string>();
  const moduleUrls: string[] = [];

  return {
    moduleUrls,
    reset() {
      consumedModuleUrls.clear();
      moduleUrls.length = 0;
    },
    forVisionTasks: vi.fn(async (baseUrl: string) => ({
      wasmLoaderPath: `${baseUrl}/vision_wasm_module_internal.js`,
      wasmBinaryPath: `${baseUrl}/vision_wasm_module_internal.wasm`,
    })),
    createFromOptions: vi.fn(
      async (fileset: { wasmLoaderPath: string }, options: { baseOptions: { delegate: string } }) => {
        const loaderUrl = fileset.wasmLoaderPath;
        if (consumedModuleUrls.has(loaderUrl)) throw new Error('ModuleFactory not set.');
        consumedModuleUrls.add(loaderUrl);
        moduleUrls.push(loaderUrl);

        if (options.baseOptions.delegate === 'GPU') {
          return {
            close: vi.fn(),
            detectForVideo: vi.fn(() => {
              throw new Error('GPU graph failed.');
            }),
          };
        }

        return {
          close: vi.fn(),
          detectForVideo: vi.fn((_source?: unknown, _timestampMs?: number) => ({ landmarks: [], worldLandmarks: [] })),
        };
      },
    ),
  };
});

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks: mediaPipe.forVisionTasks },
  PoseLandmarker: { createFromOptions: mediaPipe.createFromOptions },
  HandLandmarker: { createFromOptions: mediaPipe.createFromOptions },
}));

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest | HandWorkerRequest>) => Promise<void>) | null;
  postMessage: ReturnType<typeof vi.fn>;
  location: { href: string };
}

describe('MediaPipe worker GPU-to-CPU fallback', () => {
  let worker: WorkerScope;

  beforeEach(() => {
    vi.resetModules();
    mediaPipe.reset();
    mediaPipe.forVisionTasks.mockClear();
    mediaPipe.createFromOptions.mockClear();

    worker = {
      onmessage: null,
      postMessage: vi.fn(),
      location: { href: 'http://localhost/packages/core/src/providers/pose.worker.js' },
    };
    vi.stubGlobal('self', worker);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        arrayBuffer: async () => new ArrayBuffer(1),
      })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('recreates the WASM loader for CPU and continues processing frames', async () => {
    await import('../packages/core/src/providers/pose.worker');
    const dispatch = async (data: WorkerRequest) => {
      if (!worker.onmessage) throw new Error('worker message handler was not installed');
      await worker.onmessage({ data } as MessageEvent<WorkerRequest>);
    };

    await dispatch({
      type: 'INIT',
      delegate: 'GPU',
      wasmBaseUrl: '/mediapipe/wasm-1.2.3',
      modelUrl: '/mediapipe/pose.task',
    });

    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    await dispatch({ type: 'FRAME', bitmap, requestId: 1, captureEpoch: 1, timestampMs: 10 });

    const replies = () => worker.postMessage.mock.calls.map(([reply]) => reply as WorkerReply);
    expect(replies().some((reply) => reply.type === 'FALLBACK' && reply.to === 'CPU')).toBe(true);
    expect(replies().some((reply) => reply.type === 'ERROR' && !reply.fatal)).toBe(true);
    expect(mediaPipe.moduleUrls).toHaveLength(2);
    expect(mediaPipe.moduleUrls[1]).not.toBe(mediaPipe.moduleUrls[0]);
    expect(bitmap.close).toHaveBeenCalledOnce();

    const cpuBitmap = { close: vi.fn() } as unknown as ImageBitmap;
    await dispatch({ type: 'FRAME', bitmap: cpuBitmap, requestId: 2, captureEpoch: 1, timestampMs: 20 });

    expect(replies().some((reply) => reply.type === 'POSE' && reply.requestId === 2)).toBe(true);
    expect(cpuBitmap.close).toHaveBeenCalledOnce();
  });

  it('recreates the WASM loader for the hand worker CPU fallback too', async () => {
    await import('../packages/core/src/providers/hand.worker');
    const dispatch = async (data: HandWorkerRequest) => {
      if (!worker.onmessage) throw new Error('worker message handler was not installed');
      await worker.onmessage({ data } as MessageEvent<HandWorkerRequest>);
    };

    await dispatch({
      type: 'INIT',
      delegate: 'GPU',
      wasmBaseUrl: '/mediapipe/wasm-1.2.3',
      modelUrl: '/mediapipe/hand.task',
    });

    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    await dispatch({ type: 'FRAME', bitmap, requestId: 1, timestampMs: 10 });

    const replies = () => worker.postMessage.mock.calls.map(([reply]) => reply as HandWorkerReply);
    expect(replies().some((reply) => reply.type === 'FALLBACK' && reply.to === 'CPU')).toBe(true);
    expect(replies().some((reply) => reply.type === 'ERROR' && !reply.fatal)).toBe(true);
    expect(mediaPipe.moduleUrls).toHaveLength(2);
    expect(mediaPipe.moduleUrls[1]).not.toBe(mediaPipe.moduleUrls[0]);
    expect(bitmap.close).toHaveBeenCalledOnce();

    const cpuBitmap = { close: vi.fn() } as unknown as ImageBitmap;
    await dispatch({ type: 'FRAME', bitmap: cpuBitmap, requestId: 2, timestampMs: 20 });

    expect(replies().some((reply) => reply.type === 'HAND' && reply.requestId === 2)).toBe(true);
    expect(cpuBitmap.close).toHaveBeenCalledOnce();
  });

  it('warms up the pose graph at timestamp 0 and shifts real frame timestamps', async () => {
    const detectCalls: number[] = [];
    mediaPipe.createFromOptions.mockResolvedValueOnce({
      close: vi.fn(),
      detectForVideo: vi.fn((_source?: unknown, timestampMs?: number) => {
        if (typeof timestampMs === 'number') detectCalls.push(timestampMs);
        return { landmarks: [], worldLandmarks: [] };
      }),
    });
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return { fillRect: vi.fn() };
        }
      },
    );

    await import('../packages/core/src/providers/pose.worker');
    const dispatch = async (data: WorkerRequest) => {
      await worker.onmessage!({ data } as MessageEvent<WorkerRequest>);
    };
    await dispatch({
      type: 'INIT',
      delegate: 'CPU',
      wasmBaseUrl: '/mediapipe/wasm-1.2.3',
      modelUrl: '/mediapipe/pose.task',
    });
    const bitmap = { width: 640, height: 480, close: vi.fn() } as unknown as ImageBitmap;
    await dispatch({ type: 'FRAME', bitmap, requestId: 1, captureEpoch: 1, timestampMs: 0 });

    expect(detectCalls).toEqual([0, 1]);
  });

  it('warms up the CPU pose fallback graph only once when GPU initialization fails', async () => {
    const detectCalls: number[] = [];
    let lastTimestamp = Number.NEGATIVE_INFINITY;
    mediaPipe.createFromOptions.mockRejectedValueOnce(new Error('GPU init failed.')).mockResolvedValueOnce({
      close: vi.fn(),
      detectForVideo: vi.fn((_source?: unknown, timestampMs?: number) => {
        if (typeof timestampMs === 'number') {
          if (timestampMs <= lastTimestamp) {
            throw new Error(`Non-monotonic timestamp ${timestampMs} after ${lastTimestamp}`);
          }
          lastTimestamp = timestampMs;
          detectCalls.push(timestampMs);
        }
        return { landmarks: [], worldLandmarks: [] };
      }),
    });
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return { fillRect: vi.fn() };
        }
      },
    );

    await import('../packages/core/src/providers/pose.worker');
    const dispatch = async (data: WorkerRequest) => {
      await worker.onmessage!({ data } as MessageEvent<WorkerRequest>);
    };
    await dispatch({
      type: 'INIT',
      delegate: 'GPU',
      wasmBaseUrl: '/mediapipe/wasm-1.2.3',
      modelUrl: '/mediapipe/pose.task',
    });
    const bitmap = { width: 640, height: 480, close: vi.fn() } as unknown as ImageBitmap;
    await dispatch({ type: 'FRAME', bitmap, requestId: 1, captureEpoch: 1, timestampMs: 0 });

    const replies = worker.postMessage.mock.calls.map(([reply]) => reply as WorkerReply);
    expect(detectCalls).toEqual([0, 1]);
    expect(replies.some((reply) => reply.type === 'READY' && reply.delegate === 'CPU')).toBe(true);
    expect(replies.some((reply) => reply.type === 'POSE' && reply.requestId === 1)).toBe(true);
  });

  it('warms up the CPU hand fallback graph only once when GPU initialization fails', async () => {
    const detectCalls: number[] = [];
    let lastTimestamp = Number.NEGATIVE_INFINITY;
    mediaPipe.createFromOptions.mockRejectedValueOnce(new Error('GPU init failed.')).mockResolvedValueOnce({
      close: vi.fn(),
      detectForVideo: vi.fn((_source?: unknown, timestampMs?: number) => {
        if (typeof timestampMs === 'number') {
          if (timestampMs <= lastTimestamp) {
            throw new Error(`Non-monotonic timestamp ${timestampMs} after ${lastTimestamp}`);
          }
          lastTimestamp = timestampMs;
          detectCalls.push(timestampMs);
        }
        return { landmarks: [], worldLandmarks: [], handedness: [] };
      }),
    });
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return { fillRect: vi.fn() };
        }
      },
    );

    await import('../packages/core/src/providers/hand.worker');
    const dispatch = async (data: HandWorkerRequest) => {
      await worker.onmessage!({ data } as MessageEvent<HandWorkerRequest>);
    };
    await dispatch({
      type: 'INIT',
      delegate: 'GPU',
      wasmBaseUrl: '/mediapipe/wasm-1.2.3',
      modelUrl: '/mediapipe/hand.task',
    });
    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    await dispatch({ type: 'FRAME', bitmap, requestId: 1, timestampMs: 0 });

    const replies = worker.postMessage.mock.calls.map(([reply]) => reply as HandWorkerReply);
    expect(detectCalls).toEqual([0, 1]);
    expect(replies.some((reply) => reply.type === 'READY' && reply.delegate === 'CPU')).toBe(true);
    expect(replies.some((reply) => reply.type === 'HAND' && reply.requestId === 1)).toBe(true);
  });

  it('cleans up PoseClient.dispose() mid-init even when immediate worker.terminate() discards queued DISPOSE', async () => {
    type MockTask = Awaited<ReturnType<typeof mediaPipe.createFromOptions>>;
    let resolveCreate!: (task: MockTask) => void;
    const lateTask: MockTask = { close: vi.fn(), detectForVideo: vi.fn(() => ({ landmarks: [], worldLandmarks: [] })) };
    mediaPipe.createFromOptions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );

    await import('../packages/core/src/providers/pose.worker');
    const { PoseClient } = await import('../packages/core/src/providers/poseClient');

    let workerReceivedDispose = false;
    class TerminatingWorker {
      onmessage: ((event: MessageEvent<WorkerReply>) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      terminated = false;

      constructor() {
        worker.postMessage = vi.fn((reply: WorkerReply) => {
          if (!this.terminated) this.onmessage?.({ data: reply } as MessageEvent<WorkerReply>);
        });
      }

      postMessage(message: WorkerRequest): void {
        queueMicrotask(() => {
          if (this.terminated) return;
          if (message.type === 'DISPOSE') workerReceivedDispose = true;
          void worker.onmessage?.({ data: message } as MessageEvent<WorkerRequest>);
        });
      }

      terminate(): void {
        this.terminated = true;
      }
    }

    let createdWorker!: TerminatingWorker;
    vi.stubGlobal(
      'Worker',
      class extends TerminatingWorker {
        constructor() {
          super();
          createdWorker = this;
        }
      },
    );
    vi.stubGlobal('window', { setTimeout, clearTimeout });

    const client = new PoseClient({ wasmBaseUrl: '/mediapipe/wasm-1.2.3', modelUrl: '/mediapipe/pose.task' });
    const callbacks = { onPose: vi.fn(), onStatus: vi.fn() };
    const initPromise = client.init(callbacks, 'CPU');
    await vi.waitFor(() => expect(resolveCreate).toBeTypeOf('function'));

    client.dispose();

    expect(createdWorker.terminated).toBe(true);
    expect(createdWorker.onmessage).toBeNull();
    expect(createdWorker.onerror).toBeNull();
    await expect(initPromise).rejects.toThrow(/disposed before initialization/i);
    expect(workerReceivedDispose).toBe(false);

    resolveCreate(lateTask);
    await Promise.resolve();
    await Promise.resolve();

    expect(client.isReady).toBe(false);
    expect(callbacks.onStatus).not.toHaveBeenCalledWith('ready', expect.anything());
  });

  it('closes a superseded pose landmarker when a newer INIT replaces an in-flight initialization', async () => {
    type MockTask = Awaited<ReturnType<typeof mediaPipe.createFromOptions>>;
    let resolveFirst!: (task: MockTask) => void;
    const lateTask: MockTask = { close: vi.fn(), detectForVideo: vi.fn(() => ({ landmarks: [], worldLandmarks: [] })) };
    const activeTask: MockTask = {
      close: vi.fn(),
      detectForVideo: vi.fn(() => ({ landmarks: [], worldLandmarks: [] })),
    };
    mediaPipe.createFromOptions
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(activeTask);
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return { fillRect: vi.fn() };
        }
      },
    );

    await import('../packages/core/src/providers/pose.worker');
    const firstInit = worker.onmessage!({
      data: { type: 'INIT', delegate: 'CPU', wasmBaseUrl: '/mediapipe/wasm-1.2.3', modelUrl: '/mediapipe/pose.task' },
    } as MessageEvent<WorkerRequest>);
    await vi.waitFor(() => expect(resolveFirst).toBeTypeOf('function'));

    await worker.onmessage!({
      data: { type: 'INIT', delegate: 'CPU', wasmBaseUrl: '/mediapipe/wasm-1.2.3', modelUrl: '/mediapipe/pose.task' },
    } as MessageEvent<WorkerRequest>);
    resolveFirst(lateTask);
    await firstInit;

    const replies = worker.postMessage.mock.calls.map(([reply]) => reply as WorkerReply);
    expect(lateTask.close).toHaveBeenCalledOnce();
    expect(activeTask.close).not.toHaveBeenCalled();
    expect(replies.filter((reply) => reply.type === 'READY')).toHaveLength(1);
  });

  it('closes a late pose landmarker when DISPOSE is delivered to an initializing worker without termination', async () => {
    type MockTask = Awaited<ReturnType<typeof mediaPipe.createFromOptions>>;
    let resolveCreate!: (task: MockTask) => void;
    const lateTask: MockTask = { close: vi.fn(), detectForVideo: vi.fn(() => ({ landmarks: [], worldLandmarks: [] })) };
    mediaPipe.createFromOptions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );

    await import('../packages/core/src/providers/pose.worker');
    const initPromise = worker.onmessage!({
      data: { type: 'INIT', delegate: 'CPU', wasmBaseUrl: '/mediapipe/wasm-1.2.3', modelUrl: '/mediapipe/pose.task' },
    } as MessageEvent<WorkerRequest>);
    await vi.waitFor(() => expect(resolveCreate).toBeTypeOf('function'));

    await worker.onmessage!({ data: { type: 'DISPOSE' } } as MessageEvent<WorkerRequest>);
    resolveCreate(lateTask);
    await initPromise;

    expect(lateTask.close).toHaveBeenCalledOnce();
    expect(worker.postMessage).not.toHaveBeenCalled();
  });
});
