# Captura determinística dos vídeos do palco

> Estado: pipeline implementado; a curadoria dos três clipes finais está em produção. Por isso este documento não fixa duração nem tamanho dos clipes atuais. A curadoria corrente fica em `scripts/capture/edicao.<clipe>.mjs` (`atletismo`, `tenis`, `boxe`).

## 1. Visão geral

Os vídeos da home não são gravações de tela. São os próprios jogos rodando num harness de desenvolvimento, dirigidos por coreografias de entrada e capturados um quadro por vez.

Gravar em tempo real — por `MediaRecorder` ou screencast do navegador — mistura dois relógios: o da simulação e o da máquina que está renderizando. Em chromium headless com SwiftShader, um quadro pode custar muito mais ou muito menos que 16,7 ms; o gravador amostra o que existir naquele instante, perde quadros, repete outros e transforma variação de desempenho em judder permanente. Repetir a gravação não repete o resultado.

A captura inverte a dependência: em vez de observar o relógio, ela o substitui.

- `requestAnimationFrame` vira uma fila manual. Cada `pump()` avança exatamente `1000/60` ms e executa os callbacks enfileirados.
- `performance.now()` e `Date.now()` leem o mesmo relógio virtual.
- `Math.random()` é substituído por um PRNG mulberry32 com seed.
- O `GameLoop` dos jogos já trabalha com timestep fixo de 1/60 s. Como cada callback de rAF chega com um passo virtual exato, em regime permanente cada quadro renderizado corresponde a um passo de simulação.
- A coreografia emite entradas em função desse mesmo tempo virtual e do estado determinístico do jogo.
- O canvas WebGL é copiado para um canvas 2D no mesmo task JavaScript do render. Por isso o readback funciona mesmo com `preserveDrawingBuffer: false`: não há outro task entre o desenho e a cópia.

O resultado é uma sequência PNG lossless, um arquivo por quadro, depois montada a 60 fps pelo ffmpeg. A captura pode levar muito mais tempo de wall-clock que a duração do vídeo; isso não muda o conteúdo, porque o tempo do jogo não anda pelo wall-clock.

Determinístico aqui significa: mesma seed, mesma sequência de inputs, mesmos tempos de simulação e mesma evolução lógica numa mesma versão do ambiente. Não é uma promessa de hash idêntico de pixels entre máquinas diferentes (ver §7).

## 2. Arquitetura do harness

```
node scripts/capturar.mjs
  ├─ sobe um vite dev próprio, em porta alta aleatória
  └─ chromium headless via playwright
       └─ /scripts/capture/palco.html?sport=<sport>&seed=<seed>
            └─ scripts/capture/palco.ts
                 ├─ installTimeMachine(seed) antes de importar o jogo
                 ├─ import dinâmico do jogo do esporte
                 ├─ import.meta.glob('./coreografia/*.ts') para achar a coreografia
                 └─ pump(): coreografia → rAF/render → cópia PNG no mesmo task
```

### 2.1 `timeMachine.ts`

`installTimeMachine(seed)` começa o relógio em 1000 ms, não em zero; o `GameLoop` trata timestamp zero como não inicializado. `pump()`:

1. incrementa o relógio em `1000/60` ms;
2. copia a fila de callbacks de rAF existente no início do pump;
3. executa esses callbacks em ordem, todos com o mesmo timestamp virtual.

Um callback que agenda outro rAF só executa no pump seguinte, como no rAF real, o que também evita laço infinito dentro de um único passo. `cancelAnimationFrame` remove o handle antes da execução.

A superfície virtualizada é pequena e explícita: `requestAnimationFrame`, `cancelAnimationFrame`, `performance.now`, `Date.now` e `Math.random`. Nada fora dessa lista é prometido como tempo virtual.

### 2.2 `palco.html` e `palco.ts`

`palco.html` é só uma moldura neutra com um container de exatos 1280×720 px e o canvas `#game`.

`palco.ts` não importa estaticamente nenhum jogo. Essa ordem é um invariante da captura: primeiro a máquina do tempo é instalada; só depois o módulo do jogo é carregado com `await import`. Se um import estático de jogo entrar em `palco.ts`, ele pode capturar `Math.random`, `performance.now` ou outra referência antes do patch e quebrar o determinismo silenciosamente.

A construção é por query string:

| `--sport` / `?sport=` | jogo construído | opções de captura |
| --- | --- | --- |
| `athletics` | `AthleticsGame` | prova de 100 m, sem áudio |
| `tennis` | `TennisGame` | `tutorial: false`, `randomSeed` igual à seed da captura |
| `boxing` | `BoxingGame` | `mode: 'fight'`, `opponent: 'aggressive'`, `holdResult: true`, `motionRng: () => 0`, rng derivado da seed |

A página publica `window.palco`:

```ts
{
  ready: boolean;
  sport: 'athletics' | 'tennis' | 'boxing';
  game: unknown;
  error?: string;
  pump(frames: number): void;
  drain(): string[];              // data URLs PNG
  stats(): { framesPumped: number; virtualMs: number };
}
```

A ordem dentro de cada quadro de `pump()` é:

1. `window.palcoCoreografia?.quadro(timeMachine.now())`;
2. `timeMachine.pump()` — incremento do relógio e execução do rAF que renderiza;
3. `frameSink.capture()` — cópia dos pixels no mesmo task.

Consequência: a coreografia recebe o tempo antes do incremento daquele quadro; o rAF seguinte é carimbado `1000/60` ms depois. O deslocamento é fixo e determinístico. As coreografias devem carimbar eventos com o `nowMs` recebido no callback, não inventar um tempo futuro: eventos carimbados no futuro podem ser clampados pelo jogo, e eventos velhos demais são descartados pelas janelas de lookback.

### 2.3 `frameSink.ts`

`createFrameSink(canvas)` mantém um canvas 2D interno e uma fila de data URLs. `capture()` faz `drawImage` do canvas WebGL e `toDataURL('image/png')`; `drain()` devolve e esvazia a fila. Não há compressão de vídeo nem decisão de timebase nessa etapa: cada quadro vira um PNG independente.

### 2.4 `capturar.mjs`, o condutor playwright

O condutor em node:

- sobe `node_modules/.bin/vite --port <5200–5899> --strictPort` diretamente, sem `npm run dev` — os hooks de predev não são necessários na captura;
- escolhe uma porta alta aleatória porque várias worktrees deste projeto costumam ter vite rodando; `strictPort` faz uma colisão rara falhar em vez de capturar o servidor errado;
- abre chromium headless com `--enable-unsafe-swiftshader`, viewport 1320×800 e `deviceScaleFactor: 1`;
- espera `window.palco.ready` com polling por timer — o polling padrão do playwright por rAF não funcionaria, porque o rAF da página pertence à máquina do tempo;
- chama `pump()` em lotes de no máximo 60 quadros e imediatamente `drain()`;
- decodifica os data URLs e grava `frame-%05d.png` na pasta de saída;
- apaga antes da captura os `frame-%05d.png` antigos dessa mesma pasta, mas não outros arquivos (por exemplo `contato.jpg`).

Erros de página e `console.error` são acumulados e aparecem na falha. Se o chromium não estiver instalado, a mensagem do script pede `npx playwright install chromium`.

### 2.5 Como a coreografia entra

Os módulos são descobertos com `import.meta.glob('./coreografia/*.ts')`. O glob é resolvido estaticamente pelo vite, mas cada módulo continua sendo carregado dinamicamente. Isso evita uma lista de imports estáticos no palco e permite que cada frente de trabalho seja dona de um arquivo.

O mapa atual é:

| esporte | arquivo | fábrica exportada |
| --- | --- | --- |
| `athletics` | `scripts/capture/coreografia/atletismo.ts` | `coreografiaAtletismo` |
| `tennis` | `scripts/capture/coreografia/tenis.ts` | `coreografiaTenis` |
| `boxing` | `scripts/capture/coreografia/boxe.ts` | `coreografiaBoxe` |

Se o arquivo não existir, o palco avisa e captura sem inputs — útil para smoke da fundação, inútil para produção. Se existir mas não exportar a fábrica esperada, o boot falha alto.

### 2.6 Seeds

A seed padrão é `7` e viaja do CLI para `?seed=`. Ela cobre três usos:

- o `Math.random` global patchado pela máquina do tempo — usado, por exemplo, na construção da corrida de atletismo e em aleatoriedade visual que passe por `Math.random` depois do patch;
- `randomSeed` explícito do tênis, que governa decisões de gameplay;
- o rng explícito do boxe, derivado por `(seed ^ 0x9e3779b9) >>> 0` para não compartilhar o mesmo fluxo do global; `motionRng` é fixo em zero para o adversário não fugir dos socos por ruído de movimento.

