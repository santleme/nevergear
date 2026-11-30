// @vitest-environment happy-dom
import { useState } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Hand } from '../src/cv/protocol';
import type { BoxingDiagnosticEvent } from '../src/games/boxing/boxingDiagnostics';
import type { BoxingMode } from '../src/games/boxing/boxingModes';
import type { BoxingScoreboard } from '../src/games/boxing/BoxingGame';
import { type BoxingSetup, DEFAULT_BOXING_SETUP } from '../src/games/boxing/boxingSetup';
import type { GameHudState } from '../src/games/core/hud';
import { GameCanvas } from '../src/ui/GameCanvas';
import { GameLobby } from '../src/ui/GameLobby';
import { LangProvider } from '../src/i18n';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type BoxingTestHud = GameHudState & { boxing?: BoxingScoreboard };

const games = vi.hoisted(
  () =>
    [] as {
      mode?: BoxingMode;
      opponent?: string;
      onLeadHand?: (hand: Hand) => void;
      onDiagnosticEvent?: (event: BoxingDiagnosticEvent) => void;
      updateHud?: (state: BoxingTestHud) => void;
      disposed: boolean;
    }[],
);

vi.mock('../src/games/boxing/BoxingGame', () => ({
  BoxingGame: class {
    private readonly record: (typeof games)[number];
    constructor(
      _canvas: unknown,
      updateHud: (state: BoxingTestHud) => void,
      _audio: unknown,
      _rng: unknown,
      options: {
        mode?: BoxingMode;
        opponent?: string;
        onLeadHand?: (hand: Hand) => void;
        onDiagnosticEvent?: (event: BoxingDiagnosticEvent) => void;
      },
    ) {
      this.record = {
        mode: options.mode,
        opponent: options.opponent,
        onLeadHand: options.onLeadHand,
        onDiagnosticEvent: options.onDiagnosticEvent,
        updateHud,
        disposed: false,
      };
      games.push(this.record);
    }
    dispose(): void {
      this.record.disposed = true;
    }
  },
}));

it('keeps the same boxing game running when the lead hand is learned', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const onEngine = () => {};
  const render = (tracking: string) =>
    root.render(
      <LangProvider>
        <GameCanvas sport="boxing" onEngine={onEngine} tracking={tracking} />
      </LangProvider>,
    );
  await act(async () => {
    render('TRACKING');
  });
  await vi.waitFor(() => expect(games).toHaveLength(1));
  await act(async () => {
    games[0]!.onLeadHand!('left');
    render('TRACKING · LUTA');
  });
  expect(games).toHaveLength(1);
  expect(games[0]!.disposed).toBe(false);
  await act(async () => {
    root.unmount();
  });
});

it('routes trace events through the current callback without remounting the game', async () => {
  games.length = 0;
  const container = document.createElement('div');
  const root = createRoot(container);
  const first = vi.fn();
  const latest = vi.fn();
  const onEngine = () => {};
  const render = (onBoxingDiagnosticEvent: (event: BoxingDiagnosticEvent) => void, tracking: string) =>
    root.render(
      <LangProvider>
        <GameCanvas
          sport="boxing"
          onEngine={onEngine}
          tracking={tracking}
          onBoxingDiagnosticEvent={onBoxingDiagnosticEvent}
        />
      </LangProvider>,
    );
  const event: BoxingDiagnosticEvent = {
    type: 'ignored',
    observedAtMs: 10,
    actionId: 3,
    hand: 'left',
    source: 'camera',
    captureAtMs: 9,
    reason: 'stale',
  };

  await act(async () => {
    render(first, 'TRACKING');
  });
  await vi.waitFor(() => expect(games).toHaveLength(1));
  await act(async () => {
    render(latest, 'TRACKING · LUTA');
  });

  expect(games).toHaveLength(1);
  games[0]!.onDiagnosticEvent?.(event);
  expect(first).not.toHaveBeenCalled();
  expect(latest).toHaveBeenCalledWith(event);
  await act(async () => {
    root.unmount();
  });
});

