import { parsePoseRecording } from '@nevergear/spatial-core';
import { describe, expect, it } from 'vitest';
import { AdaptiveCalibrator } from '../src/cv/adaptiveCalibrator';
import type { CalibrationProfile } from '../src/cv/protocol';
import { ActionPipeline } from '../src/kinematics/actionPipeline';

const recordings = import.meta.glob('./recordings/erro-CPU-*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

function recordingNamed(name: string): string | undefined {
  return Object.entries(recordings).find(([path]) => path.endsWith(`/${name}.json`))?.[1];
}

function replay(raw: string) {
  const recording = parsePoseRecording(raw);
  const pipeline = new ActionPipeline();
  const calibrator = new AdaptiveCalibrator();
  let profile: CalibrationProfile | undefined;
  return recording.frames.map(({ snapshot }) => {
    profile = calibrator.update(snapshot, pipeline.laneZone) ?? profile;
    return pipeline.update(snapshot, profile).locomotion;
  });
}

function longestZeroCadenceGapMs(readings: ReturnType<typeof replay>): number {
  // Anti-cheat admission must happen before arm cadence may count; continuity is judged after it.
  const firstRunAt = readings.find((reading) => reading.gait === 'run')?.measuredAtMs;
  if (firstRunAt === undefined) return Number.POSITIVE_INFINITY;
  let longest = 0;
  let zeroSince: number | undefined;
  for (const reading of readings) {
    if (reading.measuredAtMs < firstRunAt) continue;
    if (reading.cadenceSpm > 0) {
      if (zeroSince !== undefined) longest = Math.max(longest, reading.measuredAtMs - zeroSince);
      zeroSince = undefined;
    } else {
      zeroSince ??= reading.measuredAtMs;
    }
  }
  return longest;
}

describe.skipIf(Object.keys(recordings).length === 0)('recorded locomotion cadence fusion', () => {
  it('keeps hard running continuous instead of flickering cadence and intensity to zero', () => {
    const raw = recordingNamed('erro-CPU-1795816707547');
    expect(raw, 'the positive hard-running recording is missing').toBeDefined();
    const readings = replay(raw!);
    const meanIntensity = readings.reduce((sum, reading) => sum + reading.intensity01, 0) / readings.length;
    const cadenceCoverage = readings.filter((reading) => reading.cadenceSpm > 0).length / readings.length;
    const runCoverage = readings.filter((reading) => reading.gait === 'run').length / readings.length;

    expect(cadenceCoverage, 'cadence was present for too little of the hard-running clip').toBeGreaterThanOrEqual(0.5);
    expect(runCoverage, 'the run state was present for too little of the hard-running clip').toBeGreaterThanOrEqual(
      0.45,
    );
    expect(meanIntensity, 'hard running still reads as weak intermittent locomotion').toBeGreaterThanOrEqual(0.35);
    expect(
      longestZeroCadenceGapMs(readings),
      'cadence dropped back to zero for more than a second after run admission',
    ).toBeLessThanOrEqual(1000);
  });

  it('keeps the arm-only negative control out of locomotion', () => {
    const raw = recordingNamed('erro-CPU-1795803374564');
    expect(raw, 'the arm-only negative-control recording is missing').toBeDefined();
    const readings = replay(raw!);

    expect(
      readings.some((reading) => reading.gait === 'run'),
      'arm anti-phase alone proved running',
    ).toBe(false);
    expect(
      Math.max(...readings.map((reading) => reading.intensity01)),
      'arm anti-phase alone produced locomotion intensity',
    ).toBe(0);
  });
});
