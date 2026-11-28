// Curadoria do clipe de tênis. Quadros zero-based em capturas/tenis (seed 7).
//
// O ponto que começa no quadro ~270 vira uma maratona de rebatidas. A montagem abre no
// saque rápido, mostra as duas primeiras respostas e usa a cadência quase periódica do rali para saltar
// ciclos intermediários sem quebrar a continuidade visual (650≈935; 936 retoma a mesma
// fase do voo). O forehand do quadro ~1075 vira o clímax em câmera lenta. Como no boxe, a
// cauda repete a cabeça 270–305: o corte seco para a próxima preparação é intencional e a
// dissolvência circular não fantasma.
export default {
  tenis: {
    fonte: 'capturas/tenis',
    segmentos: [
      // Preparação e bola lançada; os primeiros 36 quadros são a cabeça usada no loop cruzado.
      { de: 270, ate: 339, velocidade: 1 },
      // Impacto do saque e rastro branco sobre a rede em câmera lenta.
      { de: 340, ate: 374, velocidade: 0.45 },
      // Duas primeiras respostas do rali, com forehand/backhand e deslocamentos laterais.
      { de: 375, ate: 650, velocidade: 1 },
      // Retoma na mesma fase do voo após saltar ciclos intermediários do rali longo.
      { de: 936, ate: 1054, velocidade: 1 },
      // Forehand final: anel fechando, flash de impacto e bola disparando em slow motion.
      { de: 1055, ate: 1088, velocidade: 0.5 },
      // Respiro curto com o jogador recuando antes do corte para a próxima preparação.
      { de: 1089, ate: 1104, velocidade: 1 },
      // Repetição exata da cabeça do loop: a dissolvência final casa pixel a pixel.
      { de: 270, ate: 305, velocidade: 1 },
    ],
    loopCruzadoS: 0.6,
    posterQuadro: 365,
  },
};
