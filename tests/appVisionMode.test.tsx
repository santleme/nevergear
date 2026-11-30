// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import * as poseRecorderModule from '../src/cv/diagnostics/poseRecorder';
import App from '../src/App';
import { LangProvider, useLang } from '../src/i18n';
import { pose } from './fixtures/syntheticPose';
import type { PoseSnapshot } from '../src/cv/protocol';
import { BoxingTraceRecorder, type BoxingTraceRecording } from '../src/cv/diagnostics/boxingTrace';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function LanguageSwitchButton() {
  const { lang, setLang } = useLang();
  return (
    <button type="button" data-testid="toggle-lang" onClick={() => setLang(lang === 'pt' ? 'en' : 'pt')}>
      {lang}
    </button>
  );
}

const captures = vi.hoisted(() => ({
  gameProps: undefined as
    | {
        onRunRestart?: () => void;
        onExit?: () => void;
        onEngine?: (engine: unknown) => void;
        sport: string;
        goal?: number;
        ironMan?: { onComplete: (result: { sport: 'athletics' | 'tennis' | 'boxing'; detail: string }) => void };
      }
    | undefined,
  onPose: undefined as ((snapshot: PoseSnapshot) => void) | undefined,
  gameRenders: 0,
  handBegins: 0,
  handPauses: 0,
  poseBegins: 0,
  posePauses: 0,
}));

vi.mock('../src/ui/NevergearSplash', () => ({ NevergearSplash: () => null }));
vi.mock('../src/ui/PoseOverlay', () => ({ drawPose: vi.fn() }));

beforeEach(() => {
  localStorage.setItem('nevergear-lang', 'pt');
  captures.gameRenders = 0;
});

vi.mock('../src/ui/GameCanvas', async () => {
  const React = await import('react');
  return {
    GameCanvas: (props: typeof captures.gameProps) => {
      captures.gameProps = props;
      captures.gameRenders += 1;
      return React.createElement('div');
    },
  };
});

vi.mock('../src/cv/poseClient', () => ({
  PoseClient: class {
    static warmVisionAssets(): void {}
    readonly delegate = 'GPU';
    isReady = true;
    init(callbacks: { onPose(snapshot: PoseSnapshot): void }): Promise<void> {
      captures.onPose = callbacks.onPose;
      return Promise.resolve();
    }
    beginCapture(): void {
      captures.poseBegins += 1;
    }
    pauseCapture(): void {
      captures.posePauses += 1;
    }
    dispose(): void {}
  },
}));

vi.mock('../src/cv/handClient', () => ({
  HandClient: class {
    static warmVisionAssets(): void {}
    isReady = true;
    init(): Promise<void> {
      return Promise.resolve();
    }
    beginCapture(): void {
      captures.handBegins += 1;
    }
    pauseCapture(): void {
      captures.handPauses += 1;
    }
    dispose(): void {}
  },
}));

