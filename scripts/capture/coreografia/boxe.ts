import type { Hand, PunchKind, PunchTargetZone, SportActionEvent } from '../../../src/cv/protocol';
import type { OpponentAiState, Zone } from '../../../src/games/boxing/opponentAi';
import type { BoxingState } from '../../../src/games/boxing/boxingRules';

type Posicao = { readonly x: number; readonly z: number };
type GolpeOponente = Exclude<PunchKind, 'unknown'>;
type AlvoOponente = Exclude<PunchTargetZone, 'unknown'>;

export type DefesaEscolhida =
  | { readonly tipo: 'duck' }
  | { readonly tipo: 'slip'; readonly zona: -1 | 1 }
  | { readonly tipo: 'guard' };

export interface AtaqueTelegrafado {
  readonly attackKind: GolpeOponente;
  readonly target: AlvoOponente;
  readonly targetZone: Zone;
}

export interface PreferenciaDefesa {
  /** Straight-head defense alternates so the film shows both the camera roll and the duck. */
  readonly retaCabeca: 'slip' | 'duck';
  /** Lane used when a slip needs to leave the center; alternating it keeps the camera moving. */
  readonly ladoLivre: -1 | 1;
}

function zonaDeSlip(targetZone: Zone, ladoLivre: -1 | 1): -1 | 1 {
  if (targetZone === -1) return 1;
  if (targetZone === 1) return -1;
  return ladoLivre;
}

/** The defense matrix of `opponentAi.isDodgedTyped`, expressed as the input the choreography must hold. */
export function escolherDefesa(ataque: AtaqueTelegrafado, preferencia: PreferenciaDefesa): DefesaEscolhida {
  if (ataque.attackKind === 'hook') return { tipo: 'duck' };
  if (ataque.attackKind === 'uppercut')
    return { tipo: 'slip', zona: zonaDeSlip(ataque.targetZone, preferencia.ladoLivre) };
  if (ataque.target === 'body') return { tipo: 'guard' };
  if (preferencia.retaCabeca === 'duck') return { tipo: 'duck' };
  return { tipo: 'slip', zona: zonaDeSlip(ataque.targetZone, preferencia.ladoLivre) };
}

export interface SocoDeCombo {
  /** Wait after the previous punch start; the first punch starts immediately. */
  readonly esperaMs: number;
  readonly hand: Hand;
  readonly punchKind: Exclude<PunchKind, 'unknown'>;
  readonly punchTargetZone: Exclude<PunchTargetZone, 'unknown'>;
  readonly power01: number;
}

const COMBOS: readonly (readonly SocoDeCombo[])[] = [
  [
    { esperaMs: 0, hand: 'left', punchKind: 'straight', punchTargetZone: 'head', power01: 0.78 },
    { esperaMs: 320, hand: 'right', punchKind: 'hook', punchTargetZone: 'head', power01: 0.86 },
    { esperaMs: 350, hand: 'left', punchKind: 'straight', punchTargetZone: 'body', power01: 0.82 },
  ],
  [
    { esperaMs: 0, hand: 'right', punchKind: 'straight', punchTargetZone: 'body', power01: 0.84 },
    { esperaMs: 300, hand: 'left', punchKind: 'straight', punchTargetZone: 'head', power01: 0.8 },
    { esperaMs: 370, hand: 'right', punchKind: 'uppercut', punchTargetZone: 'head', power01: 0.95 },
    { esperaMs: 330, hand: 'left', punchKind: 'hook', punchTargetZone: 'head', power01: 0.88 },
  ],
  [
    { esperaMs: 0, hand: 'left', punchKind: 'hook', punchTargetZone: 'head', power01: 0.8 },
    { esperaMs: 340, hand: 'right', punchKind: 'straight', punchTargetZone: 'body', power01: 0.86 },
    { esperaMs: 310, hand: 'left', punchKind: 'uppercut', punchTargetZone: 'head', power01: 1 },
  ],
  [
    { esperaMs: 0, hand: 'right', punchKind: 'straight', punchTargetZone: 'head', power01: 0.82 },
    { esperaMs: 360, hand: 'left', punchKind: 'hook', punchTargetZone: 'head', power01: 0.88 },
    { esperaMs: 300, hand: 'right', punchKind: 'straight', punchTargetZone: 'body', power01: 0.84 },
    { esperaMs: 390, hand: 'left', punchKind: 'uppercut', punchTargetZone: 'head', power01: 0.98 },
  ],
];

