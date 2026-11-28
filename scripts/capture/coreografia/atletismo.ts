/**
 * The structural part of AthleticsGame the capture script needs. The race object itself is private
 * in production; this dev-only harness reads it deliberately, like the game tests do.
 */
interface AthleticsGameControls {
  setEffort(effort: number): void;
  setFraming(advice: string | undefined): void;
}

interface RivalRaceState {
  name: string;
  distance: number;
  finishS?: number;
}

interface AthleticsRaceState {
  phase: 'framing' | 'warmup' | 'countdown' | 'racing' | 'finished';
  distance: number;
  elapsedS: number;
  finishS?: number;
  rivals: RivalRaceState[];
}

export const CORRIDA_ESFORCO_TETO = 1.15;
export const CORRIDA_ESFORCO_ARRANCADA = 0.95;
export const CORRIDA_ESFORCO_MEIO = 0.8;
export const CORRIDA_EXPLOSAO_S = 2;
export const CORRIDA_FINAL_INICIO_M = 65;
export const CORRIDA_FINAL_TETO_M = 100;
const AQUECIMENTO_ESFORCO = 1;
const DESACELERACAO_POS_CHEGADA_S = 2;
const GAP_FRENTE_M = 0.02;

/**
 * Raw camera effort for the race. Warm-up calibration fixes reference=1, so 1.15 maps to the
 * game's absolute ceiling. A two-second opening at that ceiling was too fast in rehearsal: Davi never
 * caught up. The opening is restrained instead, and the final kick is distance-addressed: the film
 * cares where the runner is, not how long the smoothing happened to take.
 */
export function esforcoCorridaAtletismo(distanceM: number, elapsedS: number): number {
  if (elapsedS < CORRIDA_EXPLOSAO_S) return CORRIDA_ESFORCO_ARRANCADA;
  if (distanceM < CORRIDA_FINAL_INICIO_M) return CORRIDA_ESFORCO_MEIO;
  if (distanceM >= CORRIDA_FINAL_TETO_M) return CORRIDA_ESFORCO_TETO;
  const progresso = (distanceM - CORRIDA_FINAL_INICIO_M) / (CORRIDA_FINAL_TETO_M - CORRIDA_FINAL_INICIO_M);
  return CORRIDA_ESFORCO_MEIO + (CORRIDA_ESFORCO_TETO - CORRIDA_ESFORCO_MEIO) * progresso;
}

function readControls(game: unknown): { controls: AthleticsGameControls; race: AthleticsRaceState } {
  const candidate = game as Partial<AthleticsGameControls> & { race?: Partial<AthleticsRaceState> };
  if (typeof candidate.setEffort !== 'function' || typeof candidate.setFraming !== 'function') {
    throw new Error('coreografiaAtletismo espera setEffort(effort) e setFraming(advice)');
  }
  const race = candidate.race;
  if (
    !race ||
    typeof race.phase !== 'string' ||
    typeof race.distance !== 'number' ||
    typeof race.elapsedS !== 'number' ||
    !Array.isArray(race.rivals)
  ) {
    throw new Error('coreografiaAtletismo espera a leitura interna game.race do atletismo');
  }
  return { controls: candidate as AthleticsGameControls, race: race as AthleticsRaceState };
}

function formatRaceSecond(seconds: number | undefined): string {
  return seconds === undefined ? '—' : `${seconds.toFixed(3)}s`;
}

/** The 100 m film: explode, become the chased underdog, then answer Davi at the line. */
export function coreografiaAtletismo(game: unknown): { quadro(nowMs: number): void; terminou(): boolean } {
  const { controls, race } = readControls(game);
  let firstFrame = true;
  let phaseLogged: string | undefined;
  // The scripted explosion means the player starts as the leader; the first pass to log is Davi's.
  let leader: 'player' | 'davi' = 'player';
  let finishLogged = false;

  function log(message: string): void {
    console.log(`[coreografia-atletismo] ${message}`);
  }

  function logPhase(): void {
    if (race.phase === phaseLogged) return;
    phaseLogged = race.phase;
    log(`fase=${race.phase} elapsed=${race.elapsedS.toFixed(2)}s distância=${race.distance.toFixed(2)}m`);
  }

  function logLeadership(): void {
    if (race.phase !== 'racing') return;
    const davi = race.rivals.find((rival) => rival.name === 'Davi');
    if (!davi) return;
    const gap = race.distance - davi.distance;
    const nowLeader = gap > GAP_FRENTE_M ? 'player' : gap < -GAP_FRENTE_M ? 'davi' : 'empate';
    if (nowLeader === leader || nowLeader === 'empate') return;
    leader = nowLeader;
    const quem = leader === 'player' ? 'jogador' : 'Davi';
    log(
      `${quem} passou · elapsed=${race.elapsedS.toFixed(2)}s · jogador=${race.distance.toFixed(2)}m · Davi=${davi.distance.toFixed(2)}m · gap=${gap.toFixed(2)}m`,
    );
  }

  function logFinish(): void {
    if (finishLogged || race.phase !== 'finished' || race.finishS === undefined) return;
    if (race.elapsedS < race.finishS + DESACELERACAO_POS_CHEGADA_S) return;
    finishLogged = true;
    const davi = race.rivals.find((rival) => rival.name === 'Davi');
    log(
      `chegada · jogador=${formatRaceSecond(race.finishS)} · Davi=${formatRaceSecond(davi?.finishS)} · diferença=${
        davi?.finishS === undefined ? '—' : `${(davi.finishS - race.finishS).toFixed(3)}s`
      }`,
    );
  }

  return {
    quadro(_nowMs: number): void {
      if (firstFrame) {
        firstFrame = false;
        controls.setFraming(undefined);
        log('framing destravado');
      }
      logPhase();
      const effort =
        race.phase === 'framing' || race.phase === 'warmup'
          ? AQUECIMENTO_ESFORCO
          : esforcoCorridaAtletismo(race.distance, race.elapsedS);
      controls.setEffort(effort);
      logLeadership();
      logFinish();
    },
    terminou(): boolean {
      return (
        race.phase === 'finished' &&
        race.finishS !== undefined &&
        race.elapsedS >= race.finishS + DESACELERACAO_POS_CHEGADA_S - 1e-9
      );
    },
  };
}
