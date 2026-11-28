import { createFrameSink } from './frameSink';
import { createSeededRandom, installTimeMachine } from './timeMachine';

type Sport = 'athletics' | 'tennis' | 'boxing';

interface Palco {
  ready: boolean;
  sport: Sport;
  game: unknown;
  error?: string;
  pump(frames: number): void;
  drain(): string[];
  stats(): { framesPumped: number; virtualMs: number };
}

declare global {
  interface Window {
    palco: Palco;
    palcoCoreografia?: { quadro(nowMs: number): void };
  }
}

const SPORTS: readonly Sport[] = ['athletics', 'tennis', 'boxing'];

function readBootParams(): { sport: Sport; seed: number } {
  const params = new URLSearchParams(window.location.search);
  const sportParam = params.get('sport') ?? 'athletics';
  if (!SPORTS.includes(sportParam as Sport)) throw new Error(`Unknown capture sport: ${sportParam}`);
  const seed = Number(params.get('seed') ?? '7');
  if (!Number.isFinite(seed)) throw new Error(`Invalid capture seed: ${params.get('seed')}`);
  return { sport: sportParam as Sport, seed };
}

async function createGame(sport: Sport, canvas: HTMLCanvasElement, seed: number): Promise<unknown> {
  if (sport === 'athletics') {
    const { AthleticsGame } = await import('../../src/games/athletics/AthleticsGame');
    return new AthleticsGame(canvas, () => {}, undefined, 100);
  }
  if (sport === 'tennis') {
    const { TennisGame } = await import('../../src/games/tennis/TennisGame');
    return new TennisGame(canvas, () => {}, undefined, { tutorial: false, randomSeed: seed });
  }
  const { BoxingGame } = await import('../../src/games/boxing/BoxingGame');
  const seededRng = createSeededRandom((seed ^ 0x9e3779b9) >>> 0);
  return new BoxingGame(canvas, () => {}, undefined, seededRng, {
    mode: 'fight',
    opponent: 'aggressive',
    holdResult: true,
    motionRng: () => 0,
  });
}

const { sport, seed } = readBootParams();
const timeMachine = installTimeMachine(seed);
const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('Capture canvas #game not found');
const frameSink = createFrameSink(canvas);
let framesPumped = 0;

const palco: Palco = {
  ready: false,
  sport,
  game: undefined,
  pump(frames: number): void {
    if (!Number.isInteger(frames) || frames < 1)
      throw new Error(`pump expects a positive integer frame count, got ${frames}`);
    for (let frame = 0; frame < frames; frame += 1) {
      window.palcoCoreografia?.quadro(timeMachine.now());
      timeMachine.pump();
      frameSink.capture();
      framesPumped += 1;
    }
  },
  drain(): string[] {
    return frameSink.drain();
  },
  stats(): { framesPumped: number; virtualMs: number } {
    return { framesPumped, virtualMs: timeMachine.now() };
  },
};
window.palco = palco;

// Choreography modules are optional per sport: while a sport's module does not
// exist the dynamic import rejects and the scene runs inputless (foundation
// smoke captures). Each choreographer owns exactly one module file, so this
// wiring never needs editing again.
type CoreografiaFabrica = (game: unknown) => { quadro(nowMs: number): void };
const MODULOS = import.meta.glob('./coreografia/*.ts') as Record<
  string,
  () => Promise<Record<string, CoreografiaFabrica | unknown>>
>;
const ARQUIVO_POR_SPORT: Record<Sport, { arquivo: string; fabrica: string }> = {
  athletics: { arquivo: './coreografia/atletismo.ts', fabrica: 'coreografiaAtletismo' },
  tennis: { arquivo: './coreografia/tenis.ts', fabrica: 'coreografiaTenis' },
  boxing: { arquivo: './coreografia/boxe.ts', fabrica: 'coreografiaBoxe' },
};

async function createCoreografia(sport: Sport, game: unknown): Promise<{ quadro(nowMs: number): void } | undefined> {
  const alvo = ARQUIVO_POR_SPORT[sport];
  const carregar = MODULOS[alvo.arquivo];
  if (!carregar) {
    console.warn(`palco: sem coreografia para ${sport} — captura sem inputs`);
    return undefined;
  }
  const modulo = await carregar();
  const fabrica = modulo[alvo.fabrica];
  if (typeof fabrica !== 'function') throw new Error(`coreografia ${alvo.arquivo} não exporta ${alvo.fabrica}`);
  return (fabrica as CoreografiaFabrica)(game);
}

try {
  palco.game = await createGame(sport, canvas, seed);
  window.palcoCoreografia = await createCoreografia(sport, palco.game);
  palco.ready = true;
} catch (error) {
  palco.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  throw error;
}