/** Deterministic combo rotation: no randomness beyond the seeded fight itself. */
export function planoDeCombo(indice: number): readonly SocoDeCombo[] {
  return COMBOS[((indice % COMBOS.length) + COMBOS.length) % COMBOS.length]!;
}

/**
 * Planned imperfection: the 2nd and 5th telegraphed attacks are allowed to land while the player
 * has at least 75 HP. Two clean punches cost 20 HP total, so the camera-shake moments are safe.
 */
export function deveLevarSoco(numeroAtaque: number, playerHp: number): boolean {
  return playerHp >= 75 && (numeroAtaque === 2 || numeroAtaque === 5);
}

interface ControleBoxe {
  onAction(event: SportActionEvent): void;
  onKey(key: string): void;
  onKeyUp(key: string): void;
  setDodgeZone(zone: Zone | undefined, atMs?: number | null): void;
  setDuck(ducked: boolean | undefined, atMs?: number | null): void;
  setLateralDash?(dash: -1 | 0 | 1 | undefined): void;
}

interface InternosBoxe {
  readonly ai: OpponentAiState;
  readonly fightMs: number;
  readonly match: BoxingState;
  readonly counter?: { readonly fromMs: number; readonly untilMs: number };
  readonly playerPos: Posicao;
  readonly opponentPos: Posicao;
  readonly gate?: { readonly phase?: string };
  readonly breakMsLeft?: number;
  readonly pendingBell?: unknown;
}

interface SocoPendente {
  readonly confirmarEmMs: number;
  readonly inicioMs: number;
  readonly hand: Hand;
  readonly punchKind: Exclude<PunchKind, 'unknown'>;
  readonly punchTargetZone: Exclude<PunchTargetZone, 'unknown'>;
  readonly power01: number;
}

interface ItemComboEmAndamento extends SocoDeCombo {
  readonly iniciarEmMs: number;
}

interface ComboEmAndamento {
  readonly itens: readonly ItemComboEmAndamento[];
  proximo: number;
  readonly ocupadoAteMs: number;
}

interface DefesaPlanejada {
  readonly impactAtMs: number;
  readonly attackKind: GolpeOponente;
  readonly target: AlvoOponente;
  readonly targetZone: Zone;
  readonly acao: DefesaEscolhida | { readonly tipo: 'levar' };
  readonly numeroAtaque: number;
}

interface DefesaAtiva {
  readonly acao: Exclude<DefesaEscolhida, { readonly tipo: never }>;
  readonly ateFightMs: number;
  readonly numeroAtaque: number;
  guardaAplicada: boolean;
}

const DESLOCAMENTO_DEFESA_MS = 120;
const RESPIRO_DEFESA_MS = 220;
const EXTENSAO_SOCO_MS = 100;
const ALCANCE_SOCO_M = 2.95;
const HP_INICIO_FINALIZACAO = 24;
const PAUSAS_ENTRE_COMBOS_MS = [3000, 3600, 3200, 4000] as const;
const TECLAS_MOVIMENTO = ['w', 'a', 's', 'd'] as const;

const distancia = (a: Posicao, b: Posicao) => Math.hypot(a.x - b.x, a.z - b.z);

export interface CoreografiaBoxe {
  quadro(nowMs: number): void;
  terminou(): boolean;
  telemetria(): Record<string, number | string | undefined>;
}

