import { useLang } from '../i18n';

export default function VisionGearFallback({ onRetry }: { onRetry?: () => void }) {
  const { tr } = useLang();
  return (
    <div className="vision-gear-fallback">
      <div
        className="vision-gear-fallback-art"
        role="img"
        aria-label={tr('Ilustração estática do capacete NerveGear', 'Static illustration of the NerveGear helmet')}
      >
        <img src="/images/vision/nervegear-cutout.webp" alt="" />
      </div>
      <p className="vision-gear-fallback-note">{tr('modelo 3D indisponível neste navegador', '3D model unavailable in this browser')}</p>
      {onRetry ? (
        <button type="button" className="vision-gear-retry" onClick={onRetry}>
          {tr('Tentar novamente', 'Try again')}
        </button>
      ) : null}
    </div>
  );
}
