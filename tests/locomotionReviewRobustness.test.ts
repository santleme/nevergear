import { describe, expect, it } from 'vitest';
import { Race, HEADROOM } from '../src/games/athletics/race';
import { ArmCadenceTracker } from '../src/kinematics/armCadence';
import { ActionPipeline } from '../src/kinematics/actionPipeline';
import { LocomotionAnalyzer } from '../src/kinematics/locomotion';
import { TorsoVerticalChannel } from '../src/kinematics/torsoVertical';
import { pose, poseWithHipBounce } from './fixtures/syntheticPose';

function withArmDepth(snapshot: ReturnType<typeof pose>, t: number, periodMs: number, amplitudeM = 0.14) {
  const world = snapshot.worldLandmarks.map((point) => ({ ...point }));
  const phase = (2 * Math.PI * t) / periodMs;
  const left = amplitudeM * Math.sin(phase);
  const right = -left;
  for (const [index, z] of [
    [13, left],
    [14, right],
    [15, left * 1.15],
    [16, right * 1.15],
  ] as const) {
    world[index] = { ...world[index]!, z, visibility: 0.95, presence: 0.95 };
  }
  return { ...snapshot, worldLandmarks: world };
}

function runningFrame(t: number, spm = 175) {
  const hz = spm / 60;
  return withArmDepth(poseWithHipBounce(t, 0.016 * Math.sin((2 * Math.PI * hz * t) / 1000)), t, 500);
}

function walkingFrame(t: number, spm = 110) {
  const stepHz = spm / 60;
  const strideHz = stepHz / 2;
  return withArmDepth(
    poseWithHipBounce(
      t,
      0.0015 * Math.sin((2 * Math.PI * stepHz * t) / 1000),
      undefined,
      0.018 * Math.sin((2 * Math.PI * strideHz * t) / 1000),
    ),
    t,
    500,
  );
}

function driveTransition() {
  const pipeline = new ActionPipeline();
  const readings = [];
  for (let t = 0; t <= 9000; t += 33) {
    readings.push(pipeline.update(t < 4000 ? runningFrame(t) : walkingFrame(t)).locomotion);
  }
  return readings;
}

function driveWarmup(effort: number, options?: { warmupEligible?: boolean; normalized01?: boolean }) {
  const race = new Race(100);
  race.setFraming(undefined, false);
  for (let step = 0; step < 60 * 8; step += 1) {
    const wallMs = step * (1000 / 60);
    race.setEffort(effort, wallMs, options);
    race.step(1 / 60, wallMs);
  }
  return race;
}

