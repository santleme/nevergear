import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useOptionalSiteHand } from '../app/SiteHandContext';
import { type Bilingual, useLang } from '../i18n';
import {
  cssColor,
  EYE_PALETTE,
  GLASSES_PALETTE,
  HAIR_PALETTE,
  LIP_PALETTE,
  type MiiFaceSpec,
  normalizeMiiFaceSpec,
  SKIN_PALETTE,
} from '../mii/miiSpec';
import { FACE_SLIDERS, FACE_STYLES } from '../miis/faceLabels';
import { DEFAULT_PLAYER_MII } from '../miis/miiCatalog';
import { setPlayerMii, usePlayerMii } from '../miis/miiStore';
import { MII_NAME_MAX_LENGTH, SHIRT_COLORS } from '../miis/miiTypes';
import { faceFromProfile, randomSiteMii, type SiteMii } from '../miis/siteMii';
import MiiGreeting from './MiiGreeting';
import MiiStepper from './MiiStepper';
import { useMiiArrival } from './useMiiArrival';

const MiiPreview = lazy(() => import('./MiiPreview'));

const FACE_COLORS = [
  ['skin', SKIN_PALETTE, { pt: 'Pele', en: 'Skin' }],
  ['hairColor', HAIR_PALETTE, { pt: 'Cor do cabelo', en: 'Hair color' }],
  ['eyeColor', EYE_PALETTE, { pt: 'Cor dos olhos', en: 'Eye color' }],
  ['lipColor', LIP_PALETTE, { pt: 'Lábios', en: 'Lips' }],
  ['glassesColor', GLASSES_PALETTE, { pt: 'Cor dos óculos', en: 'Glasses color' }],
] as const;

const SIZES = [
  ['height', { pt: 'Altura', en: 'Height' }],
  ['build', { pt: 'Porte', en: 'Build' }],
] as const;

type FaceStyleKey = (typeof FACE_STYLES)[number][0];

const FACE_CONTROL_KEYS: readonly FaceStyleKey[] = ['head', 'eyes', 'brows', 'nose', 'mouth'];
const APPEARANCE_CONTROL_KEYS: readonly FaceStyleKey[] = ['hair', 'beard', 'glasses'];

