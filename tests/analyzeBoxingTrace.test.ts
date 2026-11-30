import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

function analyze(recording: unknown) {
  const directory = mkdtempSync(join(tmpdir(), 'boxing-trace-test-'));
  const input = join(directory, 'trace.json');
  writeFileSync(input, JSON.stringify(recording));
  try {
    return spawnSync(process.execPath, [resolve('scripts/analyze-boxing-trace.mjs'), input], { encoding: 'utf8' });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('boxing trace analyzer', () => {
  it('interpolates the median for an even number of latency samples', () => {
    const result = analyze({
      schemaVersion: 2,
      sport: 'boxing',
      events: [
        {
          stream: 'pipeline',
          type: 'punch',
          observedAtMs: 28,
          captureAtMs: 0,
          actionId: 1,
          hand: 'left',
          onsetAtMs: 0,
          peakAtMs: 0,
          power01: 0.5,
        },
        {
          stream: 'pipeline',
          type: 'punch',
          observedAtMs: 150,
          captureAtMs: 0,
          actionId: 2,
          hand: 'right',
          onsetAtMs: 0,
          peakAtMs: 0,
          power01: 0.5,
        },
      ],
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Confirmation-frame capture to callback: median 89.0 ms, p95 143.9 ms, n=2');
  });

  it('still pairs the verdicts and impacts of archived keyboard punches', () => {
    const keyboard = { actionId: null, hand: 'left', source: 'keyboard', captureAtMs: 10 };
    const result = analyze({
      schemaVersion: 3,
      sport: 'boxing',
      events: [
        { stream: 'game', event: { ...keyboard, type: 'verdict', observedAtMs: 20 } },
        { stream: 'game', event: { ...keyboard, type: 'impact', observedAtMs: 60 } },
      ],
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/median 40\.0 ms, p95 40\.0 ms, n=1/);
  });

  it('keeps reading schema 1 traces and marks reset totals unavailable', () => {
    const result = analyze({ schemaVersion: 1, sport: 'boxing', events: [] });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Detector resets by hand: unavailable in schema version 1');
  });

  it('reads schema 3 detector reset snapshots without a camera capture timestamp', () => {
    const result = analyze({
      schemaVersion: 3,
      sport: 'boxing',
      events: [
        {
          stream: 'detector',
          type: 'counters',
          observedAtMs: 100,
          captureAtMs: null,
          hand: 'right',
          epoch: 0,
          counters: { resets: 1, resetsWithPendingPunch: 1 },
        },
      ],
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Detector resets by hand: right=1');
    expect(result.stdout).toContain('Resets with pending punches by hand: right=1');
  });
});
