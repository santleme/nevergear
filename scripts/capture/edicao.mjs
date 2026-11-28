// Curadoria dos clipes finais. Os índices de quadros são posições zero-based na ordem da
// sequência capturada: o primeiro PNG encontrado é o quadro 0, mesmo que o sufixo do arquivo
// não comece em 00000. `de` e `ate` são inclusivos e a ordem dos segmentos é a ordem da montagem.
//
// A entrada `teste` aponta para uma sequência sintética descartável. Para regenerá-la:
//   mkdir -p capturas/teste
//   FF=$(node --input-type=module -e "import {createRequire} from 'node:module'; const require=createRequire(import.meta.url); process.stdout.write(require('ffmpeg-static'))")
//   "$FF" -y -hide_banner -loglevel error -f lavfi -i "testsrc2=size=1280x720:rate=60" \
//     -frames:v 600 -start_number 0 capturas/teste/frame-%05d.png
export default {
  teste: {
    fonte: 'capturas/teste',
    segmentos: [
      { de: 0, ate: 240 },
      { de: 300, ate: 420, velocidade: 0.5 },
    ],
    loopCruzadoS: 0.5,
    posterQuadro: 120,
  },
  // atletismo: { fonte: 'capturas/athletics', segmentos: [...], loopCruzadoS: 0.5 },
  // tenis: { fonte: 'capturas/tennis', segmentos: [...], loopCruzadoS: 0.5 },
  // boxe: { fonte: 'capturas/boxing', segmentos: [...], loopCruzadoS: 0.5 },
};
