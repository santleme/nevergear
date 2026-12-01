import type { Delegate } from '../types';

export type PerceptionProvider = 'hand' | 'pose';

export type GpuFallbackReason = 'gpu-initialization-failed' | 'gpu-inference-failed' | 'gpu-slow';

export type WorkerFailure =
  | { code: 'model-load-failed'; httpStatus: number }
  | { code: 'fallback-failed'; httpStatus?: number }
  | { code: 'provider-initialization-failed' }
  | { code: 'provider-not-ready' }
  | { code: 'inference-failed' }
  | { code: 'frame-dropped' };

export type ProviderErrorReason =
  | WorkerFailure['code']
  | 'initialization-timeout'
  | 'worker-crashed'
  | 'capture-failed';

/** Language-neutral status data emitted by perception clients and translated by the UI. */
export type ProviderStatusDetail =
  | { code: 'loading'; provider: PerceptionProvider }
  | { code: 'ready'; provider: PerceptionProvider; delegate: Delegate }
  | { code: 'capturing'; provider: 'pose'; delegate: Delegate }
  | { code: 'fallback'; provider: PerceptionProvider; reason: GpuFallbackReason; medianMs?: number }
  | { code: 'frame-dropped'; provider: PerceptionProvider; reason: 'delegate-transition' }
  | { code: 'error'; provider: PerceptionProvider; reason: ProviderErrorReason; httpStatus?: number };
