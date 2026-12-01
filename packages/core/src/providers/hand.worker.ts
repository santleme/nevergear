/// <reference lib="webworker" />
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { Delegate, Hand, Point3 } from '../types';
import { shouldFallbackForLatency } from './delegateProbe';
import type { HandObservation, HandWorkerFrame, HandWorkerReply, HandWorkerRequest } from './handProtocol';
import type { GpuFallbackReason, WorkerFailure } from './providerStatus';

let landmarker: HandLandmarker | undefined;
let wasmBaseUrl = '';
let modelUrl = '';
let delegate: Delegate = 'GPU';
let attemptedFallback = false;
let wasmLoaderInstance = 0;
let disposed = false;
let initEpoch = 0;
/** Real per-frame inference times on the GPU delegate, collected until the latency verdict. */
const gpuInferenceTimes: number[] = [];
let latencyVerdictDone = false;
/** True while an async delegate re-init runs; frames in the window are dropped, not fatal. */
let transitioningDelegate = false;

/** Frames needed for the latency verdict: one warmup plus enough warmed samples for a median. */
const LATENCY_PROBE_FRAMES = 5;
/** MediaPipe timestamp consumed by the warm-up inference. */
const WARMUP_TIMESTAMP_MS = 0;
/**
 * VIDEO mode requires strictly increasing timestamps, and callers may start at 0.
 * Shifting every real frame keeps all of them above the warm-up and preserves their spacing.
 */
const GRAPH_TIMESTAMP_OFFSET_MS = 1;
const WARMUP_SIZE = 64;
/**
 * Bounds the fallback re-initialization, mirroring the client-side 30 s init timeout: without it a
 * model/WASM fetch that never settles would leave the in-flight frame unanswered forever, and the
 * one-frame-in-flight clients would never capture again.
 */
const FALLBACK_INIT_TIMEOUT_MS = 30_000;

class WorkerAbortedError extends Error {}

class ModelLoadError extends Error {
  constructor(readonly httpStatus: number) {
    super('Model request failed');
  }
}

function failureFor(error: unknown): WorkerFailure {
  if (error instanceof ModelLoadError) return { code: 'model-load-failed', httpStatus: error.httpStatus };
  return { code: 'provider-initialization-failed' };
}

/**
 * First settlement wins. The loser keeps running with these handlers attached — so a late
 * rejection is never unhandled — but its result is dropped.
 */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function ensureActive(epoch: number): void {
  if (disposed || epoch !== initEpoch) throw new WorkerAbortedError('Worker disposed');
}

function closeLandmarker(): void {
  const current = landmarker;
  landmarker = undefined;
  if (!current) return;
  try {
    current.close();
  } catch {
    /* task may have failed before initialization */
  }
}

async function createTask(nextDelegate: Delegate, epoch: number): Promise<void> {
  ensureActive(epoch);
  const vision = await FilesetResolver.forVisionTasks(wasmBaseUrl, true);
  ensureActive(epoch);
  if (wasmLoaderInstance > 0) {
    // MediaPipe consumes and clears self.ModuleFactory after instantiation. The module worker
    // caches an ESM import by URL, so a retry needs a fresh loader URL to restore the factory.
    const loaderUrl = new URL(vision.wasmLoaderPath, self.location.href);
    loaderUrl.searchParams.set('instance', String(wasmLoaderInstance));
    vision.wasmLoaderPath = loaderUrl.href;
  }
  wasmLoaderInstance += 1;
  const response = await fetch(modelUrl);
  ensureActive(epoch);
  if (!response.ok) throw new ModelLoadError(response.status);
  const modelBytes = new Uint8Array(await response.arrayBuffer());
  ensureActive(epoch);
  const created = await HandLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetBuffer: modelBytes, delegate: nextDelegate },
    runningMode: 'VIDEO',
    numHands: 1,
    // Low presence/tracking floors keep a moving, blurred or tilted hand on the cheap tracking
    // path instead of re-running the palm detector.
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.45,
    minTrackingConfidence: 0.45,
  });
  if (disposed || epoch !== initEpoch) {
    try {
      created.close();
    } catch {
      /* ignore close errors on cancelled init */
    }
    throw new WorkerAbortedError('Worker disposed');
  }
  closeLandmarker();
  landmarker = created;
  delegate = nextDelegate;
}

function simplify(
  points: readonly { x: number; y: number; z: number; visibility?: number; presence?: number }[] | undefined,
): Point3[] {
  return (points ?? []).map(({ x, y, z, visibility, presence }) => ({ x, y, z, visibility, presence }));
}