it('switches the camera back to hand tracking when play exits to the channel menu', async () => {
  const stream = new MediaStream();
  Object.assign(stream, { getTracks: () => [] });
  const getUserMedia = vi.fn(async () => stream);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 2, configurable: true });
  Object.defineProperty(HTMLMediaElement, 'HAVE_CURRENT_DATA', { value: 2, configurable: true });
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };
  const click = async (text: string) => {
    const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === text);
    expect(button, text).toBeDefined();
    await act(async () => {
      button!.click();
    });
  };

  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <App />
        </LangProvider>,
      );
    });
    await click('ATIVAR CÂMERA');
    await act(flush);
    expect(captures.handBegins).toBe(1);

    await click('Tênis'); // brings the card to the front
    await click('Tênis'); // opens the game's entry screen
    expect(captures.gameProps).toBeUndefined();
    await click('Jogar');
    await act(flush);
    expect(captures.gameProps).toBeDefined();
    expect(captures.poseBegins).toBe(1);
    expect(captures.handPauses).toBe(1);

    const engine = {
      onAction: vi.fn(),
      setPoseTracking: vi.fn(),
      setDodgeZone: vi.fn(),
      setGuard: vi.fn(),
      setDuck: vi.fn(),
      setDepthMove: vi.fn(),
      setDepthSpeed: vi.fn(),
    };
    captures.gameProps?.onEngine?.(engine);
    await act(async () => {
      captures.onPose?.(pose(1234));
    });
    for (const setter of [
      engine.setPoseTracking,
      engine.setDodgeZone,
      engine.setGuard,
      engine.setDuck,
      engine.setDepthMove,
      engine.setDepthSpeed,
    ])
      expect(setter.mock.calls.at(-1)?.[1]).toBe(1234);
    expect(engine.setPoseTracking.mock.invocationCallOrder[0]).toBeLessThan(
      engine.setGuard.mock.invocationCallOrder[0]!,
    );
    await act(async () => {
      captures.onPose?.(pose(1300));
      captures.onPose?.(pose(1400));
      const missing = pose(10000);
      captures.onPose?.({ ...missing, landmarks: [], worldLandmarks: [] });
      captures.onPose?.(pose(10001));
      captures.onPose?.(pose(10002));
      captures.onPose?.(pose(10003));
    });
    expect(engine.setPoseTracking.mock.calls.map((args) => args[1])).toEqual([
      1234, 1300, 1400, 10000, 10001, 10002, 10003,
    ]);
    expect(engine.setPoseTracking.mock.calls.map((args) => args[0])).toEqual([
      'PROCURANDO',
      'PROCURANDO',
      expect.stringContaining('TRACKING'),
      'SEM POSE',
      'PROCURANDO',
      'PROCURANDO',
      expect.stringContaining('TRACKING'),
    ]);
    for (let index = 0; index < 7; index += 1) {
      expect(engine.setPoseTracking.mock.invocationCallOrder[index]).toBeLessThan(
        engine.setGuard.mock.invocationCallOrder[index]!,
      );
    }

    await act(async () => {
      captures.gameProps?.onExit?.();
    });
    await act(flush);
    expect(captures.posePauses).toBe(1);
    expect(captures.handBegins).toBe(2);
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
});

it('returns focus to boxing after a pointer trace export and keeps keyboard activation focused', async () => {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  const originalLocation = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const createObjectURLDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const revokeObjectURLDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  window.history.replaceState(null, '', '/?boxingTrace=1');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:boxing-trace') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <App />
        </LangProvider>,
      );
    });
    const click = async (text: string) => {
      const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === text);
      expect(button, text).toBeDefined();
      await act(async () => {
        button!.click();
      });
    };

    await click('Boxe');
    await click('Boxe');
    await click('Jogar');

    const saveButton = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Salvar trace',
    );
    const stage = container.querySelector<HTMLElement>('.stage');
    expect(saveButton).toBeDefined();
    expect(stage).toBeDefined();
    expect(stage?.tagName).toBe('SECTION');
    expect(stage?.getAttribute('aria-label')).toBe('Área do jogo');

    saveButton!.focus();
    await act(async () => {
      saveButton!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    expect(document.activeElement).toBe(stage);

    saveButton!.focus();
    await act(async () => {
      saveButton!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    });
    expect(document.activeElement).toBe(saveButton);
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    anchorClick.mockRestore();
    window.matchMedia = originalMatchMedia;
    window.history.replaceState(null, '', originalLocation);
    if (createObjectURLDescriptor) Object.defineProperty(URL, 'createObjectURL', createObjectURLDescriptor);
    else Reflect.deleteProperty(URL, 'createObjectURL');
    if (revokeObjectURLDescriptor) Object.defineProperty(URL, 'revokeObjectURL', revokeObjectURLDescriptor);
    else Reflect.deleteProperty(URL, 'revokeObjectURL');
  }
});

it('shows the auto-upgrade disclosure without requiring hover', async () => {
  vi.stubEnv('VITE_AUTO_UPGRADE', '1');
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <LanguageSwitchButton />
          <App />
        </LangProvider>,
      );
    });
    const click = async (text: string) => {
      const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === text);
      expect(button, text).toBeDefined();
      await act(async () => {
        button!.click();
      });
    };

    await click('Boxe');
    await click('Boxe');
    await click('Jogar');

    const autoUpgrade = container.querySelector('.auto-upgrade');
    expect(autoUpgrade).toBeDefined();
    expect(autoUpgrade?.textContent).toContain('Pontos do corpo');
    expect(autoUpgrade?.textContent).toContain('nunca vídeo');
    await click('pt');
    expect(autoUpgrade?.textContent).toContain('Body points');
    expect(autoUpgrade?.textContent).toContain('never video');
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.matchMedia = originalMatchMedia;
    vi.unstubAllEnvs();
  }
});