export default function MiiCreator() {
  const { lang, tr } = useLang();
  const label = (text: Bilingual) => tr(text.pt, text.en);
  const siteHand = useOptionalSiteHand();
  const player = usePlayerMii();
  const [draft, setDraft] = useState<SiteMii>(player);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [status, setStatus] = useState('');
  // Choosing a look from the plaza also updates the draft.
  useEffect(() => setDraft(player), [player]);
  const change = (patch: Partial<SiteMii>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setStatus('');
  };
  const changeFace = (patch: Partial<MiiFaceSpec>) => {
    setDraft((current) => ({ ...current, face: normalizeMiiFaceSpec({ ...current.face, ...patch }) }));
    setStatus('');
  };

  // Load Three.js for the preview only when the creator approaches the viewport.
  const sectionRef = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const section = sectionRef.current;
    if (!section || typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => setNear(entries.some((entry) => entry.isIntersecting)), {
      rootMargin: '200px',
    });
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  const { staged, arrived } = useMiiArrival(sectionRef);
  const [presented, setPresented] = useState(!staged);
  const present = useCallback(() => setPresented(true), []);
  const greeting = [
    tr('Olá! Que tal criar seu próprio Kwi?', 'Hi! How about making your own Kwi?'),
    tr('Dê um nome a ele e comece a criar.', 'Give it a name and start creating.'),
  ] as const;

  // Photo/webcam suggestion. `attempt` invalidates responses that arrive after cancellation or exit.
  const attempt = useRef(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraSource, setCameraSource] = useState<{ stream: MediaStream; owned: boolean } | null>(null);
  const stream = cameraSource?.stream ?? null;
  const [busy, setBusy] = useState(false);
  useEffect(
    () => () => {
      attempt.current++;
    },
    [],
  );
  useEffect(() => {
    if (!cameraSource) return;
    const video = videoRef.current;
    if (video) {
      video.srcObject = cameraSource.stream;
      void video.play().catch(() => undefined);
    }
    const tracks = cameraSource.stream.getVideoTracks();
    const onEnded = () => {
      setCameraSource((current) => (current?.stream === cameraSource.stream ? null : current));
    };
    if (!cameraSource.owned) {
      for (const track of tracks) track.addEventListener('ended', onEnded);
    }
    return () => {
      if (video && video.srcObject === cameraSource.stream) video.srcObject = null;
      if (cameraSource.owned) {
        for (const track of cameraSource.stream.getTracks()) track.stop();
      } else {
        for (const track of tracks) track.removeEventListener('ended', onEnded);
      }
    };
  }, [cameraSource]);

  useEffect(() => {
    if (cameraSource && !cameraSource.owned && siteHand?.camera === 'off') {
      setCameraSource(null);
    }
  }, [cameraSource, siteHand?.camera]);

  const suggest = async (read: () => Promise<ImageBitmap | HTMLVideoElement>) => {
    const token = ++attempt.current;
    const baseDraft = draftRef.current;
    const baseProfile = {
      ...DEFAULT_PLAYER_MII,
      name: baseDraft.name,
      shirtColor: baseDraft.shirtColor,
      height: baseDraft.height,
      build: baseDraft.build,
    };
    setBusy(true);
    setStatus(tr('Analisando o rosto neste aparelho…', 'Reading the face on this device…'));
    try {
      const [source, { suggestMiiFromImage }] = await Promise.all([read(), import('../miis/faceSuggestClient')]);
      const result = await suggestMiiFromImage(source, baseProfile);
      if (token !== attempt.current) return;
      setDraft((current) => ({
        ...current,
        face: faceFromProfile(result.draft),
        ...(result.draft.shirtColor !== baseDraft.shirtColor ? { shirtColor: result.draft.shirtColor } : {}),
      }));
      setCameraSource(null);
      setStatus(
        tr('Sugestão aplicada. Ajuste o que quiser e salve.', 'Suggestion applied. Adjust anything, then save.'),
      );
    } catch (error) {
      if (token !== attempt.current) return;
      console.warn('Mii photo suggestion failed', error);
      setStatus(
        tr(
          'Não deu para ler um rosto. Tente outra foto ou monte o Kwi à mão.',
          'Could not read a face. Try another photo or build the Kwi by hand.',
        ),
      );
    } finally {
      if (token === attempt.current) setBusy(false);
    }
  };

  const openCamera = async () => {
    const token = ++attempt.current;
    const shared = siteHand?.camera === 'on' ? siteHand.getStream() : undefined;
    if (shared?.getVideoTracks().some((track) => track.readyState === 'live')) {
      setCameraSource({ stream: shared, owned: false });
      setStatus('');
      return;
    }
    if (siteHand?.camera === 'starting') siteHand.stopCamera();
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus(tr('Câmera indisponível.', 'Camera unavailable.'));
      return;
    }
    setBusy(true);
    try {
      const next = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      if (token !== attempt.current) {
        for (const track of next.getTracks()) track.stop();
        return;
      }
      setCameraSource({ stream: next, owned: true });
      setStatus('');
    } catch {
      if (token === attempt.current) setStatus(tr('Câmera indisponível.', 'Camera unavailable.'));
    } finally {
      if (token === attempt.current) setBusy(false);
    }
  };

  const closeCamera = () => {
    attempt.current++;
    setCameraSource(null);
    setBusy(false);
    setStatus('');
  };

  // The customization HUD starts closed; closing it keeps the draft.
  const [open, setOpen] = useState(false);
  const closeHud = useRef(() => {});
  closeHud.current = () => {
    // Never leave the webcam running behind a hidden preview.
    if (stream || busy) closeCamera();
    setOpen(false);
  };
  useEffect(() => {
    if (!open) return;
    // composedPath is fixed at dispatch, so buttons that React swaps out still count as inside.
    const onClick = (event: MouseEvent) => {
      if (sectionRef.current && !event.composedPath().includes(sectionRef.current)) closeHud.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeHud.current();
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const styleControl = (key: FaceStyleKey) => {
    const definition = FACE_STYLES.find(([styleKey]) => styleKey === key);
    if (!definition) return null;
    const [styleKey, title, options] = definition;

    return (
      <div className="mii-field" key={styleKey}>
        <span>{label(title)}</span>
        <MiiStepper
          label={label(title)}
          options={options.map(label)}
          value={draft.face[styleKey]}
          onChange={(index) => changeFace({ [styleKey]: index })}
          language={lang}
        />
      </div>
    );
  };

  return (
    <section
      ref={sectionRef}
      id="mii-creator"
      className="mii-creator"
      data-open={open}
      data-staged={staged}
      data-arrived={arrived}
      data-presented={presented}
      aria-label={tr('Criador de Kwi', 'Kwi creator')}
    >
      <div className="mii-clouds" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <header className="mii-editor-heading">
        <div className="mii-titles">
          <h2>{tr('Crie seu Kwi', 'Make your Kwi')}</h2>
          <MiiGreeting lines={greeting} staged={staged} arrived={arrived} onDone={present} />
        </div>
        <div className="mii-name-field">
          <button
            type="button"
            className="mii-name-caption"
            aria-expanded={open}
            tabIndex={open ? 0 : -1}
            onClick={() => closeHud.current()}
          >
            {tr('Nome', 'Name')} <span aria-hidden="true">▴</span>
          </button>
          <span className="mii-name-input">
            {open ? (
              <input
                aria-label={tr('Nome', 'Name')}
                value={draft.name}
                maxLength={MII_NAME_MAX_LENGTH}
                onChange={(event) => change({ name: event.target.value })}
              />
            ) : (
              <button type="button" aria-expanded={false} onClick={() => setOpen(true)}>
                {draft.name}
              </button>
            )}
            <span aria-hidden="true">{open ? '✎' : '▾'}</span>
          </span>
        </div>
      </header>

      <div className="mii-editor-grid">
        <fieldset className="mii-feature-controls">
          <legend className="visually-hidden">{tr('Características faciais', 'Facial features')}</legend>
          {FACE_CONTROL_KEYS.map(styleControl)}
        </fieldset>

        <div className="mii-character-center">
          <div className="mii-stage">
            {near && (
              <Suspense fallback={<div className="mii-preview" />}>
                <MiiPreview mii={draft} greet={staged && arrived} />
              </Suspense>
            )}
          </div>
          <div className="mii-center-actions">
            <div className="mii-actions">
              <button type="button" onClick={() => change(randomSiteMii(draft))}>
                <span>{tr('Sortear', 'Randomize')}</span>
              </button>
              <button
                type="button"
                className="mii-save"
                onClick={() => {
                  setPlayerMii(draft);
                  setStatus(tr('Kwi salvo neste navegador.', 'Kwi saved in this browser.'));
                }}
              >
                <span>{tr('Salvar', 'Save')}</span>
              </button>
            </div>
            <p className="mii-status" role="status">
              {status}
            </p>
          </div>
        </div>

        <fieldset className="mii-appearance-controls">
          <legend className="visually-hidden">{tr('Estilo e aparência', 'Style and appearance')}</legend>
          <div className="mii-feature-controls">{APPEARANCE_CONTROL_KEYS.map(styleControl)}</div>
          <div className="mii-size-controls">
            {SIZES.map(([key, title]) => (
              <label className="mii-field" key={key}>
                {label(title)}
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={draft[key]}
                  onChange={(event) => change({ [key]: Number(event.target.value) })}
                />
              </label>
            ))}
          </div>
          <div className="mii-extra-controls">
            <details className="mii-fine">
              <summary>
                <span>{tr('Ajuste fino', 'Fine-tune')}</span>
              </summary>
              <div className="mii-fine-grid">
                {FACE_SLIDERS.map(([key, title, min, max]) => (
                  <label className="mii-field" key={key}>
                    {label(title)}
                    <input
                      type="range"
                      min={min}
                      max={max}
                      value={draft.face[key]}
                      onChange={(event) => changeFace({ [key]: Number(event.target.value) })}
                    />
                  </label>
                ))}
              </div>
            </details>
            <details className="mii-fine mii-colors">
              <summary>
                <span>{tr('Cores', 'Colors')}</span>
              </summary>
              <div className="mii-palettes">
                {FACE_COLORS.map(([key, palette, title]) => (
                  <fieldset className="mii-swatches" key={key}>
                    <legend>{label(title)}</legend>
                    {palette.map((color, index) => (
                      <button
                        key={color}
                        type="button"
                        style={{ backgroundColor: cssColor(color) }}
                        aria-label={`${label(title)} ${index + 1}`}
                        aria-pressed={draft.face[key] === index}
                        onClick={() => changeFace({ [key]: index })}
                      >
                        <span className="visually-hidden">
                          {label(title)} {index + 1}
                        </span>
                      </button>
                    ))}
                  </fieldset>
                ))}
                <fieldset className="mii-swatches">
                  <legend>{tr('Roupa', 'Shirt')}</legend>
                  {SHIRT_COLORS.map((color, index) => (
                    <button
                      key={color}
                      type="button"
                      style={{ backgroundColor: color }}
                      aria-label={`${tr('Roupa', 'Shirt')} ${index + 1}`}
                      aria-pressed={draft.shirtColor === color}
                      onClick={() => change({ shirtColor: color })}
                    >
                      <span className="visually-hidden">
                        {tr('Roupa', 'Shirt')} {index + 1}
                      </span>
                    </button>
                  ))}
                </fieldset>
              </div>
            </details>
          </div>
        </fieldset>

        <div className="mii-capture-controls">
          {stream && <video ref={videoRef} className="mii-camera" autoPlay muted playsInline />}
          <div className="mii-actions">
            {stream ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => suggest(async () => videoRef.current as HTMLVideoElement)}
                >
                  <span>{tr('Capturar', 'Capture')}</span>
                </button>
                <button type="button" onClick={closeCamera}>
                  <span>{tr('Cancelar', 'Cancel')}</span>
                </button>
              </>
            ) : (
              <>
                <button type="button" disabled={busy} onClick={openCamera}>
                  <span>{tr('Usar webcam', 'Use webcam')}</span>
                </button>
                <label className="mii-file">
                  <span>{tr('Enviar foto', 'Upload photo')}</span>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={busy}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (file) suggest(() => createImageBitmap(file));
                    }}
                  />
                </label>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