describe('review robustness: arm-depth cadence boundaries', () => {
  it('measures a synthetic 500 ms arm cycle as 240 spm', () => {
    const tracker = new ArmCadenceTracker();
    let measurement = tracker.update(withArmDepth(pose(0), 0, 500));
    for (let t = 33; t <= 3000; t += 33) measurement = tracker.update(withArmDepth(pose(t), t, 500));
    expect(measurement.confidence01).toBeGreaterThan(0.45);
    expect(measurement.periodMs).toBeGreaterThan(475);
    expect(measurement.periodMs).toBeLessThan(525);
    expect(measurement.cadenceSpm).toBeGreaterThan(220);
    expect(measurement.cadenceSpm).toBeLessThan(260);
    expect(measurement.cadenceSpm * measurement.periodMs).toBeGreaterThan(115_000);
    expect(measurement.cadenceSpm * measurement.periodMs).toBeLessThan(125_000);
  });

  it('fuses agreeing torso step rhythm and arm stride rhythm at the same cadence', () => {
    const channel = new TorsoVerticalChannel();
    const analyzer = new LocomotionAnalyzer();
    const cadence = 200;
    const torsoStepPeriodMs = 60_000 / cadence;
    const armStridePeriodMs = 120_000 / cadence;
    const frame = (t: number) =>
      withArmDepth(poseWithHipBounce(t, 0.016 * Math.sin((2 * Math.PI * t) / torsoStepPeriodMs)), t, armStridePeriodMs);
    let out = analyzer.update(channel.update(frame(0)), frame(0), 0);
    for (let t = 33; t <= 6000; t += 33) {
      const snapshot = frame(t);
      out = analyzer.update(channel.update(snapshot), snapshot, t);
    }
    expect(out.measurement.measurementSource).toBe('fused');
    expect(out.measurement.cadenceSpm).toBeGreaterThan(185);
    expect(out.measurement.cadenceSpm).toBeLessThan(215);
  });

  it('keeps a flat torso with only arm-depth oscillation out of locomotion', () => {
    const channel = new TorsoVerticalChannel();
    const analyzer = new LocomotionAnalyzer();
    const frame = (t: number) => withArmDepth(pose(t), t, 500);
    const outputs = [analyzer.update(channel.update(frame(0)), frame(0), 0)];
    for (let t = 33; t <= 4000; t += 33) {
      const snapshot = frame(t);
      outputs.push(analyzer.update(channel.update(snapshot), snapshot, t));
    }
    const out = outputs.at(-1)!;
    expect(outputs.every((reading) => reading.measurement.measurementSource === 'none')).toBe(true);
    expect(outputs.every((reading) => reading.reading.gait !== 'run')).toBe(true);
    expect(Math.max(...outputs.map((reading) => reading.reading.intensity01))).toBe(0);
    expect(out.reading.cadenceSpm).toBe(0);
  });

  it('rejects world-only arm oscillation when the image elbows are cropped', () => {
    const tracker = new ArmCadenceTracker();
    const cropped = (t: number) => {
      const base = withArmDepth(pose(t), t, 500);
      const landmarks = base.landmarks.map((point) => ({ ...point }));
      for (const index of [13, 14, 15, 16])
        landmarks[index] = { ...landmarks[index]!, y: 1.02, visibility: 0.95, presence: 0.95 };
      return { ...base, landmarks };
    };
    let measurement = tracker.update(cropped(0));
    for (let t = 33; t <= 3000; t += 33) measurement = tracker.update(cropped(t));
    expect(measurement.cadenceSpm).toBe(0);
    expect(measurement.confidence01).toBe(0);
  });

  it('lets walking pace take the runner out of run even when fast arm pumping continues', () => {
    const readings = driveTransition();
    const settled = readings.at(-1)!;
    expect(settled.gait).toBe('walk');
    expect(settled.cadenceSpm).toBeLessThan(140);
    expect(settled.intensity01).toBeLessThan(0.55);
  });

  it('keeps a cold walker at walking cadence even with fast anti-phase arms', () => {
    const pipeline = new ActionPipeline();
    let reading = pipeline.update(walkingFrame(0)).locomotion;
    for (let t = 33; t <= 6000; t += 33) reading = pipeline.update(walkingFrame(t)).locomotion;
    expect(reading.gait).toBe('walk');
    expect(reading.cadenceSpm).toBeLessThan(140);
    expect(reading.intensity01).toBeLessThan(0.55);
  });

  it('does not let contradictory faster arm rhythm overrule measured torso cadence', () => {
    const channel = new TorsoVerticalChannel();
    const analyzer = new LocomotionAnalyzer();
    const frame = (t: number) =>
      withArmDepth(poseWithHipBounce(t, 0.016 * Math.sin((2 * Math.PI * (175 / 60) * t) / 1000)), t, 500);
    let out = analyzer.update(channel.update(frame(0)), frame(0), 0);
    for (let t = 33; t <= 6000; t += 33) {
      const snapshot = frame(t);
      out = analyzer.update(channel.update(snapshot), snapshot, t);
    }
    expect(out.cadence.cadenceSpm).toBeGreaterThan(150);
    expect(out.measurement.cadenceSpm).toBeLessThanOrEqual(out.cadence.cadenceSpm * 1.3 + 1e-9);
    expect(out.measurement.measurementSource).not.toBe('arm');
  });

  it('stops cadence when the body stops even if anti-phase arm pumping continues', () => {
    const pipeline = new ActionPipeline();
    let active = 0;
    for (let t = 0; t <= 4000; t += 33) active = pipeline.update(runningFrame(t)).locomotion.intensity01;
    const readings = [];
    for (let t = 4033; t <= 6500; t += 33) readings.push(pipeline.update(withArmDepth(pose(t), t, 500)).locomotion);
    expect(Math.max(...readings.map((reading) => reading.intensity01))).toBeLessThanOrEqual(active * 1.05);
    expect(readings.at(-1)!.cadenceSpm).toBe(0);
    expect(readings.at(-1)!.intensity01).toBe(0);
  });

  it('does not raise the post-stop bridge above the last published body-supported pace', () => {
    const channel = new TorsoVerticalChannel();
    const analyzer = new LocomotionAnalyzer();
    const armStridePeriodMs = 120_000 / 210;
    const frame = (t: number) => {
      const torsoSpm = t < 3800 ? 160 : 200;
      const torso =
        t < 4000 ? poseWithHipBounce(t, 0.016 * Math.sin((2 * Math.PI * (torsoSpm / 60) * t) / 1000)) : pose(t);
      return withArmDepth(torso, t, armStridePeriodMs);
    };
    let supportedOutput = 0;
    const bridgePeak = [];
    for (let t = 0; t <= 6500; t += 33) {
      const snapshot = frame(t);
      const out = analyzer.update(channel.update(snapshot), snapshot, t);
      const ev = out.cadence.evidence;
      const currentBodyEvidence = ev.somatic || ev.periodic || ev.knee || ev.lateral;
      if (currentBodyEvidence && out.measurement.cadenceSpm > 0) supportedOutput = out.measurement.cadenceSpm;
      else if (t > 4000 && out.measurement.cadenceSpm > 0) bridgePeak.push(out.measurement.cadenceSpm);
    }
    expect(supportedOutput).toBeGreaterThan(150);
    expect(Math.max(...bridgePeak)).toBeLessThanOrEqual(supportedOutput + 2);
  });

  it('decays race effort through a torso blackout instead of holding it flat', () => {
    const pipeline = new ActionPipeline();
    const race = new Race(100);
    race.phase = 'racing';
    race.reference = 0.8;
    for (let t = 0; t <= 4000; t += 33) pipeline.update(runningFrame(t));
    const activeReading = pipeline.update(runningFrame(4033)).locomotion;
    race.setEffort(activeReading.intensity01, activeReading.measuredAtMs, { normalized01: true });
    race.step(1 / 60, 4033);
    const active = race.effort01;
    const hidden = (t: number) => pose(t, { hiddenLandmarks: [11, 12] });
    const blackedOut = [];
    for (let t = 4066; t <= 4533; t += 33) {
      const reading = pipeline.update(hidden(t)).locomotion;
      race.setEffort(reading.intensity01, reading.measuredAtMs, { normalized01: true });
      race.step(33 / 1000, t);
      blackedOut.push(race.effort01);
    }
    expect(active).toBeGreaterThan(0.55);
    expect(blackedOut[3]!).toBeLessThan(active * 0.95);
    expect(blackedOut.at(-1)!).toBeLessThan(active * 0.25);
  });
});

