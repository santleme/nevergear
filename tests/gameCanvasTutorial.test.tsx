// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AthleticsHudState } from '../src/games/athletics/AthleticsGame';
import { GameCanvas } from '../src/ui/GameCanvas';
import { LangProvider } from '../src/i18n';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const game = vi.hoisted(() => ({
  updateHud: undefined as ((state: AthleticsHudState) => void) | undefined,
  mounts: 0,
  skips: 0,
}));

beforeEach(() => {
  localStorage.setItem('nevergear-lang', 'pt');
  game.mounts = game.skips = 0;
});

vi.mock('../src/games/athletics/AthleticsGame', () => ({
  AthleticsGame: class {
    constructor(_canvas: HTMLCanvasElement, updateHud: (state: AthleticsHudState) => void) {
      game.updateHud = updateHud;
      game.mounts += 1;
    }
    skipTutorial(): void {
      game.skips += 1;
    }
    dispose(): void {}
  },
}));

const base: AthleticsHudState = { score: 0, label: '0:00.0', speed01: 0, status: '' };

async function mounted(
  run: (
    container: HTMLElement,
    publish: (hud: AthleticsHudState) => Promise<void>,
    onExit: ReturnType<typeof vi.fn>,
  ) => Promise<void>,
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const onExit = vi.fn();
  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <GameCanvas sport="athletics" onEngine={() => {}} tracking="TRACKING" onExit={onExit} />
        </LangProvider>,
      );
    });
    await run(
      container,
      async (hud) => {
        await act(async () => {
          game.updateHud!(hud);
        });
      },
      onExit,
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
}

const button = (container: HTMLElement, text: string) =>
  [...container.querySelectorAll('button')].find((item) => item.textContent === text);

it('offers clickable restart and menu buttons when the race is over', async () => {
  await mounted(async (container, publish, onExit) => {
    await publish({
      ...base,
      finished: { title: 'VOCÊ VENCEU!', detail: '0:14.0', standings: [], standingsFinal: true, restart01: 0 },
    });
    await act(async () => {
      button(container, 'Voltar ao menu')!.click();
    });
    expect(onExit).toHaveBeenCalledOnce();
    await act(async () => {
      button(container, 'Correr de novo')!.click();
    });
    expect(game.mounts).toBe(2);
  });
});

it('shows the skip pill only for a skippable warm-up, and the button skips it', async () => {
  await mounted(async (container, publish) => {
    await publish({ ...base, learn: { progress01: 0.4, step: 1, steps: 1 } });
    expect(button(container, 'Pular tutorial')).toBeUndefined();
    await publish({
      ...base,
      banner: { title: 'PROVA!', cue: 'proof', tone: 'timing' },
      learn: { progress01: 0, step: 6, steps: 6, skip01: 0.5, timing01: 1 },
    });
    expect(container.querySelector<HTMLElement>('.approach-ring')!.style.transform).toBe('scale(1)');
    expect(container.querySelector('.tutorial-cue.proof')).not.toBeNull();
    await act(async () => {
      button(container, 'Pular tutorial')!.click();
    });
    expect(game.skips).toBe(1);
  });
});

it('colours the guide briefly on a verdict, and pauses it when the camera loses the player', async () => {
  vi.useFakeTimers();
  try {
    await mounted(async (container, publish) => {
      const hud: AthleticsHudState = {
        ...base,
        banner: { title: 'SOQUE!', cue: 'punch', mirror: true },
        learn: { progress01: 0, step: 1, steps: 6, skip01: 0 },
      };
      const state = () => container.querySelector('.cue-frame')!.className;
      await publish(hud);
      expect(state()).toBe('cue-frame is-idle');
      await publish({ ...hud, learn: { ...hud.learn!, progress01: 0.4 } });
      expect(state()).toBe('cue-frame is-recognizing');
      await publish({ ...hud, feedback: { id: 1, kind: 'bad', text: 'x' } });
      expect(state()).toBe('cue-frame is-bad');
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(state()).toBe('cue-frame is-idle');
      await publish({ ...hud, feedback: { id: 2, kind: 'good', text: 'y' } });
      expect(state()).toBe('cue-frame is-good');
      // The canvas was mounted tracking; a lost pose pauses the guide.
      await publish({ ...hud, framing: true });
      expect(state()).toBe('cue-frame is-lost');
      await publish({ ...hud, framing: true, banner: { title: 'CORRA!', cue: 'run' } });
      expect(state()).not.toContain('is-lost');
    });
  } finally {
    vi.useRealTimers();
  }
});

it('does not grey the guide for a player who never had a pose', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <GameCanvas sport="athletics" onEngine={() => {}} tracking="SEM POSE" />
        </LangProvider>,
      );
    });
    await act(async () => {
      game.updateHud!({ ...base, banner: { title: 'SOQUE!', cue: 'punch' } });
    });
    expect(container.querySelector('.cue-frame')!.className).toBe('cue-frame is-idle');
  } finally {
    await act(async () => {
      root.unmount();
    });
  }
});