/**
 * Reactive boxing choreography. It is deliberately not a perfect defense bot: attacks 2 and 5
 * are taken on the chin while HP is safe; everything else follows the real defense matrix and
 * turns successful slips/ducks into one power-1 counter-uppercut. Movement is continuous WASD
 * circling with a scripted retreat once per cycle, because the camera always chases the opponent.
 */
export function coreografiaBoxe(game: unknown): CoreografiaBoxe {
  const controle = game as ControleBoxe;
  const internos = () => game as InternosBoxe;

  let proximoId = 1;
  let ultimoNowMs = 0;
  let vencedorEmMs: number | undefined;
  let fimAnunciado = false;
  let comboIndex = 0;
  let combo: ComboEmAndamento | undefined;
  let proximoComboEmMs = Number.NEGATIVE_INFINITY;
  let proximoUppercutFinalEmMs = Number.NEGATIVE_INFINITY;
  let proximaMaoFinal: Hand = 'right';
  let proximaMaoContra: Hand = 'left';
  let ultimoCounterVistoMs: number | undefined;
  let retasCabecaDefendidos = 0;
  let ladoLivreSlip: -1 | 1 = 1;
  let ataquesVistos = 0;
  let defesaPlanejada: DefesaPlanejada | undefined;
  let defesaAtiva: DefesaAtiva | undefined;
  let limparDash = false;
  let resfriamentoContraAteMs = Number.NEGATIVE_INFINITY;

  const confirmacoes: SocoPendente[] = [];
  const teclasMovimento = new Set<string>();
  const contadores = {
    socosIniciados: 0,
    socosConfirmados: 0,
    combos: 0,
    contraAtaques: 0,
    uppercutsFinais: 0,
    ataquesVistos: 0,
    dosesPlanejadas: 0,
    ducks: 0,
    slips: 0,
    guardas: 0,
  };

  function eventoBase(id: number, timestampMs: number) {
    return { id, timestampMs, confidence: 1, trackingState: 'tracked' as const, source: 'cv' as const };
  }

  function soltarMovimento(): void {
    for (const tecla of [...teclasMovimento]) {
      controle.onKeyUp(tecla);
      teclasMovimento.delete(tecla);
    }
  }

  function aplicarMovimento(desejadas: ReadonlySet<string>): void {
    for (const tecla of [...teclasMovimento]) {
      if (desejadas.has(tecla)) continue;
      controle.onKeyUp(tecla);
      teclasMovimento.delete(tecla);
    }
    for (const tecla of desejadas) {
      if (teclasMovimento.has(tecla)) continue;
      controle.onKey(tecla);
      teclasMovimento.add(tecla);
    }
  }

  function neutralizarDefesa(): void {
    controle.setDodgeZone(0);
    controle.setDuck(false);
    if (defesaAtiva?.guardaAplicada) controle.onKeyUp('q');
    defesaAtiva = undefined;
  }

  function agendarSoco(
    nowMs: number,
    hand: Hand,
    punchKind: Exclude<PunchKind, 'unknown'>,
    punchTargetZone: Exclude<PunchTargetZone, 'unknown'>,
    power01: number,
  ): void {
    controle.onAction({ ...eventoBase(proximoId, nowMs), type: 'punch-start', hand });
    proximoId += 1;
    confirmacoes.push({
      confirmarEmMs: nowMs + EXTENSAO_SOCO_MS,
      inicioMs: nowMs,
      hand,
      punchKind,
      punchTargetZone,
      power01,
    });
    contadores.socosIniciados += 1;
  }

  function confirmarSocosDevidos(nowMs: number): void {
    for (let indice = confirmacoes.length - 1; indice >= 0; indice -= 1) {
      const soco = confirmacoes[indice]!;
      if (soco.confirmarEmMs > nowMs) continue;
      controle.onAction({
        ...eventoBase(proximoId, nowMs),
        type: 'punch',
        hand: soco.hand,
        power01: soco.power01,
        peakTimestampMs: soco.confirmarEmMs,
        onsetTimestampMs: soco.inicioMs,
        punchKind: soco.punchKind,
        punchTargetZone: soco.punchTargetZone,
      });
      proximoId += 1;
      confirmacoes.splice(indice, 1);
      contadores.socosConfirmados += 1;
    }
  }

  function iniciarCombo(nowMs: number): void {
    const plano = planoDeCombo(comboIndex);
    let cursor = nowMs;
    const itens = plano.map((soco, posicao) => {
      if (posicao > 0) cursor += soco.esperaMs;
      return { ...soco, iniciarEmMs: cursor };
    });
    const ultimoInicio = itens[itens.length - 1]?.iniciarEmMs ?? nowMs;
    const ocupadoAteMs = ultimoInicio + EXTENSAO_SOCO_MS + 220;
    combo = { itens, proximo: 0, ocupadoAteMs };
    comboIndex += 1;
    contadores.combos += 1;
    const pausa = PAUSAS_ENTRE_COMBOS_MS[comboIndex % PAUSAS_ENTRE_COMBOS_MS.length]!;
    proximoComboEmMs = ocupadoAteMs + pausa;
  }

  function processarCombo(nowMs: number): void {
    if (!combo) return;
    while (combo.proximo < combo.itens.length && combo.itens[combo.proximo]!.iniciarEmMs <= nowMs) {
      const soco = combo.itens[combo.proximo]!;
      agendarSoco(nowMs, soco.hand, soco.punchKind, soco.punchTargetZone, soco.power01);
      combo.proximo += 1;
    }
    if (combo.proximo >= combo.itens.length && nowMs >= combo.ocupadoAteMs) combo = undefined;
  }

  function emLuta(estado: InternosBoxe): boolean {
    return (
      estado.gate?.phase === 'running' && !estado.match.winner && (estado.breakMsLeft ?? 0) <= 0 && !estado.pendingBell
    );
  }

  function registrarNovoWindup(estado: InternosBoxe): void {
    const phase = estado.ai.phase;
    if (phase.kind !== 'windup') return;
    if (defesaPlanejada?.impactAtMs === phase.impactAtMs) return;

    ataquesVistos += 1;
    const levar = deveLevarSoco(ataquesVistos, estado.match.playerHp);
    let acao: DefesaPlanejada['acao'] = { tipo: 'levar' };
    if (!levar) {
      const retaCabeca = retasCabecaDefendidos % 2 === 0 ? 'slip' : 'duck';
      const escolhida = escolherDefesa(phase, { retaCabeca, ladoLivre: ladoLivreSlip });
      acao = escolhida;
      if (phase.attackKind === 'straight' && phase.target === 'head') retasCabecaDefendidos += 1;
      if (escolhida.tipo === 'slip' && phase.targetZone === 0) ladoLivreSlip = ladoLivreSlip === 1 ? -1 : 1;
    } else {
      contadores.dosesPlanejadas += 1;
    }
    defesaPlanejada = {
      impactAtMs: phase.impactAtMs,
      attackKind: phase.attackKind,
      target: phase.target,
      targetZone: phase.targetZone,
      acao,
      numeroAtaque: ataquesVistos,
    };
    contadores.ataquesVistos = ataquesVistos;
  }

  function ativarDefesa(defesa: DefesaPlanejada): void {
    if (defesa.acao.tipo === 'levar') return;
    defesaAtiva = {
      acao: defesa.acao,
      ateFightMs: defesa.impactAtMs + RESPIRO_DEFESA_MS,
      numeroAtaque: defesa.numeroAtaque,
      guardaAplicada: false,
    };
    if (defesa.acao.tipo === 'slip') {
      controle.setLateralDash?.(defesa.acao.zona);
      limparDash = true;
      contadores.slips += 1;
    } else if (defesa.acao.tipo === 'duck') {
      contadores.ducks += 1;
    } else {
      contadores.guardas += 1;
    }
    // The first sample must exist inside [impact-100, impact+150]; activation slightly ahead
    // absorbs the 16.7 ms frame quantization without making the defense perfect information.
  }

  function manterDefesa(estado: InternosBoxe): void {
    registrarNovoWindup(estado);
    const planejada = defesaPlanejada;

    // A scripted hit is still acted, not merely absent defense: the player occupies the zone the
    // punch aimed at. Otherwise the 200 ms delayed perception often aims at a stale slip lane and
    // the "dose" accidentally becomes another perfect dodge.
    if (!defesaAtiva && planejada?.acao.tipo === 'levar') {
      const naJanela =
        estado.fightMs >= planejada.impactAtMs - DESLOCAMENTO_DEFESA_MS &&
        estado.fightMs <= planejada.impactAtMs + RESPIRO_DEFESA_MS;
      controle.setDodgeZone(naJanela ? planejada.targetZone : 0);
      controle.setDuck(false);
      if (estado.fightMs > planejada.impactAtMs + RESPIRO_DEFESA_MS) defesaPlanejada = undefined;
      return;
    }

    if (
      planejada &&
      planejada.acao.tipo !== 'levar' &&
      !defesaAtiva &&
      estado.fightMs >= planejada.impactAtMs - DESLOCAMENTO_DEFESA_MS &&
      estado.fightMs <= planejada.impactAtMs + RESPIRO_DEFESA_MS
    ) {
      ativarDefesa(planejada);
    }

    if (!defesaAtiva) {
      controle.setDodgeZone(0);
      controle.setDuck(false);
      if (planejada && estado.fightMs > planejada.impactAtMs + RESPIRO_DEFESA_MS) defesaPlanejada = undefined;
      return;
    }

    if (estado.fightMs <= defesaAtiva.ateFightMs) {
      if (defesaAtiva.acao.tipo === 'slip') controle.setDodgeZone(defesaAtiva.acao.zona);
      if (defesaAtiva.acao.tipo === 'duck') controle.setDuck(true);
      if (defesaAtiva.acao.tipo === 'guard' && !defesaAtiva.guardaAplicada) {
        controle.onKey('q');
        defesaAtiva.guardaAplicada = true;
      }
      return;
    }

    const numeroAtaque = defesaAtiva.numeroAtaque;
    neutralizarDefesa();
    if (defesaPlanejada?.numeroAtaque === numeroAtaque) defesaPlanejada = undefined;
  }

  function atualizarMovimento(estado: InternosBoxe, luta: boolean): void {
    if (!luta) {
      soltarMovimento();
      return;
    }
    const desejadas = new Set<string>();
    const dist = distancia(estado.playerPos, estado.opponentPos);
    const finalizando = estado.match.opponentHp <= HP_INICIO_FINALIZACAO;
    const ciclo = estado.fightMs % 8400;

    // Constant circling keeps the first-person camera alive; the direction changes in long
    // enough stretches that punches still read as deliberate footwork rather than noise.
    desejadas.add(Math.floor(estado.fightMs / 2400) % 2 === 0 ? 'd' : 'a');
    if (!finalizando && estado.ai.phase.kind !== 'windup' && ciclo >= 3900 && ciclo < 4700) {
      desejadas.add('s');
    } else if (dist > 2.62) {
      desejadas.add('w');
    } else if (dist < 1.7) {
      desejadas.add('s');
    }
    for (const tecla of [...desejadas]) {
      if (!TECLAS_MOVIMENTO.includes(tecla as (typeof TECLAS_MOVIMENTO)[number])) desejadas.delete(tecla);
    }
    aplicarMovimento(desejadas);
  }

  function processarContraAtaque(nowMs: number, estado: InternosBoxe): void {
    const counter = estado.counter;
    if (!counter || counter.fromMs === ultimoCounterVistoMs) return;
    if (estado.fightMs + EXTENSAO_SOCO_MS + 20 > counter.untilMs) return;
    ultimoCounterVistoMs = counter.fromMs;
    agendarSoco(nowMs, proximaMaoContra, 'uppercut', 'head', 1);
    proximaMaoContra = proximaMaoContra === 'left' ? 'right' : 'left';
    contadores.contraAtaques += 1;
    resfriamentoContraAteMs = nowMs + 650;
    proximoComboEmMs = Math.max(proximoComboEmMs, resfriamentoContraAteMs);
    proximoUppercutFinalEmMs = Math.max(proximoUppercutFinalEmMs, nowMs + 320);
  }

  function processarOfensa(nowMs: number, estado: InternosBoxe, luta: boolean): void {
    processarCombo(nowMs);
    if (!luta) return;
    processarContraAtaque(nowMs, estado);

    const dist = distancia(estado.playerPos, estado.opponentPos);
    if (dist > ALCANCE_SOCO_M - 0.03) return;

    if (estado.match.opponentHp <= HP_INICIO_FINALIZACAO) {
      if (estado.ai.phase.kind === 'guard' || nowMs < proximoUppercutFinalEmMs) return;
      agendarSoco(nowMs, proximaMaoFinal, 'uppercut', 'head', 1);
      proximaMaoFinal = proximaMaoFinal === 'left' ? 'right' : 'left';
      proximoUppercutFinalEmMs = nowMs + 340;
      contadores.uppercutsFinais += 1;
      return;
    }

    if (combo || nowMs < proximoComboEmMs || nowMs < resfriamentoContraAteMs) return;
    // Guard is combination time: hooks and body shots still score a little, while straight/uppercut
    // head punches flash blue on the guard. Openings belong to counters and the finishing uppercuts;
    // spending them on ordinary combinations ends the fight before it becomes a war.
    if (estado.ai.phase.kind !== 'guard') return;
    iniciarCombo(nowMs);
  }

  function anunciarFinal(estado: InternosBoxe, nowMs: number): void {
    if (estado.match.winner === 'player' && vencedorEmMs === undefined) {
      vencedorEmMs = nowMs;
      soltarMovimento();
      neutralizarDefesa();
    }
    if (vencedorEmMs === undefined || fimAnunciado) return;
    fimAnunciado = true;
    console.log(
      `[coreografia-boxe] KO do jogador no round ${estado.match.round}: ` +
        `HP ${estado.match.playerHp}×${estado.match.opponentHp}, ` +
        `${contadores.contraAtaques} contra-ataques, ${contadores.socosConfirmados} socos confirmados`,
    );
  }

  return {
    quadro(nowMs: number): void {
      ultimoNowMs = nowMs;
      if (limparDash) {
        controle.setLateralDash?.(0);
        limparDash = false;
      }
      const estado = internos();
      const luta = emLuta(estado);
      if (luta) {
        manterDefesa(estado);
      } else {
        neutralizarDefesa();
      }
      atualizarMovimento(estado, luta);
      processarOfensa(nowMs, estado, luta);
      confirmarSocosDevidos(nowMs);
      anunciarFinal(estado, nowMs);
    },
    terminou(): boolean {
      return vencedorEmMs !== undefined && ultimoNowMs >= vencedorEmMs + 1500;
    },
    telemetria(): Record<string, number | string | undefined> {
      const estado = internos();
      return {
        ...contadores,
        fightMs: Math.round(estado.fightMs),
        round: estado.match.round,
        playerHp: estado.match.playerHp,
        opponentHp: estado.match.opponentHp,
        winner: estado.match.winner,
        distancia: Number(distancia(estado.playerPos, estado.opponentPos).toFixed(2)),
      };
    },
  };
}