Trocar a seed produz outra captura legítima, mas outra sequência de sorteios. Produção usa seed 7 salvo decisão contrária registrada na curadoria.

## 3. Como rodar uma captura

Os comandos desta seção assumem um shell na raiz do repositório. Pré-requisitos:

```bash
npm ci
# só se o playwright reclamar que o browser não existe:
npx playwright install chromium
```

Smoke curto de ponta a ponta, sem sobrescrever uma captura de produção:

```bash
node scripts/capturar.mjs --sport=athletics --seed=7 --seconds=10 --out=capturas/atletismo-smoke
```

Isso grava 600 PNGs em `capturas/atletismo-smoke`. Sem `--out`, o destino default é `capturas/<sport>` — no caso de atletismo, a mesma `capturas/athletics` usada pela produção; em worktree compartilhada, passe `--out` sempre. `--seconds` é tempo virtual, convertido para `round(seconds × 60)` quadros.

As passadas usadas na produção atual são:

| clipe | comando de captura | quadros esperados |
| --- | --- | ---: |
| atletismo | `node scripts/capturar.mjs --sport=athletics --seed=7 --seconds=40 --out=capturas/athletics` | 2400 |
| tênis | `node scripts/capturar.mjs --sport=tennis --seed=7 --seconds=90 --out=capturas/tenis` | 5400 |
| boxe | `node scripts/capturar.mjs --sport=boxing --seed=7 --seconds=20 --out=capturas/boxe-final` | 1200 |

Essas durações são da matéria-prima capturada, não dos clipes finais. As pastas são convenção da curadoria atual; o campo `fonte` do respectivo `scripts/capture/edicao.<clipe>.mjs` é a autoridade final.

Não use o tempo de wall-clock como verificação. Codificar PNG, serializar data URL e escrever milhares de arquivos domina a captura; na máquina de desenvolvimento o throughput ficou na faixa de 9–20 quadros/s, então uma passada de produção leva minutos e a sequência ocupa de centenas de MB a vários GB. Contenção de CPU muda esse tempo, não o conteúdo. O que deve bater é a contagem de quadros e o relógio virtual impresso ao final.

### Captura de produção a partir de snapshot limpo

Não rode captura de produção diretamente numa worktree compartilhada. O vite observa os arquivos servidos; quando outra frente salva um módulo na mesma worktree, o dev server recarrega a página no meio da captura. O sintoma é salto abrupto de cena, tela preta ou reinício da intro. Descarte a passada se isso aparecer.

A forma segura é copiar um snapshot imutável para `/tmp`, ligar `node_modules` por symlink e escrever os PNGs de volta na worktree por caminho absoluto:

```bash
ROOT=$(pwd)
SNAP=/tmp/palco-snap-atletismo
rm -rf "$SNAP"
rsync -a --exclude node_modules --exclude capturas --exclude .git --exclude .sdd "$ROOT/" "$SNAP/"
ln -s "$ROOT/node_modules" "$SNAP/node_modules"
cd "$SNAP"
node scripts/capturar.mjs --sport=athletics --seed=7 --seconds=40 --out="$ROOT/capturas/athletics"
```

Use um snapshot por captura concorrente (`/tmp/palco-snap-tenis`, `/tmp/palco-snap-boxe`). Como o vite serve os arquivos do snapshot, edições posteriores na worktree não perturbam a passada. Se o código de captura ou dos jogos mudar, o snapshot precisa ser refeito — ele não acompanha a worktree.

## 4. Coreografia por esporte

Uma coreografia recebe a instância real do jogo e é chamada uma vez por quadro. Ela emite os mesmos contratos de entrada que o corpo geraria — `setEffort`, `setFraming`, `setTossHand`, `onAction`, `onKey` — e lê estado interno por casts estruturais, como os testes dos jogos já fazem. Esse acoplamento é deliberado: o harness é ferramenta de dev; quando um refactor mudar os internos, a captura deve quebrar cedo e alto, não fingir robustez. Algumas fábricas expõem `terminou()`, útil em testes e iteração, mas o condutor atual não a consulta: toda captura roda pela janela fixa de `--seconds`.

### 4.1 O diretor (removido)

