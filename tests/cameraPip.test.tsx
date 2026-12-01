// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ProviderStatusDetail } from '@nevergear/spatial-core';
import { CameraPip } from '../src/ui/CameraPip';
import { LangProvider, useLang } from '../src/i18n';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function LanguageToggle() {
  const { lang, setLang } = useLang();
  return (
    <button type="button" onClick={() => setLang(lang === 'pt' ? 'en' : 'pt')}>
      {lang}
    </button>
  );
}

describe('CameraPip', () => {
  beforeEach(() => localStorage.setItem('nevergear-lang', 'pt'));

  it('collapses when the camera turns off and stays collapsed when it returns', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const props = {
      videoRef: createRef<HTMLVideoElement>(),
      canvasRef: createRef<HTMLCanvasElement>(),
      status: '',
      tracking: 'TRACKING',
      onStart: () => {},
      onStop: () => {},
    };

    await act(async () => {
      root.render(
        <LangProvider>
          <CameraPip {...props} cameraOn />
        </LangProvider>,
      );
    });
    const expand = [...container.querySelectorAll('button')].find((button) => button.textContent === 'AMPLIAR');
    expect(expand).toBeDefined();
    await act(async () => {
      expand!.click();
    });
    expect(container.querySelector('aside')!.className).toContain('expanded');

    await act(async () => {
      root.render(
        <LangProvider>
          <CameraPip {...props} cameraOn={false} />
        </LangProvider>,
      );
    });
    expect(container.querySelector('aside')!.className).not.toContain('expanded');

    await act(async () => {
      root.render(
        <LangProvider>
          <CameraPip {...props} cameraOn />
        </LangProvider>,
      );
    });
    expect(container.querySelector('aside')!.className).not.toContain('expanded');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('keeps the same <video> element mounted while the camera is off', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const props = {
      videoRef: createRef<HTMLVideoElement>(),
      canvasRef: createRef<HTMLCanvasElement>(),
      status: '',
      tracking: 'TRACKING',
      onStart: () => {},
      onStop: () => {},
    };

    await act(async () => {
      root.render(
        <LangProvider>
          <CameraPip {...props} cameraOn />
        </LangProvider>,
      );
    });
    const video = container.querySelector('video');
    expect(video).not.toBeNull();
    expect(props.videoRef.current).toBe(video);

    // PR #40 invariant: conditional mounting would swap the element and drop its srcObject.
    await act(async () => {
      root.render(
        <LangProvider>
          <CameraPip {...props} cameraOn={false} />
        </LangProvider>,
      );
    });
    expect(container.querySelector('video')).toBe(video);
    expect(props.videoRef.current).toBe(video);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('localizes worker fallback errors and updates them when the language changes', async () => {
    localStorage.setItem('nevergear-lang', 'en');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const props = {
      videoRef: createRef<HTMLVideoElement>(),
      canvasRef: createRef<HTMLCanvasElement>(),
      cameraOn: true,
      status: { code: 'error', provider: 'pose', reason: 'fallback-failed' } as const,
      tracking: 'TRACKING',
      onStart: () => {},
      onStop: () => {},
    };
    try {
      await act(async () =>
        root.render(
          <LangProvider>
            <LanguageToggle />
            <CameraPip {...props} />
          </LangProvider>,
        ),
      );
      expect(container.querySelector('.cam-status')?.textContent).toBe(
        'Could not start pose tracking on the GPU or CPU.',
      );
      await act(async () => {
        container.querySelector('button')?.click();
      });
      expect(container.querySelector('.cam-status')?.textContent).toBe(
        'Não foi possível iniciar o rastreamento de pose em GPU nem em CPU.',
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('localizes tracking labels for display while retaining the canonical tracking input', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const props = {
      videoRef: createRef<HTMLVideoElement>(),
      canvasRef: createRef<HTMLCanvasElement>(),
      cameraOn: true,
      status: '',
      tracking: 'TRACKING · CORRIDA',
      onStart: () => {},
      onStop: () => {},
    };

    try {
      await act(async () =>
        root.render(
          <LangProvider>
            <LanguageToggle />
            <CameraPip {...props} />
          </LangProvider>,
        ),
      );
      expect(container.querySelector('.tracking-chip')?.textContent).toBe('RASTREANDO · CORRIDA');
      expect(props.tracking).toBe('TRACKING · CORRIDA');

      await act(async () => {
        container.querySelector('button')?.click();
      });
      expect(container.querySelector('.tracking-chip')?.textContent).toBe('TRACKING · RUNNING');
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('localizes MediaPipe client statuses and diagnostic rate suffixes in both languages', async () => {
    localStorage.setItem('nevergear-lang', 'en');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const props = {
      videoRef: createRef<HTMLVideoElement>(),
      canvasRef: createRef<HTMLCanvasElement>(),
      cameraOn: true,
      status: { code: 'capturing', provider: 'pose', delegate: 'CPU' } as const,
      tracking: 'TRACKING · CORRIDA · 15 q/s CPU',
      onStart: () => {},
      onStop: () => {},
    };

    try {
      await act(async () =>
        root.render(
          <LangProvider>
            <LanguageToggle />
            <CameraPip {...props} />
          </LangProvider>,
        ),
      );
      expect(container.querySelector('.cam-status')?.textContent).toBe('MediaPipe ready · CPU · capturing');
      expect(container.querySelector('.tracking-chip')?.textContent).toBe('TRACKING · RUNNING · 15 fps CPU');

      await act(async () => {
        container.querySelector('button')?.click();
      });
      expect(container.querySelector('.cam-status')?.textContent).toBe('MediaPipe pronto · CPU · capturando');
      expect(container.querySelector('.tracking-chip')?.textContent).toBe('RASTREANDO · CORRIDA · 15 q/s CPU');

      await act(async () => {
        root.render(
          <LangProvider>
            <LanguageToggle />
            <CameraPip {...props} status="Auto-upgrade: the segment could not be sent." />
          </LangProvider>,
        );
      });
      expect(container.querySelector('.cam-status')?.textContent).toBe(
        'Autoaprimoramento: não foi possível enviar o trecho.',
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('translates every provider status code and failure reason in both languages', async () => {
    const cases = [
      {
        status: { code: 'loading', provider: 'pose' },
        pt: 'Carregando MediaPipe e modelo local…',
        en: 'Loading MediaPipe and local model…',
      },
      {
        status: { code: 'loading', provider: 'hand' },
        pt: 'Carregando MediaPipe Hand Landmarker e modelo local…',
        en: 'Loading MediaPipe Hand Landmarker and local model…',
      },
      {
        status: { code: 'ready', provider: 'pose', delegate: 'GPU' },
        pt: 'MediaPipe pronto · GPU',
        en: 'MediaPipe ready · GPU',
      },
      {
        status: { code: 'ready', provider: 'hand', delegate: 'CPU' },
        pt: 'Hand Landmarker pronto · CPU',
        en: 'Hand Landmarker ready · CPU',
      },
      {
        status: { code: 'capturing', provider: 'pose', delegate: 'CPU' },
        pt: 'MediaPipe pronto · CPU · capturando',
        en: 'MediaPipe ready · CPU · capturing',
      },
      {
        status: { code: 'fallback', provider: 'pose', reason: 'gpu-slow', medianMs: 125 },
        pt: 'GPU lento (mediana 125 ms/frame)',
        en: 'GPU is slow (median 125 ms/frame)',
      },
      {
        status: { code: 'fallback', provider: 'pose', reason: 'gpu-initialization-failed' },
        pt: 'GPU falhou; rastreamento de pose usando CPU.',
        en: 'GPU failed; pose tracking is using the CPU.',
      },
      {
        status: { code: 'fallback', provider: 'hand', reason: 'gpu-inference-failed' },
        pt: 'GPU falhou; rastreamento de mão usando CPU.',
        en: 'GPU failed; hand tracking is using the CPU.',
      },
      {
        status: { code: 'frame-dropped', provider: 'pose', reason: 'delegate-transition' },
        pt: 'CPU ativo; frame da troca descartado.',
        en: 'CPU is active; transition frame dropped.',
      },
      {
        status: { code: 'error', provider: 'pose', reason: 'model-load-failed', httpStatus: 404 },
        pt: 'Falha ao carregar o modelo de pose (404).',
        en: 'Could not load the pose model (404).',
      },
      {
        status: { code: 'error', provider: 'hand', reason: 'fallback-failed' },
        pt: 'Não foi possível iniciar o rastreamento de mão em GPU nem em CPU.',
        en: 'Could not start hand tracking on the GPU or CPU.',
      },
      {
        status: { code: 'error', provider: 'hand', reason: 'fallback-failed', httpStatus: 503 },
        pt: 'Não foi possível iniciar o rastreamento de mão em GPU nem em CPU (modelo CPU HTTP 503).',
        en: 'Could not start hand tracking on the GPU or CPU (CPU model HTTP 503).',
      },
      {
        status: { code: 'error', provider: 'pose', reason: 'provider-initialization-failed' },
        pt: 'Não foi possível inicializar o rastreamento de pose.',
        en: 'Could not initialize pose tracking.',
      },
      {
        status: { code: 'error', provider: 'hand', reason: 'provider-not-ready' },
        pt: 'O rastreador de mão não está pronto.',
        en: 'The hand tracker is not ready.',
      },
      {
        status: { code: 'error', provider: 'pose', reason: 'inference-failed' },
        pt: 'Falha no rastreamento de pose.',
        en: 'Pose tracking failed.',
      },
      {
        status: { code: 'error', provider: 'hand', reason: 'frame-dropped' },
        pt: 'CPU ativo; frame da troca descartado.',
        en: 'CPU is active; transition frame dropped.',
      },
      {
        status: { code: 'error', provider: 'pose', reason: 'initialization-timeout' },
        pt: 'A inicialização do rastreamento de pose excedeu 30 segundos.',
        en: 'Pose tracking initialization timed out after 30 seconds.',
      },
      {
        status: { code: 'error', provider: 'hand', reason: 'worker-crashed' },
        pt: 'Falha no worker de mão.',
        en: 'Hand worker failed.',
      },
      {
        status: { code: 'error', provider: 'pose', reason: 'capture-failed' },
        pt: 'Falha ao capturar frames para pose.',
        en: 'Could not capture frames for pose tracking.',
      },
    ] satisfies { status: ProviderStatusDetail; pt: string; en: string }[];

    for (const { status, pt, en } of cases) {
      localStorage.setItem('nevergear-lang', 'pt');
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      const props = {
        videoRef: createRef<HTMLVideoElement>(),
        canvasRef: createRef<HTMLCanvasElement>(),
        cameraOn: true,
        status,
        tracking: '',
        onStart: () => {},
        onStop: () => {},
      };

      try {
        await act(async () =>
          root.render(
            <LangProvider>
              <LanguageToggle />
              <CameraPip {...props} />
            </LangProvider>,
          ),
        );
        expect(container.querySelector('.cam-status')?.textContent).toBe(pt);

        await act(async () => {
          container.querySelector('button')?.click();
        });
        expect(container.querySelector('.cam-status')?.textContent).toBe(en);
      } finally {
        await act(async () => root.unmount());
        container.remove();
      }
    }
  });
});