it('includes the camera-stop detector reset in a trace exported before another pose arrives', async () => {
  const originalMatchMedia = window.matchMedia;
  const originalLocation = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const mediaDevicesDescriptor = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  const readyStateDescriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'readyState');
  const haveCurrentDataDescriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement, 'HAVE_CURRENT_DATA');
  const createObjectURLDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const revokeObjectURLDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  const stream = new MediaStream();
  Object.assign(stream, { getTracks: () => [] });
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn(async () => stream) },
    configurable: true,
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 2, configurable: true });
  Object.defineProperty(HTMLMediaElement, 'HAVE_CURRENT_DATA', { value: 2, configurable: true });
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  window.history.replaceState(null, '', '/?boxingTrace=1');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:boxing-stop-trace') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const serialize = vi.spyOn(BoxingTraceRecorder.prototype, 'serialize');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const flush = async () => {
    for (let index = 0; index < 20; index += 1) await Promise.resolve();
  };
  const click = async (text: string) => {
    const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === text);
    expect(button, text).toBeDefined();
    await act(async () => {
      button!.click();
    });
  };

  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <App />
        </LangProvider>,
      );
    });
    await click('Boxe');
    await click('Boxe');
    await click('Jogar');
    await click('ATIVAR CÂMERA');
    await act(flush);
    expect(captures.onPose).toBeDefined();
    await act(async () => {
      for (let index = 0; index < 24; index += 1) captures.onPose?.(pose(1000 + index * 100));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[title="Desligar câmera"]')!.click();
    });
    await click('Salvar trace');

    const recording = JSON.parse(serialize.mock.results.at(-1)?.value ?? 'null') as BoxingTraceRecording | null;
    expect(recording).not.toBeNull();
    const stopSnapshots = recording!.events.filter(
      (event) => event.stream === 'detector' && event.captureAtMs === null,
    );
    expect(stopSnapshots.some((event) => event.stream === 'detector' && event.counters.resets > 0)).toBe(true);
    expect(anchorClick).toHaveBeenCalled();
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    anchorClick.mockRestore();
    serialize.mockRestore();
    play.mockRestore();
    window.matchMedia = originalMatchMedia;
    window.history.replaceState(null, '', originalLocation);
    if (mediaDevicesDescriptor) Object.defineProperty(navigator, 'mediaDevices', mediaDevicesDescriptor);
    else Reflect.deleteProperty(navigator, 'mediaDevices');
    if (readyStateDescriptor) Object.defineProperty(HTMLMediaElement.prototype, 'readyState', readyStateDescriptor);
    else Reflect.deleteProperty(HTMLMediaElement.prototype, 'readyState');
    if (haveCurrentDataDescriptor)
      Object.defineProperty(HTMLMediaElement, 'HAVE_CURRENT_DATA', haveCurrentDataDescriptor);
    else Reflect.deleteProperty(HTMLMediaElement, 'HAVE_CURRENT_DATA');
    if (createObjectURLDescriptor) Object.defineProperty(URL, 'createObjectURL', createObjectURLDescriptor);
    else Reflect.deleteProperty(URL, 'createObjectURL');
    if (revokeObjectURLDescriptor) Object.defineProperty(URL, 'revokeObjectURL', revokeObjectURLDescriptor);
    else Reflect.deleteProperty(URL, 'revokeObjectURL');
  }
});

