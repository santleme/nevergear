import { describe, expect, it } from 'vitest';
import { advanceBall, createBall, timeAtPlane } from '../src/games/tennis/ballistics';
import { awardPoint, createScore } from '../src/games/tennis/tennisScore';
import {
  decidirVencedorDoPonto,
  erroSaqueDoPonto,
  escolherGolpe,
  escolherLado,
  planejarRebatida,
  trocasAlvoDoPonto,
} from '../scripts/capture/coreografia/tenis';

/** A realistic opponent return: contact at their plane, arcing back deep into the player's side. */
function bolaVindo(x = 0.5, zAlvo = 6, vooS = 1.3) {
  // Mirrors solveOutgoing arcs for a contact at (x, 1.0, -7.2) without depending on the solver here.
  const vz = (zAlvo - -7.2) / vooS;
  const vy = (0 - 1.0 + 0.5 * 9.8 * vooS * vooS) / vooS;
  return createBall({ x, y: 1.0, z: -7.2 }, { x: 0.4, y: vy, z: vz }, 'opponent');
}

describe('planejarRebatida', () => {
  it('erro zero agenda o pico exatamente no cruzamento do plano', () => {
    const bola = bolaVindo();
    const plano = planejarRebatida(bola, 5000, 0);
    expect(plano).not.toBeNull();
    const cruzamento = timeAtPlane(bola, 7.2);
    expect(cruzamento).not.toBeNull();
    expect(plano!.cruzamentoSimMs).toBeCloseTo(5000 + cruzamento!.timeSeconds * 1000, 6);
    expect(plano!.picoSimMs).toBeCloseTo(plano!.cruzamentoSimMs, 6);
    expect(plano!.erroEfetivoMs).toBeCloseTo(0, 6);
  });

  it('erro positivo em bola funda é respeitado quando a bola continua viva', () => {
    const bola = bolaVindo(0.5, 7.0, 1.35);
    const plano = planejarRebatida(bola, 5000, 200);
    expect(plano).not.toBeNull();
    expect(plano!.erroEfetivoMs).toBeCloseTo(200, 6);
    expect(plano!.picoSimMs).toBeCloseTo(plano!.cruzamentoSimMs + 200, 6);
  });

  it('erro negativo (cruzada) é respeitado', () => {
    const plano = planejarRebatida(bolaVindo(), 5000, -180);
    expect(plano).not.toBeNull();
    expect(plano!.erroEfetivoMs).toBeCloseTo(-180, 6);
  });

  it('erro tarde demais numa bola curta cai para um erro seguro em vez de golpear bola morta', () => {
    // Fast dying ball: crosses the plane after one bounce but is twice-bounced within 80 ms.
    const curta = createBall({ x: 0, y: 1.1, z: -7.2 }, { x: 0, y: 1.5, z: 13 }, 'opponent');
    const cruzamento = timeAtPlane(curta, 7.2);
    expect(cruzamento).not.toBeNull();
    // Premise of the scenario: at crossing +300 ms the ball is already dead.
    const ingenua = advanceBall(curta, cruzamento!.timeSeconds + 0.3);
    expect(ingenua.bounces >= 2 || ingenua.position.z > 9.5).toBe(true);

    const plano = planejarRebatida(curta, 5000, 300);
    expect(plano).not.toBeNull();
    const bolaNoPico = advanceBall(curta, (plano!.picoSimMs - 5000) / 1000);
    expect(bolaNoPico.bounces).toBeLessThan(2);
    expect(bolaNoPico.position.z).toBeLessThanOrEqual(9.5);
    expect(plano!.erroEfetivoMs).toBeLessThan(300);
  });

  it('bola se afastando do plano não tem plano', () => {
    const indo = createBall({ x: 0, y: 1, z: -7.2 }, { x: 0, y: 4, z: -12 }, 'player');
    expect(planejarRebatida(indo, 5000, 0)).toBeNull();
  });

  it('devolução de saque exige o primeiro quique: pico antes do quique é adiado', () => {
    // Borderline flight: crosses the plane still in the air, bounces just past it — a valid
    // post-bounce window exists only for errors of roughly +200..+350 ms (measured in the scan).
    const chapada = createBall({ x: 0, y: 2.0, z: 2 }, { x: 0, y: 2.5, z: 7 }, 'opponent');
    const cruzamento = timeAtPlane(chapada, 7.2);
    expect(cruzamento).not.toBeNull();
    const noCruzamento = advanceBall(chapada, cruzamento!.timeSeconds);
    expect(noCruzamento.bounces).toBe(0); // the premise: crosses before any bounce

    // Without the bounce requirement error zero is a fine pre-bounce contact…
    const semExigencia = planejarRebatida(chapada, 5000, 0);
    expect(semExigencia).not.toBeNull();
    expect(semExigencia!.erroEfetivoMs).toBeCloseTo(0, 6);

    // …but a serve return must wait for the bounce: the plan moves the peak past it.
    const comExigencia = planejarRebatida(chapada, 5000, 0, { exigeQuique: true });
    expect(comExigencia).not.toBeNull();
    expect(comExigencia!.erroEfetivoMs).toBeGreaterThan(150);
    const noPico = advanceBall(chapada, (comExigencia!.picoSimMs - 5000) / 1000);
    expect(noPico.bounces).toBeGreaterThanOrEqual(1);
    expect(noPico.bounces).toBeLessThan(2);
    expect(noPico.position.z).toBeLessThanOrEqual(9.5);
  });

  it('bola que só quica depois de passar o jogador não tem devolução de saque possível', () => {
    // Deep fast flight: the first bounce itself happens past the pass margin — unreturnable.
    const funda = createBall({ x: 0, y: 1.4, z: -9.8 }, { x: 0, y: 5.5, z: 15 }, 'opponent');
    expect(planejarRebatida(funda, 5000, 0, { exigeQuique: true })).toBeNull();
  });

  it('saque real do adversário (quica antes do plano) planeja com erro pequeno', () => {
    // Opponent serve shape: contact at z=-9.85, target z≈4, flight 1.25 s.
    const vooS = 1.25;
    const zAlvo = 4;
    const vz = (zAlvo - -9.85) / vooS;
    const vy = (0 - 2.4 + 0.5 * 9.8 * vooS * vooS) / vooS;
    const saque = createBall({ x: 1.5, y: 2.4, z: -9.85 }, { x: -1, y: vy, z: vz }, 'opponent');
    for (const erro of [-100, -40, 0, 40]) {
      const plano = planejarRebatida(saque, 5000, erro, { exigeQuique: true });
      expect(plano).not.toBeNull();
      const noPico = advanceBall(saque, (plano!.picoSimMs - 5000) / 1000);
      expect(noPico.bounces).toBeGreaterThanOrEqual(1);
      expect(noPico.bounces).toBeLessThan(2);
      expect(noPico.position.z).toBeLessThanOrEqual(9.5);
    }
  });
});