O plano original previa um diretor comum para roteiros em aberto, e a primeira versão chegou a ter `coreografia/diretor.ts` com três primitivas: `agendar(atMs, fn)` disparava uma vez no tempo virtual, em ordem de tempo e de registro nos empates; `segurar(de, ate, down, up)` compunha dois agendamentos; `passo(nowMs)` coletava as ações vencidas antes de executar qualquer callback, de modo que um agendamento feito por outro callback só valesse no quadro seguinte.

Ele foi removido por falta de consumidor: as três coreografias finais ficaram reativas, não roteirizadas em aberto. Atletismo alimenta uma curva contínua todo quadro; tênis e boxe mantêm agendamentos próprios porque o próximo input depende de bola, fase, HP ou telegrafo lido naquele quadro. Não existe scheduler compartilhado no harness atual — documentos antigos que mencionam `diretor.ts` descrevem essa etapa removida.

### 4.2 Atletismo

Arquivo: `scripts/capture/coreografia/atletismo.ts`.

O filme é uma corrida de 100 m com virada na reta final. A máquina:

1. chama `setFraming(undefined)` no primeiro quadro — sem isso a fase `framing` nunca destrava;
2. alimenta `setEffort(1.0)` todo quadro durante `framing` e `warmup`; a referência de aquecimento fica em 1,0, então os valores brutos da corrida têm leitura direta;
3. já na contagem passa a alimentar a curva de corrida — a entrada durante `countdown` não acelera o corredor, mas deixa o valor pronto para a largada;
4. continua chamando `setEffort` a cada quadro, sem `sampleAtMs`; cada chamada é uma leitura fresca e o envelhecimento é feito pelo próprio passo de simulação.

A curva pura é `esforcoCorridaAtletismo(distanceM, elapsedS)`:

| trecho | esforço |
| --- | --- |
| `elapsedS < 2` | `0.95` |
| depois dos 2 s e `distanceM < 65` | `0.80` |
| `65 <= distanceM < 100` | rampa linear de `0.80` até `1.15` |
| `distanceM >= 100` | `1.15` |

A explosão inicial é propositalmente contida: nos ensaios, dois segundos no teto `1.15` abriam vantagem demais e Davi não voltava. O final é endereçado por distância, não por tempo, porque o filme depende de onde o corredor está na pista.

A coreografia lê `game.race` (`phase`, `distance`, `elapsedS`, `finishS`, `rivals`) e loga mudanças de fase, passagens de liderança e tempos de chegada. Termina 2 s depois de `finishS`, preservando a desaceleração. Numa execução de referência com seed 7 durante a implementação, Davi passou aos 10,55 s de corrida, a resposta do jogador apareceu aos 15,15 s e a chegada ficou 16,025 s contra 16,214 s de Davi. Trate isso como telemetria de conferência da curva, não como contrato de portabilidade bit a bit.

### 4.3 Tênis

Arquivo: `scripts/capture/coreografia/tenis.ts`.

O jogador de tênis não se move por input: o avatar desliza sozinho para a bola. A máquina reativa só lança a bola e emite pares `swing-start`/`swing` no tempo certo. Todo o planejamento é feito no relógio de simulação exposto pelos internos (`lastSimulationTimeMs`); o swing confirmado só é entregue quando a simulação chega à vizinhança do pico planejado, com 8 ms de folga para a quantização de quadro. O evento é carimbado com o `nowMs` da entrega, nunca com um instante futuro — um pico futuro seria clampado pelo jogo e perderia o timing coreografado.

Saque do jogador:

1. ao abrir `player-serve`, espera 450–950 ms de simulação, com variedade determinística por hash do ponto;
2. chama `setTossHand(undefined, nowMs)` e depois `setTossHand('left', nowMs)` — o primeiro passo arma, o segundo lança;
3. lê `phase.idealHitMs` do próprio jogo;
4. agenda `swing-start` 200 ms antes do pico e o `swing` com `power01: 1`, `contactY: 0.5`, `verticalSpeed: 1`;
5. o erro de timing do saque fica em ±40–110 ms, dentro da janela de ±130 ms do saque rápido, para produzir o rastro branco variando ângulo e profundidade.

No rali, uma bola é considerada vinda para o jogador quando `lastHitter === 'opponent'` e `velocity.z > 0.5`. Para cada voo a máquina planeja uma vez, com latch até a bola deixar de vir na direção do jogador:

- `timeAtPlane(ball, 7.2)` calcula o cruzamento do plano de contato;
- `advanceBall` valida a bola no instante do pico planejado;
- picos depois da segunda quique, depois da bola passar do jogador ou — em devolução de saque — antes do primeiro quique são rejeitados;
- uma escada determinística de erros alternativos procura o primeiro contato vivo.