it('runs the three Iron Man stages in order, shows the summary, and discards a cancelled challenge', async () => {
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const start = async () => {
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.channel.sports')!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.lobby-play')!.click();
    });
  };
  const finish = async (sport: 'athletics' | 'tennis' | 'boxing', detail: string) =>
    act(async () => {
      captures.gameProps!.ironMan!.onComplete({ sport, detail });
    });
  try {
    await act(async () =>
      root.render(
        <LangProvider>
          <App />
        </LangProvider>,
      ),
    );
    await start();
    expect(captures.gameProps).toMatchObject({ sport: 'athletics', goal: 100 });
    await finish('athletics', '15 segundos · 2º lugar');
    expect(captures.gameProps?.sport).toBe('tennis');
    await finish('tennis', 'Derrota · 0 × 2 games');
    expect(captures.gameProps?.sport).toBe('boxing');
    await finish('boxing', 'Empate');
    expect(container.textContent).toContain('Iron Man concluído!');
    expect(container.textContent).toContain('15 segundos · 2º lugar');
    expect(container.textContent).toContain('Derrota · 0 × 2 games');
    expect(container.textContent).toContain('Empate');
    await act(async () =>
      [...container.querySelectorAll('button')].find((button) => button.textContent === 'Voltar ao menu')!.click(),
    );
    await start();
    await finish('athletics', 'Outro resultado');
    await act(async () => captures.gameProps!.onExit!());
    await start();
    expect(captures.gameProps).toMatchObject({ sport: 'athletics', goal: 100 });
    expect(container.textContent).toContain('ETAPA 1 DE 3');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('reads and updates the migrated mute preference under the Nevergear key', async () => {
  const { migrateRenamedStorage } = await import('../src/lib/migrateStorage');
  localStorage.clear();
  localStorage.setItem('nevergear-lang', 'pt');
  localStorage.setItem('wii-web-sports.muted.v1', '1');
  migrateRenamedStorage(localStorage);
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <App />
        </LangProvider>,
      );
    });
    const click = async (text: string) => {
      const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === text);
      expect(button, text).toBeDefined();
      await act(async () => {
        button!.click();
      });
    };
    await click('Tênis');
    await click('Tênis');
    await click('Jogar');
    const button = container.querySelector<HTMLButtonElement>('button[title="Áudio desligado"]');
    expect(button).not.toBeNull();
    await act(async () => {
      button!.click();
    });
    expect(localStorage.getItem('nevergear-web-sports.muted.v1')).toBe('0');
    expect(localStorage.getItem('wii-web-sports.muted.v1')).toBeNull();
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    localStorage.clear();
  }
});

it('preserves and saves a guided recording across arena language switches', async () => {
  localStorage.clear();
  localStorage.setItem('nevergear-lang', 'en');
  const stream = new MediaStream();
  Object.assign(stream, { getTracks: () => [] });
  const getUserMedia = vi.fn(async () => stream);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 2, configurable: true });
  Object.defineProperty(HTMLMediaElement, 'HAVE_CURRENT_DATA', { value: 2, configurable: true });
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  const downloadSpy = vi.spyOn(poseRecorderModule, 'downloadRecording').mockResolvedValue(undefined);

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };
  const click = async (text: string) => {
    const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === text);
    expect(button, text).toBeDefined();
    await act(async () => {
      button!.click();
    });
  };

  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <LanguageSwitchButton />
          <App />
        </LangProvider>,
      );
    });
    await click('TURN ON CAMERA');
    await act(flush);
    await click('Athletics');
    await click('Athletics');
    await click('Play');
    await act(flush);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g' }));
    });
    expect(container.querySelector('.recording-prompt')?.textContent).toContain('Recording…');

    await act(async () => {
      captures.onPose?.(pose(1000));
      captures.onPose?.(pose(1050));
      captures.onPose?.(pose(1100));
    });
    expect(container.querySelector('.recording-prompt')?.textContent).toContain(
      'Move into position and stand in the center · 5',
    );

    const rendersBeforeUnchangedFrame = captures.gameRenders;
    await act(async () => {
      captures.onPose?.(pose(1150));
    });
    expect(captures.gameRenders).toBe(rendersBeforeUnchangedFrame);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="toggle-lang"]')!.click();
    });
    const promptAfterSwitch = container.querySelector('.recording-prompt')?.textContent;
    expect(promptAfterSwitch).toContain('Vá para a sua posição e fique no centro · 5');
    expect(promptAfterSwitch).not.toContain('Move into position and stand in the center');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g' }));
    });

    expect(downloadSpy).toHaveBeenCalledTimes(1);
    expect(downloadSpy.mock.calls[0]![0].frameCount).toBe(4);
    expect(container.querySelector('.recording-prompt')).toBeNull();
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    localStorage.clear();
  }
});

