import { type RefObject, useEffect, useState } from 'react';
import type { ProviderStatusDetail } from '../cv/protocol';
import { useLang } from '../i18n';

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  cameraOn: boolean;
  status: string | ProviderStatusDetail;
  tracking: string;
  onStart: () => void;
  onStop: () => void;
}

export function CameraPip(props: Props) {
  const { lang, tr } = useLang();
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!props.cameraOn) setExpanded(false);
  }, [props.cameraOn]);

  return (
    <aside className={expanded ? 'cam-pip expanded' : 'cam-pip'}>
      <div className="cam-feed">
        {/* Invariant (PR #40): this <video> is never conditional; replacing it would detach
          videoRef from srcObject and break capture. Keep it mounted. */}
        <video ref={props.videoRef} autoPlay muted playsInline />
        <canvas ref={props.canvasRef} />
        {!props.cameraOn && (
          <div className="cam-empty">
            <strong>{tr('SEM SINAL', 'NO SIGNAL')}</strong>
            <small>{tr('processado neste dispositivo', 'processed on this device')}</small>
          </div>
        )}
        {props.cameraOn && <span className="tracking-chip">{localizedTracking(props.tracking, lang)}</span>}
      </div>
      <div className="cam-bar">
        {!props.cameraOn ? (
          <button type="button" className="pip-btn primary" onClick={props.onStart}>
            {tr('ATIVAR CÂMERA', 'TURN ON CAMERA')}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="pip-btn icon"
              onClick={props.onStop}
              title={tr('Desligar câmera', 'Turn off camera')}
            >
              ⏻
            </button>
            <button type="button" className="pip-btn" onClick={() => setExpanded(!expanded)}>
              {expanded ? tr('MINIMIZAR', 'MINIMIZE') : tr('AMPLIAR', 'EXPAND')}
            </button>
          </>
        )}
      </div>
      <div className="cam-status">{localizedStatus(props.status, lang)}</div>
    </aside>
  );
}

const CAMERA_STATUS_TEXT: Readonly<Record<string, { pt: string; en: string }>> = {
  'Permissão da câmera ainda não solicitada': {
    pt: 'Permissão da câmera ainda não solicitada',
    en: 'Camera permission has not been requested',
  },
  'Câmera desligada': { pt: 'Câmera desligada', en: 'Camera off' },
  'clip-save-failed': { pt: 'Não foi possível salvar o trecho.', en: 'Could not save the clip.' },
  'camera-disconnected': { pt: 'A câmera foi desconectada.', en: 'The camera was disconnected.' },
  'Auto-upgrade: the segment could not be sent.': {
    pt: 'Autoaprimoramento: não foi possível enviar o trecho.',
    en: 'Auto-upgrade: the segment could not be sent.',
  },
  'Não foi possível salvar a gravação.': {
    pt: 'Não foi possível salvar a gravação.',
    en: 'Could not save the recording.',
  },
  'Não foi possível salvar o trecho.': { pt: 'Não foi possível salvar o trecho.', en: 'Could not save the clip.' },
  'Não foi possível iniciar o modo de mão.': {
    pt: 'Não foi possível iniciar o modo de mão.',
    en: 'Could not start hand tracking.',
  },
  'Não foi possível iniciar o modo de pose.': {
    pt: 'Não foi possível iniciar o modo de pose.',
    en: 'Could not start pose tracking.',
  },
  'Não foi possível iniciar a visão.': { pt: 'Não foi possível iniciar a visão.', en: 'Could not start vision.' },
  'Prévia da câmera não está disponível.': {
    pt: 'Prévia da câmera não está disponível.',
    en: 'Camera preview is unavailable.',
  },
  'Não foi possível iniciar a câmera.': { pt: 'Não foi possível iniciar a câmera.', en: 'Could not start the camera.' },
  'A câmera não respondeu em 10 segundos.': {
    pt: 'A câmera não respondeu em 10 segundos.',
    en: 'The camera did not respond within 10 seconds.',
  },
};

function localizedStatus(value: string | ProviderStatusDetail, lang: 'pt' | 'en'): string {
  if (typeof value !== 'string') return localizedProviderStatus(value, lang);
  const exact = CAMERA_STATUS_TEXT[value];
  return exact ? exact[lang] : value;
}

