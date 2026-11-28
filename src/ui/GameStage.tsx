import { useCallback, useEffect, useRef, useState } from 'react';
import { useLang, type Bilingual } from '../i18n';

type StageSport = {
  id: 'atletismo' | 'tenis' | 'boxe';
  title: Bilingual;
};

type VideoSlot = {
  name: 'alpha' | 'beta';
  sportIndex: number;
  version: number;
};

const STAGE_SPORTS: StageSport[] = [
  { id: 'atletismo', title: { pt: 'Atletismo', en: 'Athletics' } },
  { id: 'tenis', title: { pt: 'Tênis', en: 'Tennis' } },
  { id: 'boxe', title: { pt: 'Boxe', en: 'Boxing' } },
];

const CROSSFADE_MS = 600;
const ROTATION_CLEANUP_MS = CROSSFADE_MS + 80;
const END_EPSILON_S = 0.001;
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function readReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(readReducedMotion);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    const sync = () => setReduced(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  return reduced;
}

function sportSources(id: StageSport['id']) {
  return {
    webm: `/palco/${id}.webm`,
    mp4: `/palco/${id}.mp4`,
    poster: `/palco/${id}.jpg`,
  };
}

export default function GameStage() {
  const { tr } = useLang();
  const reducedMotion = useReducedMotion();
  const sectionRef = useRef<HTMLElement>(null);
  const videoElementsRef = useRef<(HTMLVideoElement | null)[]>([null, null]);
  const [hasEntered, setHasEntered] = useState(false);
  const [inView, setInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => !document.hidden);
  const [pausedByUser, setPausedByUser] = useState(reducedMotion);

  // Dois slots fixos alternam frente e preparação: o slot de trás já carrega o
  // próximo esporte. O estado React desenha; os refs são a leitura síncrona dos
  // eventos de mídia e do timer do crossfade.
  const [slots, setSlotsState] = useState<VideoSlot[]>([
    { name: 'alpha', sportIndex: 0, version: 0 },
    { name: 'beta', sportIndex: 1, version: 1 },
  ]);
  const slotsRef = useRef(slots);
  const nextVersionRef = useRef(2);
  const [frontSlot, setFrontSlotState] = useState(0);
  const frontSlotRef = useRef(0);
  const failedSportsRef = useRef(new Set<number>());
  const [failedCount, setFailedCount] = useState(0);
  const [crossfading, setCrossfading] = useState(false);
  const crossfadingRef = useRef(false);
  const rotationGenerationRef = useRef(0);
  const rotationTimerRef = useRef(0);

  const allFailed = failedCount >= STAGE_SPORTS.length;
  const activeSlot = slots[frontSlot];
  const activeSport = STAGE_SPORTS[activeSlot.sportIndex];
  const activeSources = sportSources(activeSport.id);

  const writeSlots = (nextSlots: VideoSlot[]) => {
    slotsRef.current = nextSlots;
    setSlotsState(nextSlots);
  };

  const assignSlot = (slotIndex: number, sportIndex: number) => {
    const version = nextVersionRef.current;
    nextVersionRef.current += 1;
    writeSlots(slotsRef.current.map((slot, index) => (index === slotIndex ? { ...slot, sportIndex, version } : slot)));
  };

  const writeFrontSlot = (slotIndex: number) => {
    frontSlotRef.current = slotIndex;
    setFrontSlotState(slotIndex);
  };

  const writeCrossfading = (value: boolean) => {
    crossfadingRef.current = value;
    setCrossfading(value);
  };

  const findNextSport = (afterSportIndex: number) => {
    for (let step = 1; step <= STAGE_SPORTS.length; step += 1) {
      const candidate = (afterSportIndex + step) % STAGE_SPORTS.length;
      if (!failedSportsRef.current.has(candidate)) return candidate;
    }
    return null;
  };

  const finishRotation = (promotedSlot: number, retiredSlot: number, generation: number) => {
    if (generation !== rotationGenerationRef.current) return;
    writeCrossfading(false);
    videoElementsRef.current[retiredSlot]?.pause();
    const promotedSport = slotsRef.current[promotedSlot].sportIndex;
    const nextSport = findNextSport(promotedSport);
    if (nextSport !== null) assignSlot(retiredSlot, nextSport);
  };

  const rotateToHiddenSlot = () => {
    if (crossfadingRef.current || failedSportsRef.current.size >= STAGE_SPORTS.length) return;
    const retiringSlot = frontSlotRef.current;
    const promotedSlot = retiringSlot === 0 ? 1 : 0;
    const retiringSport = slotsRef.current[retiringSlot].sportIndex;
    const nextSport = findNextSport(retiringSport);
    if (nextSport === null) return;
    if (slotsRef.current[promotedSlot].sportIndex !== nextSport) assignSlot(promotedSlot, nextSport);

    const generation = rotationGenerationRef.current + 1;
    rotationGenerationRef.current = generation;
    writeCrossfading(true);
    writeFrontSlot(promotedSlot);
    window.clearTimeout(rotationTimerRef.current);
    rotationTimerRef.current = window.setTimeout(
      () => finishRotation(promotedSlot, retiringSlot, generation),
      ROTATION_CLEANUP_MS,
    );
  };

  const replaceFailedFront = (failedSport: number) => {
    const replacement = findNextSport(failedSport);
    if (replacement === null) return;
    const front = frontSlotRef.current;
    const backupSlot = front === 0 ? 1 : 0;
    rotationGenerationRef.current += 1;
    window.clearTimeout(rotationTimerRef.current);
    writeCrossfading(false);
    assignSlot(front, replacement);
    const backupSport = findNextSport(replacement);
    if (backupSport !== null) assignSlot(backupSlot, backupSport);
  };

  const markSportFailed = (sportIndex: number) => {
    if (!failedSportsRef.current.has(sportIndex)) {
      failedSportsRef.current.add(sportIndex);
      setFailedCount(failedSportsRef.current.size);
    }
    if (failedSportsRef.current.size >= STAGE_SPORTS.length) {
      rotationGenerationRef.current += 1;
      window.clearTimeout(rotationTimerRef.current);
      writeCrossfading(false);
    }
  };

  const handleVideoError = (slotIndex: number, sportIndex: number) => {
    if (failedSportsRef.current.has(sportIndex)) return;
    markSportFailed(sportIndex);
    if (failedSportsRef.current.size >= STAGE_SPORTS.length) return;
    if (slotIndex === frontSlotRef.current) {
      replaceFailedFront(sportIndex);
      return;
    }
    const frontSport = slotsRef.current[frontSlotRef.current].sportIndex;
    const backupSport = findNextSport(frontSport);
    if (backupSport !== null) assignSlot(slotIndex, backupSport);
  };

  const finishIfEnded = (slotIndex: number, video: HTMLVideoElement) => {
    if (slotIndex !== frontSlotRef.current || crossfadingRef.current) return;
    const { duration, currentTime } = video;
    if (!Number.isFinite(duration) || duration <= 0) return;
    if (video.ended || duration - currentTime <= END_EPSILON_S) rotateToHiddenSlot();
  };

  const requestPlay = useCallback((video: HTMLVideoElement) => {
    try {
      const playing = video.play();
      playing?.catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'NotAllowedError') setPausedByUser(true);
      });
    } catch {
      setPausedByUser(true);
    }
  }, []);

  useEffect(() => {
    if (reducedMotion) setPausedByUser(true);
  }, [reducedMotion]);

  useEffect(() => {
    const syncVisibility = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', syncVisibility);
    return () => document.removeEventListener('visibilitychange', syncVisibility);
  }, []);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return undefined;
    if (typeof window.IntersectionObserver !== 'function') {
      setHasEntered(true);
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target !== section) continue;
          setInView(entry.isIntersecting);
          if (entry.isIntersecting) setHasEntered(true);
        }
      },
      { threshold: 0.12 },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!hasEntered || allFailed) return;
    const activeVersion = slots[frontSlot]?.version;
    const activeVideo = videoElementsRef.current[frontSlot];
    if (activeVersion === undefined || !activeVideo) return;
    const shouldPlay = inView && pageVisible && !pausedByUser;
    if (shouldPlay) {
      requestPlay(activeVideo);
    } else {
      activeVideo.pause();
    }
    for (const [slotIndex, video] of videoElementsRef.current.entries()) {
      const outgoingMayFinishFade = crossfadingRef.current && shouldPlay;
      if (slotIndex !== frontSlot && !outgoingMayFinishFade) video?.pause();
    }
  }, [allFailed, frontSlot, hasEntered, inView, pageVisible, pausedByUser, requestPlay, slots]);

  useEffect(
    () => () => {
      rotationGenerationRef.current += 1;
      window.clearTimeout(rotationTimerRef.current);
    },
    [],
  );

  const togglePlayback = () => {
    const nextPaused = !pausedByUser;
    setPausedByUser(nextPaused);
    const video = videoElementsRef.current[frontSlotRef.current];
    if (!video) return;
    if (nextPaused) video.pause();
    else requestPlay(video);
  };

  return (
    <section ref={sectionRef} className="game-stage-section" aria-label={tr('O arquivo vivo', 'The living archive')}>
      <div className="game-stage-exhibit">
        <div className={`game-stage-frame${crossfading ? ' is-crossfading' : ''}${allFailed ? ' is-unavailable' : ''}`}>
          <img className="game-stage-poster" src={activeSources.poster} alt="" aria-hidden="true" decoding="async" loading="lazy" />
          {hasEntered && !allFailed
            ? slots.map((slot, slotIndex) => {
                const sport = STAGE_SPORTS[slot.sportIndex];
                const sources = sportSources(sport.id);
                const isFront = slotIndex === frontSlot;
                const reportError = () => handleVideoError(slotIndex, slot.sportIndex);
                return (
                  <video
                    aria-hidden={isFront ? undefined : true}
                    aria-label={
                      isFront
                        ? tr(`Vídeo de gameplay de ${sport.title.pt}`, `${sport.title.en} gameplay video`)
                        : undefined
                    }
                    className={`game-stage-video${isFront ? ' is-front' : ' is-back'}`}
                    disablePictureInPicture
                    key={`${slot.name}-${sport.id}-${slot.version}`}
                    muted
                    playsInline
                    poster={sources.poster}
                    preload="auto"
                    ref={(element) => {
                      if (element) element.muted = true;
                      videoElementsRef.current[slotIndex] = element;
                    }}
                    onEnded={() => {
                      if (slotIndex === frontSlotRef.current) rotateToHiddenSlot();
                    }}
                    onError={reportError}
                    onLoadedMetadata={(event) => finishIfEnded(slotIndex, event.currentTarget)}
                    onTimeUpdate={(event) => finishIfEnded(slotIndex, event.currentTarget)}
                  >
                    <source src={sources.webm} type="video/webm" />
                    <source src={sources.mp4} type="video/mp4" onError={reportError} />
                  </video>
                );
              })
            : null}
          {allFailed ? (
            <div className="game-stage-fallback" role="status">
              <svg viewBox="0 0 240 92" aria-hidden="true">
                <path className="fallback-line fallback-line-blue" d="M24 28h108" />
                <path className="fallback-line fallback-line-deep" d="M66 46h142" />
                <path className="fallback-line fallback-line-orange" d="M38 64h92" />
                <circle className="fallback-dot" cx="151" cy="28" r="5" />
                <circle className="fallback-dot" cx="225" cy="46" r="5" />
                <circle className="fallback-dot" cx="148" cy="64" r="5" />
              </svg>
              <span>{tr('O arquivo vivo descansa por enquanto.', 'The living archive is resting for now.')}</span>
            </div>
          ) : null}
          {!allFailed ? (
            <>
              <span className="game-stage-tag" key={activeSport.id}>
                <span aria-hidden="true">{String(activeSlot.sportIndex + 1).padStart(2, '0')}</span>
                <span>{tr(activeSport.title.pt, activeSport.title.en)}</span>
              </span>
              <button
                aria-label={
                  pausedByUser
                    ? tr('Reproduzir vídeo do palco', 'Play the stage video')
                    : tr('Pausar vídeo do palco', 'Pause the stage video')
                }
                className="game-stage-control"
                type="button"
                onClick={togglePlayback}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  {pausedByUser ? <path d="M8 5.5v13l11-6.5Z" /> : <path d="M8 5.5h3v13H8Zm5 0h3v13h-3Z" />}
                </svg>
                <span>{pausedByUser ? tr('Reproduzir', 'Play') : tr('Pausar', 'Pause')}</span>
              </button>
            </>
          ) : null}
        </div>
        <div className="game-stage-caption" aria-live="polite">
          <span className="game-stage-title">
            {allFailed ? tr('Arquivo vivo', 'Living archive') : tr(activeSport.title.pt, activeSport.title.en)}
          </span>
          <span className="game-stage-credit">Wii Web Sports · 2026 · {tr('arquivo vivo', 'living archive')}</span>
        </div>
      </div>
    </section>
  );
}
