import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const recordingPath = process.argv.slice(2).find((argument) => !argument.startsWith('--'));

if (!recordingPath) {
  process.stderr.write('Usage: node scripts/evaluate-avatar-motion.mjs <pose-recording.json>\n');
  process.exitCode = 2;
} else {
  const server = await createServer({
    configFile: path.join(projectRoot, 'vite.config.ts'),
    root: projectRoot,
    appType: 'custom',
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, ws: false },
  });

  try {
    const [
      core,
      calibratorModule,
      pipelineModule,
      motionModule,
      filterModule,
      diagnosticsModule,
      postureModule,
      evaluationModule,
    ] = await Promise.all([
      server.ssrLoadModule('/packages/core/src/providers/poseReplayProvider.ts'),
      server.ssrLoadModule('/src/cv/adaptiveCalibrator.ts'),
      server.ssrLoadModule('/src/kinematics/actionPipeline.ts'),
      server.ssrLoadModule('/src/kinematics/avatarPoseMotion.ts'),
      server.ssrLoadModule('/packages/core/src/filters/oneEuroFilter.ts'),
      server.ssrLoadModule('/src/cv/diagnostics/recordingDiagnostics.ts'),
      server.ssrLoadModule('/src/kinematics/postureSignals.ts'),
      server.ssrLoadModule('/src/kinematics/avatarMotionEvaluation.ts'),
    ]);
    const raw = JSON.parse(await readFile(path.resolve(recordingPath), 'utf8'));
    const recording = core.parsePoseRecording(raw);
    const frames = recording.frames.map(({ snapshot }) => snapshot);
    const diagnostics = diagnosticsModule.parseRecordingDiagnostics(raw.diagnostics, recording.frames);
    const signalSource = diagnostics.avatarSamples ? 'recorded-same-frame-avatar-pose' : 'cold-replay-reconstruction';

    let signalSamples;
    if (diagnostics.avatarSamples) {
      signalSamples = diagnostics.avatarSamples.map(({ captureAtMs, receivedAtMs, avatarPose }, index) => {
        const delay = raw.delaysMs?.[index];
        return {
          sequence: index,
          captureAtMs,
          receivedAtMs: evaluationModule.receivedAt(captureAtMs, receivedAtMs, delay),
          avatarPose,
        };
      });
    } else {
      const pipeline = new pipelineModule.ActionPipeline();
      const calibrator = new calibratorModule.AdaptiveCalibrator();
      let profile;
      signalSamples = frames.map((snapshot, index) => {
        profile = calibrator.update(snapshot, pipeline.dodgeZone, postureModule.EXIT_DODGE_SW) ?? profile;
        const output = pipeline.update(snapshot, profile);
        const delay = raw.delaysMs?.[index];
        return {
          sequence: index,
          captureAtMs: snapshot.timestampMs,
          receivedAtMs: evaluationModule.receivedAt(snapshot.timestampMs, null, delay),
          avatarPose: output.controls.avatar ?? null,
        };
      });
    }

    const timing = evaluationModule.arrivalTiming(signalSamples);
    const targetChannels = channelKeys(signalSamples.map(({ avatarPose }) => avatarPose));
    const gated = new motionModule.AvatarPoseMotion('suppress-one-sample');
    const ungated = new motionModule.AvatarPoseMotion('predict-through-reversal');
    const filters = new Map(targetChannels.map((key) => [key, new filterModule.OneEuroFilter()]));
    const results = [];
    let latestPose;
    for (const [sampleIndex, sample] of signalSamples.entries()) {
      latestPose = sample.avatarPose ?? undefined;
      gated.update(latestPose, sample.captureAtMs);
      ungated.update(latestPose, sample.captureAtMs);
      const filtered = filterPose(filters, latestPose, sample.captureAtMs);
      if (!Number.isFinite(sample.receivedAtMs)) continue;
      results.push({
        sampleIndex,
        atMs: sample.receivedAtMs,
        truthAtReceive: evaluationModule.poseAt(signalSamples, sample.receivedAtMs),
        hold: latestPose,
        cv: ungated.sample(sample.receivedAtMs),
        reversalGatedCv: gated.sample(sample.receivedAtMs),
        oneEuro: filtered,
      });
    }

    const reversalRows = channelReversalRows(signalSamples);
    const algorithmNames = ['hold', 'cv', 'reversalGatedCv', 'oneEuro'];
    const algorithms = Object.fromEntries(
      algorithmNames.map((name) => {
        const perChannel = Object.fromEntries(
          targetChannels.map((channel) => {
            const errors = [];
            const reversalErrors = [];
            const quietErrors = [];
            for (const result of results) {
              const target = valueAt(result.truthAtReceive, channel);
              const estimate = valueAt(result[name], channel);
              if (!Number.isFinite(target) || !Number.isFinite(estimate)) continue;
              const error = estimate - target;
              errors.push(error);
              if (reversalRows.get(channel)?.has(result.sampleIndex)) reversalErrors.push(error);
              const speed = recentSpeed(signalSamples, channel, result.sampleIndex);
              if (speed !== undefined && Math.abs(speed) < 0.1) quietErrors.push(error);
            }
            return [
              channel,
              {
                overall: summarizeErrors(errors),
                reversals: summarizeErrors(reversalErrors),
                quiet: summarizeErrors(quietErrors),
              },
            ];
          }),
        );
        return [name, perChannel];
      }),
    );
    const comparisonSummary = Object.fromEntries(
      algorithmNames
        .filter((name) => name !== 'hold')
        .map((name) => {
          const channels = Object.fromEntries(
            targetChannels.map((channel) => {
              const baseline = algorithms.hold[channel].overall.rmse;
              const candidate = algorithms[name][channel].overall.rmse;
              const reversalBaseline = algorithms.hold[channel].reversals.rmse;
              const reversalCandidate = algorithms[name][channel].reversals.rmse;
              return [
                channel,
                {
                  rmseDeltaVsHold: roundedDelta(candidate, baseline),
                  reversalRmseDeltaVsHold: roundedDelta(reversalCandidate, reversalBaseline),
                },
              ];
            }),
          );
          const values = Object.values(channels)
            .map(({ rmseDeltaVsHold }) => rmseDeltaVsHold)
            .filter(Number.isFinite);
          return [
            name,
            {
              channelsImproved: values.filter((delta) => delta < 0).length,
              channelsWorsened: values.filter((delta) => delta > 0).length,
              channelCount: values.length,
              channels,
            },
          ];
        }),
    );
    const delays = timing.delaysMs;
    const comparisonAvailable = results.some((result) =>
      targetChannels.some(
        (channel) =>
          Number.isFinite(valueAt(result.truthAtReceive, channel)) &&
          algorithmNames.some((name) => name !== 'hold' && Number.isFinite(valueAt(result[name], channel))),
      ),
    );
    const armConfidences = ['left', 'right'].flatMap((hand) =>
      signalSamples.map(({ avatarPose }) => avatarPose?.[hand]?.confidence01).filter(Number.isFinite),
    );
    const armCounts = Object.fromEntries(
      ['left', 'right'].map((hand) => {
        const available = signalSamples.filter(({ avatarPose }) => avatarPose?.[hand]).length;
        return [
          hand,
          {
            availableFrames: available,
            availabilityPct: signalSamples.length ? Number(((available * 100) / signalSamples.length).toFixed(1)) : 0,
          },
        ];
      }),
    );

    process.stdout.write(
      `${JSON.stringify(
        {
          file: path.basename(recordingPath),
          captureMode: diagnostics.captureMode,
          buildRevision: diagnostics.captureMode === 'unknown' ? null : diagnostics.buildRevision,
          frames: frames.length,
          durationMs: Math.round((frames.at(-1)?.timestampMs ?? 0) - (frames[0]?.timestampMs ?? 0)),
          effectiveQps:
            frames.length > 1
              ? Number((((frames.length - 1) * 1000) / (frames.at(-1).timestampMs - frames[0].timestampMs)).toFixed(2))
              : 0,
          signalSource,
          armCounts,
          armConfidence: {
            median: percentile(armConfidences, 0.5),
            p05: percentile(armConfidences, 0.05),
          },
          captureToArrivalMs: {
            median: percentile(delays, 0.5),
            p95: percentile(delays, 0.95),
            max: delays.length ? Math.max(...delays) : undefined,
          },
          arrivalTiming: {
            status: timing.status,
            timedSamples: timing.timedSamples,
            untimedSamples: timing.untimedSamples,
          },
          comparisonAvailable,
          ...(!comparisonAvailable
            ? {
                comparisonUnavailableReason:
                  timing.status === 'unavailable'
                    ? 'The recording has no measured callback arrival times.'
                    : 'No timed callback had an in-range pose target for comparison.',
              }
            : {}),
          comparisonTarget: 'linear interpolation of later avatar-pose samples at callback arrival time',
          predictorConfig: {
            ...motionModule.AVATAR_POSE_MOTION_CONFIG,
            productionReversalPolicy: 'suppress-one-sample',
          },
          oneEuroConfig: { minCutoff: 1, beta: 0.5, derivativeCutoff: 1 },
          comparisonSummary,
          algorithms,
          caveats: [
            'This compares pose signals, not glove pixels or physical ground truth.',
            'Cold replay reconstruction does not reproduce hidden live calibration and spring state.',
            'Treat a single recording as diagnostic evidence, not a parameter-tuning benchmark.',
          ],
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await server.close();
  }
}

function channelKeys(poses) {
  const keys = new Set(['lean', 'drop01']);
  for (const hand of ['left', 'right']) {
    for (const channel of ['raise', 'side', 'extend01']) {
      if (poses.some((pose) => Number.isFinite(pose?.[hand]?.[channel]))) keys.add(`${hand}.${channel}`);
    }
  }
  return [...keys];
}

function valueAt(pose, key) {
  if (!pose) return undefined;
  if (key === 'lean' || key === 'drop01') return pose[key];
  const [hand, channel] = key.split('.');
  return pose[hand]?.[channel];
}

function filterPose(filters, pose, atMs) {
  if (!pose) {
    for (const filter of filters.values()) filter.reset();
    return undefined;
  }
  const filtered = {
    lean: filters.get('lean')?.filter(pose.lean, atMs) ?? pose.lean,
    drop01: filters.get('drop01')?.filter(pose.drop01, atMs) ?? pose.drop01,
  };
  for (const hand of ['left', 'right']) {
    const arm = pose[hand];
    if (!arm) continue;
    filtered[hand] = { ...arm };
    for (const channel of ['raise', 'side', 'extend01']) {
      const key = `${hand}.${channel}`;
      filtered[hand][channel] = filters.get(key)?.filter(arm[channel], atMs) ?? arm[channel];
    }
  }
  return filtered;
}

function channelReversalRows(samples) {
  const map = new Map();
  const channels = channelKeys(samples.map(({ avatarPose }) => avatarPose));
  for (const channel of channels) {
    const reversals = new Set();
    let previousSpeed;
    for (let index = 1; index < samples.length; index += 1) {
      const current = valueAt(samples[index]?.avatarPose, channel);
      const previous = valueAt(samples[index - 1]?.avatarPose, channel);
      const interval = samples[index].captureAtMs - samples[index - 1].captureAtMs;
      const speed =
        Number.isFinite(current) && Number.isFinite(previous) && interval >= 24 && interval <= 220
          ? (current - previous) / interval
          : undefined;
      if (speed !== undefined && previousSpeed !== undefined && speed * previousSpeed < 0) reversals.add(index);
      previousSpeed = speed;
    }
    map.set(channel, reversals);
  }
  return map;
}

function recentSpeed(samples, channel, index) {
  if (index < 1) return 0;
  const current = valueAt(samples[index]?.avatarPose, channel);
  const previous = valueAt(samples[index - 1]?.avatarPose, channel);
  const interval = samples[index].captureAtMs - samples[index - 1].captureAtMs;
  return Number.isFinite(current) && Number.isFinite(previous) && interval >= 24 && interval <= 220
    ? (current - previous) / (interval / 1000)
    : undefined;
}

function summarizeErrors(errors) {
  const absolute = errors.map(Math.abs);
  return {
    samples: errors.length,
    medianAbsolute: rounded(percentile(absolute, 0.5)),
    p95Absolute: rounded(percentile(absolute, 0.95)),
    rmse: errors.length
      ? Number(Math.sqrt(errors.reduce((sum, value) => sum + value * value, 0) / errors.length).toFixed(4))
      : undefined,
  };
}

function percentile(values, p) {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}

function rounded(value) {
  return value === undefined ? undefined : Number(value.toFixed(4));
}

function roundedDelta(candidate, baseline) {
  return Number.isFinite(candidate) && Number.isFinite(baseline)
    ? Number((candidate - baseline).toFixed(4))
    : undefined;
}