function localizedProviderStatus(status: ProviderStatusDetail, lang: 'pt' | 'en'): string {
  const label =
    status.provider === 'pose'
      ? { pt: 'pose', en: 'pose', enTitle: 'Pose' }
      : { pt: 'mão', en: 'hand', enTitle: 'Hand' };

  switch (status.code) {
    case 'loading':
      return status.provider === 'pose'
        ? lang === 'pt'
          ? 'Carregando MediaPipe e modelo local…'
          : 'Loading MediaPipe and local model…'
        : lang === 'pt'
          ? 'Carregando MediaPipe Hand Landmarker e modelo local…'
          : 'Loading MediaPipe Hand Landmarker and local model…';
    case 'ready':
      return status.provider === 'pose'
        ? lang === 'pt'
          ? `MediaPipe pronto · ${status.delegate}`
          : `MediaPipe ready · ${status.delegate}`
        : lang === 'pt'
          ? `Hand Landmarker pronto · ${status.delegate}`
          : `Hand Landmarker ready · ${status.delegate}`;
    case 'capturing':
      return lang === 'pt'
        ? `MediaPipe pronto · ${status.delegate} · capturando`
        : `MediaPipe ready · ${status.delegate} · capturing`;
    case 'fallback':
      if (status.reason === 'gpu-slow') {
        return lang === 'pt'
          ? `GPU lento (mediana ${status.medianMs ?? '—'} ms/frame)`
          : `GPU is slow (median ${status.medianMs ?? '—'} ms/frame)`;
      }
      return lang === 'pt'
        ? `GPU falhou; rastreamento de ${label.pt} usando CPU.`
        : `GPU failed; ${label.en} tracking is using the CPU.`;
    case 'frame-dropped':
      return lang === 'pt' ? 'CPU ativo; frame da troca descartado.' : 'CPU is active; transition frame dropped.';
    case 'error':
      switch (status.reason) {
        case 'model-load-failed':
          return lang === 'pt'
            ? `Falha ao carregar o modelo de ${label.pt} (${status.httpStatus ?? 'erro'}).`
            : `Could not load the ${label.en} model (${status.httpStatus ?? 'error'}).`;
        case 'fallback-failed':
          if (status.httpStatus !== undefined) {
            return lang === 'pt'
              ? `Não foi possível iniciar o rastreamento de ${label.pt} em GPU nem em CPU (modelo CPU HTTP ${status.httpStatus}).`
              : `Could not start ${label.en} tracking on the GPU or CPU (CPU model HTTP ${status.httpStatus}).`;
          }
          return lang === 'pt'
            ? `Não foi possível iniciar o rastreamento de ${label.pt} em GPU nem em CPU.`
            : `Could not start ${label.en} tracking on the GPU or CPU.`;
        case 'provider-initialization-failed':
          return lang === 'pt'
            ? `Não foi possível inicializar o rastreamento de ${label.pt}.`
            : `Could not initialize ${label.en} tracking.`;
        case 'provider-not-ready':
          return lang === 'pt'
            ? `O rastreador de ${label.pt} não está pronto.`
            : `The ${label.en} tracker is not ready.`;
        case 'inference-failed':
          return lang === 'pt' ? `Falha no rastreamento de ${label.pt}.` : `${label.enTitle} tracking failed.`;
        case 'frame-dropped':
          return lang === 'pt' ? 'CPU ativo; frame da troca descartado.' : 'CPU is active; transition frame dropped.';
        case 'initialization-timeout':
          return lang === 'pt'
            ? `A inicialização do rastreamento de ${label.pt} excedeu 30 segundos.`
            : `${label.enTitle} tracking initialization timed out after 30 seconds.`;
        case 'worker-crashed':
          return lang === 'pt' ? `Falha no worker de ${label.pt}.` : `${label.enTitle} worker failed.`;
        case 'capture-failed':
          return lang === 'pt'
            ? `Falha ao capturar frames para ${label.pt}.`
            : `Could not capture frames for ${label.en} tracking.`;
      }
  }

  const unreachable: never = status;
  return unreachable;
}

const ACTIVITY_LABELS: Readonly<Record<string, { pt: string; en: string }>> = {
  PARADO: { pt: 'PARADO', en: 'IDLE' },
  IDLE: { pt: 'PARADO', en: 'IDLE' },
  CORRIDA: { pt: 'CORRIDA', en: 'RUNNING' },
  RUNNING: { pt: 'CORRIDA', en: 'RUNNING' },
  RAQUETE: { pt: 'RAQUETE', en: 'SWINGING' },
  SWINGING: { pt: 'RAQUETE', en: 'SWINGING' },
  LUTA: { pt: 'LUTA', en: 'FIGHTING' },
  FIGHTING: { pt: 'LUTA', en: 'FIGHTING' },
};

function localizedTracking(value: string, lang: 'pt' | 'en'): string {
  if (value === 'SEM POSE' || value === 'NO POSE') return lang === 'pt' ? 'SEM POSE' : 'NO POSE';
  if (value === 'PROCURANDO' || value === 'SEARCHING') return lang === 'pt' ? 'PROCURANDO' : 'SEARCHING';

  const parts = value.split(' · ');
  const head = parts[0];
  if (head === 'TRACKING' || head === 'RASTREANDO') {
    const prefix = lang === 'pt' ? 'RASTREANDO' : 'TRACKING';
    const localizedParts = parts.slice(1).map((part) => {
      const activity = ACTIVITY_LABELS[part];
      if (activity) return activity[lang];
      const rate = part.match(/^(\d+)\s+(?:q\/s|fps)\s+(CPU|GPU)$/);
      if (rate) return `${rate[1]} ${lang === 'pt' ? 'q/s' : 'fps'} ${rate[2]}`;
      return part;
    });
    return localizedParts.length ? `${prefix} · ${localizedParts.join(' · ')}` : prefix;
  }

  return value;
}
