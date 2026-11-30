import { describe, expect, it } from 'vitest';
import type { PoseSnapshot } from '../src/cv/protocol';
import { ActionPipeline } from '../src/kinematics/actionPipeline';
import { IntensityMeter, type Body } from '../src/kinematics/intensity';
import { TorsoVerticalChannel } from '../src/kinematics/torsoVertical';
import { FRAMED_S, Race, WARMUP_S } from '../src/games/athletics/race';
import { calibration, pose, poseWithHipBounce } from './fixtures/syntheticPose';

const WIDTH = 0.14;

/** Pose with customizable shoulder bounce, anti-phase shoulder roll, head ratio, hips, elbows, wrists, and knees. */
function runnerPose(
  timeMs: number,
  opts: {
    bounce?: number;
    shoulderRoll?: number;
    headRatio?: number;
    hipsMoveWithTorso?: boolean;
    hipsHidden?: boolean;
    sway?: number;
    armPump?: number;
    wristsHidden?: boolean;
    kneeLift?: number;
    kneesHidden?: boolean;
    shoulderScale?: number;
    confidence?: number;
  } = {},
): PoseSnapshot {
  const {
    bounce = 0,
    shoulderRoll = 0,
    headRatio = 1,
    hipsMoveWithTorso = true,
    hipsHidden = false,
    sway = 0,
    armPump = 0,
    wristsHidden = false,
    kneeLift = 0,
    kneesHidden = false,
    shoulderScale = 1,
    confidence = 0.95,
  } = opts;
  const base = pose(timeMs, { confidence });
  const halfW = (WIDTH / 2) * shoulderScale;
  const dx = sway * WIDTH;
  const landmarks = base.landmarks.map((point, index) => {
    let { x, y, visibility, presence } = point;
    if (index === 0) {
      x += dx;
      y += bounce * headRatio;
    } else if (index === 11) {
      x = 0.5 - halfW + dx;
      y += bounce + shoulderRoll;
    } else if (index === 12) {
      x = 0.5 + halfW + dx;
      y += bounce - shoulderRoll;
    } else if (index === 13) {
      x += dx;
      y += bounce + armPump * 0.65;
    } else if (index === 14) {
      x += dx;
      y += bounce - armPump * 0.65;
    } else if (index === 15) {
      x += dx;
      y = wristsHidden ? 1.15 : y + bounce + armPump;
      if (wristsHidden) {
        visibility = 0.1;
        presence = 0.1;
      }
    } else if (index === 16) {
      x += dx;
      y = wristsHidden ? 1.15 : y + bounce - armPump;
      if (wristsHidden) {
        visibility = 0.1;
        presence = 0.1;
      }
    } else if (index === 23 || index === 24) {
      x += dx;
      y += hipsMoveWithTorso ? bounce : 0;
      if (hipsHidden) {
        visibility = 0.1;
        presence = 0.1;
      }
    } else if (index === 25) {
      x += dx;
      y = point.y + (hipsMoveWithTorso ? bounce : 0) - Math.max(0, kneeLift);
      if (hipsHidden || kneesHidden) {
        visibility = 0.1;
        presence = 0.1;
      }
    } else if (index === 26) {
      x += dx;
      y = point.y + (hipsMoveWithTorso ? bounce : 0) - Math.max(0, -kneeLift);
      if (hipsHidden || kneesHidden) {
        visibility = 0.1;
        presence = 0.1;
      }
    }
    return { ...point, x, y, visibility, presence };
  });
  return { ...base, landmarks };
}