function handedness(value: string | undefined): Hand | undefined {
  const normalized = value?.toLowerCase();
  return normalized === 'left' || normalized === 'right' ? normalized : undefined;
}

function observations(result: ReturnType<HandLandmarker['detectForVideo']>): HandObservation[] {
  return result.landmarks.map((landmarks, index) => {
    const category = result.handedness[index]?.[0];
    return {
      landmarks: simplify(landmarks),
      worldLandmarks: simplify(result.worldLandmarks[index]),
      handedness: handedness(category?.categoryName),
      handednessScore: category?.score,
    };
  });
}

/** Pays the first-inference setup cost (shader compilation, buffers) before the first real frame. */
function warmUp(): void {
  if (disposed || typeof OffscreenCanvas === 'undefined') return;
  try {
    const canvas = new OffscreenCanvas(WARMUP_SIZE, WARMUP_SIZE);
    // A canvas without a rendering context is not a usable image source everywhere.
    canvas.getContext('2d')?.fillRect(0, 0, WARMUP_SIZE, WARMUP_SIZE);
    landmarker?.detectForVideo(canvas, WARMUP_TIMESTAMP_MS);
  } catch {
    // Best effort: a real GPU failure surfaces on the first real frame, which owns fallback.
  }
}

async function fallback(
  reason: GpuFallbackReason,
  epoch: number,
  medianMs?: number,
): Promise<{ ok: true } | { ok: false; failure: WorkerFailure; aborted?: boolean }> {
  if (disposed || epoch !== initEpoch) return { ok: false, failure: { code: 'fallback-failed' }, aborted: true };
  if (delegate !== 'GPU' || attemptedFallback) return { ok: false, failure: { code: 'fallback-failed' } };
  attemptedFallback = true;
  transitioningDelegate = true;
  closeLandmarker();
  try {
    // Bounded like the client-side init timeout: a hung fetch or WASM instantiation must still
    // produce a terminal reply for the frame that triggered the fallback. The loser keeps running,
    // but the fatal reply disposes the worker session, whose epoch bump aborts it at its next
    // suspension point (closing a late-created task instead of adopting it).
    await withTimeout(createTask('CPU', epoch), FALLBACK_INIT_TIMEOUT_MS, 'cpu fallback initialization timed out');
    warmUp();
    ensureActive(epoch);
    self.postMessage({
      type: 'FALLBACK',
      from: 'GPU',
      to: 'CPU',
      reason,
      ...(medianMs === undefined ? {} : { medianMs }),
    } satisfies HandWorkerReply);
    return { ok: true };
  } catch (error) {
    closeLandmarker();
    if (error instanceof WorkerAbortedError || disposed || epoch !== initEpoch) {
      return { ok: false, failure: { code: 'fallback-failed' }, aborted: true };
    }
    if (error instanceof ModelLoadError) {
      return { ok: false, failure: { code: 'fallback-failed', httpStatus: error.httpStatus } };
    }
    return { ok: false, failure: { code: 'fallback-failed' } };
  } finally {
    transitioningDelegate = false;
  }
}

/**
 * Latency verdict on real frames: the GPU delegate over software GL costs far more per frame
 * without ever throwing, so only timing evidence can catch it. Decided once, early.
 */
async function judgeLatency(
  inferenceMs: number,
  epoch: number,
): Promise<{ ok: true } | { ok: false; failure: WorkerFailure; aborted?: boolean }> {
  if (delegate !== 'GPU' || latencyVerdictDone) return { ok: true };
  gpuInferenceTimes.push(inferenceMs);
  if (gpuInferenceTimes.length < LATENCY_PROBE_FRAMES) return { ok: true };
  latencyVerdictDone = true;
  if (!shouldFallbackForLatency(gpuInferenceTimes)) return { ok: true };
  const sorted = [...gpuInferenceTimes.slice(1)].sort((a, b) => a - b);
  const median = Math.round(sorted[Math.floor(sorted.length / 2)]!);
  return fallback('gpu-slow', epoch, median);
}

