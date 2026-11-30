import { describe, expect, it } from 'vitest';
import type { PoseSnapshot, SportActionEvent } from '../src/cv/protocol';
import { ActionPipeline } from '../src/kinematics/actionPipeline';
import { calibration, pose } from './fixtures/syntheticPose';

/** Right arm blended from guard (0) to a straight punch toward the camera (1). */
function rightArm(time: number, extension: number, hiddenLandmarks: readonly number[] = []): PoseSnapshot {
  const snapshot = pose(time, { hiddenLandmarks });
  const world = [...snapshot.worldLandmarks];
  const shoulder = world[12]!;
  const place = (index: number, y0: number, z0: number, y1: number, z1: number) => {
    const visible = hiddenLandmarks.includes(index) ? 0 : 0.95;
    world[index] = {
      x: shoulder.x,
      y: shoulder.y + y0 + (y1 - y0) * extension,
      z: z0 + (z1 - z0) * extension,
      visibility: visible,
      presence: visible,
    };
  };
  place(14, 0.28, -0.05, 0.02, -0.3);
  place(16, 0, -0.18, 0.02, -0.58);
  return { ...snapshot, worldLandmarks: world };
}

/** 300 ms in guard, a 150 ms extension, then held. */
function jab(pipeline: ActionPipeline, profile = calibration(), hidden: readonly number[] = []): SportActionEvent[] {
  const events: SportActionEvent[] = [];
  for (let time = 0; time <= 900; time += 33) {
    const extension = Math.min(1, Math.max(0, (time - 300) / 150));
    events.push(...pipeline.update(rightArm(time, extension, hidden), profile).events);
  }
  return events.filter((event) => event.type === 'punch-start' || event.type === 'punch');
}

describe('punch wiring in ActionPipeline', () => {
  it('emits the onset before the confirmed punch, once each, for the punching hand', () => {
    const events = jab(new ActionPipeline());
    expect(events.map((event) => event.type)).toEqual(['punch-start', 'punch']);
    const [start, punch] = events;
    if (punch?.type !== 'punch') throw new Error('missing punch');
    expect(start).toMatchObject({ hand: 'right', source: 'cv', trackingState: 'tracked' });
    expect(punch.hand).toBe('right');
    expect(punch.onsetTimestampMs).toBe(start!.timestampMs);
    expect(punch.id).toBeGreaterThan(start!.id);
  });

  it('attaches trajectory measurement and geometry classification to confirmed punches', () => {
    const punch = jab(new ActionPipeline()).find((event) => event.type === 'punch');
    if (punch?.type !== 'punch') throw new Error('missing punch');
    expect(punch.punchKind).toBe('straight');
    expect(punch.punchTargetZone).toBe('head');
    expect(punch.measurement?.samples.length).toBeGreaterThanOrEqual(2);
    expect(punch.measurement?.forwardTravel).toBeGreaterThan(0.2);
  });

  it('stays silent until the calibration scale has converged', () => {
    const profile = { ...calibration(), readiness: { scale01: 0.2, neutral01: 1 } };
    expect(jab(new ActionPipeline(), profile)).toEqual([]);
  });

  it('stays silent when the punching elbow is not visible', () => {
    expect(jab(new ActionPipeline(), calibration(), [14])).toEqual([]);
  });

  it('keeps punching when the hips are cropped out of the webcam frame', () => {
    const cropHips = (snapshot: PoseSnapshot): PoseSnapshot => ({
      ...snapshot,
      landmarks: snapshot.landmarks.map((point, index) =>
        index === 23 || index === 24 ? { ...point, visibility: 0.1, presence: 0.1 } : point,
      ),
      worldLandmarks: snapshot.worldLandmarks.map((point, index) =>
        index === 23 || index === 24 ? { ...point, visibility: 0.1, presence: 0.1 } : point,
      ),
    });
    const pipeline = new ActionPipeline();
    const events: SportActionEvent[] = [];
    for (let time = 0; time <= 900; time += 33) {
      const extension = Math.min(1, Math.max(0, (time - 300) / 150));
      events.push(...pipeline.update(cropHips(rightArm(time, extension)), calibration()).events);
    }
    expect(
      events.filter((event) => event.type === 'punch-start' || event.type === 'punch').map((event) => event.type),
    ).toEqual(['punch-start', 'punch']);
  });

  it('discards a punch whose measurement overlaps a fast shoulder drop', () => {
    const pipeline = new ActionPipeline();
    const events: SportActionEvent[] = [];
    for (let time = 0; time <= 900; time += 33) {
      const extension = Math.min(1, Math.max(0, (time - 300) / 150));
      const snapshot = rightArm(time, extension);
      // Start the duck after the onset race: the onset is already legitimate, but the
      // shoulder reference drops while the punch is being confirmed.
      const drop = 0.06 * Math.min(1, Math.max(0, (time - 400) / 150));
      const landmarks = snapshot.landmarks.map((point, index) =>
        [0, 11, 12, 23, 24].includes(index) ? { ...point, y: point.y + drop } : point,
      );
      events.push(...pipeline.update({ ...snapshot, landmarks }, calibration()).events);
    }
    expect(events.some((event) => event.type === 'punch-start')).toBe(true);
    expect(events.some((event) => event.type === 'punch')).toBe(false);
    expect(events.find((event) => event.type === 'punch-rejected')).toMatchObject({ reason: 'torso-motion' });
  });

  it('forgets the previous session on reset', () => {
    const pipeline = new ActionPipeline();
    jab(pipeline);
    pipeline.reset(933);
    expect(jab(pipeline).map((event) => event.type)).toEqual(['punch-start', 'punch']);
  });

  it('restates the guard every frame, only once calibration can scale it', () => {
    const guardAt = (extension: number, scale01: number) => {
      const pipeline = new ActionPipeline();
      const profile = { ...calibration(), readiness: { scale01, neutral01: 1 } };
      // Both arms mirror the right one, so the left fist is in place too.
      const both = (time: number) => {
        const snapshot = rightArm(time, extension);
        const world = [...snapshot.worldLandmarks];
        for (const [from, to] of [
          [14, 13],
          [16, 15],
        ] as const) {
          world[to] = { ...world[from]!, x: world[11]!.x };
        }
        return { ...snapshot, worldLandmarks: world };
      };
      let guard: boolean | undefined;
      for (let time = 0; time <= 200; time += 33) guard = pipeline.update(both(time), profile).controls.guard;
      return guard;
    };
    expect(guardAt(0, 1)).toBe(true);
    expect(guardAt(1, 1)).toBe(false);
    expect(guardAt(0, 0.2)).toBeUndefined();
  });
});

