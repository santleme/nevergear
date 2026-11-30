import { useEffect, useState } from 'react';
import type { SwingDiagnostics, SwingDiagnosticRecord } from '../kinematics/actionPipeline';
import type { SwingAdjudicationDiagnostics, SwingAdjudicationRecord } from '../games/tennis/contactAdjudicator';
import { useLang } from '../i18n';

interface SwingDebugSession {
  startedAtIso: string;
  startedAtPerformanceMs: number;
}

interface Props {
  active: boolean;
  readDiagnostics: () => SwingDiagnostics;
  readAdjudications: () => SwingAdjudicationDiagnostics;
  session?: SwingDebugSession;
}

function dispositionText(disposition: SwingDiagnosticRecord['disposition'], lang: 'pt' | 'en'): string {
  const labels: Record<SwingDiagnosticRecord['disposition'], { pt: string; en: string }> = {
    emitted: { pt: 'enviado ao jogo', en: 'sent to game' },
    refractory: { pt: 'intervalo mínimo', en: 'refractory' },
    arbitration: { pt: 'arbitragem entre mãos', en: 'cross-hand arbitration' },
    'tracking-loss': { pt: 'perda de tracking', en: 'tracking loss' },
    'calibration-loss': { pt: 'calibração insuficiente', en: 'calibration unavailable' },
  };
  return labels[disposition][lang];
}

function sourceText(source: SwingAdjudicationRecord['source'], lang: 'pt' | 'en'): string {
  if (source === 'arm-motion-assist') return lang === 'pt' ? 'assistência do braço' : 'arm-motion assist';
  if (source === 'tutorial') return lang === 'pt' ? 'aquecimento' : 'tutorial';
  return lang === 'pt' ? 'pose' : 'pose';
}

function handText(hand: SwingDiagnosticRecord['hand'], lang: 'pt' | 'en'): string {
  const labels = { left: { pt: 'mão esquerda', en: 'left hand' }, right: { pt: 'mão direita', en: 'right hand' } };
  return labels[hand][lang];
}

function vectorText(vector: { x: number; y: number; z: number } | undefined): string {
  if (!vector) return '—';
  return `${vector.x.toFixed(2)} / ${vector.y.toFixed(2)} / ${vector.z.toFixed(2)}`;
}

function adjudicationText(record: SwingAdjudicationRecord, lang: 'pt' | 'en'): string {
  if (record.result === 'contact') {
    const direction = record.direction;
    const directionText =
      lang === 'pt'
        ? direction === 'cross'
          ? 'cruzada'
          : direction === 'line'
            ? 'paralela'
            : direction === 'serve'
              ? 'saque'
              : direction === 'center'
                ? 'centro'
                : '—'
        : (direction ?? '—');
    const bandText =
      record.powerBand === 'light'
        ? lang === 'pt'
          ? 'leve'
          : 'light'
        : record.powerBand === 'medium'
          ? lang === 'pt'
            ? 'média'
            : 'medium'
          : record.powerBand === 'strong'
            ? lang === 'pt'
              ? 'forte'
              : 'strong'
            : '—';
    return `${lang === 'pt' ? 'contato' : 'contact'} · ${directionText} · ${bandText} · spin ${record.spin ?? '—'}`;
  }
  if (record.result === 'whiff') {
    const labels: Record<string, { pt: string; en: string }> = {
      early: { pt: 'cedo', en: 'early' },
      late: { pt: 'tarde', en: 'late' },
      'out-of-reach': { pt: 'fora de alcance', en: 'out of reach' },
      'dead-ball': { pt: 'bola morta', en: 'dead ball' },
    };
    return `${lang === 'pt' ? 'whiff' : 'whiff'} · ${labels[record.reason ?? '']?.[lang] ?? record.reason ?? '—'}`;
  }
  if (record.result === 'tutorial') return lang === 'pt' ? 'aquecimento' : 'tutorial';
  const reasons: Record<string, { pt: string; en: string }> = {
    'pause-boundary': { pt: 'pausa', en: 'pause boundary' },
    'rally-not-active': { pt: 'rally inativo', en: 'rally not active' },
    'older-than-last-hit': { pt: 'swing antigo', en: 'stale swing' },
    'ball-not-contactable': { pt: 'bola indisponível', en: 'ball unavailable' },
    'point-already-ended': { pt: 'ponto encerrado', en: 'point ended' },
    'serve-not-active': { pt: 'saque inativo', en: 'serve not active' },
    'toss-not-released': { pt: 'toss não lançado', en: 'toss not released' },
    'toss-hand-used': { pt: 'mão do toss', en: 'toss hand' },
    'adjudicator-ignore': { pt: 'sem timing válido', en: 'no valid timing' },
  };
  return `${lang === 'pt' ? 'ignorado' : 'ignored'} · ${reasons[record.reason ?? '']?.[lang] ?? record.reason ?? '—'}`;
}