describe('escolherLado', () => {
  it('bola à direita do jogador é forehand, à esquerda é backhand', () => {
    expect(escolherLado(1.2, 0)).toBe('forehand');
    expect(escolherLado(-1.2, 0)).toBe('backhand');
    expect(escolherLado(0.5, -1)).toBe('forehand');
    expect(escolherLado(-2, 0.5)).toBe('backhand');
  });

  it('bola colada no centro usa forehand como padrão', () => {
    expect(escolherLado(0, 0)).toBe('forehand');
    expect(escolherLado(0.1, 0)).toBe('forehand');
  });
});

describe('escolherGolpe', () => {
  it('é determinístico para os mesmos argumentos', () => {
    const a = escolherGolpe({ ponto: 3, troca: 2, trocasAlvo: 6, devolucaoDeSaque: false });
    const b = escolherGolpe({ ponto: 3, troca: 2, trocasAlvo: 6, devolucaoDeSaque: false });
    expect(a).toEqual(b);
  });

  it('golpes de construção são controlados: força moderada e erro pequeno', () => {
    for (let ponto = 0; ponto < 8; ponto += 1) {
      for (const troca of [0, 1, 2]) {
        const golpe = escolherGolpe({ ponto, troca, trocasAlvo: 7, devolucaoDeSaque: false });
        if (golpe.intencao === 'controle') {
          expect(golpe.power01).toBeGreaterThanOrEqual(0.3);
          expect(golpe.power01).toBeLessThanOrEqual(0.65);
          expect(Math.abs(golpe.erroMs)).toBeLessThanOrEqual(100);
        }
      }
    }
  });

  it('o golpe de fechamento é um winner cedo e forte — o mecanismo que vence o adversário', () => {
    // Medido contra a movimentação real do adversário: winners são cedo (erro negativo = cruzada,
    // o ângulo que vence) na faixa de −300..−380 ms, força alta, dentro da janela de 500 ms.
    for (let ponto = 0; ponto < 8; ponto += 1) {
      const trocasAlvo = trocasAlvoDoPonto(ponto);
      const golpe = escolherGolpe({ ponto, troca: trocasAlvo - 1, trocasAlvo, devolucaoDeSaque: false });
      expect(golpe.intencao).toBe('winner');
      expect(golpe.power01).toBeGreaterThanOrEqual(0.9);
      // cedo (cruzada larga, −350..−385) ou tarde moderado (+120..+240) conforme a quadra aberta
      const cedo = golpe.erroMs <= -345 && golpe.erroMs >= -395;
      const tarde = golpe.erroMs >= 110 && golpe.erroMs <= 250;
      expect(cedo || tarde).toBe(true);
    }
  });

  it('devolução de saque é moderada e cedo/neutra — nunca muito tarde', () => {
    for (let ponto = 0; ponto < 10; ponto += 1) {
      const golpe = escolherGolpe({ ponto, troca: 0, trocasAlvo: 6, devolucaoDeSaque: true });
      expect(golpe.intencao).toBe('devolucao');
      expect(golpe.power01).toBeGreaterThanOrEqual(0.45);
      expect(golpe.power01).toBeLessThanOrEqual(0.8);
      expect(golpe.erroMs).toBeLessThanOrEqual(60);
      expect(golpe.erroMs).toBeGreaterThanOrEqual(-160);
    }
  });

  it('existe variedade: lob ocasional com contactY alto e golpes de pressão no meio do rali', () => {
    const intencoes = new Set<string>();
    let lobs = 0;
    let pressoes = 0;
    for (let ponto = 0; ponto < 6; ponto += 1) {
      for (let troca = 0; troca < 10; troca += 1) {
        const golpe = escolherGolpe({ ponto, troca, trocasAlvo: 12, devolucaoDeSaque: false });
        intencoes.add(golpe.intencao);
        if (golpe.intencao === 'lob') {
          lobs += 1;
          expect(golpe.contactY).toBeGreaterThanOrEqual(1.5);
        }
        if (golpe.intencao === 'pressao') {
          pressoes += 1;
          expect(golpe.power01).toBeGreaterThanOrEqual(0.7);
          expect(Math.abs(golpe.erroMs)).toBeGreaterThanOrEqual(120);
        }
      }
    }
    expect(lobs).toBeGreaterThan(0);
    expect(pressoes).toBeGreaterThan(0);
    expect(intencoes.has('controle')).toBe(true);
  });
});

