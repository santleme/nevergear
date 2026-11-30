import { parsePoseRecording } from '@nevergear/spatial-core';
import { describe, expect, it, vi } from 'vitest';
import { PhotoTrail } from '../src/cv/diagnostics/photoTrail';
import type { Photo } from '../src/cv/diagnostics/photoTrail';
import { PoseRecorder, serializeRecording } from '../src/cv/diagnostics/poseRecorder';
import { POSE_MODEL_SHA8 } from '../src/lib/mediapipe';
import { pose } from './fixtures/syntheticPose';

describe('photo trail of a mistake clip', () => {
  it('keeps only the last twenty seconds', () => {
    const trail = new PhotoTrail();
    for (let time = 0; time <= 50_000; time += 1000) trail.keep({ timestampMs: time, jpeg: 'x' });
    expect(trail.all[0]!.timestampMs).toBe(30_000);
  });

  it('trims photos by the source pose time when callback delays change', () => {
    const trail = new PhotoTrail();
    trail.keep({ timestampMs: 10_000, poseTimestampMs: 0, jpeg: 'old' });
    trail.keep({ timestampMs: 30_000, poseTimestampMs: 21_000, jpeg: 'current' });

    expect(trail.all.map(({ jpeg }) => jpeg)).toEqual(['current']);
  });

  it('returns a stable photo snapshot for an asynchronous save', () => {
    const trail = new PhotoTrail();
    trail.keep({ timestampMs: 1000, poseTimestampMs: 950, jpeg: 'first' });
    const atSaveStart = trail.all;

    trail.keep({ timestampMs: 1200, poseTimestampMs: 1150, jpeg: 'later' });

    expect(atSaveStart).toEqual([{ timestampMs: 1000, poseTimestampMs: 950, jpeg: 'first' }]);
  });

  it('timestamps the sampled video image separately from its source pose', () => {
    const trail = new PhotoTrail();
    const drawImage = vi.fn();
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage })),
      toDataURL: vi.fn(() => 'data:image/jpeg;base64,xx'),
    } as unknown as HTMLCanvasElement;
    vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });

    try {
      const video = { videoWidth: 640, videoHeight: 480 } as HTMLVideoElement;
      trail.add(1100, video, 1000);

      expect(trail.all).toEqual([
        {
          timestampMs: 1100,
          poseTimestampMs: 1000,
          jpeg: 'data:image/jpeg;base64,xx',
        },
      ]);
      expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 240, 180);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('travels inside the recording without breaking how it is read back', () => {
    const photos = [{ timestampMs: 0, jpeg: 'data:image/jpeg;base64,xx' }];
    const frames = [0, 33].map((timestampMs) => ({
      snapshot: pose(timestampMs),
      receivedAtMs: timestampMs + 50,
      avatarPose: null,
    }));
    const text = new PoseRecorder(frames, { captureMode: 'rolling' }).serialize('CPU', 'a'.repeat(64), photos);
    expect(JSON.parse(text).photos).toEqual(photos);
    expect(parsePoseRecording(text).frameCount).toBe(2);
  });

  it('keeps callback latency while an unknown-mode recording omits diagnostics and photos', async () => {
    const photos: Photo[] = [{ timestampMs: 1100, poseTimestampMs: 1000, jpeg: 'initial' }];
    const recorder = new PoseRecorder(
      [
        {
          snapshot: pose(1000),
          receivedAtMs: 1070,
          avatarPose: null,
        },
      ],
      { captureMode: 'unknown' },
    );
    let finishChecksums!: (text: string) => void;
    const checksums = new Promise<string>((resolve) => {
      finishChecksums = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ text: () => checksums })),
    );

    try {
      const save = serializeRecording(recorder, 'CPU', photos);
      photos.push({ timestampMs: 1300, poseTimestampMs: 1200, jpeg: 'later' });
      finishChecksums(`${'a'.repeat(64)}  pose_landmarker_lite.${POSE_MODEL_SHA8}.task`);
      const recording = JSON.parse(await save);

      expect(recording.delaysMs).toEqual([70]);
      expect(recording.diagnostics).toBeUndefined();
      expect(recording.photos).toEqual([{ timestampMs: 1100, poseTimestampMs: 1000, jpeg: 'initial' }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