describe('punch echo between the arms', () => {
  /** Both arms punch on the same frames; each travels its own share of the full extension. */
  function oneTwo(leftShare: number, rightShare: number) {
    const pipeline = new ActionPipeline();
    const hands: string[] = [];
    for (let time = 0; time <= 900; time += 33) {
      const extension = Math.min(1, Math.max(0, (time - 300) / 150));
      const right = rightArm(time, extension * rightShare);
      const world = [...right.worldLandmarks];
      const left = rightArm(time, extension * leftShare).worldLandmarks;
      for (const [from, to] of [
        [14, 13],
        [16, 15],
      ] as const)
        world[to] = { ...left[from]!, x: world[11]!.x };
      for (const event of pipeline.update({ ...right, worldLandmarks: world }, calibration()).events) {
        if (event.type === 'punch') hands.push(event.hand);
      }
    }
    return hands;
  }

  it.each([
    ['left', 1, 0.75],
    ['right', 0.75, 1],
  ] as const)('reports the %s arm when it travelled farther', (hand, left, right) => {
    expect(oneTwo(left, right)).toEqual([hand]);
  });
});

describe('punch onset between the arms', () => {
  it.each([
    ['left', 1, 0.75],
    ['right', 0.75, 1],
  ] as const)('announces only the %s arm when its elbow opens faster', (hand, leftShare, rightShare) => {
    const pipeline = new ActionPipeline();
    const starts: string[] = [];
    for (let time = 0; time <= 900; time += 33) {
      const extension = Math.min(1, Math.max(0, (time - 300) / 150));
      const right = rightArm(time, extension * rightShare);
      const world = [...right.worldLandmarks];
      const left = rightArm(time, extension * leftShare).worldLandmarks;
      for (const [from, to] of [
        [14, 13],
        [16, 15],
      ] as const)
        world[to] = { ...left[from]!, x: world[11]!.x };
      for (const event of pipeline.update({ ...right, worldLandmarks: world }, calibration()).events) {
        if (event.type === 'punch-start') starts.push(event.hand);
      }
    }
    expect(starts).toEqual([hand]);
  });
});

