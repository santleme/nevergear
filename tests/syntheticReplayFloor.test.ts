import { describe, expect, it } from 'vitest';
import type { CalibrationProfile, PoseSnapshot, SportActionEvent } from '../src/cv/protocol';
import { ActionPipeline } from '../src/kinematics/actionPipeline';
import { AdaptiveCalibrator } from '../src/kinematics/adaptiveCalibrator';
import { EXIT_DODGE_SW, EXIT_LANE_SW } from '../src/kinematics/postureSignals';
import { pose, poseWithHipBounce } from './fixtures/syntheticPose';

type Random = () => number;

function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

function addMeasurementNoise(snapshot: PoseSnapshot, random: Random): PoseSnapshot {
  const jitter = (value: number) => value + (random() - 0.5) * 0.006;
  return {
    ...snapshot,
    landmarks: snapshot.landmarks.map((point) => ({ ...point, x: jitter(point.x), y: jitter(point.y) })),
    worldLandmarks: snapshot.worldLandmarks.map((point) => ({
      ...point,
      x: jitter(point.x),
      y: jitter(point.y),
      z: jitter(point.z),
    })),
  };
}

/** Creates deterministic, jittered camera samples and occasional dropped frames. */
function sampleReplay(
  durationMs: number,
  nominalHz: number,
  seed: number,
  frameAt: (timestampMs: number) => PoseSnapshot,
  dropRate = 0.04,
): PoseSnapshot[] {
  const random = seededRandom(seed);
  const frames: PoseSnapshot[] = [];
  const nominalIntervalMs = 1000 / nominalHz;
  let timestampMs = 0;
  while (timestampMs <= durationMs) {
    if (random() >= dropRate) frames.push(addMeasurementNoise(frameAt(timestampMs), random));
    timestampMs += nominalIntervalMs + (random() - 0.5) * 8;
  }
  return frames;
}

function replay(frames: readonly PoseSnapshot[], sport: 'athletics' | 'boxing') {
  const pipeline = new ActionPipeline();
  const calibrator = new AdaptiveCalibrator();
  let profile: CalibrationProfile | undefined;
  const events: SportActionEvent[] = [];
  const locomotion = [];
  for (const snapshot of frames) {
    const lateralZone = sport === 'boxing' ? pipeline.dodgeZone : pipeline.laneZone;
    const centerBandSw = sport === 'boxing' ? EXIT_DODGE_SW : EXIT_LANE_SW;
    profile = calibrator.update(snapshot, lateralZone, centerBandSw) ?? profile;
    const output = pipeline.update(snapshot, profile);
    events.push(...output.events);
    locomotion.push(output.locomotion);
  }
  return { events, locomotion };
}

function rightPunchPose(timestampMs: number, extension: number): PoseSnapshot {
  const snapshot = pose(timestampMs);
  const worldLandmarks = [...snapshot.worldLandmarks];
  const shoulder = worldLandmarks[12]!;
  const place = (index: number, y0: number, z0: number, y1: number, z1: number) => {
    worldLandmarks[index] = {
      x: shoulder.x,
      y: shoulder.y + y0 + (y1 - y0) * extension,
      z: z0 + (z1 - z0) * extension,
      visibility: 0.95,
      presence: 0.95,
    };
  };
  place(14, 0.28, -0.05, 0.02, -0.3);
  place(16, 0, -0.18, 0.02, -0.58);
  return { ...snapshot, worldLandmarks };
}

function punchExtension(timestampMs: number, starts: readonly number[]): number {
  for (const start of starts) {
    const elapsedMs = timestampMs - start;
    if (elapsedMs < 0 || elapsedMs >= 600) continue;
    if (elapsedMs < 180) return elapsedMs / 180;
    if (elapsedMs < 350) return 1;
    return 1 - (elapsedMs - 350) / 250;
  }
  return 0;
}

describe('synthetic replay floor', () => {
  it('confirms repeated punches through sampling jitter and occasional dropped frames', () => {
    const starts = [1800, 3500, 5200];
    const frames = sampleReplay(6800, 30, 0x6e657665, (time) => rightPunchPose(time, punchExtension(time, starts)));
    const punches = replay(frames, 'boxing').events.filter((event) => event.type === 'punch');
    const detectedStrikes = new Set(
      punches.map((event) =>
        starts.findIndex((start) => event.peakTimestampMs >= start && event.peakTimestampMs < start + 600),
      ),
    );

    expect(frames.length).toBeGreaterThan(150);
    expect(detectedStrikes.size).toBeGreaterThanOrEqual(2);
    expect(detectedStrikes.has(-1)).toBe(false);
    expect(punches.every((event) => event.hand === 'right' && event.punchKind === 'straight')).toBe(true);
  });

  it('keeps the punch channel quiet during slow torso drift and small arm motion at half rate', () => {
    const frames = sampleReplay(
      6000,
      15,
      0x7265706c,
      (time) => {
        const seconds = time / 1000;
        return pose(time, {
          shiftUserRightSw: 0.22 * Math.sin((2 * Math.PI * seconds) / 5),
          wristLateral: 0.06 * Math.sin(2 * Math.PI * 1.1 * seconds),
          wristVertical: 0.025 * Math.sin(2 * Math.PI * 0.8 * seconds),
        });
      },
      0.03,
    );
    const punches = replay(frames, 'boxing').events.filter((event) => event.type === 'punch');

    expect(frames.length).toBeGreaterThan(75);
    expect(punches).toEqual([]);
  });

  it('keeps a jogging signal above the run floor through timing jitter and dropped frames', () => {
    const frames = sampleReplay(6000, 30, 0x67616974, (time) =>
      poseWithHipBounce(time, 0.016 * Math.sin((2 * Math.PI * 2.5 * time) / 1000)),
    );
    const readings = replay(frames, 'athletics').locomotion;
    const firstRunAt = readings.find((reading) => reading.gait === 'run')?.measuredAtMs;
    const runShare = readings.filter((reading) => reading.gait === 'run').length / readings.length;
    let longestZeroCadenceGapMs = 0;
    let zeroSince: number | undefined;
    for (const reading of readings) {
      if (firstRunAt === undefined || reading.measuredAtMs < firstRunAt) continue;
      if (reading.cadenceSpm > 0) {
        if (zeroSince !== undefined)
          longestZeroCadenceGapMs = Math.max(longestZeroCadenceGapMs, reading.measuredAtMs - zeroSince);
        zeroSince = undefined;
      } else {
        zeroSince ??= reading.measuredAtMs;
      }
    }
    const lastReading = readings.at(-1);
    if (zeroSince !== undefined && lastReading) {
      longestZeroCadenceGapMs = Math.max(longestZeroCadenceGapMs, lastReading.measuredAtMs - zeroSince);
    }

    expect(runShare).toBeGreaterThan(0.45);
    expect(longestZeroCadenceGapMs).toBeLessThanOrEqual(1000);
  });

  it('does not mistake small arm-only movement for locomotion', () => {
    const frames = sampleReplay(5000, 15, 0x61726d73, (time) => {
      const seconds = time / 1000;
      return pose(time, {
        wristLateral: 0.08 * Math.sin(2 * Math.PI * 1.2 * seconds),
        wristVertical: 0.03 * Math.sin(2 * Math.PI * 1.7 * seconds),
      });
    });
    const readings = replay(frames, 'athletics').locomotion;

    expect(readings.some((reading) => reading.gait === 'run')).toBe(false);
    expect(Math.max(...readings.map((reading) => reading.intensity01))).toBe(0);
  });
});
