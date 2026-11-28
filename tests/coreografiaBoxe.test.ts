import { describe, expect, it } from 'vitest';
import { deveLevarSoco, escolherDefesa, planoDeCombo } from '../scripts/capture/coreografia/boxe';

describe('escolherDefesa', () => {
  it('usa guarda contra reto no corpo', () => {
    expect(
      escolherDefesa({ attackKind: 'straight', target: 'body', targetZone: 0 }, { retaCabeca: 'slip', ladoLivre: 1 }),
    ).toEqual({ tipo: 'guard' });
  });

  it('só aceita duck contra gancho', () => {
    for (const target of ['head', 'body'] as const) {
      expect(
        escolherDefesa({ attackKind: 'hook', target, targetZone: -1 }, { retaCabeca: 'slip', ladoLivre: 1 }),
      ).toEqual({ tipo: 'duck' });
    }
  });

  it('só aceita slip contra uppercut, para fora da zona mirada', () => {
    expect(
      escolherDefesa({ attackKind: 'uppercut', target: 'head', targetZone: -1 }, { retaCabeca: 'duck', ladoLivre: -1 }),
    ).toEqual({ tipo: 'slip', zona: 1 });
    expect(
      escolherDefesa({ attackKind: 'uppercut', target: 'body', targetZone: 1 }, { retaCabeca: 'duck', ladoLivre: -1 }),
    ).toEqual({ tipo: 'slip', zona: -1 });
  });

  it('slipa uppercut no centro para o lado livre escolhido', () => {
    expect(
      escolherDefesa({ attackKind: 'uppercut', target: 'head', targetZone: 0 }, { retaCabeca: 'duck', ladoLivre: -1 }),
    ).toEqual({ tipo: 'slip', zona: -1 });
  });

  it('alterna slip e duck para reto na cabeça conforme a vez coreografada', () => {
    const ataque = { attackKind: 'straight', target: 'head', targetZone: 0 } as const;
    expect(escolherDefesa(ataque, { retaCabeca: 'slip', ladoLivre: 1 })).toEqual({ tipo: 'slip', zona: 1 });
    expect(escolherDefesa(ataque, { retaCabeca: 'duck', ladoLivre: 1 })).toEqual({ tipo: 'duck' });
  });
});

describe('planoDeCombo', () => {
  it.each([0, 1, 2, 3])('monta combinação %i de 2-4 socos com ritmo de trocação', (indice) => {
    const combo = planoDeCombo(indice);
    expect(combo.length).toBeGreaterThanOrEqual(2);
    expect(combo.length).toBeLessThanOrEqual(4);
    expect(combo[0]?.esperaMs).toBe(0);
    for (const [posicao, soco] of combo.entries()) {
      if (posicao > 0) {
        expect(soco.esperaMs).toBeGreaterThanOrEqual(280);
        expect(soco.esperaMs).toBeLessThanOrEqual(400);
      }
      expect(soco.power01).toBeGreaterThanOrEqual(0.75);
      expect(soco.power01).toBeLessThanOrEqual(1);
    }
  });

  it.each([0, 1, 2, 3])('alterna as mãos e varia golpes na combinação %i', (indice) => {
    const combo = planoDeCombo(indice);
    for (let posicao = 1; posicao < combo.length; posicao += 1) {
      expect(combo[posicao]?.hand).not.toBe(combo[posicao - 1]?.hand);
    }
    expect(new Set(combo.map((soco) => `${soco.punchKind}:${soco.punchTargetZone}`)).size).toBeGreaterThanOrEqual(2);
  });
});

describe('dosagem de socos sofridos', () => {
  it('deixa o segundo e o quinto ataques entrarem enquanto há HP de sobra', () => {
    expect(deveLevarSoco(1, 100)).toBe(false);
    expect(deveLevarSoco(2, 100)).toBe(true);
    expect(deveLevarSoco(3, 100)).toBe(false);
    expect(deveLevarSoco(5, 100)).toBe(true);
  });

  it('abandona a dose se a margem de HP já tiver caído', () => {
    expect(deveLevarSoco(2, 65)).toBe(false);
    expect(deveLevarSoco(5, 65)).toBe(false);
  });
});
