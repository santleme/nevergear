import { describe, expect, it } from 'vitest';
import {
  coreografiaAtletismo,
  CORRIDA_ESFORCO_ARRANCADA,
  CORRIDA_ESFORCO_MEIO,
  CORRIDA_ESFORCO_TETO,
  esforcoCorridaAtletismo,
} from '../scripts/capture/coreografia/atletismo';
import { createSeededRandom } from '../scripts/capture/timeMachine';
import { Race } from '../src/games/athletics/race';

type Fase = 'framing' | 'warmup' | 'countdown' | 'racing' | 'finished';

interface RaceMock {
  phase: Fase;
  distance: number;
  elapsedS: number;
  speed: number;
  finishS?: number;
  rivals: { name: string; distance: number; finishS?: number }[];
}

function createMockGame() {
  const race: RaceMock = {
    phase: 'framing',
    distance: 0,
    elapsedS: 0,
    speed: 0,
    rivals: [{ name: 'Davi', distance: 0 }],
  };
  const efforts: number[] = [];
  const framings: (string | undefined)[] = [];
  const game = {
    race,
    setFraming(advice: string | undefined) {
      framings.push(advice);
    },
    setEffort(effort: number) {
      efforts.push(effort);
    },
  };
  return { game, race, efforts, framings };
}

describe('esforcoCorridaAtletismo', () => {
  it('starts with the restrained two-second explosion that still lets Davi come back', () => {
    expect(esforcoCorridaAtletismo(0, 0)).toBe(CORRIDA_ESFORCO_ARRANCADA);
    expect(esforcoCorridaAtletismo(8, 1.99)).toBe(CORRIDA_ESFORCO_ARRANCADA);
    expect(CORRIDA_ESFORCO_ARRANCADA).toBeLessThan(CORRIDA_ESFORCO_TETO);
  });

  it('drops to the pressure pace after the explosion', () => {
    expect(esforcoCorridaAtletismo(14, 2.01)).toBe(CORRIDA_ESFORCO_MEIO);
    expect(esforcoCorridaAtletismo(45, 8)).toBe(CORRIDA_ESFORCO_MEIO);
    expect(CORRIDA_ESFORCO_MEIO).toBeLessThan(0.9);
    expect(CORRIDA_ESFORCO_MEIO).toBeGreaterThan(0.75);
  });

  it('ramps back to the ceiling at the line, by distance rather than race clock', () => {
    const at65 = esforcoCorridaAtletismo(65, 8);
    const at80 = esforcoCorridaAtletismo(80, 8);
    const at95 = esforcoCorridaAtletismo(95, 8);
    const at100 = esforcoCorridaAtletismo(100, 8);
    const sameClockLaterOnCourse = esforcoCorridaAtletismo(100, 12);

    expect(at65).toBe(CORRIDA_ESFORCO_MEIO);
    expect(at65).toBeLessThan(at80);
    expect(at80).toBeLessThan(at95);
    expect(at95).toBeLessThan(at100);
    expect(at100).toBe(CORRIDA_ESFORCO_TETO);
    expect(sameClockLaterOnCourse).toBe(CORRIDA_ESFORCO_TETO);
  });
});

describe('coreografiaAtletismo', () => {
  it('unlocks framing on the first frame and feeds full warmup effort every frame', () => {
    const { game, race, efforts, framings } = createMockGame();
    const coreografia = coreografiaAtletismo(game);

    coreografia.quadro(1000);
    race.phase = 'warmup';
    coreografia.quadro(1000 + 1000 / 60);

    expect(framings).toEqual([undefined]);
    expect(efforts).toEqual([1, 1]);
  });

  it('switches from warmup effort to race effort as soon as countdown starts', () => {
    const { game, race, efforts } = createMockGame();
    const coreografia = coreografiaAtletismo(game);

    coreografia.quadro(1000);
    race.phase = 'countdown';
    coreografia.quadro(1000 + 1000 / 60);

    expect(efforts[0]).toBe(1);
    expect(efforts[1]).toBe(esforcoCorridaAtletismo(race.distance, race.elapsedS));
    expect(efforts[1]).toBe(CORRIDA_ESFORCO_ARRANCADA);
  });

  it('finishes only after the finish time exists and two slowdown seconds elapsed', () => {
    const { game, race } = createMockGame();
    const coreografia = coreografiaAtletismo(game);
    race.phase = 'finished';
    race.finishS = 16;
    race.elapsedS = 17.99;

    expect(coreografia.terminou()).toBe(false);

    race.elapsedS = 18;
    expect(coreografia.terminou()).toBe(true);
  });

  it('produces a seeded race where Davi passes and the player answers in the last ten metres', () => {
    const race = new Race(100, createSeededRandom(7));
    const game = {
      race,
      setFraming(advice: string | undefined) {
        race.setFraming(advice);
      },
      setEffort(effort: number) {
        race.setEffort(effort);
      },
    };
    const coreografia = coreografiaAtletismo(game);
    const events: { daviPassM?: number; playerAnswerM?: number } = {};
    let wasDaviAhead = false;
    let nowMs = 1000;

    for (let frame = 0; frame < 60 * 40 && !coreografia.terminou(); frame += 1) {
      coreografia.quadro(nowMs);
      race.step(1 / 60);
      nowMs += 1000 / 60;
      if (race.phase !== 'racing' && race.phase !== 'finished') continue;
      const davi = race.rivals.find((rival) => rival.name === 'Davi')!;
      const gap = race.distance - davi.distance;
      if (gap < 0) {
        if (!wasDaviAhead && events.daviPassM === undefined && race.distance > 1) events.daviPassM = race.distance;
        wasDaviAhead = true;
      } else if (wasDaviAhead && gap >= 0 && events.playerAnswerM === undefined) {
        events.playerAnswerM = race.distance;
        wasDaviAhead = false;
      }
    }

    const davi = race.rivals.find((rival) => rival.name === 'Davi')!;
    expect(race.phase).toBe('finished');
    expect(race.reference).toBe(1);
    expect(race.finishS).toBeDefined();
    expect(davi.finishS).toBeDefined();
    expect(events.daviPassM).toBeDefined();
    expect(events.playerAnswerM).toBeDefined();
    expect(events.playerAnswerM!).toBeGreaterThan(90);
    expect(events.playerAnswerM!).toBeLessThan(98);
    expect(race.finishS!).toBeLessThan(davi.finishS!);
    expect(davi.finishS! - race.finishS!).toBeLessThanOrEqual(0.3);
  });
});