it('releases the camera and says so when the device disconnects', async () => {
  const track = Object.assign(new EventTarget(), { stop: vi.fn() });
  const stream = new MediaStream();
  Object.assign(stream, { getTracks: () => [track], getVideoTracks: () => [track] });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn(async () => stream) },
    configurable: true,
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 2, configurable: true });
  Object.defineProperty(HTMLMediaElement, 'HAVE_CURRENT_DATA', { value: 2, configurable: true });
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };
  const button = (text: string) =>
    [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === text);

  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <App />
        </LangProvider>,
      );
    });
    await act(async () => {
      button('ATIVAR CÂMERA')!.click();
    });
    await act(flush);
    expect(button('ATIVAR CÂMERA')).toBeUndefined();

    await act(async () => {
      track.dispatchEvent(new Event('ended'));
    });

    expect(track.stop).toHaveBeenCalled();
    expect(button('ATIVAR CÂMERA')).toBeDefined();
    expect(container.textContent).toContain('A câmera foi desconectada.');
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
});

it('saves the diagnostic footage and explains the disconnect in English', async () => {
  localStorage.clear();
  localStorage.setItem('nevergear-lang', 'en');
  const track = Object.assign(new EventTarget(), { stop: vi.fn() });
  const stream = new MediaStream();
  Object.assign(stream, { getTracks: () => [track], getVideoTracks: () => [track] });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn(async () => stream) },
    configurable: true,
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 2, configurable: true });
  Object.defineProperty(HTMLMediaElement, 'HAVE_CURRENT_DATA', { value: 2, configurable: true });
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  const downloadSpy = vi.spyOn(poseRecorderModule, 'downloadRecording').mockResolvedValue(undefined);

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };
  const click = async (text: string) => {
    const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === text);
    expect(button, text).toBeDefined();
    await act(async () => {
      button!.click();
    });
  };

  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <App />
        </LangProvider>,
      );
    });
    await click('TURN ON CAMERA');
    await act(flush);
    await click('Athletics');
    await click('Athletics');
    await click('Play');
    await act(flush);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g' }));
    });
    await act(async () => {
      captures.onPose?.(pose(1000));
      captures.onPose?.(pose(1050));
      captures.onPose?.(pose(1100));
    });

    await act(async () => {
      track.dispatchEvent(new Event('ended'));
    });

    // Nothing leaves memory, photos included, until the player asks for it.
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(container.querySelector('.recording-prompt')).toBeNull();
    expect(container.textContent).toContain('The camera was disconnected.');

    // One file per click: browsers may silently block a second download from the same gesture.
    await click('Save footage from before the disconnect (2)');
    await act(flush);
    expect(downloadSpy).toHaveBeenCalledTimes(1);
    await click('Save footage from before the disconnect (1)');
    await act(flush);
    const saved = downloadSpy.mock.calls.map(([recorder, , prefix]) => [prefix, recorder.frameCount]);
    expect(saved).toEqual([
      ['corrida', 3],
      ['erro', 3],
    ]);
    expect(container.querySelector('.recovery-save')).toBeNull();
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    localStorage.clear();
  }
});

