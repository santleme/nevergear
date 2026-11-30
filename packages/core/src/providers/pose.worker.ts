/// <reference lib="webworker" />
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { shouldFallbackForLatency } from './delegateProbe';
import type { Delegate, Point3, WorkerReply, WorkerRequest } from './poseProtocol';

let landmarker: PoseLandmarker | undefined;
let wasmBaseUrl = '';
let modelUrl = '';
let cpuModelUrl = '';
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

class WorkerAbortedError extends Error {}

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
  const activeModelUrl = nextDelegate === 'CPU' && cpuModelUrl ? cpuModelUrl : modelUrl;
  const response = await fetch(activeModelUrl);
  ensureActive(epoch);
  if (!response.ok) throw new Error(`Pose model request failed (${response.status})`);
  const modelBytes = new Uint8Array(await response.arrayBuffer());
  ensureActive(epoch);
  const created = await PoseLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetBuffer: modelBytes, delegate: nextDelegate },
    runningMode: 'VIDEO',
    numPoses: 1,
    outputSegmentationMasks: false,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.38,
    minTrackingConfidence: 0.38,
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

/** Pays the first-inference setup cost (shader compilation, buffers) before the first real frame. */
function warmUp(): void {
  if (disposed || typeof OffscreenCanvas === 'undefined') return;
  try {
    const canvas = new OffscreenCanvas(WARMUP_SIZE, WARMUP_SIZE);
    canvas.getContext('2d')?.fillRect(0, 0, WARMUP_SIZE, WARMUP_SIZE);
    landmarker?.detectForVideo(canvas, WARMUP_TIMESTAMP_MS);
  } catch {
    // Best effort: a real GPU failure surfaces on the first real frame, which owns fallback.
  }
}

