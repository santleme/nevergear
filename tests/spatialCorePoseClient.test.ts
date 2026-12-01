import { afterEach, describe, expect, it, vi } from 'vitest';
import { PoseClient } from '@nevergear/spatial-core';
import type { WorkerReply, WorkerRequest } from '@nevergear/spatial-core';

class InitFailureWorker {
  static instance: InitFailureWorker | undefined;
  onmessage: ((event: MessageEvent<WorkerReply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;

  constructor(_url: URL, _options: WorkerOptions) {
    InitFailureWorker.instance = this;
  }

  postMessage(message: WorkerRequest): void {
    if (message.type === 'INIT') {
      queueMicrotask(() => {
        this.onmessage?.({
          data: { type: 'ERROR', stage: 'init', fatal: true, failure: { code: 'model-load-failed', httpStatus: 404 } },
        } as MessageEvent<WorkerReply>);
      });
    }
  }

  terminate(): void {}
}

class SilentWorker {
  static instance: SilentWorker | undefined;
  onmessage: ((event: MessageEvent<WorkerReply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;

  constructor(_url: URL, _options: WorkerOptions) {
    SilentWorker.instance = this;
  }

  postMessage(_message: WorkerRequest): void {}
  terminate(): void {}
}

const callbacks = {
  onPose: vi.fn(),
  onStatus: vi.fn(),
};

describe('spatial-core PoseClient initialization', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    InitFailureWorker.instance = undefined;
    SilentWorker.instance = undefined;
    callbacks.onPose.mockReset();
    callbacks.onStatus.mockReset();
  });

  it('rejects init when the worker reports a fatal initialization error', async () => {
    vi.stubGlobal('Worker', InitFailureWorker);
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const client = new PoseClient({ wasmBaseUrl: '/wasm', modelUrl: '/pose.task' });

    await expect(client.init(callbacks, 'CPU')).rejects.toThrow('Pose provider initialization failed.');
    expect(client.isReady).toBe(false);
    expect(callbacks.onStatus).toHaveBeenCalledWith('error', {
      code: 'error',
      provider: 'pose',
      reason: 'model-load-failed',
      httpStatus: 404,
    });
  });

  it('rejects init when the worker does not become ready before the initialization timeout', async () => {
    vi.stubGlobal('Worker', SilentWorker);
    vi.stubGlobal('window', {
      setTimeout(callback: TimerHandler) {
        if (typeof callback === 'function') callback();
        return 1;
      },
      clearTimeout: vi.fn(),
    });
    const client = new PoseClient({ wasmBaseUrl: '/wasm', modelUrl: '/pose.task' });

    await expect(client.init(callbacks, 'CPU')).rejects.toThrow('Pose initialization timed out.');
    expect(client.isReady).toBe(false);
    expect(callbacks.onStatus).toHaveBeenCalledWith('error', {
      code: 'error',
      provider: 'pose',
      reason: 'initialization-timeout',
    });
  });

  it('rejects an in-progress init and terminates the worker immediately when disposed without waiting for DISPOSE delivery', async () => {
    let terminated = false;
    class TerminatingWorker {
      static instance: TerminatingWorker | undefined;
      onmessage: ((event: MessageEvent<WorkerReply>) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      readonly sent: WorkerRequest[] = [];
      constructor(_url: URL, _options: WorkerOptions) {
        TerminatingWorker.instance = this;
      }
      postMessage(message: WorkerRequest): void {
        this.sent.push(message);
      }
      terminate(): void {
        terminated = true;
      }
    }

    vi.stubGlobal('Worker', TerminatingWorker);
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const client = new PoseClient({ wasmBaseUrl: '/wasm', modelUrl: '/pose.task' });
    const initialization = client.init(callbacks, 'CPU');
    const worker = TerminatingWorker.instance!;

    client.dispose();

    await expect(initialization).rejects.toThrow('Pose client initialization was cancelled.');
    expect(terminated).toBe(true);
    expect(worker.onmessage).toBeNull();
    expect(worker.onerror).toBeNull();
    expect(client.isReady).toBe(false);
    expect(callbacks.onStatus).not.toHaveBeenCalledWith('ready', expect.anything());
  });
  it('cancels initialization when disposed reentrantly from the loading callback', async () => {
    class UnconstructedWorker {
      static instance: UnconstructedWorker | undefined;
      constructor(_url: URL, _options: WorkerOptions) {
        UnconstructedWorker.instance = this;
      }
    }
    vi.stubGlobal('Worker', UnconstructedWorker);
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const client = new PoseClient({ wasmBaseUrl: '/wasm', modelUrl: '/pose.task' });
    const initialization = client.init(
      {
        onPose: vi.fn(),
        onStatus: (status) => {
          if (status === 'loading') client.dispose();
        },
      },
      'CPU',
    );

    await expect(initialization).rejects.toThrow('Pose client initialization was cancelled.');
    expect(UnconstructedWorker.instance).toBeUndefined();
  });
});
