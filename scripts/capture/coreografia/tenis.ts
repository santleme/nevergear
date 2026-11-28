/**
 * Tennis choreography for the deterministic capture stage (docs/design-palco-videos.md §Tênis).
 *
 * Reactive per-frame machine: the only inputs are serve tosses and timed racket swings — movement
 * is the game's own Mii-style auto-glide. Everything is a deterministic function of the virtual
 * clock, the game state and the point/exchange counters, so a capture seed reproduces bit-for-bit.
 *
 * Timing model (verified in src/games/tennis/TennisGame.ts):
 * - Swings are adjudicated against the ball rewound to `peakTimestampMs`; delivery latency does
 *   not corrupt timing, but a swing stamped in the FUTURE clamps to now — so the confirmed swing
 *   is only ever delivered once the virtual clock has reached the planned peak.
 * - Direction comes from the timing error at the contact plane (z = 7.2): early (negative) pulls
 *   cross-court, late (positive) pushes down the line, zero is center.
 * - A serve struck within ±130 ms of `phase.idealHitMs` is the fast serve with the white trail.
 * - A serve return only counts after the first bounce (`servingFlight && bounces === 0` annuls).
 *
 * The pure planning functions are exported for tests; the machine itself reads game internals
 * with the same `(game as …)` cast the game's own tests use — a dev-tool coupling, by design.
 */
import type { SportActionEvent } from '../../../src/cv/protocol';
import { advanceBall, timeAtPlane, type BallState } from '../../../src/games/tennis/ballistics';
import { awardPoint, type PlayerSide, type TennisScoreState } from '../../../src/games/tennis/tennisScore';

// ---------------------------------------------------------------- pure planning

export interface PlanoRebatida {
  /** Simulation-ms instant the ball crosses the contact plane. */
  cruzamentoSimMs: number;
  /** Simulation-ms instant the swing should peak at, for the chosen timing error. */
  picoSimMs: number;
  /** Effective timing error after dead-ball validation, ms (negative = early/cross). */
  erroEfetivoMs: number;
}

const PLANO_CONTATO_Z = 7.2;
const JOGADOR_Z = 8.3;
const MARGEM_PASSAGEM_Z = 1.2;

/**
 * Plans one return against the contact plane. The desired timing error is validated against the
 * ball rewound to the planned peak: dead balls (second bounce, past the player) and — for serve
 * returns — pre-bounce contacts fall back through a deterministic ladder of smaller errors.
 */
export function planejarRebatida(
  bola: BallState,
  simAgoraMs: number,
  erroDesejadoMs: number,
  opcoes: { exigeQuique?: boolean; planoZ?: number } = {},
): PlanoRebatida | null {
  const cruzamento = timeAtPlane(bola, opcoes.planoZ ?? PLANO_CONTATO_Z);
  if (!cruzamento) return null;
  const cruzamentoSimMs = simAgoraMs + cruzamento.timeSeconds * 1000;

  const valido = (erroMs: number): boolean => {
    const picoSimMs = cruzamentoSimMs + erroMs;
    if (picoSimMs < simAgoraMs - 1) return false;
    const noPico = advanceBall(bola, Math.max(0, (picoSimMs - simAgoraMs) / 1000));
    if (noPico.bounces >= 2) return false;
    if (noPico.position.z > JOGADOR_Z + MARGEM_PASSAGEM_Z) return false;
    if (opcoes.exigeQuique && noPico.bounces < 1) return false;
    return true;
  };

  const candidatos = [erroDesejadoMs, erroDesejadoMs / 2, erroDesejadoMs / 4, 0, -80];
  for (let extra = 40; extra <= 400; extra += 40) candidatos.push(extra);
  for (const erroMs of [...new Set(candidatos)]) {
    if (!valido(erroMs)) continue;
    return { cruzamentoSimMs, picoSimMs: cruzamentoSimMs + erroMs, erroEfetivoMs: erroMs };
  }
  return null;
}

/** Ball arriving on the player's right is a forehand — the same bias the auto-movement uses. */
export function escolherLado(bolaX: number, jogadorX: number): 'forehand' | 'backhand' {
  return bolaX - jogadorX >= -0.3 ? 'forehand' : 'backhand';
}

