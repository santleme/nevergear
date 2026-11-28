// Curadoria do clipe de atletismo. Quadros zero-based em capturas/athletics (seed 7).
export default {
  atletismo: {
    fonte: 'capturas/athletics',
    segmentos: [
      // Abertura em flash-forward: o cruzamento da linha aparece antes de o clipe voltar para a pressão.
      // Os primeiros 0,5 s também são a cabeça da emenda circular, colada na região da chegada.
      { de: 1470, ate: 1530, velocidade: 1 },
      // Ato de pressão: Davi encosta pela direita, passa e abre vantagem na reta final.
      { de: 1120, ate: 1439, velocidade: 1 },
      // Retorno ao instante da abertura, agora em câmera lenta: resposta, virada e linha.
      { de: 1440, ate: 1515, velocidade: 0.5 },
      // Desaceleração curta ainda sob o arco — perto o bastante da cabeça para dissolver sem salto de cena.
      { de: 1516, ate: 1565, velocidade: 1 },
    ],
    loopCruzadoS: 0.5,
    posterQuadro: 1496,
  },
};