O sinal do erro de timing é a direção: cedo cruza, zero vai ao centro, tarde vai mais reto. O lado (`forehand`/`backhand`) é escolhido pela posição prevista da bola em relação ao jogador.

O roteiro de golpes é uma função pura de `(ponto, troca)`:

- cada ponto tem alvo de 4 a 9 rebatidas do jogador no total; a última é a tentativa de fechamento;
- devoluções de saque são moderadas e cedo/neutras;
- golpes de controle sustentam o rali com força baixa/moderada e erro pequeno;
- a cada quarta troca há pressão com mais força e ângulo;
- um lob ocasional usa `contactY` alto para variedade visual;
- o winner tem `power01: 1` e escolhe o sinal do erro pelo lado do golpe e pela posição atual do adversário, mirando a quadra aberta: erros cedo em torno de −350 a −385 ms produzem o ângulo largo; quando a geometria pede o outro lado, um erro positivo moderado de 120–240 ms mantém a bola rápida.

O vencedor de cada ponto também é roteirizado pelo placar. A regra dura é nunca terminar o match — o harness não teria como reiniciar e a captura congelaria. A regra suave faz o jogador ceder quando já está dois pontos à frente, mantendo tensão sem tirar dele o protagonismo. Quando o adversário deve vencer, a máquina agenda um whiff tardio, cerca de 620 ms depois do cruzamento: a animação da raquete acontece e a bola passa, em vez de um congelamento passivo.

Começo e fim de pontos são impressos no console e guardados em `globalThis.tenisLog`, com placar, número de rebatidas, duração e instante de início. Essa telemetria é a tabela de navegação da curadoria. `terminou()` é sempre falso: a captura de tênis é por janela fixa de `--seconds`.

### 4.4 Boxe

Arquivo: `scripts/capture/coreografia/boxe.ts`.

O boxe é uma máquina reativa de ringue. Ela não tenta defesa perfeita: o objetivo é uma guerra legível em primeira pessoa, com esquivas, custo e nocaute.

Movimento:

- alterna circling com `a`/`d` a cada 2,4 s de luta;
- aproxima com `w` quando a distância passa de 2,62 m e recua com `s` quando fica abaixo de 1,7 m;
- faz um recuo coreografado na janela de 3,9–4,7 s de cada ciclo de 8,4 s, fora de windup e fora da finalização;
- combos e finalização só são iniciados dentro do alcance de 2,95 m.

Ofensa:

- quatro combos fixos de 3–4 socos rodam em sequência, com mãos alternadas, intervalos de 300–390 ms, power 0,78–1,0 e mistura de straight/hook/uppercut em cabeça e corpo;
- cada soco é um par `punch-start` + `punch`; a confirmação chega 100 ms depois, com `peakTimestampMs` na extensão e `onsetTimestampMs` no início;
- combos novos só começam quando o adversário está em `guard`; entre eles entra em rotação uma das pausas de 3,0, 3,6, 3,2 ou 4,0 s — aberturas boas ficam reservadas para contra-ataques e para a finalização;
- quando o HP adversário chega a 24 ou menos, a máquina para de gastar tempo em combos e dispara uppercuts power 1 alternando mãos a cada cerca de 340 ms sempre que ele não está em guarda.

Defesa:

A fase `windup` da IA entrega `impactAtMs`, `attackKind`, `target` e `targetZone`. A matriz implementada é a do próprio jogo:

| ataque telegrafado | defesa |
| --- | --- |
| gancho | duck |
| uppercut | slip para fora da zona mirada |
| reto no corpo | guarda |
| reto na cabeça | alterna slip e duck para variar o movimento de câmera |

A defesa é ativada pouco antes do impacto e mantida até uma margem depois dele. Slip usa `setDodgeZone` mais um dash lateral curto para leitura visual; duck usa `setDuck(true)`; guarda segura `q`. O segundo e o quinto ataques telegrafados são deliberadamente levados enquanto o jogador tem pelo menos 75 HP: a máquina ocupa a zona mirada em vez de esquivar, produzindo tremor de câmera sem colocar a luta em risco.

Quando o jogo abre a janela `counter` após uma esquiva, a coreografia responde com contra-uppercut power 1 na cabeça, alternando mãos. É o golpe de maior dano e o centro visual da luta.

