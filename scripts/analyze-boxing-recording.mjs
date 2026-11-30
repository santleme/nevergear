import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const recordingPath = args.find((argument) => !argument.startsWith('--'));
const overrides = Object.fromEntries(
  args.filter((argument) => argument.startsWith('--')).map((argument) => argument.slice(2).split('=')),
);

if (!recordingPath) {
  process.stderr.write(
    'Usage: node scripts/analyze-boxing-recording.mjs <boxing-recording.json> [--cue-window=ms] [--onset-speed=sw/s] [--elbow-rate=cos/s] [--confirm-travel=sw]\n',
  );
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
      scriptModule,
      detectorModule,
      diagnosticsModule,
      postureModule,
      scoringModule,
    ] = await Promise.all([
      server.ssrLoadModule('/packages/core/src/providers/poseReplayProvider.ts'),
      server.ssrLoadModule('/src/cv/adaptiveCalibrator.ts'),
      server.ssrLoadModule('/src/kinematics/actionPipeline.ts'),
      server.ssrLoadModule('/src/cv/diagnostics/recordingScript.ts'),
      server.ssrLoadModule('/src/kinematics/punchDetector.ts'),
      server.ssrLoadModule('/src/cv/diagnostics/recordingDiagnostics.ts'),
      server.ssrLoadModule('/src/kinematics/postureSignals.ts'),
      server.ssrLoadModule('/src/kinematics/boxingRecordingScore.ts'),
    ]);
    for (const [option, threshold] of [
      ['onset-speed', 'onsetWristSpeed'],
      ['elbow-rate', 'onsetElbowCosineRatePerSec'],
      ['cue-window', 'onsetCueWindowMs'],
    ]) {
      if (overrides[option] === undefined) continue;
      const value = Number(overrides[option]);
      if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid threshold: --${option}=${overrides[option]}`);
      detectorModule.PUNCH_THRESHOLDS[threshold] = value;
    }
    const raw = JSON.parse(await readFile(path.resolve(recordingPath), 'utf8'));
    const recording = core.parsePoseRecording(raw);
    const diagnostics = diagnosticsModule.parseRecordingDiagnostics(raw.diagnostics, recording.frames);
    const frames = recording.frames.map(({ snapshot }) => snapshot);
    const script = diagnosticsModule.matchesGuidedScript(diagnostics, 'boxing-arms', 1)
      ? scriptModule.BOXING_ARMS_SCRIPT
      : diagnosticsModule.matchesGuidedScript(diagnostics, 'boxing-technique', 1)
        ? scriptModule.BOXING_RECORDING_SCRIPT
        : undefined;
    if (!script) {
      const percentile = (values, p) => {
        if (!values.length) return undefined;
        const sorted = [...values].sort((a, b) => a - b);
        return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
      };
      const intervals = frames.slice(1).map((snapshot, index) => snapshot.timestampMs - frames[index].timestampMs);
      const delays = (Array.isArray(raw.delaysMs) ? raw.delaysMs : []).filter(Number.isFinite);
      const snapshotTrackingStates = {};
      for (const { trackingState } of frames) {
        snapshotTrackingStates[trackingState] = (snapshotTrackingStates[trackingState] ?? 0) + 1;
      }
      const replayPipeline = new pipelineModule.ActionPipeline();
      const replayCalibrator = new calibratorModule.AdaptiveCalibrator();
      const coldReplayTrackingStates = {};
      let replayProfile;
      let scaleReadyFrames = 0;
      for (const snapshot of frames) {
        replayProfile =
          replayCalibrator.update(snapshot, replayPipeline.dodgeZone, postureModule.EXIT_DODGE_SW) ?? replayProfile;
        const output = replayPipeline.update(snapshot, replayProfile);
        coldReplayTrackingStates[output.controls.trackingState] =
          (coldReplayTrackingStates[output.controls.trackingState] ?? 0) + 1;
        if (output.swingTracking.scaleReady) scaleReadyFrames += 1;
      }
      const samples = diagnostics.avatarSamples ?? [];
      const armAvailability = Object.fromEntries(
        ['left', 'right'].map((hand) => {
          const poses = samples.map(({ avatarPose }) => avatarPose?.[hand]).filter(Boolean);
          const confidences = poses.map(({ confidence01 }) => confidence01).filter(Number.isFinite);
          return [
            hand,
            {
              availableFrames: poses.length,
              availabilityPct: samples.length ? Number(((poses.length * 100) / samples.length).toFixed(1)) : undefined,
              confidenceMedian01: percentile(confidences, 0.5),
              confidenceP05: percentile(confidences, 0.05),
            },
          ];
        }),
      );
      const firstMs = frames[0]?.timestampMs ?? 0;
      const lastMs = frames.at(-1)?.timestampMs ?? firstMs;
      const reason =
        diagnostics.captureMode === 'rolling'
          ? 'Rolling clips have no scripted movement labels.'
          : diagnostics.captureMode === 'unknown'
            ? 'Legacy recordings do not identify their capture mode or script.'
            : `No supported boxing script matches ${diagnostics.script?.id ?? 'the missing script identity'}.`;
      process.stdout.write(
        `${JSON.stringify(
          {
            file: path.basename(recordingPath),
            delegate: recording.source.delegate,
            captureMode: diagnostics.captureMode,
            script: diagnostics.script ?? null,
            buildRevision: diagnostics.captureMode === 'unknown' ? null : diagnostics.buildRevision,
            frames: frames.length,
            durationMs: Math.round(lastMs - firstMs),
            effectiveQps:
              frames.length > 1 && lastMs > firstMs
                ? Number((((frames.length - 1) * 1000) / (lastMs - firstMs)).toFixed(2))
                : 0,
            frameGapMs: {
              median: percentile(intervals, 0.5),
              p90: percentile(intervals, 0.9),
              p95: percentile(intervals, 0.95),
              max: Math.max(0, ...intervals),
            },
            poseDelayMs: {
              median: percentile(delays, 0.5),
              p95: percentile(delays, 0.95),
              max: Math.max(0, ...delays),
            },
            snapshotTrackingStates,
            coldReplayTrackingStates,
            coldReplayScaleReadyPct: frames.length ? Number(((scaleReadyFrames * 100) / frames.length).toFixed(1)) : 0,
            bodyConfidenceMedian01: percentile(
              frames.map(({ bodyConfidence }) => bodyConfidence).filter(Number.isFinite),
              0.5,
            ),
            avatarSamples: samples.length,
            armAvailability,
            scoring: { enabled: false, reason },
          },
          null,
          2,
        )}\n`,
      );
    } else {
      const pipeline = new pipelineModule.ActionPipeline();
      const confirmTravel =
        overrides['confirm-travel'] === undefined
          ? detectorModule.PUNCH_THRESHOLDS.confirmForwardTravel
          : Number(overrides['confirm-travel']);
      if (!Number.isFinite(confirmTravel) || confirmTravel < 0)
        throw new Error(`Invalid threshold: --confirm-travel=${overrides['confirm-travel']}`);
      pipeline.setPunchTravel(confirmTravel);
      const calibrator = new calibratorModule.AdaptiveCalibrator();
      const startMs = frames[0]?.timestampMs ?? 0;
      const reports = new Map();
      const diagnosticKeys = [
        'onsets',
        'onsetSpeedOnly',
        'onsetElbowOnly',
        'onsetBothCues',
        'onsetSuppressed',
        'onsetRefractory',
        'onsetTemporalMatches',
        'timedOut',
        'missingExtension',
        'missingTravel',
        'sampleGaps',
        'invalidSamples',
      ];
      let previousDiagnostics = pipeline.punchDiagnostics;
      let profile;
      let trackedFrames = 0;
      let scaleReadyFrames = 0;
      const allIntervals = [];
      const allDelays = [];

      const reportFor = (elapsedMs) => {
        const location = scriptModule.segmentAt(elapsedMs, script);
        if (!location) return undefined;
        let report = reports.get(location.index);
        if (!report) {
          report = {
            index: location.index,
            kind: location.segment.kind,
            prompt: location.segment.prompt,
            expectedReps: ['jab', 'cross', 'hook', 'uppercut', 'bodyshot', 'punch-left', 'punch-right'].includes(
              location.segment.kind,
            )
              ? 1
              : location.segment.kind === 'one-two'
                ? 2
                : 0,
            expectedHands:
              location.segment.kind === 'punch-left'
                ? ['left']
                : location.segment.kind === 'punch-right'
                  ? ['right']
                  : location.segment.kind === 'one-two'
                    ? ['left', 'right']
                    : [],
            nextExpectedHandIndex: 0,
            frames: 0,
            timestamps: [],
            delays: [],
            trackedFrames: 0,
            scaleReadyFrames: 0,
            onsets: [],
            punches: [],
            attempts: [],
            gatePeaks: {
              left: { lateral: 0, vertical: 0, forward: 0, elbowOpening: 0, motion: 0 },
              right: { lateral: 0, vertical: 0, forward: 0, elbowOpening: 0, motion: 0 },
            },
            rejections: {
              left: Object.fromEntries(diagnosticKeys.map((key) => [key, 0])),
              right: Object.fromEntries(diagnosticKeys.map((key) => [key, 0])),
            },
          };
          reports.set(location.index, report);
        }
        return report;
      };

      for (const [frameIndex, snapshot] of frames.entries()) {
        const elapsedMs = snapshot.timestampMs - startMs;
        const report = reportFor(elapsedMs);
        if (!report) continue;
        report.frames += 1;
        report.timestamps.push(snapshot.timestampMs);
        const delay = raw.delaysMs?.[frameIndex];
        if (Number.isFinite(delay)) {
          report.delays.push(delay);
          allDelays.push(delay);
        }
        if (frameIndex > 0) allIntervals.push(snapshot.timestampMs - frames[frameIndex - 1].timestampMs);

        profile = calibrator.update(snapshot, pipeline.dodgeZone, postureModule.EXIT_DODGE_SW) ?? profile;
        const output = pipeline.update(snapshot, profile);
        if (output.controls.trackingState === 'tracked') {
          report.trackedFrames += 1;
          trackedFrames += 1;
        }
        if (output.swingTracking.scaleReady) {
          report.scaleReadyFrames += 1;
          scaleReadyFrames += 1;
        }

        const currentDiagnostics = pipeline.punchDiagnostics;
        for (const hand of ['left', 'right']) {
          for (const key of diagnosticKeys) {
            report.rejections[hand][key] += currentDiagnostics[hand][key] - previousDiagnostics[hand][key];
          }
          const signal = currentDiagnostics[hand].lastOnsetSignal;
          if (signal?.atMs === snapshot.timestampMs) {
            const peaks = report.gatePeaks[hand];
            peaks.lateral = Math.max(peaks.lateral, Math.abs(signal.lateralSpeed));
            peaks.vertical = Math.max(peaks.vertical, signal.verticalSpeed);
            peaks.forward = Math.max(peaks.forward, signal.forwardSpeed);
            peaks.elbowOpening = Math.max(peaks.elbowOpening, signal.elbowOpeningRate);
            peaks.motion = Math.max(
              peaks.motion,
              Math.hypot(signal.lateralSpeed, signal.verticalSpeed, signal.forwardSpeed),
            );
          }
        }
        previousDiagnostics = currentDiagnostics;

        for (const event of output.events) {
          if (event.type === 'punch-start') {
            reportFor(event.timestampMs - startMs)?.onsets.push({
              hand: event.hand,
              atMs: Math.round(event.timestampMs - startMs),
            });
          } else if (event.type === 'punch') {
            const eventReport = reportFor((event.peakTimestampMs ?? event.timestampMs) - startMs);
            eventReport?.punches.push({
              hand: event.hand,
              timestampMs: event.timestampMs,
              peakTimestampMs: event.peakTimestampMs,
              kind: event.punchKind ?? 'unknown',
              target: event.punchTargetZone ?? 'unknown',
              peakAtMs: Math.round((event.peakTimestampMs ?? event.timestampMs) - startMs),
              confirmationLagMs: Math.round(event.timestampMs - (event.peakTimestampMs ?? event.timestampMs)),
              forwardTravel: Number(event.measurement?.forwardTravel?.toFixed(3)),
              lateralExcursion: Number(event.measurement?.lateralExcursion?.toFixed(3)),
              verticalRise: Number(event.measurement?.verticalRise?.toFixed(3)),
              pathLength: Number(event.measurement?.pathLength?.toFixed(3)),
              netDisplacement: Number(event.measurement?.netDisplacement?.toFixed(3)),
              durationMs: event.measurement?.durationMs,
              maxElbowCosine: Number(event.measurement?.maxElbowCosine?.toFixed(3)),
              contact: event.measurement
                ? {
                    lateral: Number(event.measurement.contact.lateral.toFixed(3)),
                    vertical: Number(event.measurement.contact.vertical.toFixed(3)),
                    forward: Number(event.measurement.contact.forward.toFixed(3)),
                  }
                : undefined,
            });
          } else if (event.type === 'punch-rejected') {
            const eventReport = reportFor(event.timestampMs - startMs);
            eventReport?.attempts.push({
              hand: event.hand,
              reason: event.reason,
              atMs: Math.round(event.timestampMs - startMs),
            });
          }
        }
      }

      const percentile = (values, p) => {
        if (!values.length) return undefined;
        const sorted = [...values].sort((a, b) => a - b);
        return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
      };
      const summaries = [...reports.values()].map((report) => {
        const durationMs = report.timestamps.length > 1 ? report.timestamps.at(-1) - report.timestamps[0] : 0;
        const sequence = scoringModule.scorePunchSequence(report.expectedHands, report.expectedReps, report.punches);
        const cueAgreement = scoringModule.scorePunchCueAgreement(report.kind, report.expectedReps, sequence.punches);
        report.nextExpectedHandIndex = sequence.nextExpectedHandIndex;
        const punches = sequence.punches.map(({ timestampMs, peakTimestampMs, ...punch }) => punch);
        return {
          index: report.index,
          kind: report.kind,
          prompt: report.prompt,
          expectedReps: report.expectedReps,
          expectedHands: report.expectedHands,
          expectedSequenceConfirmations: sequence.expectedSequenceConfirmations,
          correctHandConfirmations: sequence.correctHandConfirmations,
          cueAgreement,
          wrongHandConfirmations: punches.filter(({ sequenceResult }) => sequenceResult === 'wrong-hand').length,
          extraConfirmations: punches.filter(({ sequenceResult }) => sequenceResult === 'extra').length,
          falsePositiveConfirmations: punches.filter(({ sequenceResult }) => sequenceResult === 'false-positive')
            .length,
          expectedSequenceComplete:
            report.expectedReps > 0 &&
            (report.expectedHands.length > 0
              ? report.nextExpectedHandIndex === report.expectedHands.length
              : punches.length >= report.expectedReps),
          frames: report.frames,
          effectiveQps: durationMs > 0 ? Number((((report.frames - 1) * 1000) / durationMs).toFixed(2)) : 0,
          trackedPct: report.frames ? Number(((report.trackedFrames * 100) / report.frames).toFixed(1)) : 0,
          scaleReadyPct: report.frames ? Number(((report.scaleReadyFrames * 100) / report.frames).toFixed(1)) : 0,
          poseDelayMedianMs: percentile(report.delays, 0.5),
          poseDelayP95Ms: percentile(report.delays, 0.95),
          gatePeaks: report.gatePeaks,
          onsets: report.onsets,
          punches,
          attempts: report.attempts,
          rejectionReasons: report.rejections,
        };
      });
      const punchSegments = summaries.filter(({ expectedReps }) => expectedReps > 0);
      const negativeSegments = summaries.filter(({ expectedReps }) => expectedReps === 0);
      const totalExpected = punchSegments.reduce((sum, segment) => sum + segment.expectedReps, 0);
      const expectedHandPunches = punchSegments.reduce((sum, segment) => sum + segment.expectedHands.length, 0);
      const totalConfirmed = punchSegments.reduce((sum, segment) => sum + segment.punches.length, 0);
      const expectedSequenceConfirmations = punchSegments.reduce(
        (sum, segment) => sum + segment.expectedSequenceConfirmations,
        0,
      );
      const wrongHandConfirmations = punchSegments.reduce((sum, segment) => sum + segment.wrongHandConfirmations, 0);
      const correctHandConfirmations = punchSegments.reduce(
        (sum, segment) => sum + segment.correctHandConfirmations,
        0,
      );
      const extraConfirmations = punchSegments.reduce((sum, segment) => sum + segment.extraConfirmations, 0);
      const falseConfirmed = negativeSegments.reduce((sum, segment) => sum + segment.punches.length, 0);
      const byKind = Object.fromEntries(
        [...new Set(punchSegments.map(({ kind }) => kind))].map((kind) => {
          const sameKind = punchSegments.filter((segment) => segment.kind === kind);
          const punches = sameKind.flatMap((segment) => segment.punches);
          const expectedReps = sameKind.reduce((sum, segment) => sum + segment.expectedReps, 0);
          return [
            kind,
            {
              windows: sameKind.length,
              windowsWithPunch: sameKind.filter((segment) => segment.punches.length > 0).length,
              confirmations: sameKind.reduce((sum, segment) => sum + segment.punches.length, 0),
              expectedSequenceConfirmations: sameKind.reduce(
                (sum, segment) => sum + segment.expectedSequenceConfirmations,
                0,
              ),
              cueAgreement: scoringModule.scorePunchCueAgreement(kind, expectedReps, punches),
              detectedTypes: punches.map(({ kind: detected }) => detected),
            },
          ];
        }),
      );
      const firstMs = frames[0]?.timestampMs ?? 0;
      const lastMs = frames.at(-1)?.timestampMs ?? firstMs;
      const compact = overrides.compact === '1';
      const segmentOutput = summaries.map((segment) =>
        compact
          ? {
              index: segment.index,
              expected: segment.kind,
              expectedHands: segment.expectedHands,
              expectedSequenceComplete: segment.expectedSequenceComplete,
              expectedSequenceConfirmations: segment.expectedSequenceConfirmations,
              cueAgreement: segment.cueAgreement,
              extraConfirmations: segment.extraConfirmations,
              falsePositiveConfirmations: segment.falsePositiveConfirmations,
              onsetCount: segment.onsets.length,
              rejectedAttempts: segment.attempts.map(({ hand, reason }) => `${hand}.${reason}`),
              punches: segment.punches.map(
                ({
                  hand,
                  matchesExpectedHand,
                  sequenceResult,
                  kind,
                  target,
                  forwardTravel,
                  lateralExcursion,
                  verticalRise,
                  pathLength,
                  maxElbowCosine,
                }) => ({
                  hand,
                  matchesExpectedHand,
                  sequenceResult,
                  kind,
                  target,
                  forwardTravel,
                  lateralExcursion,
                  verticalRise,
                  pathLength,
                  maxElbowCosine,
                }),
              ),
            }
          : {
              index: segment.index,
              expected: segment.kind,
              expectedHands: segment.expectedHands,
              expectedSequenceComplete: segment.expectedSequenceComplete,
              expectedSequenceConfirmations: segment.expectedSequenceConfirmations,
              cueAgreement: segment.cueAgreement,
              correctHandConfirmations: segment.correctHandConfirmations,
              wrongHandConfirmations: segment.wrongHandConfirmations,
              extraConfirmations: segment.extraConfirmations,
              falsePositiveConfirmations: segment.falsePositiveConfirmations,
              qps: segment.effectiveQps,
              trackedPct: segment.trackedPct,
              gatePeaks: Object.fromEntries(
                Object.entries(segment.gatePeaks).map(([hand, peaks]) => [
                  hand,
                  Object.fromEntries(Object.entries(peaks).map(([key, value]) => [key, Number(value.toFixed(3))])),
                ]),
              ),
              onsets: segment.onsets.map(({ hand }) => hand),
              attempts: segment.attempts,
              punches: segment.punches.map(
                ({
                  hand,
                  matchesExpectedHand,
                  sequenceResult,
                  kind,
                  target,
                  confirmationLagMs,
                  forwardTravel,
                  lateralExcursion,
                  verticalRise,
                  pathLength,
                  netDisplacement,
                  durationMs,
                  maxElbowCosine,
                  contact,
                }) => ({
                  hand,
                  matchesExpectedHand,
                  sequenceResult,
                  kind,
                  target,
                  lagMs: confirmationLagMs,
                  forwardTravel,
                  lateralExcursion,
                  verticalRise,
                  pathLength,
                  netDisplacement,
                  durationMs,
                  maxElbowCosine,
                  contact,
                }),
              ),
              rejected: Object.entries(segment.rejectionReasons).flatMap(([hand, counts]) =>
                Object.entries(counts)
                  .filter(([, count]) => count > 0)
                  .map(([reason, count]) => `${hand}.${reason}:${count}`),
              ),
            },
      );

      process.stdout.write(
        `${JSON.stringify(
          {
            file: path.basename(recordingPath),
            delegate: recording.source.delegate,
            frames: frames.length,
            durationMs: Math.round(lastMs - firstMs),
            effectiveQps:
              frames.length > 1 ? Number((((frames.length - 1) * 1000) / (lastMs - firstMs)).toFixed(2)) : 0,
            frameGapMs: {
              median: percentile(allIntervals, 0.5),
              p90: percentile(allIntervals, 0.9),
              p95: percentile(allIntervals, 0.95),
              max: Math.max(...allIntervals),
            },
            poseDelayMs: { median: percentile(allDelays, 0.5), p95: percentile(allDelays, 0.95) },
            tracking: {
              trackedPct: frames.length ? Number(((trackedFrames * 100) / frames.length).toFixed(1)) : 0,
              scaleReadyPct: frames.length ? Number(((scaleReadyFrames * 100) / frames.length).toFixed(1)) : 0,
            },
            thresholds: { ...detectorModule.PUNCH_THRESHOLDS },
            effectiveConfirmTravel: confirmTravel,
            captureMode: diagnostics.captureMode,
            script: diagnostics.script,
            buildRevision: diagnostics.buildRevision,
            score: {
              expectedPunches: totalExpected,
              expectedHandPunches,
              windowsWithConfirmation: punchSegments.filter(({ punches }) => punches.length > 0).length,
              confirmedInPunchWindows: totalConfirmed,
              expectedSequenceConfirmations,
              correctHandConfirmations,
              wrongHandConfirmations,
              extraConfirmations,
              windowsWithExpectedHand: punchSegments.filter(
                ({ expectedHands, correctHandConfirmations }) =>
                  expectedHands.length > 0 && correctHandConfirmations > 0,
              ).length,
              windowsWithHandCue: punchSegments.filter(({ expectedHands }) => expectedHands.length > 0).length,
              windowsWithCompleteExpectedSequence: punchSegments.filter(
                ({ expectedSequenceComplete }) => expectedSequenceComplete,
              ).length,
              falseConfirmedInNegativeWindows: falseConfirmed,
            },
            byExpectedKind: byKind,
            segments: segmentOutput,
          },
          null,
          2,
        )}\n`,
      );
    }
  } finally {
    await server.close();
  }
}
