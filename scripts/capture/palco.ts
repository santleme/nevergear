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
async function createCoreografia(sport: Sport, game: unknown): Promise<{ quadro(nowMs: number): void } | undefined> {
  try {
    if (sport === 'athletics') {
      const modulo = await import('./coreografia/atletismo');
      return modulo.coreografiaAtletismo(game);
    }
    if (sport === 'tennis') {
      const modulo = await import('./coreografia/tenis');
      return modulo.coreografiaTenis(game);
    }
    const modulo = await import('./coreografia/boxe');
    return modulo.coreografiaBoxe(game);
  } catch (error) {
    console.warn(`palco: sem coreografia para ${sport} — captura sem inputs`, error);
    return undefined;
  }
}

try {
  palco.game = await createGame(sport, canvas, seed);
  window.palcoCoreografia = await createCoreografia(sport, palco.game);
  palco.ready = true;
} catch (error) {
  palco.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  throw error;
}