`terminou()` espera `match.winner === 'player'` mais 1,5 s, deixando o corpo caído em cena. O console recebe um resumo do KO com round, HP final, número de contra-ataques e socos confirmados. Na luta de referência da implementação, seed 7 terminou por KO no round 1 aos 10,9 s de luta, com HP 90×0, três contra-uppercuts e um golpe scriptado levado; a cena completa ficou em cerca de 15,4 s virtuais, por isso a captura curta de 20 s cobre o epílogo.

## 5. Pós-produção

`montar.mjs` transforma uma sequência PNG nos artefatos do palco. Ele usa o ffmpeg de `ffmpeg-static`; não depende do ffmpeg do sistema.

### 5.1 Configuração de curadoria

O formato está exemplificado em `scripts/capture/edicao.mjs`:

```js
export default {
  clipe: {
    fonte: 'capturas/origem',
    segmentos: [
      { de: 120, ate: 480 },
      { de: 900, ate: 1500, velocidade: 0.5 },
    ],
    loopCruzadoS: 0.5,
    posterQuadro: 120,
  },
};
```

- `de` e `ate` são inclusivos e em posições zero-based da sequência lida. O primeiro PNG encontrado é o quadro 0 mesmo que o sufixo do arquivo não comece em 00000.
- A ordem de `segmentos` é a ordem da montagem.
- `velocidade` é opcional e default 1. Valores menores que 1 são câmera lenta; maiores aceleram.
- `loopCruzadoS` é a duração da dissolvência circular.
- `posterQuadro` escolhe o quadro-fonte do poster; sem ele, usa o primeiro quadro do primeiro segmento.

A curadoria final de cada clipe fica em `scripts/capture/edicao.atletismo.mjs`, `scripts/capture/edicao.tenis.mjs` e `scripts/capture/edicao.boxe.mjs`. O arquivo compartilhado `edicao.mjs` guarda o exemplo e a entrada sintética `teste`.

### 5.2 Segmentos, velocidades e matemática da emenda circular

Para cada segmento:

```text
quadrosFonte = ate - de + 1
duracaoSegmento = quadrosFonte / (60 × velocidade)
T = soma das durações dos segmentos
L = loopCruzadoS
```

O filtergraph corta com `trim=start_frame=de:end_frame=ate+1`, zera o PTS e aplica `setpts=(PTS-STARTPTS)/velocidade` antes do `concat`. Essa ordem importa: cada segmento entra no concat com tempo contínuo mesmo quando as velocidades diferem.

Depois do concat, a base é dividida em dois fluxos:

```text
corpo  = base sem os primeiros L segundos
cabeça = somente os primeiros L segundos da base
offset = T - 2L
xfade(corpo, cabeça, duration=L, offset=offset)
```

O fim da dissolvência acontece em `offset + L = T - L`, que é também a duração final do vídeo. Como o corpo já começou em `base + L`, o instante zero do clipe final é `base + L`; o último ponto da dissolvência é a cabeça chegando exatamente a esse mesmo instante da base. Na volta do player não falta nem repete um quadro na linha do tempo: esta é a emenda circular matematicamente frame-exata.

Duas condições práticas preservam essa exatidão na grade de 60 fps:

1. use `loopCruzadoS` em múltiplos de quadro (`n/60`: 0,5 s = 30 quadros, 0,6 s = 36, 0,7 s = 42);
2. prefira velocidades com relações simples. `setpts` não interpola movimento: em câmera lenta o filtro `fps=60` repete quadros-fonte; em aceleração ele descarta. Velocidades sem relação simples com a grade de 60 fps podem produzir cadência irregular de repetição/descarte.

Na implementação discreta do xfade, o peso da cabeça na última amostra da dissolvência pode ficar um passo abaixo de 100% — para uma dissolvência de 0,5 s, um fantasma residual na casa de poucos por cento. É um artefato da grade de amostragem, não desalinhamento temporal. A validação visual da emenda continua obrigatória.

### 5.3 Saídas, formatos e orçamentos

Uma execução completa gera em `public/palco/`:

| artefato | formato |
| --- | --- |
| `<clipe>.mp4` | h264, yuv420p, CRF 22, preset slow, `+faststart`, 60 fps, sem áudio |
| `<clipe>.webm` | VP9, yuv420p, CRF 32 com `-b:v 0`, `deadline=good`, `cpu-used=2`, 60 fps, sem áudio |
| `<clipe>.jpg` | poster JPEG qualidade 4, com a mesma grade leve de cor |

