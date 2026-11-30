#!/usr/bin/env node
import { readFile } from 'node:fs/promises';

const inputPath = process.argv[2];
if (!inputPath) {
  console.error('Usage: node scripts/analyze-boxing-trace.mjs <boxing-trace.json>');
  process.exit(2);
}

let trace;
try {
  trace = JSON.parse(await readFile(inputPath, 'utf8'));
} catch (error) {
  console.error(`Could not read boxing trace: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

if (![1, 2, 3].includes(trace?.schemaVersion) || trace?.sport !== 'boxing' || !Array.isArray(trace?.events)) {
  console.error('Unsupported boxing trace: expected schemaVersion 1, 2, or 3, sport "boxing", and an events array.');
  process.exit(2);
}

const events = trace.events.filter((event) => event && typeof event === 'object');
const pipeline = events.filter((event) => event.stream === 'pipeline');
const suppressions = events.filter((event) => event.stream === 'suppression');
const detectorEvents = events.filter((event) => event.stream === 'detector');
const game = events.filter((event) => event.stream === 'game' && event.event && typeof event.event === 'object');
const gameEvents = game.map(({ event }) => event);

function countBy(items, keyOf) {
  const counts = new Map();
  for (const item of items) {
    const key = keyOf(item) ?? 'unknown';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => String(a).localeCompare(String(b)));
}

function printCounts(label, entries) {
  console.log(`${label}: ${entries.length ? entries.map(([key, count]) => `${key}=${count}`).join(', ') : 'none'}`);
}

function percentile(values, fraction) {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  // Linear interpolation over the ordered sample (R-7), including the mean of even medians.
  const index = (sorted.length - 1) * fraction;
  const lowerIndex = Math.floor(index);
  const upperIndex = Math.ceil(index);
  const lower = sorted[lowerIndex];
  const upper = sorted[upperIndex];
  return lower + (upper - lower) * (index - lowerIndex);
}

function printLatency(label, values) {
  if (!values.length) {
    console.log(`${label}: unavailable`);
    return;
  }
  console.log(
    `${label}: median ${percentile(values, 0.5).toFixed(1)} ms, p95 ${percentile(values, 0.95).toFixed(1)} ms, n=${values.length}`,
  );
}

const pipelinePunches = pipeline.filter((event) => event.type === 'punch' && Number.isFinite(event.actionId));
const terminalByAction = new Map();
for (const event of gameEvents) {
  if (!Number.isFinite(event.actionId)) continue;
  if (event.type === 'verdict' || event.type === 'ignored') terminalByAction.set(event.actionId, event);
}

const punchToDecisionMs = [];
const unmatchedPunchIds = [];
for (const punch of pipelinePunches) {
  const decision = terminalByAction.get(punch.actionId);
  if (!decision) unmatchedPunchIds.push(punch.actionId);
  else if (Number.isFinite(decision.observedAtMs) && Number.isFinite(punch.peakAtMs)) {
    punchToDecisionMs.push(decision.observedAtMs - punch.peakAtMs);
  }
}
const peakToConfirmationMs = pipelinePunches
  .filter((punch) => Number.isFinite(punch.observedAtMs) && Number.isFinite(punch.peakAtMs))
  .map((punch) => punch.observedAtMs - punch.peakAtMs);
const captureToCallbackMs = pipelinePunches
  .filter((punch) => Number.isFinite(punch.observedAtMs) && Number.isFinite(punch.captureAtMs))
  .map((punch) => punch.observedAtMs - punch.captureAtMs);
const onsetToConfirmationMs = pipelinePunches
  .filter((punch) => Number.isFinite(punch.observedAtMs) && Number.isFinite(punch.onsetAtMs))
  .map((punch) => punch.observedAtMs - punch.onsetAtMs);

const verdicts = gameEvents.filter((event) => event.type === 'verdict');
const impacts = gameEvents.filter((event) => event.type === 'impact');
// Keyboard punches are no longer recorded, but archived traces still carry them, without an action id.
const correlationKey = (event) =>
  Number.isFinite(event.actionId)
    ? `camera:${event.actionId}`
    : event.source === 'keyboard' && Number.isFinite(event.captureAtMs)
      ? `keyboard:${event.hand}:${event.captureAtMs}`
      : undefined;
const verdictByAction = new Map();
for (const verdict of verdicts) {
  const key = correlationKey(verdict);
  if (key) verdictByAction.set(key, verdict);
}
const verdictToImpactMs = [];
for (const impact of impacts) {
  const verdict = verdictByAction.get(correlationKey(impact));
  if (verdict && Number.isFinite(impact.observedAtMs) && Number.isFinite(verdict.observedAtMs)) {
    verdictToImpactMs.push(impact.observedAtMs - verdict.observedAtMs);
  }
}
const impactKeys = new Set(impacts.map(correlationKey).filter(Boolean));
const resolvedWithoutImpact = verdicts.filter(
  (verdict) => ['hit', 'blocked'].includes(verdict.outcome) && !impactKeys.has(correlationKey(verdict)),
).length;

const counterEpochs = new Map();
const latestCounters = new Map();
for (const event of detectorEvents) {
  if (!Number.isInteger(event.epoch)) continue;
  const key = event.hand;
  counterEpochs.set(key, Math.max(counterEpochs.get(key) ?? 0, event.epoch));
  latestCounters.set(key, event.counters);
}

console.log(
  `Boxing trace schema ${trace.schemaVersion}; ${events.length} events; ${trace.windowMs ?? 'unknown'} ms window`,
);
printCounts(
  'Pipeline punches',
  countBy(pipeline, (event) => event.type),
);
printCounts(
  'Detector suppression',
  countBy(suppressions, (event) => event.type),
);
printCounts(
  'Game stages',
  countBy(gameEvents, (event) => event.type),
);
printCounts(
  'Game verdicts',
  countBy(verdicts, (event) => `${event.outcome}${event.reason ? `/${event.reason}` : ''}`),
);
printCounts(
  'Diagnostic counter epochs',
  [...counterEpochs].filter(([, count]) => count > 0),
);
if (trace.schemaVersion === 1) {
  console.log('Detector resets by hand: unavailable in schema version 1');
} else if (latestCounters.size === 0) {
  console.log('Detector resets by hand: unavailable (no detector snapshots)');
} else {
  printCounts(
    'Detector resets by hand',
    [...latestCounters].map(([hand, counters]) => [hand, counters.resets ?? 0]),
  );
  printCounts(
    'Resets with pending punches by hand',
    [...latestCounters].map(([hand, counters]) => [hand, counters.resetsWithPendingPunch ?? 0]),
  );
}
for (const [hand, counters] of latestCounters) {
  console.log(
    `Latest ${hand} detector counters: onsets=${counters.onsets} (speed-only=${counters.onsetSpeedOnly}, ` +
      `elbow-only=${counters.onsetElbowOnly}, both=${counters.onsetBothCues}, ` +
      `temporal-match=${counters.onsetTemporalMatches}, suppressed=${counters.onsetSuppressed}, refractory=${counters.onsetRefractory}), ` +
      `confirmed=${counters.confirmed}, ` +
      `timeouts=${counters.timedOut}, missing-extension=${counters.missingExtension}, ` +
      `missing-travel=${counters.missingTravel}, sample-gaps=${counters.sampleGaps}, invalid=${counters.invalidSamples}`,
  );
}
printLatency('Peak to detector confirmation', peakToConfirmationMs);
printLatency('Confirmation-frame capture to callback', captureToCallbackMs);
printLatency('Punch onset to detector confirmation', onsetToConfirmationMs);
printLatency('Punch peak to game disposition', punchToDecisionMs);
printLatency('Game verdict to committed impact', verdictToImpactMs);
console.log(`Hit/block verdicts with no committed impact event in this clip: ${resolvedWithoutImpact}`);
console.log(
  `Confirmed punches without a terminal game event in this clip: ${unmatchedPunchIds.length}${unmatchedPunchIds.length ? ` (action IDs ${unmatchedPunchIds.join(', ')})` : ''}`,
);
console.log('Unmatched punches may be outside fight mode or still queued when the clip ends.');