describe('athletics tracking robustness against real-world intermittent dropouts', () => {
  it('never slams effort to zero after a single dropped or blurred frame mid-sprint', () => {
    const meter = new IntensityMeter();
    const runFrame = (t: number): Body => {
      const bounce = 0.018 * Math.sin((2 * Math.PI * 2.8 * t) / 1000);
      const arm = 0.08 * Math.sin((2 * Math.PI * 1.4 * t) / 1000);
      return {
        head: 0.3 + bounce,
        shoulders: 0.5 + bounce,
        width: WIDTH,
        x: 0,
        leftWrist: 0.78 + arm,
        rightWrist: 0.78 - arm,
      };
    };
    let before = 0;
    for (let t = 0; t <= 2000; t += 33) before = meter.update(t, runFrame(t), true);
    expect(before).toBeGreaterThan(0.5);

    // One dropped frame followed immediately by running frames returning.
    const drop = meter.update(2033, undefined, true);
    const seed = meter.update(2066, runFrame(2066), true);
    const resumed = meter.update(2099, runFrame(2099), true);
    const settled = meter.update(2132, runFrame(2132), true);

    expect(drop).toBeLessThan(before);
    expect(drop).toBeGreaterThan(before * 0.85);
    expect(seed).toBeGreaterThan(before * 0.75);
    // Previously `resumed` hard-slammed straight to 0.00 before slowly ramping back up.
    expect(resumed).toBeGreaterThan(before * 0.75);
    expect(settled).toBeGreaterThan(before * 0.8);
  });

  it('keeps sprint effort steady through repeated 1-frame low-confidence blur dips in ActionPipeline', () => {
    const pipeline = new ActionPipeline();
    const profile = calibration();
    const efforts: number[] = [];
    for (let t = 0; t <= 6000; t += 33) {
      const blurred = t > 2500 && t % 660 < 33;
      const frame = runnerPose(t, {
        bounce: 0.018 * Math.sin((2 * Math.PI * 2.8 * t) / 1000),
        armPump: 0.07 * Math.sin((2 * Math.PI * 1.4 * t) / 1000),
        sway: 0.06 * Math.sin((2 * Math.PI * 1.4 * t) / 1000),
        confidence: blurred ? 0.2 : 0.95,
      });
      const res = pipeline.update(frame, profile);
      if (t >= 2500) efforts.push(res.rawEffort);
    }
    expect(Math.min(...efforts)).toBeGreaterThan(0.3);
  });

  it('tracks vigorous arm-pumping runners whose anti-phase shoulder roll drops left/right correlation below 0.65', () => {
    const pipeline = new ActionPipeline();
    const profile = calibration();
    const efforts: number[] = [];
    for (let t = 0; t <= 5000; t += 33) {
      const bounce = 0.018 * Math.sin((2 * Math.PI * 2.8 * t) / 1000);
      // Heavy anti-phase shoulder roll at stride frequency (85% of vertical bounce -> corr(L, R) ~ 0.16).
      const shoulderRoll = 0.015 * Math.sin((2 * Math.PI * 1.4 * t) / 1000);
      const armPump = 0.09 * Math.sin((2 * Math.PI * 1.4 * t) / 1000);
      const res = pipeline.update(
        runnerPose(t, { bounce, shoulderRoll, armPump, headRatio: 0.9, hipsHidden: true }),
        profile,
      );
      if (t >= 2500) efforts.push(res.rawEffort);
    }
    expect(efforts.every((e) => e > 0.35)).toBe(true);
  });

  it('tracks gaze-stabilized runners when hips bounce with shoulders or when centered cadence is periodic', () => {
    // Case A: strong gaze stabilization (head = 50% of shoulders), hips visible and bouncing with CoM.
    const withHips = new ActionPipeline();
    const hipsEfforts: number[] = [];
    for (let t = 0; t <= 5000; t += 33) {
      const bounce = 0.016 * Math.sin((2 * Math.PI * 2.6 * t) / 1000);
      const res = withHips.update(
        runnerPose(t, { bounce, headRatio: 0.5, hipsMoveWithTorso: true, kneesHidden: true }),
      );
      if (t >= 2500) hipsEfforts.push(res.rawEffort);
    }
    expect(hipsEfforts.every((e) => e > 0.25)).toBe(true);

    // Case B: laptop crop (hips hidden), moderate gaze stabilization (head ~ 0.028 sw < 0.035), centered feet.
    const laptop = new ActionPipeline();
    const laptopEfforts: number[] = [];
    for (let t = 0; t <= 5000; t += 33) {
      const bounce = 0.013 * Math.sin((2 * Math.PI * 2.7 * t) / 1000); // ~0.037 sw shoulders, ~0.028 sw head
      const res = laptop.update(
        runnerPose(t, {
          bounce,
          headRatio: 0.76,
          hipsHidden: true,
          armPump: 0.06 * Math.sin((2 * Math.PI * 1.35 * t) / 1000),
        }),
      );
      if (t >= 2600) laptopEfforts.push(res.rawEffort);
    }
    expect(laptopEfforts.every((e) => e > 0.25)).toBe(true);
  });

  it('tracks smooth far-from-camera gliding runners well past the 4.5 s lateral bridge cap', () => {
    const pipeline = new ActionPipeline();
    const tailEfforts: number[] = [];
    for (let t = 0; t <= 10_000; t += 33) {
      // Gentle 0.025 sw bounce (below 0.030 standalone floor) + foot-to-foot lateral sway + steady 162 spm.
      const bounce = 0.009 * Math.sin((2 * Math.PI * 2.7 * t) / 1000);
      const sway = 0.07 * Math.sin((2 * Math.PI * 1.35 * t) / 1000);
      const res = pipeline.update(
        runnerPose(t, { bounce, sway, hipsHidden: true, armPump: 0.05 * Math.sin((2 * Math.PI * 1.35 * t) / 1000) }),
      );
      if (t >= 3000) tailEfforts.push(res.rawEffort);
    }
    expect(tailEfforts.every((e) => e > 0.2)).toBe(true);
  });

  it('tracks full-body runners via alternating knee lifts even with a rock-steady head and shoulders, then stops cleanly', () => {
    const pipeline = new ActionPipeline();
    const activeEfforts: number[] = [];
    const stoppedEfforts: number[] = [];
    for (let t = 0; t <= 8000; t += 33) {
      const running = t <= 4500;
      const kneeLift = running ? 0.14 * Math.sin((2 * Math.PI * 1.4 * t) / 1000) : 0; // 168 spm L/R alternation
      const res = pipeline.update(runnerPose(t, { bounce: 0, sway: 0, kneeLift }));
      if (t >= 2200 && t <= 4500) activeEfforts.push(res.rawEffort);
      if (t >= 7600) stoppedEfforts.push(res.rawEffort);
    }
    expect(activeEfforts.every((e) => e > 0.25)).toBe(true);
    expect(stoppedEfforts.every((e) => e < 0.02)).toBe(true);
  });

  it('keeps kneeDelta valid and tracks high-knee lifts when a raised knee reaches or passes hip height, including at low FPS with 300 ms gaps', () => {
    // In syntheticPose, hips sit at y = 0.55 and resting knees at y = 0.75 (0.20 separation).
    // A 0.20 lift places the raised knee level with the hip; 0.25 carries it above hip height (y = 0.50 < 0.55).
    const channel = new TorsoVerticalChannel();
    const levelFrame = runnerPose(250, { bounce: 0, sway: 0, kneeLift: 0.2 });
    expect(levelFrame.landmarks[25]!.y).toBeCloseTo(levelFrame.landmarks[23]!.y, 6);
    const levelSample = channel.update(levelFrame);
    expect(levelSample).toBeDefined();
    expect(Number.isFinite(levelSample!.shoulders.kneeDelta)).toBe(true);
    expect(levelSample!.shoulders.kneeDelta).toBeLessThan(0);

    const peakFrame = runnerPose(500, { bounce: 0, sway: 0, kneeLift: 0.25 });
    expect(peakFrame.landmarks[25]!.y).toBeLessThan(peakFrame.landmarks[23]!.y);
    const sample = channel.update(peakFrame);
    expect(sample).toBeDefined();
    expect(Number.isFinite(sample!.shoulders.kneeDelta)).toBe(true);
    expect(sample!.shoulders.kneeDelta).toBeLessThan(levelSample!.shoulders.kneeDelta);

    // Full ActionPipeline at 30 fps with knees repeatedly rising above hip height, then stopping cleanly.
    const smooth = new ActionPipeline();
    const highKneeEfforts: number[] = [];
    const stoppedEfforts: number[] = [];
    for (let t = 0; t <= 8600; t += 33) {
      const kneeLift = t <= 4800 ? 0.25 * Math.sin((2 * Math.PI * 1.4 * t) / 1000) : 0;
      const res = smooth.update(runnerPose(t, { bounce: 0, sway: 0, kneeLift }));
      if (t >= 2200 && t <= 4800) highKneeEfforts.push(res.rawEffort);
      if (t >= 8200) stoppedEfforts.push(res.rawEffort);
    }
    expect(highKneeEfforts.every((e) => e > 0.3)).toBe(true);
    expect(stoppedEfforts.every((e) => e < 0.02)).toBe(true);

    // Same high-knee posture on an irregular ~10 fps stream with recurring 300 ms gaps.
    const choppy = new ActionPipeline();
    const steps = [85, 115, 95, 110, 95];
    const choppyEfforts: number[] = [];
    let t = 0;
    let i = 0;
    while (t <= 6000) {
      const kneeLift = 0.25 * Math.sin((2 * Math.PI * 1.35 * t) / 1000);
      const res = choppy.update(runnerPose(t, { bounce: 0, sway: 0, kneeLift }));
      if (t >= 2600) choppyEfforts.push(res.rawEffort);
      i += 1;
      t += i % 10 === 0 ? 300 : steps[i % steps.length]!;
    }
    expect(choppyEfforts.every((e) => e > 0.25)).toBe(true);
  });

  it('preserves arm effort via elbows when wrists drop below the laptop webcam frame', () => {
    const pipeline = new ActionPipeline();
    const visibleEfforts: number[] = [];
    const croppedEfforts: number[] = [];
    for (let t = 0; t <= 6000; t += 33) {
      const bounce = 0.015 * Math.sin((2 * Math.PI * 2.6 * t) / 1000);
      const armPump = 0.09 * Math.sin((2 * Math.PI * 1.3 * t) / 1000);
      const wristsHidden = t >= 3000;
      const res = pipeline.update(runnerPose(t, { bounce, armPump, wristsHidden, hipsHidden: true }));
      if (t >= 2000 && t < 3000) visibleEfforts.push(res.rawEffort);
      if (t >= 3500) croppedEfforts.push(res.rawEffort);
    }
    const meanVisible = visibleEfforts.reduce((a, b) => a + b, 0) / visibleEfforts.length;
    const meanCropped = croppedEfforts.reduce((a, b) => a + b, 0) / croppedEfforts.length;
    expect(meanVisible).toBeGreaterThan(0.4);
    expect(meanCropped).toBeGreaterThan(meanVisible * 0.75);
  });

  it('tracks fast-feet sprinting (300 spm) and choppy 10 fps CPU cameras', () => {
    // 300 spm fast feet (200 ms step period — previously rejected above 260 spm).
    const fast = new ActionPipeline();
    const fastEfforts: number[] = [];
    for (let t = 0; t <= 4500; t += 33) {
      const bounce = 0.016 * Math.sin((2 * Math.PI * 5.0 * t) / 1000);
      const res = fast.update(runnerPose(t, { bounce, hipsHidden: true }));
      if (t >= 2500) fastEfforts.push(res.rawEffort);
    }
    expect(fastEfforts.every((e) => e > 0.3)).toBe(true);

    // 10 fps CPU stream (100 ms frame spacing).
    const lowFps = new ActionPipeline();
    const lowFpsEfforts: number[] = [];
    for (let t = 0; t <= 5000; t += 100) {
      const bounce = 0.018 * Math.sin((2 * Math.PI * 2.6 * t) / 1000);
      const res = lowFps.update(runnerPose(t, { bounce, hipsHidden: true }));
      if (t >= 2600) lowFpsEfforts.push(res.rawEffort);
    }
    expect(lowFpsEfforts.every((e) => e > 0.25)).toBe(true);
  });

  it('keeps cadence detection, effort, and race warm-up aligned under irregular ~10 fps frames with recurring 300 ms gaps', () => {
    const steps = [85, 115, 95, 110, 95];

    // 1. Standard running through ActionPipeline on irregular ~10 fps with 300 ms gaps every 10 frames.
    const standard = new ActionPipeline();
    const standardEfforts: number[] = [];
    const standardSpm: number[] = [];
    let t = 0;
    let i = 0;
    while (t <= 6500) {
      const bounce = 0.018 * Math.sin((2 * Math.PI * 2.65 * t) / 1000);
      const armPump = 0.07 * Math.sin((2 * Math.PI * 1.325 * t) / 1000);
      const res = standard.update(runnerPose(t, { bounce, armPump, hipsHidden: true }));
      if (t >= 2800) {
        standardEfforts.push(res.rawEffort);
        standardSpm.push(res.controls.cadenceSpm);
      }
      i += 1;
      t += i % 10 === 0 ? 300 : steps[i % steps.length]!;
    }
    expect(standardEfforts.every((e) => e > 0.25)).toBe(true);
    expect(standardSpm.every((spm) => spm >= 135 && spm <= 185)).toBe(true);

    // 2. Gaze-stabilized centered periodic running (relies directly on analyzePeriodicity staying active
    // across the 300 ms gaps, because standalone BounceDetector stays below MIN_HEAD_SPREAD_SW).
    const periodicOnly = new ActionPipeline();
    const periodicEfforts: number[] = [];
    const periodicSpm: number[] = [];
    t = 0;
    i = 0;
    while (t <= 7000) {
      const bounce = 0.014 * Math.sin((2 * Math.PI * 2.65 * t) / 1000);
      const res = periodicOnly.update(runnerPose(t, { bounce, headRatio: 0.72, hipsHidden: true }));
      if (t >= 3200) {
        periodicEfforts.push(res.rawEffort);
        periodicSpm.push(res.controls.cadenceSpm);
      }
      i += 1;
      t += i % 10 === 0 ? 300 : steps[i % steps.length]!;
    }
    expect(periodicEfforts.every((e) => e > 0.12)).toBe(true);
    expect(periodicSpm.every((spm) => spm >= 135 && spm <= 185)).toBe(true);

    // 3. Full Race (framing -> warm-up -> countdown -> racing -> finish) driven by ActionPipeline
    // under the same irregular ~10 fps + 300 ms gap stream.
    const racePipe = new ActionPipeline();
    const race = new Race(100);
    race.setFraming(undefined, false);
    const dt = 1 / 60;
    let wallMs = 0;
    let nextPoseAt = 0;
    let poseIdx = 0;
    for (let step = 0; step < 60 * 30; step += 1) {
      wallMs = step * (1000 / 60);
      if (wallMs >= nextPoseAt) {
        const running = race.phase === 'warmup' || race.phase === 'racing';
        const bounce = running ? 0.018 * Math.sin((2 * Math.PI * 2.65 * wallMs) / 1000) : 0;
        const armPump = running ? 0.07 * Math.sin((2 * Math.PI * 1.325 * wallMs) / 1000) : 0;
        const out = racePipe.update(runnerPose(wallMs, { bounce, armPump, hipsHidden: true }));
        race.setEffort(out.rawEffort, out.effortSampleAtMs);
        poseIdx += 1;
        nextPoseAt += poseIdx % 10 === 0 ? 300 : steps[poseIdx % steps.length]!;
      }
      race.step(dt, wallMs);
      if (race.phase === 'finished') break;
    }
    expect(race.retries).toBe(0);
    expect(race.phase).toBe('finished');

    // 4. Slow 520 ms bob on the exact same irregular ~10 fps + 300 ms gap stream must still stay at 0.
    const slow = new ActionPipeline();
    t = 0;
    i = 0;
    while (t <= 7000) {
      const bounce = 0.018 * Math.sin((2 * Math.PI * t) / 520);
      expect(slow.update(runnerPose(t, { bounce, hipsHidden: true })).rawEffort).toBe(0);
      i += 1;
      t += i % 10 === 0 ? 300 : steps[i % steps.length]!;
    }
  });

  it('tolerates natural ~55 degree sprint torso rotation without dropping frames', () => {
    const pipeline = new ActionPipeline();
    const efforts: number[] = [];
    for (let t = 0; t <= 5000; t += 33) {
      const bounce = 0.017 * Math.sin((2 * Math.PI * 2.7 * t) / 1000);
      // Shoulder width narrows to 0.50x during upper-body twist after t = 2200 ms.
      const shoulderScale = t >= 2200 ? 0.5 : 1;
      const res = pipeline.update(runnerPose(t, { bounce, shoulderScale, hipsHidden: true }));
      if (t >= 2500) efforts.push(res.rawEffort);
    }
    expect(efforts.every((e) => e > 0.3)).toBe(true);
  });

  it('completes warm-up on the first attempt and runs a clean race under choppy 15 fps + blur + arm pumping + cropped wrists', () => {
    const pipeline = new ActionPipeline();
    const race = new Race(100);
    race.setFraming(undefined, false);
    const dt = 1 / 60;
    let wallMs = 0;
    let nextPoseAt = 0;
    let poseCount = 0;
    for (let step = 0; step < 60 * 28; step += 1) {
      wallMs = step * (1000 / 60);
      if (wallMs >= nextPoseAt) {
        poseCount += 1;
        nextPoseAt += 67; // ~15 fps CPU camera
        const running = race.phase === 'warmup' || race.phase === 'racing';
        const blurred = running && poseCount % 12 === 0;
        const bounce = running ? 0.017 * Math.sin((2 * Math.PI * 2.8 * wallMs) / 1000) : 0;
        const shoulderRoll = running ? 0.013 * Math.sin((2 * Math.PI * 1.4 * wallMs) / 1000) : 0;
        const armPump = running ? 0.08 * Math.sin((2 * Math.PI * 1.4 * wallMs) / 1000) : 0;
        const sway = running ? 0.06 * Math.sin((2 * Math.PI * 1.4 * wallMs) / 1000) : 0;
        const frame = runnerPose(wallMs, {
          bounce,
          shoulderRoll,
          armPump,
          sway,
          wristsHidden: true,
          hipsHidden: true,
          confidence: blurred ? 0.2 : 0.95,
        });
        const out = pipeline.update(frame);
        race.setEffort(out.rawEffort, out.effortSampleAtMs);
      }
      race.step(dt, wallMs);
      if (race.phase === 'finished') break;
    }
    expect(race.retries).toBe(0);
    expect(race.phase).toBe('finished');
    expect(race.finishS).toBeDefined();
    expect(race.finishS!).toBeLessThan(18);
  });

  it('calibrates warm-up cleanly at 10 fps even with occasional dropped frames (~300 ms gaps)', () => {
    const race = new Race(100);
    race.setFraming(undefined, false);
    const dt = 1 / 60;
    let wallMs = 0;
    let nextSampleMs = 0;
    let count = 0;
    for (let i = 0; i < Math.ceil((FRAMED_S + WARMUP_S) * 60) + 5; i += 1) {
      wallMs = i * (1000 / 60);
      if (wallMs >= nextSampleMs) {
        count += 1;
        // 10 fps with a dropped pair every 6th sample (300 ms gap <= 350 ms).
        nextSampleMs += count % 6 === 0 ? 300 : 100;
        race.setEffort(0.45, wallMs);
      }
      race.step(dt, wallMs);
    }
    expect(race.phase).toBe('countdown');
    expect(race.retries).toBe(0);
  });

  it('still rejects all anti-cheat motions: arm/elbow waving, seesaw rolling, hallucinated knees, and slow marching', () => {
    // 1. Vigorous arm + elbow waving with planted feet.
    const armsOnly = new ActionPipeline();
    for (let t = 0; t <= 6000; t += 33) {
      const armPump = 0.14 * Math.sin((2 * Math.PI * 2.5 * t) / 1000);
      expect(armsOnly.update(runnerPose(t, { bounce: 0, armPump, hipsHidden: true })).rawEffort).toBe(0);
    }

    // 2. Pure seesaw shoulder roll with stationary midpoint and head.
    const seesaw = new ActionPipeline();
    for (let t = 0; t <= 6000; t += 33) {
      const shoulderRoll = 0.04 * Math.sin((2 * Math.PI * 2.5 * t) / 1000);
      expect(seesaw.update(runnerPose(t, { bounce: 0, shoulderRoll, hipsHidden: true })).rawEffort).toBe(0);
    }

    // 3. Low-presence hallucinated alternating knees (outside camera frame / unreliable presence).
    const hallucinatedKnees = new ActionPipeline();
    for (let t = 0; t <= 6000; t += 33) {
      const kneeLift = 0.16 * Math.sin((2 * Math.PI * 1.5 * t) / 1000);
      const frame = runnerPose(t, { bounce: 0, kneeLift });
      frame.landmarks = frame.landmarks.map((p, i) => (i === 25 || i === 26 ? { ...p, presence: 0.35 } : p));
      expect(hallucinatedKnees.update(frame).rawEffort).toBe(0);
    }

    // 4. Slow 90 spm knee marching (1333 ms full cycle, below running band).
    const slowMarch = new ActionPipeline();
    for (let t = 0; t <= 6000; t += 33) {
      const kneeLift = 0.15 * Math.sin((2 * Math.PI * 0.75 * t) / 1000);
      expect(slowMarch.update(runnerPose(t, { bounce: 0, kneeLift })).rawEffort).toBe(0);
    }

    // 5. Standing still after framing (uses poseWithHipBounce sanity check).
    const still = new ActionPipeline();
    for (let t = 0; t <= 3000; t += 33) {
      expect(still.update(poseWithHipBounce(t, 0)).rawEffort).toBe(0);
    }
  });
});