Antes do encode a montagem aplica `eq=saturation=1.12:contrast=1.05`, garante escala 1280×720 e força `fps=60` com `format=yuv420p`.

Os orçamentos são avisos, não erros fatais:

- mp4: 5.000.000 bytes;
- webm: 3.000.000 bytes.

O script imprime bytes e duração lidos de cada arquivo. Como os clipes finais ainda estão em produção, os valores atuais não são reproduzidos aqui; use a saída do `montar.mjs` e inspeção visual como registro da versão em curadoria.

Enquanto a curadoria está aberta, `public/palco/` está no `.gitignore` como artefato gerado localmente. Não trate a presença desses arquivos numa máquina como evidência de que estão publicados ou atualizados; a publicação dos artefatos finais é uma decisão separada do pipeline de geração.

### 5.4 Folha de contato

```bash
node scripts/montar.mjs boxe --somente-contato --config=scripts/capture/edicao.boxe.mjs
```

A folha é gravada como `contato.jpg` dentro da pasta `fonte`. Ela amostra um quadro a cada 30, reduz para 320×180 e organiza em grade de 6 colunas. Cada célula leva o número da posição zero-based da sequência — o número usado em `de`/`ate`, não necessariamente o sufixo do arquivo.

O binário de `ffmpeg-static` usado aqui não tem filtro `drawtext`. O script contorna isso gerando um arquivo ASS temporário com os números e queimando as legendas via libass antes do `tile`. Não troque isso por drawtext sem verificar `ffmpeg -filters` no binário efetivamente instalado.

`--contato` gera a folha e segue para a montagem completa; `--somente-contato` sai depois dela. Mesmo no modo de contato a configuração é validada, então uma curadoria inicial pode começar com um segmento amplo e ser refinada depois.

### 5.5 `--config` e curadoria paralela

Sem `--config`, `montar.mjs` lê `scripts/capture/edicao.mjs`. Com `--config=<caminho>`, ele importa outro arquivo de curadoria resolvido a partir do cwd:

```bash
node scripts/montar.mjs atletismo --config=scripts/capture/edicao.atletismo.mjs
node scripts/montar.mjs tenis --config=scripts/capture/edicao.tenis.mjs
node scripts/montar.mjs boxe --config=scripts/capture/edicao.boxe.mjs
```

É o mecanismo que permite aos três clipes serem curados em paralelo sem contenção no `edicao.mjs` compartilhado. O nome do clipe passado no positional precisa existir como chave dentro do arquivo escolhido.

## 6. Regenerar os três clipes do zero

A receita abaixo usa as passadas de produção atuais e um único snapshot sequencial. Comece num shell na raiz do repositório. Para capturas paralelas, repita o snapshot uma vez por clipe.

1. Instale dependências e browser:

   ```bash
   npm ci
   npx playwright install chromium   # apenas se necessário
   ```

2. Remova as sequências antigas que serão refeitas. Os caminhos são os declarados/convencionados na curadoria atual; confira o campo `fonte` antes:

   ```bash
   ROOT=$(pwd)
   rm -rf "$ROOT/capturas/athletics" "$ROOT/capturas/tenis" "$ROOT/capturas/boxe-final"
   ```

3. Monte um snapshot limpo:

   ```bash
   SNAP=/tmp/palco-snap-regeracao
   rm -rf "$SNAP"
   rsync -a --exclude node_modules --exclude capturas --exclude .git --exclude .sdd "$ROOT/" "$SNAP/"
   ln -s "$ROOT/node_modules" "$SNAP/node_modules"
   cd "$SNAP"
   ```

4. Capture as três matérias-primas, escrevendo na worktree:

   ```bash
   node scripts/capturar.mjs --sport=athletics --seed=7 --seconds=40 --out="$ROOT/capturas/athletics"
   node scripts/capturar.mjs --sport=tennis --seed=7 --seconds=90 --out="$ROOT/capturas/tenis"
   node scripts/capturar.mjs --sport=boxing --seed=7 --seconds=20 --out="$ROOT/capturas/boxe-final"
   ```

   Contagens esperadas: 2400, 5400 e 1200 quadros. Se houver salto de cena, tela preta ou intro recomeçando, descarte a pasta correspondente e refaça a captura.

