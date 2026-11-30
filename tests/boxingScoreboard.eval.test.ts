/**
 * Per-session punch scoreboard over the scripted boxing recordings: punch windows that confirmed a
 * punch, and punches confirmed in windows that asked for none. Half rate feeds the detector every
 * other frame, in both phases; calibration still sees all of them, since the slowest sessions never
 * calibrate on half their frames. Skipped without recordings.
 */
import { parsePoseRecording } from '@nevergear/spatial-core';
import { describe, it } from 'vitest';
import { AdaptiveCalibrator } from '../src/cv/adaptiveCalibrator';
import { BOXING_RECORDING_SCRIPT, segmentAt } from '../src/cv/diagnostics/recordingScript';
import type { CalibrationProfile, PoseSnapshot } from '../src/cv/protocol';
import { ActionPipeline } from '../src/kinematics/actionPipeline';

const PUNCHES = ['jab', 'cross', 'hook', 'uppercut', 'bodyshot'];

function score(frames: readonly PoseSnapshot[], step: number, phase: number) {
  const pipeline = new ActionPipeline();
  const calibrator = new AdaptiveCalibrator();
  let profile: CalibrationProfile | undefined;
  const windows = new Set<number>();
  let ghosts = 0;
  frames.forEach((snapshot, index) => {
    profile = calibrator.update(snapshot, pipeline.dodgeZone) ?? profile;
    if (index % step !== phase) return;
    for (const event of pipeline.update(snapshot, profile).events) {
      if (event.type !== 'punch') continue;
      const at = segmentAt(snapshot.timestampMs - frames[0]!.timestampMs, BOXING_RECORDING_SCRIPT);
      if (!at) continue;
      if (PUNCHES.includes(at.segment.kind)) windows.add(at.index);
      else ghosts += 1;
    }
  });
  return { windows: windows.size, ghosts };
}

const recordings = Object.entries(
  import.meta.glob<string>('./recordings/boxe-*.json', { query: '?raw', import: 'default', eager: true }),
);

describe.skipIf(recordings.length === 0)('boxing punch scoreboard', () => {
  it('prints windows with a punch / ghost punches per session', () => {
    const asked = BOXING_RECORDING_SCRIPT.filter((segment) => PUNCHES.includes(segment.kind)).length;
    const sessions = recordings.map(([path, raw]) => ({
      path,
      frames: parsePoseRecording(JSON.parse(raw)).frames.map((frame) => frame.snapshot),
    }));
    for (const [name, step, phase] of [
      ['full rate', 1, 0],
      ['half rate, even', 2, 0],
      ['half rate, odd', 2, 1],
    ] as const) {
      let windows = 0;
      let ghosts = 0;
      const rows = sessions.map(({ path, frames }) => {
        const result = score(frames, step, phase);
        windows += result.windows;
        ghosts += result.ghosts;
        return `  ${path}: ${result.windows}/${result.ghosts}`;
      });
      process.stdout.write(
        `${name}: windows ${windows}/${asked * sessions.length}, ghosts ${ghosts}\n${rows.join('\n')}\n`,
      );
    }
  }, 120_000);
});