describe('trocasAlvoDoPonto', () => {
  it('determinístico, dentro da faixa de rali longo e com variedade', () => {
    const valores = new Set<number>();
    for (let ponto = 0; ponto < 12; ponto += 1) {
      const alvo = trocasAlvoDoPonto(ponto);
      expect(alvo).toBe(trocasAlvoDoPonto(ponto));
      expect(alvo).toBeGreaterThanOrEqual(4);
      expect(alvo).toBeLessThanOrEqual(9);
      valores.add(alvo);
    }
    expect(valores.size).toBeGreaterThanOrEqual(3);
  });
});

describe('erroSaqueDoPonto', () => {
  it('sempre dentro da janela do saque rápido e com variedade de ângulo', () => {
    const valores = new Set<number>();
    for (let ponto = 0; ponto < 12; ponto += 1) {
      const erro = erroSaqueDoPonto(ponto);
      expect(erro).toBe(erroSaqueDoPonto(ponto));
      expect(Math.abs(erro)).toBeLessThanOrEqual(120);
      valores.add(erro);
    }
    expect(valores.size).toBeGreaterThanOrEqual(3);
  });
});

describe('decidirVencedorDoPonto', () => {
  function placar(pPontos: number, oPontos: number, pGames = 0, oGames = 0) {
    return {
      points: { player: pPontos, opponent: oPontos },
      games: { player: pGames, opponent: oGames },
      server: 'player' as const,
      matchWinner: null,
    };
  }

  it('no início da partida o jogador é o protagonista', () => {
    expect(decidirVencedorDoPonto(createScore('player'))).toBe('player');
  });

  it('nunca escolhe um vencedor que encerre a partida — a captura não pode congelar', () => {
    // Sweep synthetic scores near match point both ways; the chosen winner must never end the match.
    for (let pGames = 0; pGames <= 1; pGames += 1) {
      for (let oGames = 0; oGames <= 1; oGames += 1) {
        for (let p = 0; p <= 6; p += 1) {
          for (let o = 0; o <= 6; o += 1) {
            const score = placar(p, o, pGames, oGames);
            const vencedor = decidirVencedorDoPonto(score);
            const resultado = awardPoint(score, vencedor);
            expect(resultado.matchWonBy).toBeNull();
          }
        }
      }
    }
  });

  it('match point contra o jogador vira ponto do adversário', () => {
    const score = placar(3, 0, 1, 0); // player one game up, 40-0: winning ends the match
    expect(decidirVencedorDoPonto(score)).toBe('opponent');
  });

  it('match point contra o adversário vira ponto do jogador', () => {
    const score = placar(0, 3, 0, 1);
    expect(decidirVencedorDoPonto(score)).toBe('player');
  });

  it('vantagem folgada do jogador no game cede o ponto ao adversário (drama competitivo)', () => {
    expect(decidirVencedorDoPonto(placar(3, 0))).toBe('opponent');
    expect(decidirVencedorDoPonto(placar(2, 0))).toBe('opponent');
    expect(decidirVencedorDoPonto(placar(1, 0))).toBe('player');
  });
});