5. Volte à worktree e gere folhas de contato a partir das curadorias paralelas:

   ```bash
   cd "$ROOT"
   node scripts/montar.mjs atletismo --somente-contato --config=scripts/capture/edicao.atletismo.mjs
   node scripts/montar.mjs tenis --somente-contato --config=scripts/capture/edicao.tenis.mjs
   node scripts/montar.mjs boxe --somente-contato --config=scripts/capture/edicao.boxe.mjs
   ```

6. Inspecione cada `contato.jpg` e quadros individuais em resolução cheia. Ajuste `segmentos`, `velocidade`, `loopCruzadoS` e `posterQuadro` no respectivo `edicao.<clipe>.mjs`. Se o arquivo de um clipe ainda não existir, crie uma entrada inicial ampla no formato da §5.1 só para destravar a folha de contato e refine depois. O fim e o início do loop precisam ser visualmente compatíveis em cena; a dissolvência não conserta uma emenda semanticamente impossível.

7. Monte os artefatos:

   ```bash
   node scripts/montar.mjs atletismo --config=scripts/capture/edicao.atletismo.mjs
   node scripts/montar.mjs tenis --config=scripts/capture/edicao.tenis.mjs
   node scripts/montar.mjs boxe --config=scripts/capture/edicao.boxe.mjs
   ```

   Saídas: `public/palco/atletismo.{mp4,webm,jpg}`, `public/palco/tenis.{mp4,webm,jpg}` e `public/palco/boxe.{mp4,webm,jpg}`.

8. Valide cada resultado. O mínimo é:

   - conferir no log que os bytes ficaram dentro dos orçamentos ou registrar conscientemente o estouro;
   - assistir ao clipe inteiro uma vez;
   - inspecionar a emenda circular ao redor do fim/início.

   Para extrair amostras da emenda com o mesmo ffmpeg do pipeline:

   ```bash
   FF=$(node --input-type=module -e "import {createRequire} from 'node:module'; const require=createRequire(import.meta.url); process.stdout.write(require('ffmpeg-static'))")
   mkdir -p /tmp/palco-emenda
   "$FF" -y -hide_banner -loglevel error -sseof -0.2 -i public/palco/atletismo.mp4 -frames:v 12 /tmp/palco-emenda/atletismo-fim-%02d.png
   "$FF" -y -hide_banner -loglevel error -i public/palco/atletismo.mp4 -frames:v 6 /tmp/palco-emenda/atletismo-inicio-%02d.png
   ```

   Repita para `tenis` e `boxe`. A última parte do fim deve encadear no primeiro quadro sem salto de posição, câmera ou exposição; a dissolvência deve parecer intencional.

## 7. Limites conhecidos

- **Timers reais não são virtualizados.** `setTimeout`, `setInterval`, observers e callbacks assíncronos continuam no relógio real. Eles não intercalam dentro do `pump()` síncrono, mas podem rodar entre lotes do playwright. Nos jogos atuais os timers relevantes publicam HUD em DOM — que nem entra no canvas — então o efeito é inócuo; qualquer lógica de gameplay movida para timer real passa a ser não determinística. O construtor `new Date()` também não é coberto; só `Date.now` é patchado.
- **Bit-determinismo cross-machine não é garantido.** A seed reproduz a linha de tempo e as decisões lógicas, mas rasterização WebGL, implementação de floating point, versões de chromium/SwiftShader, drivers e até codecs podem mudar pixels. Esperar igualdade de hash só faz sentido na mesma máquina e ambiente. Entre máquinas, valide conteúdo e quadros-chave, não bytes idênticos.
- **Módulos avaliados antes do patch escapam da máquina do tempo.** A ordem de imports de `palco.ts` é parte do sistema. Um import estático novo de jogo ou utilitário que capture `Math.random`/relógio reintroduz nondeterminismo.
- **`ffmpeg-static` não traz `drawtext` no build usado.** A folha de contato depende do caminho libass implementado. Verifique `-filters` se a dependência for atualizada antes de simplificar esse código.
- **Câmera lenta não é interpolação.** `setpts` redistribui os quadros existentes e `fps=60` repete/descarta para fechar a cadência. Em velocidades irregulares, o artefato pode ser visível em movimento rápido.
- **A captura é grande e lenta em disco.** PNG lossless de 1280×720 a 60 fps é matéria-prima, não formato de entrega. Planeje espaço livre e apague sequências descartadas.