it('mounts the slow-camera live region in the document before its warning arrives', async () => {
  games.length = 0;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <GameCanvas sport="boxing" onEngine={() => {}} tracking="TRACKING" />
        </LangProvider>,
      );
    });
    await vi.waitFor(() => expect(games).toHaveLength(1));

    const notice = container.querySelector('.game-notice[role="status"]');
    expect(notice).not.toBeNull();
    expect(notice?.isConnected).toBe(true);
    expect(notice?.textContent).toBe('');
    expect(notice?.getAttribute('aria-live')).toBe('polite');
    expect(notice?.getAttribute('aria-atomic')).toBe('true');

    await act(async () => {
      games[0]!.updateHud!({
        score: 0,
        label: '',
        speed01: 0,
        status: '',
        notice: 'Slow camera: close other programs',
      });
    });

    expect(container.querySelector('.game-notice[role="status"]')).toBe(notice);
    expect(notice?.textContent).toBe('Slow camera: close other programs');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('opens boxing directly in bag or dodge mode when selected and exits tutorial on opponent switch', async () => {
  localStorage.setItem('nevergear-lang', 'pt');
  games.length = 0;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <GameCanvas
            sport="boxing"
            onEngine={() => {}}
            tracking="TRACKING"
            boxingSetup={{ mode: 'bag', opponent: 'aggressive' }}
          />
        </LangProvider>,
      );
    });
    await vi.waitFor(() => expect(games).toHaveLength(1));
    expect(games[0]!.mode).toBe('bag');

    await act(async () => {
      root.render(
        <LangProvider>
          <GameCanvas
            key="dodge"
            sport="boxing"
            onEngine={() => {}}
            tracking="TRACKING"
            boxingSetup={{ mode: 'dodge', opponent: 'aggressive' }}
          />
        </LangProvider>,
      );
    });
    await vi.waitFor(() => expect(games).toHaveLength(2));
    expect(games[1]!.mode).toBe('dodge');

    await act(async () => {
      root.render(
        <LangProvider>
          <GameCanvas key="warmup" sport="boxing" onEngine={() => {}} tracking="TRACKING" />
        </LangProvider>,
      );
    });
    await vi.waitFor(() => expect(games).toHaveLength(3));
    expect(games[2]!.mode).toBe('tutorial');

    await act(async () => {
      games[2]!.updateHud!({
        score: 0,
        label: '',
        speed01: 0,
        status: '',
        boxing: {
          playerHp: 100,
          opponentHp: 100,
          maxHp: 100,
          round: 1,
          rounds: 3,
          secondsLeft: 45,
          segmentRound: 1,
          selectionOpen: true,
        },
      });
    });

    const buttons = [...container.querySelectorAll('.boxing-setup button')];
    expect(buttons.some((button) => button.textContent === 'Saco de Pancada')).toBe(true);
    expect(buttons.some((button) => button.textContent === 'Esquiva')).toBe(true);
    const technicalOpponent = buttons.find((button) => button.textContent === 'Técnico');
    expect(technicalOpponent).toBeDefined();
    await act(async () => {
      technicalOpponent!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await vi.waitFor(() => expect(games).toHaveLength(4));
    expect(games[3]!.mode).toBe('fight');
    expect(games[3]!.opponent).toBe('technical');

    await act(async () => {
      games[3]!.updateHud!({
        score: 0,
        label: '',
        speed01: 0,
        status: '',
        boxing: {
          playerHp: 100,
          opponentHp: 100,
          maxHp: 100,
          round: 1,
          rounds: 3,
          secondsLeft: 45,
          segmentRound: 1,
          selectionOpen: true,
        },
      });
    });

    const bagButton = [...container.querySelectorAll('.boxing-setup button')].find(
      (button) => button.textContent === 'Saco de Pancada',
    );
    expect(bagButton).toBeDefined();
    await act(async () => {
      bagButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await vi.waitFor(() => expect(games).toHaveLength(5));
    expect(games[4]!.mode).toBe('bag');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('surfaces all boxing modes in GameLobby and hides opponent selection in bag mode', async () => {
  localStorage.setItem('nevergear-lang', 'pt');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const onBoxingSetup = vi.fn();
  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <GameLobby
            sport="boxing"
            goal={100}
            onGoal={() => {}}
            boxingSetup={{ mode: 'fight', opponent: 'aggressive' }}
            onBoxingSetup={onBoxingSetup}
            onPlay={() => {}}
            onBack={() => {}}
          />
        </LangProvider>,
      );
    });
    const bagButton = [...container.querySelectorAll('.lobby-options button')].find(
      (button) => button.textContent === 'Saco de Pancada',
    );
    expect(bagButton).toBeDefined();
    await act(async () => {
      bagButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onBoxingSetup).toHaveBeenCalledWith({ mode: 'bag', opponent: 'aggressive' });

    await act(async () => {
      root.render(
        <LangProvider>
          <GameLobby
            sport="boxing"
            goal={100}
            onGoal={() => {}}
            boxingSetup={{ mode: 'bag', opponent: 'aggressive' }}
            onBoxingSetup={onBoxingSetup}
            onPlay={() => {}}
            onBack={() => {}}
          />
        </LangProvider>,
      );
    });
    const legends = [...container.querySelectorAll('.lobby-options legend')].map((el) => el.textContent);
    expect(legends).toContain('Modo');
    expect(legends).not.toContain('Adversário');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

function LobbyToRing({ ironMan = false }: { ironMan?: boolean }) {
  const [playing, setPlaying] = useState(false);
  const [setup, setSetup] = useState<BoxingSetup>(DEFAULT_BOXING_SETUP);
  return playing ? (
    <GameCanvas
      sport="boxing"
      onEngine={() => {}}
      tracking="TRACKING"
      boxingSetup={setup}
      onBoxingSetup={setSetup}
      ironMan={ironMan ? { onComplete: () => {} } : undefined}
    />
  ) : (
    <GameLobby
      sport="boxing"
      goal={100}
      onGoal={() => {}}
      boxingSetup={setup}
      onBoxingSetup={setSetup}
      onPlay={() => setPlaying(true)}
      onBack={() => {}}
    />
  );
}

it('launches boxing directly in fight mode when Fight is explicitly chosen in the lobby, while keeping Iron Man forced to fight', async () => {
  localStorage.setItem('nevergear-lang', 'pt');
  games.length = 0;

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        <LangProvider>
          <LobbyToRing />
        </LangProvider>,
      );
    });
    const dodgeBtn = [...container.querySelectorAll('.lobby-options button')].find((b) => b.textContent === 'Esquiva');
    const fightBtn = [...container.querySelectorAll('.lobby-options button')].find((b) => b.textContent === 'Luta');
    const playBtn = container.querySelector('.lobby-play') as HTMLButtonElement | null;
    expect(dodgeBtn).toBeDefined();
    expect(fightBtn).toBeDefined();
    expect(playBtn).not.toBeNull();

    await act(async () => {
      dodgeBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      fightBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      playBtn!.click();
    });

    await vi.waitFor(() => expect(games).toHaveLength(1));
    expect(games[0]!.mode).toBe('fight');

    await act(async () => {
      root.render(
        <LangProvider>
          <LobbyToRing key="iron" ironMan />
        </LangProvider>,
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.lobby-play')!.click();
    });
    await vi.waitFor(() => expect(games).toHaveLength(2));
    expect(games[1]!.mode).toBe('fight');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('leaves arrows and Space to the browser when the game takes no keys', async () => {
  games.length = 0;
  const root = createRoot(document.createElement('div'));
  await act(async () => {
    root.render(
      <LangProvider>
        <GameCanvas sport="boxing" onEngine={() => {}} tracking="TRACKING" />
      </LangProvider>,
    );
  });
  await vi.waitFor(() => expect(games).toHaveLength(1));
  for (const key of ['ArrowDown', ' ']) {
    const event = new KeyboardEvent('keydown', { key, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
  await act(async () => {
    root.unmount();
  });
});

it('reports a replay for every sport, so diagnostics can start over', async () => {
  games.length = 0;
  const container = document.createElement('div');
  const root = createRoot(container);
  const onRunRestart = vi.fn();
  await act(async () => {
    root.render(
      <LangProvider>
        <GameCanvas sport="boxing" onEngine={() => {}} tracking="TRACKING" onRunRestart={onRunRestart} />
      </LangProvider>,
    );
  });
  await vi.waitFor(() => expect(games).toHaveLength(1));
  await act(async () => {
    games[0]!.updateHud!({
      score: 0,
      label: '',
      speed01: 0,
      status: '',
      finished: { title: 'Fim', detail: '', standings: [], standingsFinal: true, restart01: 1 },
    } as unknown as BoxingTestHud);
  });
  expect(onRunRestart).toHaveBeenCalled();
  await act(async () => {
    root.unmount();
  });
});