/** Small deterministic hash — variety in the script without owning rng state. */
export function hash01(...valores: number[]): number {
  let h = 2166136261 >>> 0;
  for (const valor of valores) {
    const inteiro = Math.round(valor * 64);
    h = Math.imul(h ^ (inteiro & 0xffff), 16777619);
    h = Math.imul(h ^ ((inteiro >>> 16) & 0xffff), 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Player shots before the winner attempt of each point — long rallies are the capture's goal. */
export function trocasAlvoDoPonto(ponto: number): number {
  return 4 + Math.floor(hash01(ponto, 77) * 6);
}

/** Serve timing error within the fast-serve window: the sign/magnitude vary the angle and depth. */
export function erroSaqueDoPonto(ponto: number): number {
  const magnitude = 40 + hash01(ponto, 15) * 70;
  return (hash01(ponto, 16) < 0.5 ? -1 : 1) * magnitude;
}

export type IntencaoGolpe = 'controle' | 'pressao' | 'winner' | 'lob' | 'devolucao';

export interface GolpeSpec {
  power01: number;
  erroMs: number;
  contactY: number;
  verticalSpeed: number;
  intencao: IntencaoGolpe;
}

/**
 * The rally script, deterministic per (point, exchange): controlled center balls sustain the
 * rally because the opponent returns everything physically reachable; pace plus a wide timing
 * angle is what pressures and eventually beats them. Winners alternate sides to pull the
 * opponent across the court.
 */
export function escolherGolpe(args: {
  ponto: number;
  troca: number;
  trocasAlvo: number;
  devolucaoDeSaque: boolean;
  /** Stroke side chosen for this shot and the opponent's current court x — winner aiming inputs. */
  lado?: 'forehand' | 'backhand';
  opponentX?: number;
}): GolpeSpec {
  const { ponto, troca, trocasAlvo, devolucaoDeSaque } = args;
  const lado = args.lado ?? 'forehand';
  const opponentX = args.opponentX ?? 0;
  if (devolucaoDeSaque) {
    // Serve returns stay early-to-neutral: positive errors risk the second bounce on a serve.
    return {
      intencao: 'devolucao',
      power01: 0.5 + 0.2 * hash01(ponto, troca, 21),
      erroMs: -120 + 160 * hash01(ponto, troca, 22),
      contactY: 0.4,
      verticalSpeed: 0.8,
    };
  }
  if (troca >= trocasAlvo - 1) {
    // Winners attack the open court: the aim sign is sign(erro)×sideMirror, so the error sign is
    // chosen from the stroke side to send the ball AWAY from the opponent's current position —
    // pure pace cannot beat them (the moving-avatar cap taxes winners up to 35%), but geometry
    // can. Early errors (−350..−385, the scan-proven band) produce the wide angle; when the open
    // court requires a late hit, a moderate positive error still attacks it narrow-but-fast.
    const espelho = lado === 'forehand' ? 1 : -1;
    const alvoPositivo = opponentX !== 0 ? opponentX < 0 : hash01(ponto, troca, 30) < 0.5;
    const cedo = alvoPositivo !== (espelho === 1);
    const magnitude = hash01(ponto, troca, 32);
    return {
      intencao: 'winner',
      power01: 1,
      erroMs: cedo ? -(350 + 35 * magnitude) : 120 + 120 * magnitude,
      contactY: hash01(ponto, troca, 33) < 0.7 ? -0.65 + 0.15 * hash01(ponto, troca, 34) : 0.4,
      verticalSpeed: 0.6,
    };
  }
  if (troca > 0 && troca % 4 === 3) {
    // Pressure shots angle cross-court as well; the sign flips sometimes for line-shot variety.
    const sinal = hash01(ponto, troca, 41) < 0.75 ? -1 : 1;
    return {
      intencao: 'pressao',
      power01: 0.72 + 0.18 * hash01(ponto, troca, 42),
      erroMs: sinal * (140 + 110 * hash01(ponto, troca, 43)),
      contactY: 0.35 + 0.25 * hash01(ponto, troca, 44),
      verticalSpeed: 1,
    };
  }
  if (hash01(ponto, troca, 51) < 0.16) {
    // Occasional lob: high finish sends a deep slow arc — visual variety inside the rally.
    return {
      intencao: 'lob',
      power01: 0.5 + 0.2 * hash01(ponto, troca, 52),
      erroMs: -60 + 120 * hash01(ponto, troca, 53),
      contactY: 1.6 + 0.6 * hash01(ponto, troca, 54),
      verticalSpeed: 1.6,
    };
  }
  return {
    intencao: 'controle',
    power01: 0.35 + 0.25 * hash01(ponto, troca, 61),
    erroMs: -80 + 160 * hash01(ponto, troca, 62),
    contactY: 0.3 + 0.3 * hash01(ponto, troca, 63),
    verticalSpeed: 0.5 + hash01(ponto, troca, 64),
  };
}

/**
 * Who should win each point. The one hard rule: no point ever ends the match — the harness has
 * no restart path, so a finished match would freeze the rest of the capture. The soft rule keeps
 * games competitive: a player already ahead by two concedes, which pushes games toward deuce
 * tension while the player stays the protagonist.
 */
export function decidirVencedorDoPonto(score: TennisScoreState): PlayerSide {
  if (!score.matchWinner) {
    if (awardPoint(score, 'player').matchWonBy) return 'opponent';
    if (awardPoint(score, 'opponent').matchWonBy) return 'player';
  }
  if (score.points.player - score.points.opponent >= 2) return 'opponent';
  return 'player';
}

// ---------------------------------------------------------------- reactive machine

interface TenisInternos {
  phase: { kind: string; idealHitMs?: number };
  ball: BallState | null;
  score: TennisScoreState;
  servingFlight: boolean;
  tossAtMs: number;
  playerX: number;
  opponentX: number;
  lastSimulationTimeMs: number;
  wallToSimulationOffsetMs: number;
  onAction(event: SportActionEvent): void;
  setTossHand(hand: 'left' | 'right' | undefined, atMs?: number): void;
}

interface Agendamento {
  tipo: 'saque' | 'rebatida';
  /** Simulation-ms instants — delivery is compared against the virtual clock, never wall time. */
  inicioSimMs: number;
  picoSimMs: number;
  spec: GolpeSpec;
  lado: 'forehand' | 'backhand';
  inicioDisparado: boolean;
}

const ANTECEDENCIA_INICIO_MS = 150;

export function coreografiaTenis(game: unknown): { quadro(nowMs: number): void; terminou(): boolean } {
  const g = game as TenisInternos;
  const registro: string[] = [];
  (globalThis as { tenisLog?: string[] }).tenisLog = registro;

  let proximoId = 1;
  let pontoIndex = -1;
  let troca = 0;
  let faseAnterior = '';
  let instanteLancamentoSimMs = 0;
  let inicioPontoSimMs = 0;
  let vencedorPretendido: PlayerSide = 'player';
  let agendamento: Agendamento | null = null;
  let vooTratado = false;
  let placarAnterior: TennisScoreState | null = null;

  function registrar(nowMs: number, mensagem: string): void {
    const linha = `[tenis ${(nowMs / 1000).toFixed(2)}s] ${mensagem}`;
    registro.push(linha);
    console.log(linha);
  }

  function eventoInicio(nowMs: number, lado: 'forehand' | 'backhand'): SportActionEvent {
    return {
      id: proximoId++,
      type: 'swing-start',
      hand: 'right',
      side: lado,
      timestampMs: nowMs,
      confidence: 1,
      trackingState: 'tracked',
      source: 'keyboard',
    };
  }

  function eventoGolpe(nowMs: number, lado: 'forehand' | 'backhand', spec: GolpeSpec): SportActionEvent {
    return {
      id: proximoId++,
      type: 'swing',
      hand: 'right',
      side: lado,
      power01: spec.power01,
      contactY: spec.contactY,
      verticalSpeed: spec.verticalSpeed,
      // The game maps wall→simulation with the CURRENT offset, so a swing stamped with the wall
      // time of the delivery frame peaks at the virtual time of that frame — no conversion here.
      // (A conversion would rot: the capture harness advances virtual time one 16.7 ms step per
      // rendered frame while wall time runs free, so the offset drifts constantly.)
      peakTimestampMs: nowMs,
      onsetTimestampMs: nowMs - 250,
      timestampMs: nowMs,
      confidence: 1,
      trackingState: 'tracked',
      source: 'keyboard',
    };
  }

  function agendar(
    tipo: 'saque' | 'rebatida',
    picoSimMs: number,
    spec: GolpeSpec,
    lado: 'forehand' | 'backhand',
    antecedenciaMs: number,
  ): void {
    agendamento = {
      tipo,
      inicioSimMs: picoSimMs - antecedenciaMs,
      picoSimMs,
      spec,
      lado,
      inicioDisparado: false,
    };
  }

  function quadro(nowMs: number): void {
    const fase = g.phase;
    const simAgora = g.lastSimulationTimeMs;
    if (!Number.isFinite(simAgora)) return;

    // --- point bookkeeping: openings, endings, the scoreboard log for curation. All instants are
    // virtual — the curation timeline is the video timeline, not the wall clock.
    const emSaque = fase.kind === 'player-serve' || fase.kind === 'opponent-serve';
    if (emSaque && (faseAnterior === 'point-over' || faseAnterior === '')) {
      pontoIndex += 1;
      troca = 0;
      inicioPontoSimMs = simAgora;
      vencedorPretendido = decidirVencedorDoPonto(g.score);
      instanteLancamentoSimMs = simAgora + 450 + hash01(pontoIndex, 91) * 500;
      registrar(
        simAgora,
        `ponto ${pontoIndex} começa — saque: ${fase.kind === 'player-serve' ? 'jogador' : 'adversário'}, ` +
          `vencedor roteirizado: ${vencedorPretendido}`,
      );
    }

    if (g.score !== placarAnterior) {
      if (placarAnterior) {
        const duracao = ((simAgora - inicioPontoSimMs) / 1000).toFixed(1);
        registrar(
          simAgora,
          `PONTO encerrado — placar ${g.score.points.player}×${g.score.points.opponent} ` +
            `(games ${g.score.games.player}×${g.score.games.opponent}) — ${troca} rebatidas do jogador, ${duracao}s, ` +
            `início em ${(inicioPontoSimMs / 1000).toFixed(2)}s`,
        );
      }
      placarAnterior = g.score;
    }

    // --- fire whatever is scheduled; the confirmed swing only goes once the VIRTUAL clock has
    // reached the planned peak (nearest frame: half a step of slack, 8 ms, instead of a full one)
    if (agendamento) {
      if (fase.kind !== 'rally' && fase.kind !== 'player-serve') {
        agendamento = null;
      } else {
        if (!agendamento.inicioDisparado && simAgora >= agendamento.inicioSimMs) {
          g.onAction(eventoInicio(nowMs, agendamento.lado));
          agendamento.inicioDisparado = true;
        }
        if (simAgora >= agendamento.picoSimMs - 8) {
          g.onAction(eventoGolpe(nowMs, agendamento.lado, agendamento.spec));
          if (agendamento.tipo === 'rebatida') {
            troca += 1;
            registrar(simAgora, `rebatida ${troca} — ${agendamento.spec.intencao} ${agendamento.lado}`);
          }
          agendamento = null;
        }
      }
    }

    // --- player serve: arm, then toss with the free hand, then strike at the ideal apex
    if (!agendamento && fase.kind === 'player-serve') {
      const segurando = simAgora < g.tossAtMs;
      if (segurando && simAgora >= instanteLancamentoSimMs) {
        g.setTossHand(undefined, nowMs);
        g.setTossHand('left', nowMs);
        const ideal = g.phase.idealHitMs;
        if (typeof ideal === 'number') {
          const spec: GolpeSpec = {
            power01: 1,
            erroMs: erroSaqueDoPonto(pontoIndex),
            contactY: 0.5,
            verticalSpeed: 1,
            intencao: 'controle',
          };
          agendar('saque', ideal + spec.erroMs, spec, 'forehand', 200);
        }
      } else if (!segurando) {
        // Resilience: a tossed ball with no schedule (e.g. capture starting mid-serve) is still struck.
        const ideal = typeof fase.idealHitMs === 'number' ? fase.idealHitMs : simAgora + 500;
        const spec: GolpeSpec = { power01: 1, erroMs: 0, contactY: 0.5, verticalSpeed: 1, intencao: 'controle' };
        agendar('saque', Math.max(ideal, simAgora + 260), spec, 'forehand', 200);
      }
    }

    // --- rally: plan once per incoming flight; the latch re-arms when the ball is not incoming
    const bola = g.ball;
    const vindo = fase.kind === 'rally' && bola !== null && bola.lastHitter === 'opponent' && bola.velocity.z > 0.5;
    if (!vindo) vooTratado = false;
    if (!agendamento && vindo && bola && !vooTratado) {
      const trocasAlvo = trocasAlvoDoPonto(pontoIndex);
      const ladoPrevisto = escolherLado(bola.position.x, g.playerX);
      const spec = escolherGolpe({
        ponto: pontoIndex,
        troca,
        trocasAlvo,
        devolucaoDeSaque: g.servingFlight,
        lado: ladoPrevisto,
        opponentX: g.opponentX,
      });
      // Points the opponent should win end in a late whiff: the stroke animation plays, the ball
      // sails past — a genuine missed-swung look instead of a passive freeze. The whiff peak is
      // scheduled WITHOUT the dead-ball validation ladder: falling back to a smaller error would
      // accidentally rescue the return, and a dead-ball whiff is still a whiff.
      const perde = vencedorPretendido === 'opponent' && troca >= trocasAlvo - 1;
      if (perde) {
        const cruzamento = timeAtPlane(bola, PLANO_CONTATO_Z);
        if (cruzamento) {
          vooTratado = true;
          const picoSimMs = simAgora + cruzamento.timeSeconds * 1000 + 620;
          const antecedencia = ANTECEDENCIA_INICIO_MS + hash01(pontoIndex, troca, 71) * 100;
          agendar('rebatida', picoSimMs, spec, escolherLado(bola.position.x, g.playerX), antecedencia);
        }
      } else {
        const plano = planejarRebatida(bola, simAgora, spec.erroMs, { exigeQuique: g.servingFlight });
        if (plano) {
          vooTratado = true;
          const noPico = advanceBall(bola, Math.max(0, (plano.picoSimMs - simAgora) / 1000));
          const lado = escolherLado(noPico.position.x, g.playerX);
          const antecedencia = ANTECEDENCIA_INICIO_MS + hash01(pontoIndex, troca, 71) * 100;
          agendar('rebatida', plano.picoSimMs, spec, lado, antecedencia);
        }
      }
    }

    faseAnterior = fase.kind;
  }

  return { quadro, terminou: () => false };
}