async function processFrame({ bitmap, timestampMs, requestId }: HandWorkerFrame): Promise<void> {
  const epoch = initEpoch;
  if (!landmarker) {
    bitmap.close();
    // During a delegate re-init the missing landmarker is expected — the frame is dropped so the
    // client releases its one-in-flight slot, but the session survives. Outside a transition it is
    // the fatal invariant violation it always was.
    self.postMessage({
      type: 'ERROR',
      stage: 'detect',
      fatal: !transitioningDelegate,
      requestId,
      failure: transitioningDelegate ? { code: 'frame-dropped' } : { code: 'provider-not-ready' },
    } satisfies HandWorkerReply);
    return;
  }
  try {
    // The delegate running this inference, captured synchronously: the latency verdict below can
    // switch `delegate` to CPU before this frame's reply is posted, but the result stays
    // GPU-produced and the reply must say so.
    const producingDelegate = delegate;
    const inferenceStart = performance.now();
    let result: ReturnType<HandLandmarker['detectForVideo']>;
    try {
      result = landmarker.detectForVideo(bitmap, timestampMs + GRAPH_TIMESTAMP_OFFSET_MS);
    } finally {
      // A transferred frame is neutered on transfer and scarce, and nothing past inference reads
      // it: release it here instead of holding it open across the async verdict below, whose
      // delegate re-initialization can take seconds.
      bitmap.close();
    }
    const inferenceMs = performance.now() - inferenceStart;
    const hands = observations(result);
    // The reply waits for a delegate switch: the client keeps its one-in-flight slot, so no frame
    // is sent into the re-init, and a failed switch can still be reported against this request.
    const verdict = await judgeLatency(inferenceMs, epoch);
    if (disposed || epoch !== initEpoch || (!verdict.ok && verdict.aborted)) return;
    self.postMessage(
      verdict.ok
        ? ({ type: 'HAND', requestId, timestampMs, hands, delegate: producingDelegate } satisfies HandWorkerReply)
        : ({
            type: 'ERROR',
            stage: 'detect',
            fatal: true,
            requestId,
            failure: verdict.failure,
          } satisfies HandWorkerReply),
    );
  } catch {
    if (disposed || epoch !== initEpoch) return;
    if (delegate !== 'GPU') {
      self.postMessage({
        type: 'ERROR',
        stage: 'detect',
        fatal: true,
        requestId,
        failure: { code: 'inference-failed' },
      } satisfies HandWorkerReply);
      return;
    }
    const fallbackResult = await fallback('gpu-inference-failed', epoch);
    if (disposed || epoch !== initEpoch || (!fallbackResult.ok && fallbackResult.aborted)) return;
    self.postMessage({
      type: 'ERROR',
      stage: 'detect',
      fatal: !fallbackResult.ok,
      requestId,
      failure: fallbackResult.ok ? { code: 'frame-dropped' } : fallbackResult.failure,
    } satisfies HandWorkerReply);
  }
}

self.onmessage = async ({ data }: MessageEvent<HandWorkerRequest>) => {
  if (data.type === 'INIT') {
    disposed = false;
    const epoch = ++initEpoch;
    attemptedFallback = false;
    gpuInferenceTimes.length = 0;
    latencyVerdictDone = false;
    transitioningDelegate = false;
    wasmBaseUrl = data.wasmBaseUrl;
    modelUrl = data.modelUrl;
    try {
      try {
        await createTask(data.delegate, epoch);
        warmUp();
      } catch (error) {
        if (error instanceof WorkerAbortedError || disposed || epoch !== initEpoch) return;
        if (data.delegate !== 'GPU') throw error;
        const fallbackResult = await fallback('gpu-initialization-failed', epoch);
        if (!fallbackResult.ok) {
          if (fallbackResult.aborted) return;
          self.postMessage({
            type: 'ERROR',
            stage: 'init',
            fatal: true,
            failure: fallbackResult.failure,
          } satisfies HandWorkerReply);
          return;
        }
      }
      if (disposed || epoch !== initEpoch) return;
      self.postMessage({ type: 'READY', delegate } satisfies HandWorkerReply);
    } catch (error) {
      if (error instanceof WorkerAbortedError || disposed || epoch !== initEpoch) return;
      self.postMessage({
        type: 'ERROR',
        stage: 'init',
        fatal: true,
        failure: failureFor(error),
      } satisfies HandWorkerReply);
    }
    return;
  }

  if (data.type === 'DISPOSE') {
    disposed = true;
    initEpoch += 1;
    transitioningDelegate = false;
    closeLandmarker();
    return;
  }

  // The transferred frame is owned by processFrame, which closes it on every path: either before
  // the error reply when no landmarker exists, or immediately after inference returns or throws.
  await processFrame(data);
};
