// Curadoria do clipe final de boxe. Os quadros são posições zero-based da sequência
// capturas/boxe-final (1200 quadros, 20 s virtuais, seed 7).
//
// A primeira passada abre em guarda e entra na trocação; a esquiva com roll de câmera vira
// o contra-uppercut em câmera lenta. Um golpe levado no meio dá custo à luta antes da
// finalização: uppercut, queda e corpo na lona. O epílogo repete os quadros 145–180 em
// velocidade normal porque eles são exatamente a cabeça usada pelo loop cruzado — o reset
// para a guarda é um corte seco intencional, e a emenda circular em si não cria fantasma.
export default {
  boxe: {
    fonte: 'capturas/boxe-final',
    segmentos: [
      { de: 145, ate: 232 },
      { de: 285, ate: 340, velocidade: 0.45 },
      { de: 341, ate: 350 },
      { de: 452, ate: 482, velocidade: 0.6 },
      { de: 789, ate: 825 },
      { de: 826, ate: 870, velocidade: 0.4 },
      { de: 871, ate: 915, velocidade: 0.8 },
      { de: 145, ate: 180 },
    ],
    loopCruzadoS: 0.6,
    posterQuadro: 834,
  },
};