function downloadReport(
  diagnostics: SwingDiagnostics,
  adjudications: SwingAdjudicationDiagnostics,
  session?: SwingDebugSession,
): void {
  const payload = {
    schemaVersion: 1,
    sport: 'tennis',
    exportedAt: new Date().toISOString(),
    sessionStartedAt: session?.startedAtIso ?? null,
    timestampClock: 'PoseSnapshot.timestampMs uses the browser performance timeline.',
    privacy: {
      includesVideo: false,
      includesRawPoseLandmarks: false,
      includesOnlySwingSummaries: true,
    },
    diagnostics: {
      ...diagnostics,
      recent: diagnostics.recent.map((record) => ({
        ...record,
        elapsedSinceSessionStartMs: session
          ? Math.round(record.peakTimestampMs - session.startedAtPerformanceMs)
          : null,
      })),
    },
    adjudications,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  const datePart = (session?.startedAtIso ?? new Date().toISOString()).replace(/[:.]/g, '-');
  link.href = url;
  link.download = `tennis-swing-diagnostics-${datePart}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Match-scoped swing adjudication metrics, opt-in with `?swingDebug=1`. */
export function SwingDebugOverlay({ active, readDiagnostics, readAdjudications, session }: Props) {
  const { lang, tr } = useLang();
  const [diagnostics, setDiagnostics] = useState(readDiagnostics);
  const [adjudications, setAdjudications] = useState(readAdjudications);

  useEffect(() => {
    setDiagnostics(readDiagnostics());
    setAdjudications(readAdjudications());
    if (!active) return;
    const timer = window.setInterval(() => {
      setDiagnostics(readDiagnostics());
      setAdjudications(readAdjudications());
    }, 250);
    return () => window.clearInterval(timer);
  }, [active, readDiagnostics, readAdjudications]);

  const recent = diagnostics.recent.slice(-6).reverse();
  const adjudicationsByEventId = new Map(adjudications.recent.map((record) => [record.eventId, record]));
  const recentAdjudications = adjudications.recent.slice(-4).reverse();
  return (
    <aside className="swing-debug" aria-label={tr('Diagnóstico dos swings', 'Swing diagnostics')}>
      <header>
        <strong>{tr('Diagnóstico do tênis', 'Tennis diagnostics')}</strong>
        <span>{tr('sessão atual', 'current session')}</span>
      </header>
      <dl>
        <dt>{tr('confirmados', 'confirmed')}</dt>
        <dd>{diagnostics.confirmed}</dd>
        <dt>{tr('enviados ao jogo', 'sent to game')}</dt>
        <dd>{diagnostics.emitted}</dd>
        <dt>{tr('rejeitados pelo intervalo', 'rejected by refractory')}</dt>
        <dd>{diagnostics.suppressedByRefractory}</dd>
        <dt>{tr('rejeitados pela arbitragem', 'rejected by arbitration')}</dt>
        <dd>{diagnostics.suppressedByArbitration}</dd>
        <dt>{tr('perda de tracking / escala', 'tracking / scale loss')}</dt>
        <dd>
          {diagnostics.droppedByTrackingLoss} / {diagnostics.droppedByCalibration}
        </dd>
        <dt>{tr('janelas abortadas', 'aborted windows')}</dt>
        <dd>
          {diagnostics.pendingAbortedByTrackingLoss} / {diagnostics.pendingAbortedByCalibration}
        </dd>
        <dt>{tr('recebidos pelo jogo (pose + tutorial)', 'received by game (pose + tutorial)')}</dt>
        <dd>{adjudications.handledPipelineEvents}</dd>
        <dt>{tr('pose / tutorial', 'pose / tutorial')}</dt>
        <dd>
          {adjudications.received} / {adjudications.tutorials}
        </dd>
        <dt>{tr('assistências de braço', 'arm assists')}</dt>
        <dd>{adjudications.armAssists}</dd>
        <dt>{tr('contato / whiff / ignorado · pose', 'contact / whiff / ignored · pose')}</dt>
        <dd>
          {adjudications.contacts} / {adjudications.whiffs} / {adjudications.ignored}
        </dd>
        <dt>{tr('contato / whiff / ignorado · assistência', 'contact / whiff / ignored · assist')}</dt>
        <dd>
          {adjudications.armAssistContacts} / {adjudications.armAssistWhiffs} / {adjudications.armAssistIgnored}
        </dd>
      </dl>
      <strong className="swing-debug-recent-title">
        {tr('últimos candidatos confirmados', 'latest confirmed candidates')}
      </strong>
      {recent.length > 0 ? (
        <ol>
          {recent.map((record) => (
            <li key={record.id}>
              <span>
                {session ? `+${((record.peakTimestampMs - session.startedAtPerformanceMs) / 1000).toFixed(1)}s · ` : ''}
                {handText(record.hand, lang)} · {record.side} · {dispositionText(record.disposition, lang)}
                {record.eventId === undefined ? '' : ` #${record.eventId}`}
                {record.eventId !== undefined && adjudicationsByEventId.has(record.eventId)
                  ? ` → ${adjudicationText(adjudicationsByEventId.get(record.eventId)!, lang)}`
                  : record.disposition === 'emitted'
                    ? ` → ${tr('aguardando jogo', 'awaiting game')}`
                    : ''}
              </span>
              <small>
                power01 {record.power01.toFixed(2)} · {tr('vetor x/y/z', 'vector x/y/z')}{' '}
                {vectorText(record.measurement?.direction)} · {tr('pontuação de pose', 'pose score')}{' '}
                {record.measurement?.directionConfidence.toFixed(2) ?? '—'} · {record.measurement?.sampleCount ?? '—'}{' '}
                {tr('amostras', 'samples')} / {record.measurement?.durationMs.toFixed(0) ?? '—'} ms
              </small>
            </li>
          ))}
        </ol>
      ) : (
        <p>{tr('Faça alguns swings para preencher o relatório.', 'Make a few swings to populate the report.')}</p>
      )}
      {recentAdjudications.length > 0 && (
        <>
          <strong className="swing-debug-recent-title">
            {tr('últimos resultados do jogo', 'latest game outcomes')}
          </strong>
          <ol>
            {recentAdjudications.map((record) => (
              <li key={`outcome-${record.id}`}>
                <span>
                  {record.eventId === undefined ? sourceText(record.source, lang) : `#${record.eventId}`}
                  {session
                    ? ` · +${((record.peakTimestampMs - session.startedAtPerformanceMs) / 1000).toFixed(1)}s`
                    : ''}
                  {' · '}
                  {record.hand ? handText(record.hand, lang) : '—'} · {record.side} · {adjudicationText(record, lang)}
                </span>
                <small>
                  {record.timingErrorMs === undefined
                    ? ''
                    : `${tr('erro de timing', 'timing error')} ${record.timingErrorMs.toFixed(0)} ms · `}
                  {record.serveTarget
                    ? `${tr('alvo do saque x/z', 'serve target x/z')} ${record.serveTarget.x.toFixed(2)} / ${record.serveTarget.z.toFixed(2)} · `
                    : record.aimX === undefined
                      ? ''
                      : `aimX ${record.aimX.toFixed(2)} · `}
                  {record.quality01 === undefined ? '' : `${tr('qualidade', 'quality')} ${record.quality01.toFixed(2)}`}
                </small>
              </li>
            ))}
          </ol>
        </>
      )}
      <button type="button" onClick={() => downloadReport(readDiagnostics(), readAdjudications(), session)}>
        {tr('Baixar diagnóstico JSON', 'Download JSON diagnostics')}
      </button>
      <small className="swing-debug-privacy">
        {tr(
          'Só métricas de movimento; sem vídeo ou landmarks brutos.',
          'Motion metrics only; no video or raw landmarks.',
        )}
      </small>
    </aside>
  );
}