it('keeps the frames of an earlier Iron Man stage out of the next stage clip', async () => {
  localStorage.setItem('nevergear-lang', 'en');
  const stream = new MediaStream();
  Object.assign(stream, { getTracks: () => [], getVideoTracks: () => [] });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn(async () => stream) },
    configurable: true,
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 2, configurable: true });
  Object.defineProperty(HTMLMediaElement, 'HAVE_CURRENT_DATA', { value: 2, configurable: true });
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  const downloadSpy = vi.spyOn(poseRecorderModule, 'downloadRecording').mockResolvedValue(undefined);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };

  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <App />
        </LangProvider>,
      );
    });
    await act(async () => {
      [...container.querySelectorAll('button')].find((button) => button.textContent === 'TURN ON CAMERA')!.click();
    });
    await act(flush);
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.channel.sports')!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.lobby-play')!.click();
    });
    await act(flush);
    await act(async () => {
      captures.onPose?.(pose(1000));
      captures.onPose?.(pose(1050));
    });
    await act(async () => {
      captures.gameProps!.ironMan!.onComplete({ sport: 'athletics', detail: 'done' });
    });
    expect(captures.gameProps?.sport).toBe('tennis');
    await act(flush);
    await act(async () => {
      captures.onPose?.(pose(1100));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e' }));
    });

    expect(downloadSpy.mock.calls.map(([recorder, , prefix]) => [prefix, recorder.frameCount])).toEqual([
      ['tenis-erro', 1],
    ]);
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    localStorage.clear();
  }
});

it('translates a failed export of the recovered footage', async () => {
  const { CameraPip } = await import('../src/ui/CameraPip');
  localStorage.setItem('nevergear-lang', 'en');
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <LangProvider>
        <CameraPip
          videoRef={{ current: null }}
          canvasRef={{ current: null }}
          cameraOn={false}
          status="clip-save-failed"
          tracking="SEM POSE"
          onStart={() => {}}
          onStop={() => {}}
        />
      </LangProvider>,
    );
  });
  expect(container.textContent).toContain('Could not save the clip.');
  await act(async () => {
    root.unmount();
  });
  localStorage.clear();
});

function diagnosticSession() {
  localStorage.setItem('nevergear-lang', 'en');
  const tracks: EventTarget[] = [];
  const getUserMedia = vi.fn(async () => {
    const track = Object.assign(new EventTarget(), { stop: vi.fn() });
    tracks.push(track);
    const stream = new MediaStream();
    Object.assign(stream, { getTracks: () => [track], getVideoTracks: () => [track] });
    return stream;
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 2, configurable: true });
  Object.defineProperty(HTMLMediaElement, 'HAVE_CURRENT_DATA', { value: 2, configurable: true });
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  const download = vi.spyOn(poseRecorderModule, 'downloadRecording').mockResolvedValue(undefined);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };
  const button = (text: string) =>
    [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === text);
  const click = async (text: string) => {
    expect(button(text), text).toBeDefined();
    await act(async () => {
      button(text)!.click();
    });
    await act(flush);
  };
  const feed = async (...times: number[]) =>
    act(async () => {
      for (const time of times) captures.onPose?.(pose(time));
    });
  const play = async () => {
    await act(async () => {
      root.render(
        <LangProvider>
          <App />
        </LangProvider>,
      );
    });
    await click('TURN ON CAMERA');
    await click('Athletics');
    await click('Athletics');
    await click('Play');
  };
  const close = async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    localStorage.clear();
  };
  return {
    download,
    container,
    click,
    button,
    feed,
    play,
    close,
    unplug: async () =>
      act(async () => {
        tracks.at(-1)!.dispatchEvent(new Event('ended'));
      }),
  };
}

it('keeps unsaved footage when the camera disconnects a second time', async () => {
  const session = diagnosticSession();
  try {
    await session.play();
    await session.feed(1000, 1050);
    await session.unplug();
    await session.click('TURN ON CAMERA');
    await session.feed(2000, 2050, 2100);
    await session.unplug();

    await session.click('Save footage from before the disconnect (2)');
    await session.click('Save footage from before the disconnect (1)');

    expect(session.download.mock.calls.map(([recorder]) => recorder.frameCount)).toEqual([2, 3]);
    expect(session.container.querySelector('.recovery-save')).toBeNull();
  } finally {
    await session.close();
  }
});

it('starts a new rolling clip when the player plays again', async () => {
  const session = diagnosticSession();
  try {
    await session.play();
    await session.feed(1000, 1050);
    await act(async () => {
      captures.gameProps!.onRunRestart!();
    });
    await session.feed(1100);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e' }));
    });

    expect(session.download.mock.calls.map(([recorder]) => recorder.frameCount)).toEqual([1]);
  } finally {
    await session.close();
  }
});