describe('review robustness: race calibration input semantics', () => {
  it('does not let locomotion samples marked as walking satisfy sprint warm-up', () => {
    const race = driveWarmup(0.43, { warmupEligible: false, normalized01: true });
    expect(race.retries).toBeGreaterThan(0);
    expect(race.phase).toBe('warmup');
    expect(race.energy01).toBe(0);
    expect(race.coaching).toBeDefined();
  });

  it('keeps walking as nonzero input once the race has started', () => {
    const race = new Race(100);
    race.phase = 'racing';
    race.reference = 0.8;
    race.setEffort(0.43, 1000, { warmupEligible: false, normalized01: true });
    race.step(1 / 60, 1000);
    expect(race.effort01).toBeCloseTo(0.43 / (0.8 * HEADROOM), 5);
  });

  it('does not fade effort between poses in a steady 10 Hz camera feed', () => {
    const race = new Race(100);
    race.phase = 'racing';
    race.reference = 0.8;
    const readings = [];
    for (let wallMs = 1000; wallMs <= 3000; wallMs += 1000 / 60) {
      const poseAtMs = Math.floor((wallMs - 53) / 100) * 100;
      race.setEffort(0.8, poseAtMs, { normalized01: true });
      race.step(1 / 60, wallMs);
      readings.push(race.effort01);
    }
    expect(Math.min(...readings.slice(30))).toBeGreaterThan(0.98 * (0.8 / (0.8 * HEADROOM)));
  });

  it('decays frozen race input continuously before the hard expiry', () => {
    const race = new Race(100);
    race.phase = 'racing';
    race.reference = 0.8;
    race.setEffort(0.8, 1000);
    race.step(1 / 60, 1000);
    const initial = race.effort01;
    race.step(1 / 60, 1150);
    const at150 = race.effort01;
    race.step(1 / 60, 1450);
    const at450 = race.effort01;
    race.step(1 / 60, 1601);
    expect(initial).toBeGreaterThan(0.6);
    expect(at150).toBeLessThan(initial * 0.95);
    expect(at450).toBeLessThan(initial * 0.4);
    expect(race.effort01).toBe(0);
  });

  it('also fades untimestamped effort when producer updates stop', () => {
    const race = new Race(100);
    race.phase = 'racing';
    race.reference = 0.8;
    race.setEffort(0.8);
    race.step(1 / 60, 1000);
    const initial = race.effort01;
    race.step(1 / 60, 1450);
    expect(race.effort01).toBeLessThan(initial * 0.4);
  });

  it('keeps top speed reachable after a strong normalized warm-up', () => {
    const race = driveWarmup(0.99, { warmupEligible: true, normalized01: true });
    expect(race.reference).toBeLessThanOrEqual(1 / HEADROOM + 1e-9);
    race.setEffort(1, 9000, { warmupEligible: true, normalized01: true });
    expect(race.effort01).toBe(1);
  });
});
