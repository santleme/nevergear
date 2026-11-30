// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { LangProvider } from '../src/i18n';
import type { SwingDiagnostics } from '../src/kinematics/actionPipeline';
import type { SwingAdjudicationDiagnostics } from '../src/games/tennis/contactAdjudicator';
import { SwingDebugOverlay } from '../src/ui/SwingDebugOverlay';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const adjudications = {
  received: 0,
  handledPipelineEvents: 0,
  armAssists: 0,
  contacts: 0,
  whiffs: 0,
  ignored: 0,
  armAssistContacts: 0,
  armAssistWhiffs: 0,
  armAssistIgnored: 0,
  tutorials: 0,
  recent: [],
};

const diagnostics: SwingDiagnostics = {
  confirmed: 2,
  emitted: 2,
  suppressedByRefractory: 0,
  suppressedByArbitration: 0,
  droppedByTrackingLoss: 0,
  droppedByCalibration: 0,
  pendingAbortedByTrackingLoss: 0,
  pendingAbortedByCalibration: 0,
  recent: (['left', 'right'] as const).map((hand, id) => ({
    id,
    hand,
    side: 'forehand',
    peakTimestampMs: 0,
    power01: 0.5,
    disposition: 'emitted',
    measurement: { direction: { x: 0, y: 0, z: 0 }, directionConfidence: 1, sampleCount: 3, durationMs: 90 },
  })),
};

it.each([
  ['pt', 'mão esquerda', 'mão direita'],
  ['en', 'left hand', 'right hand'],
] as const)('names the hands in %s', async (lang, left, right) => {
  localStorage.setItem('nevergear-lang', lang);
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <LangProvider>
        <SwingDebugOverlay active={false} readDiagnostics={() => diagnostics} readAdjudications={() => adjudications} />
      </LangProvider>,
    ),
  );
  expect(container.textContent).toContain(left);
  expect(container.textContent).toContain(right);
  await act(async () => root.unmount());
});

it('shows the actual serve target instead of the unused rally aim', async () => {
  localStorage.setItem('nevergear-lang', 'pt');
  const serveReport: SwingAdjudicationDiagnostics = {
    received: 1,
    handledPipelineEvents: 2,
    armAssists: 3,
    contacts: 1,
    whiffs: 0,
    ignored: 0,
    armAssistContacts: 1,
    armAssistWhiffs: 0,
    armAssistIgnored: 2,
    tutorials: 1,
    recent: [
      {
        id: 1,
        eventId: 7,
        source: 'pose-event',
        peakTimestampMs: 100,
        phase: 'player-serve',
        side: 'forehand',
        power01: 0.8,
        result: 'contact',
        timingErrorMs: 0,
        direction: 'serve',
        serveTarget: { x: -1.6, z: -4 },
        quality01: 1,
        powerBand: 'strong',
        spin: 0,
      },
    ],
  };
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <LangProvider>
        <SwingDebugOverlay active={false} readDiagnostics={() => diagnostics} readAdjudications={() => serveReport} />
      </LangProvider>,
    ),
  );
  expect(container.textContent).toContain('contato · saque · forte');
  expect(container.textContent).toContain('alvo do saque x/z -1.60 / -4.00');
  expect(container.textContent).toContain('enviados ao jogo2');
  expect(container.textContent).toContain('recebidos pelo jogo (pose + tutorial)2');
  expect(container.textContent).toContain('pose / tutorial1 / 1');
  expect(container.textContent).toContain('contato / whiff / ignorado · assistência');
  expect(container.textContent).toContain('1 / 0 / 2');
  expect(container.textContent).not.toContain('aimX');
  await act(async () => root.unmount());
});
