import { describe, expect, it } from 'vitest';
import { Race } from '../src/games/athletics/race';
import { ActionPipeline } from '../src/kinematics/actionPipeline';
import { pose, poseWithHipBounce } from './fixtures/syntheticPose';

function drive(frameAt: (t: number) => ReturnType<typeof pose>, seconds = 6) {
  const pipeline = new ActionPipeline();
  const out = [];
  for (let t = 0; t <= seconds * 1000; t += 33) out.push(pipeline.update(frameAt(t)));
  return out;
}

function walking(t: number) {
  const stepHz = 110 / 60;
  const strideHz = stepHz / 2;
  return poseWithHipBounce(
    t,
    0.0015 * Math.sin((2 * Math.PI * stepHz * t) / 1000),
    undefined,
    0.018 * Math.sin((2 * Math.PI * strideHz * t) / 1000),
  );
}

function running(t: number, armPump = 0.12) {
  const hz = 175 / 60;
  const snapshot = poseWithHipBounce(t, 0.016 * Math.sin((2 * Math.PI * hz * t) / 1000));
  const landmarks = snapshot.landmarks.map((point) => ({ ...point }));
  const swing = armPump * Math.sin((2 * Math.PI * hz * t) / 1000);
  landmarks[15] = { ...landmarks[15]!, y: landmarks[15]!.y + swing };
  landmarks[16] = { ...landmarks[16]!, y: landmarks[16]!.y - swing };
  return { ...snapshot, landmarks };
}

describe('athletics locomotion intensity scale', () => {
  it('keeps 110 spm walking clearly below 175 spm in-place running', () => {
    const walk = drive(walking).at(-1)!.locomotion;
    const run = drive((t) => running(t)).at(-1)!.locomotion;
    expect(walk.gait).toBe('walk');
    expect(run.gait).toBe('run');
    expect(run.intensity01).toBeGreaterThan(walk.intensity01 + 0.2);
    expect(run.intensity01).toBeGreaterThan(0.55);
  });

  it('measures anti-phase arm pumping instead of cancelling the two arms', () => {
    const result = drive((t) => running(t, 0.16)).at(-1)!.locomotion;
    expect(result.form.armSwing01).toBeGreaterThan(0.2);
  });

  it('keeps big arm waves without locomotion near zero intensity', () => {
    const result = drive((t) => pose(t, { wristVertical: 0.5 * Math.sin((2 * Math.PI * 2.8 * t) / 1000) })).at(
      -1,
    )!.locomotion;
    expect(result.gait).not.toBe('run');
    expect(result.intensity01).toBe(0);
  });
  it('completes warm-up and finishes a short race from locomotion intensity at 15 fps', () => {
    const pipeline = new ActionPipeline();
    const race = new Race(100);
    race.setFraming(undefined, false);
    let nextPoseAt = 0;
    let wallMs = 0;
    for (let step = 0; step < 60 * 28; step += 1) {
      wallMs = step * (1000 / 60);
      if (wallMs >= nextPoseAt) {
        nextPoseAt += 67;
        const moving = race.phase === 'warmup' || race.phase === 'countdown' || race.phase === 'racing';
        const out = pipeline.update(moving ? running(wallMs) : pose(wallMs));
        race.setEffort(out.locomotion.intensity01, out.locomotion.measuredAtMs, {
          warmupEligible: out.locomotion.gait === 'run',
          normalized01: true,
        });
      }
      race.step(1 / 60, wallMs);
      if (race.phase === 'finished') break;
    }
    expect(race.retries).toBe(0);
    expect(race.phase).toBe('finished');
    expect(race.finishS).toBeDefined();
  });

  it('does not calibrate the sprint reference from walking locomotion', () => {
    const pipeline = new ActionPipeline();
    const race = new Race(100);
    race.setFraming(undefined, false);
    for (let step = 0; step < 60 * 8; step += 1) {
      const wallMs = step * (1000 / 60);
      const out = pipeline.update(walking(wallMs));
      race.setEffort(out.locomotion.intensity01, out.locomotion.measuredAtMs, {
        warmupEligible: out.locomotion.gait === 'run',
        normalized01: true,
      });
      race.step(1 / 60, wallMs);
    }
    expect(race.retries).toBeGreaterThan(0);
    expect(race.phase).toBe('warmup');
  });
});
