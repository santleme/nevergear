import type { Delegate, Hand, Point3 } from '../types';
import type { GpuFallbackReason, WorkerFailure } from './providerStatus';

export interface HandObservation {
  /** Landmark positions normalized to the input image dimensions. */
  landmarks: Point3[];
  /** Metric, hand-centered landmarks returned by MediaPipe. */
  worldLandmarks: Point3[];
  handedness?: Hand;
  /** Handedness classifier score; this is not a landmark visibility score. */
  handednessScore?: number;
}

export interface HandSnapshot {
  timestampMs: number;
  hands: HandObservation[];
}

export interface HandWorkerInit {
  type: 'INIT';
  wasmBaseUrl: string;
  modelUrl: string;
  delegate: Delegate;
}

export interface HandWorkerFrame {
  type: 'FRAME';
  requestId: number;
  timestampMs: number;
  /** Transferred to the worker, which closes it. */
  bitmap: ImageBitmap | VideoFrame;
}

export type HandWorkerRequest = HandWorkerInit | HandWorkerFrame | { type: 'DISPOSE' };

export type HandWorkerReply =
  | { type: 'READY'; delegate: Delegate }
  | {
      type: 'HAND';
      requestId: number;
      timestampMs: number;
      hands: HandObservation[];
      /**
       * Delegate that ran this frame's inference. On the fallback transition frame the result is
       * GPU-produced even though the HAND reply is posted after the FALLBACK notice, so ordering
       * alone cannot attribute it. Optional because the field is an additive protocol change.
       */
      delegate?: Delegate;
    }
  | { type: 'FALLBACK'; from: 'GPU'; to: 'CPU'; reason: GpuFallbackReason; medianMs?: number }
  | { type: 'ERROR'; stage: 'init'; fatal: true; failure: WorkerFailure }
  | { type: 'ERROR'; stage: 'detect'; fatal: boolean; requestId: number; failure: WorkerFailure };
