import { createPoseRecording, serializePoseRecording } from '@nevergear/spatial-core';
import type { Delegate } from '../protocol';
import { MEDIAPIPE_WASM_VERSION, POSE_FULL_MODEL_SHA8, POSE_MODEL_SHA8 } from '../../lib/mediapipe';
import { segmentAt, type Segment } from './recordingScript';
import {
  copyRecordedPoseFrame,
  RECORDING_DIAGNOSTICS_VERSION,
  type RecordedPoseFrame,
  type RecordingCaptureMode,
  type RecordingScriptIdentity,
} from './recordingDiagnostics';
import type { Photo } from './photoTrail';

const CLIP_MS = 20_000;

interface PoseRecorderOptions {
  captureMode: RecordingCaptureMode | 'unknown';
  script?: readonly Segment[];
  scriptIdentity?: RecordingScriptIdentity;
  buildRevision?: string | null;
}

/** Always remembers the last seconds, so a mistake can be saved after it happens. */
export function rememberFrame(recent: RecordedPoseFrame[], frame: RecordedPoseFrame): RecordedPoseFrame[] {
  const owned = copyRecordedPoseFrame(frame);
  recent.push(owned);
  while (owned.snapshot.timestampMs - recent[0]!.snapshot.timestampMs > CLIP_MS) recent.shift();
  return recent;
}

/** Stores each raw pose with the matching visual sample. It never stores the camera image. */
export class PoseRecorder {
  private readonly frames: RecordedPoseFrame[];
  private readonly captureMode: PoseRecorderOptions['captureMode'];
  private readonly script?: readonly Segment[];
  private readonly scriptIdentity?: RecordingScriptIdentity;
  private readonly buildRevision: string | null;

  constructor(frames: readonly RecordedPoseFrame[], options: PoseRecorderOptions) {
    if (options.captureMode === 'guided' && (!options.script?.length || !options.scriptIdentity)) {
      throw new TypeError('Guided recordings require their script and identity.');
    }
    if (
      options.scriptIdentity &&
      (!options.scriptIdentity.id ||
        !Number.isInteger(options.scriptIdentity.version) ||
        options.scriptIdentity.version < 1)
    ) {
      throw new TypeError('A script identity requires an id and positive integer version.');
    }
    this.frames = frames.map(copyRecordedPoseFrame);
    this.captureMode = options.captureMode;
    this.script = options.script;
    this.scriptIdentity = options.scriptIdentity;
    this.buildRevision =
      options.buildRevision !== undefined ? options.buildRevision : (import.meta.env.VITE_BUILD_REVISION ?? null);
  }

  /** Stores the frame and returns what the player should be doing now; undefined ends the script. */
  push(frame: RecordedPoseFrame): ReturnType<typeof segmentAt> {
    if (this.captureMode !== 'guided' || !this.script) return undefined;
    const first = this.frames[0]?.snapshot.timestampMs ?? frame.snapshot.timestampMs;
    const current = segmentAt(frame.snapshot.timestampMs - first, this.script);
    if (current) this.frames.push(copyRecordedPoseFrame(frame));
    return current;
  }

  get frameCount(): number {
    return this.frames.length;
  }

  serialize(delegate: Delegate, modelSha256: string, photos: readonly Photo[] = []): string {
    const text = serializePoseRecording(
      createPoseRecording(
        this.frames.map(({ snapshot }) => snapshot),
        {
          kind: 'mediapipe',
          tasksVisionVersion: MEDIAPIPE_WASM_VERSION,
          modelSha256,
          delegate,
          runningMode: 'VIDEO',
          runtime: { userAgent: navigator.userAgent, platform: navigator.platform },
        },
      ),
    );
    const delaysMs = this.frames.map(({ snapshot, receivedAtMs }) =>
      receivedAtMs === null ? null : Math.round(receivedAtMs - snapshot.timestampMs),
    );
    const hasArrivalTimes = this.frames.every(({ receivedAtMs }) => receivedAtMs !== null);
    const diagnostics =
      this.captureMode === 'unknown'
        ? undefined
        : {
            schemaVersion: RECORDING_DIAGNOSTICS_VERSION,
            captureMode: this.captureMode,
            ...(this.scriptIdentity ? { script: this.scriptIdentity } : {}),
            buildRevision: this.buildRevision,
            ...(hasArrivalTimes
              ? {
                  avatarSamples: this.frames.map(({ snapshot, receivedAtMs, avatarPose }, sequence) => ({
                    sequence,
                    captureAtMs: snapshot.timestampMs,
                    receivedAtMs,
                    avatarPose,
                  })),
                }
              : {}),
          };
    return JSON.stringify({
      ...JSON.parse(text),
      delaysMs,
      ...(diagnostics ? { diagnostics } : {}),
      ...(photos.length ? { photos } : {}),
    });
  }
}

/** GPU runs the full model and CPU the lite one; the recording must say which it measured. */
export async function serializeRecording(
  recorder: PoseRecorder,
  delegate: Delegate,
  photos: readonly Photo[] = [],
): Promise<string> {
  const photoSnapshot = photos.map((photo) => ({ ...photo }));
  const modelName =
    delegate === 'GPU'
      ? `pose_landmarker_full.${POSE_FULL_MODEL_SHA8}.task`
      : `pose_landmarker_lite.${POSE_MODEL_SHA8}.task`;
  const sums = await (await fetch(`${import.meta.env.BASE_URL}mediapipe/models/SHA256SUMS`)).text();
  const sha = sums
    .split(/\r?\n/)
    .find((line) => line.trim().endsWith(modelName))
    ?.trim()
    .split(/\s+/)[0];
  if (!sha) throw new Error(`Model ${modelName} is missing from SHA256SUMS.`);
  return recorder.serialize(delegate, sha, photoSnapshot);
}

export async function downloadRecording(
  recorder: PoseRecorder,
  delegate: Delegate,
  prefix = 'running',
  photos: readonly Photo[] = [],
): Promise<void> {
  const text = await serializeRecording(recorder, delegate, photos);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  link.download = `${prefix}-${delegate}-${Date.now()}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}