async function fallback(
  reason: string,
  epoch: number,
): Promise<{ ok: true } | { ok: false; message: string; aborted?: boolean }> {
  if (disposed || epoch !== initEpoch) return { ok: false, message: reason, aborted: true };
  if (delegate !== 'GPU' || attemptedFallback) return { ok: false, message: reason };
  attemptedFallback = true;
  transitioningDelegate = true;
  closeLandmarker();
  try {
    await createTask('CPU', epoch);
    warmUp();
    ensureActive(epoch);
    self.postMessage({ type: 'FALLBACK', from: 'GPU', to: 'CPU', reason } satisfies WorkerReply);
    return { ok: true };
  } catch (error) {
    closeLandmarker();
    if (error instanceof WorkerAbortedError || disposed || epoch !== initEpoch) {
      return { ok: false, message: reason, aborted: true };
    }
    const cpuReason = error instanceof Error ? error.message : String(error);
    return { ok: false, message: `GPU falhou (${reason}); fallback CPU também falhou (${cpuReason}).` };
  } finally {
    transitioningDelegate = false;
  }
}

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  if (data.type === 'INIT') {
    disposed = false;
    const epoch = ++initEpoch;
    attemptedFallback = false;
    gpuInferenceTimes.length = 0;
    latencyVerdictDone = false;
    transitioningDelegate = false;
    wasmBaseUrl = data.wasmBaseUrl;
    modelUrl = data.modelUrl;
    cpuModelUrl = data.cpuModelUrl ?? data.modelUrl;
    try {
      try {
        await createTask(data.delegate, epoch);
        warmUp();
      } catch (error) {
        if (error instanceof WorkerAbortedError || disposed || epoch !== initEpoch) return;
        if (data.delegate !== 'GPU') throw error;
        const reason = error instanceof Error ? error.message : String(error);
        const fallbackResult = await fallback(reason, epoch);
        if (!fallbackResult.ok) {
          if (fallbackResult.aborted) return;
          throw new Error(fallbackResult.message);
        }
      }
      if (disposed || epoch !== initEpoch) return;
      self.postMessage({ type: 'READY', delegate } satisfies WorkerReply);
    } catch (error) {
      if (error instanceof WorkerAbortedError || disposed || epoch !== initEpoch) return;
      self.postMessage({
        type: 'ERROR',
        stage: 'init',
        fatal: true,
        message: error instanceof Error ? error.message : String(error),
      } satisfies WorkerReply);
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

  const { bitmap, timestampMs, requestId, captureEpoch } = data;
  const epoch = initEpoch;
  if (!landmarker) {
    bitmap.close();
    // During a delegate re-init the missing landmarker is expected — the frame is dropped so the
    // client releases its one-in-flight slot, but the session survives. Outside a transition it is
    // the fatal invariant violation it always was.
    self.postMessage(
      transitioningDelegate
        ? ({
            type: 'ERROR',
            stage: 'detect',
            fatal: false,
            requestId,
            captureEpoch,
            message: 'Reinicializando em CPU; frame descartado.',
          } satisfies WorkerReply)
        : ({
            type: 'ERROR',
            stage: 'detect',
            fatal: true,
            requestId,
            captureEpoch,
            message: 'PoseLandmarker is not initialized',
          } satisfies WorkerReply),
    );
    return;
  }
  try {
    const inferenceStart = performance.now();
    const result = landmarker.detectForVideo(bitmap, timestampMs + GRAPH_TIMESTAMP_OFFSET_MS);
    const inferenceMs = performance.now() - inferenceStart;
    // Latency verdict on real frames: the GPU delegate over software GL costs ~96-243 ms/frame
    // without ever throwing, so only timing evidence can catch it. Decided once, early — and
    // BEFORE the POSE reply: one terminal reply per frame. The client releases its in-flight
    // slot on POSE, so a fatal ERROR posted after it is dropped as stale and the failure is
    // swallowed (it would only surface, misattributed, on the next frame).
    let fallbackOutcome: { ok: true } | { ok: false; message: string; aborted?: boolean } | undefined;
    if (delegate === 'GPU' && !latencyVerdictDone) {
      gpuInferenceTimes.push(inferenceMs);
      if (gpuInferenceTimes.length >= LATENCY_PROBE_FRAMES) {
        latencyVerdictDone = true;
        if (shouldFallbackForLatency(gpuInferenceTimes)) {
          const sorted = [...gpuInferenceTimes.slice(1)].sort((a, b) => a - b);
          const median = Math.round(sorted[Math.floor(sorted.length / 2)]!);
          fallbackOutcome = await fallback(`GPU lento (mediana ${median} ms/frame — provável GL de software)`, epoch);
        }
      }
    }
    if (disposed || epoch !== initEpoch || (fallbackOutcome && !fallbackOutcome.ok && fallbackOutcome.aborted)) return;
    if (fallbackOutcome && !fallbackOutcome.ok) {
      self.postMessage({
        type: 'ERROR',
        stage: 'detect',
        fatal: true,
        requestId,
        captureEpoch,
        message: fallbackOutcome.message,
      } satisfies WorkerReply);
    } else {
      self.postMessage({
        type: 'POSE',
        requestId,
        captureEpoch,
        timestampMs,
        landmarks: simplify(result.landmarks[0]),
        worldLandmarks: simplify(result.worldLandmarks[0]),
        frameWidth: bitmap.width,
        frameHeight: bitmap.height,
      } satisfies WorkerReply);
    }
  } catch (error) {
    if (disposed || epoch !== initEpoch) return;
    const message = error instanceof Error ? error.message : String(error);
    const fallbackResult = await fallback(message, epoch);
    if (disposed || epoch !== initEpoch || (!fallbackResult.ok && fallbackResult.aborted)) return;
    if (fallbackResult.ok) {
      self.postMessage({
        type: 'ERROR',
        stage: 'detect',
        fatal: false,
        requestId,
        captureEpoch,
        message: 'GPU falhou; próxima captura será processada em CPU.',
      } satisfies WorkerReply);
    } else {
      self.postMessage({
        type: 'ERROR',
        stage: 'detect',
        fatal: true,
        requestId,
        captureEpoch,
        message: fallbackResult.message,
      } satisfies WorkerReply);
    }
  } finally {
    bitmap.close();
  }
};