describe('punch echo across frames', () => {
  it('orders same-frame one-two confirmations by peak time after echo arbitration', () => {
    const pipeline = new ActionPipeline();
    const confirmations: Extract<SportActionEvent, { type: 'punch' }>[] = [];
    const extensionAt = (time: number, start: number, duration: number, travel: number) => {
      if (time < start) return 0;
      if (time < start + duration) return ((time - start) / duration) * travel;
      if (time < 540) return travel;
      return Math.max(0, travel * (1 - (time - 540) / 150));
    };

    for (let time = 0; time <= 900; time += 33) {
      const right = rightArm(time, extensionAt(time, 450, 90, 1));
      const left = rightArm(time, extensionAt(time, 300, 240, 0.75)).worldLandmarks;
      const world = [...right.worldLandmarks];
      for (const [from, to] of [
        [14, 13],
        [16, 15],
      ] as const)
        world[to] = { ...left[from]!, x: world[11]!.x };
      const punches = pipeline
        .update({ ...right, worldLandmarks: world }, calibration())
        .events.filter((event): event is Extract<SportActionEvent, { type: 'punch' }> => event.type === 'punch');
      if (punches.length > 1) confirmations.push(...punches);
    }

    expect(confirmations).toHaveLength(2);
    expect(confirmations[0]!.peakTimestampMs).toBeLessThan(confirmations[1]!.peakTimestampMs);
    expect(confirmations[0]!.measurement?.netDisplacement).toBeLessThan(
      confirmations[1]!.measurement?.netDisplacement ?? 0,
    );
    expect(confirmations[0]!.id).toBeLessThan(confirmations[1]!.id);
    expect(confirmations.map(({ hand }) => hand)).toEqual(['left', 'right']);
  });

  it('counts one punch when the weaker arm confirms a frame before the other', () => {
    const pipeline = new ActionPipeline();
    const hands: string[] = [];
    const suppressions: string[] = [];
    for (let time = 0; time <= 1000; time += 33) {
      const left = rightArm(time, Math.min(1, Math.max(0, (time - 300) / 150)) * 0.75).worldLandmarks;
      const right = rightArm(time, Math.min(1, Math.max(0, (time - 333) / 150)));
      const world = [...right.worldLandmarks];
      for (const [from, to] of [
        [14, 13],
        [16, 15],
      ] as const)
        world[to] = { ...left[from]!, x: world[11]!.x };
      const result = pipeline.update({ ...right, worldLandmarks: world }, calibration());
      suppressions.push(...result.punchSuppressions.map(({ type }) => type));
      for (const event of result.events) {
        if (event.type === 'punch') hands.push(event.hand);
      }
    }
    expect(hands).toHaveLength(1);
    expect(suppressions).toContain('confirmation-echo');
  });

  it.each([
    { sampleMs: 33, secondPunchAtMs: 420 },
    { sampleMs: 100, secondPunchAtMs: 400 },
    { sampleMs: 133, secondPunchAtMs: 440 },
  ])('keeps both punches in a fast sequential one-two at $sampleMs ms sampling', ({ sampleMs, secondPunchAtMs }) => {
    const pipeline = new ActionPipeline();
    const events: { type: string; hand: string; atMs: number }[] = [];
    const extensionAt = (time: number, start: number) => {
      if (time < start) return 0;
      if (time < start + 150) return (time - start) / 150;
      if (time < start + 250) return 1;
      if (time < start + 350) return 1 - (time - start - 250) / 100;
      return 0;
    };

    for (let time = 0; time <= 1600; time += sampleMs) {
      const right = rightArm(time, extensionAt(time, secondPunchAtMs));
      const left = rightArm(time, extensionAt(time, 300)).worldLandmarks;
      const world = [...right.worldLandmarks];
      for (const [from, to] of [
        [14, 13],
        [16, 15],
      ] as const) {
        world[to] = { ...left[from]!, x: world[11]!.x };
      }
      for (const event of pipeline.update({ ...right, worldLandmarks: world }, calibration()).events) {
        if (event.type === 'punch-start' || event.type === 'punch') {
          events.push({ type: event.type, hand: event.hand, atMs: event.timestampMs });
        }
      }
    }

    expect(events.filter((event) => event.type === 'punch-start').map(({ hand }) => hand)).toEqual(['left', 'right']);
    expect(events.filter((event) => event.type === 'punch').map(({ hand }) => hand)).toEqual(['left', 'right']);
  });
});
