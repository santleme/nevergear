# Palco de vídeos de gameplay — design (PRD)

> Estado: rascunho em trabalho. Documento de design para a substituição da folha de desenho da home por um palco único de vídeos dos jogos, gravados de forma determinística a partir dos próprios jogos.

## Intenção e o porquê

A home é um arquivo de marcos do corpo como controle: do Homem Vitruviano a Muybridge, Marey e o Kinect. Hoje ela termina numa folha de desenho em branco. O capítulo final desse arquivo não é uma imagem parada — é o próprio jogo, vivo. O palco substitui a folha de desenho por vídeos curtos em loop dos três esportes do menu (atletismo, tênis, boxe), gravados do próprio jogo, com a energia máxima que o jogo já tem: arrancadas, ralis longos, nocaute.

Os vídeos não são uma simulação nem uma reimplementação: são o jogo de verdade, dirigido por roteiros de entrada e capturado quadro a quadro com o relógio virtualizado. O que se vê é exatamente o que um jogador veria — só que coreografado para o momento mais alto de cada esporte.

## Metas

- Três clipes em loop perfeito (um por esporte do menu), 8–15 s cada, 720p60, com cara de trailer: cenas escolhidas, ritmo, efeitos do próprio jogo.
- Um palco único na home (`/`), no lugar do SketchPad: um vídeo por vez, rodízio com crossfade, posters estáticos, sem som, respeitando `prefers-reduced-motion` e lazy loading.
- Captura reproduzível: quem roda `npm run capture` (nome a definir) obtém os mesmos vídeos, quadro a quadro, em qualquer máquina.
- Ferramenta de captura vive em `scripts/` como as outras ferramentas de dev (pose-bench, pose-replay); o caminho de produção do jogo não muda.

## Não-metas e anti-metas

- Não é modo demo dentro do jogo: nada de botões de captura, replay ou bot na arena em produção.
- Não é gravação de tela em tempo real nem vídeo de pessoas jogando.
- Não adicionar superfície pública aos jogos para a captura (o harness é ferramenta de dev e lê estado interno como os testes já fazem).
- Anti-meta: um mosaico de vários vídeos simultâneos (a home é um museu calmo; o palco é único).
- Anti-meta: vídeos pesados que degradem o carregamento da home (orçamento: cada clipe ≤ ~3 MB em webm; mp4 de fallback pode ser maior; total inicial carregado sob demanda).

## Restrições

- `prefers-reduced-motion`: usuários com redução de movimento veem poster estático e um botão de play — nada de autoplay.
- Acessibilidade: vídeo com autoplay em loop precisa de controle de pausa visível (WCAG 2.2.2).
- O design system (`docs/website-design.md`) manda: nada de movimento gratuito na página — mas o vídeo é conteúdo, não crome; a moldura segue a linguagem do arquivo (cartão de artefato com legenda), e o design doc é atualizado junto.
- Sem novas cores/fontes fora do design system.
- Vídeo é processado e gerado localmente; nada é enviado a serviços externos.
- Biome, TypeScript strict, `npm test && npm run lint && npm run build` verdes.

## Abordagens consideradas

### Para dirigir os jogos

1. **Replay das gravações reais de pose** — rejeitada: as gravações de `tests/recordings/` são treinos de diagnóstico (raquetadas em série fora do tempo da bola, corridas sem adversários), não existe gravação de boxe, e o drama fica fora de controle.
2. **Coreografia sintética com leitura fechada de estado** — escolhida. Roteiros emitem as mesmas entradas que o corpo geraria (`setEffort`, `onAction` com pares punch-start/punch, `onKey`), com leitura mínima de estado onde o timing é impossível em aberto (a bola do tênis, os telegrafos do boxe). Controle total do drama, determinístico.
3. **Bot fechado genérico** — rejeitada como peça separada: vira o detalhe de implementação da coreografia onde necessário, não uma arquitetura própria.

### Para capturar os quadros

1. **MediaRecorder em tempo real** — rejeitada: refém do desempenho de renderização (SwiftShader em headless), sem determinismo, com áudio desnecessário.
2. **Relógio virtualizado + stepping manual de quadros** — escolhida e validada em spike: o hijack de `window.requestAnimationFrame` captura o loop do three.js (`context.requestAnimationFrame`), a leitura de pixels do canvas WebGL no mesmo task funciona mesmo com `preserveDrawingBuffer: false`, e o pump roda a centenas de fps. Cada quadro avança exatamente 1/60 s de tempo virtual; a saída é matematicamente lisa e bit-determinística para a mesma seed. Validado em spike com chromium headless (SwiftShader) em 2026-11-28: 120 quadros em 181 ms numa cena three.js mínima, pixels corretos lidos via drawImage no mesmo task.
3. **CDP screencast** — rejeitada: quadros irregulares em wall-clock, sem determinismo.

### Para a montagem final

1. **ffmpeg com filtergraph** — escolhida: cortes de segmento, speed ramps, crossfade de fechamento de loop, leve gradação de cor, encode h264 (compatibilidade) + vp9/webm (tamanho), posters extraídos do primeiro quadro.
2. Edição manual em editor de vídeo — rejeitada: não reproduzível.

## A arquitetura

Três peças independentes, cada uma com uma única responsabilidade (Tao: o menor desenho completo; o jogo não sabe que está sendo filmado):

```
scripts/capture/            — ferramenta de dev, nunca vai para produção
  palco.html                — página do harness servida pelo vite dev
  palco.ts                  — boot: instala a máquina do tempo ANTES de importar o jogo,
                              monta o canvas 1280×720, instancia o jogo, expõe window.palco
  timeMachine.ts            — relógio virtual: rAF, performance.now, Date.now, Math.random com seed
  frameSink.ts              — readback no mesmo task → PNG blobs → fila de drenagem
  coreografia/
    atletismo.ts            — roteiro do sprint 100 m
    tenis.ts                — saque + ralis longos (leitura fechada da bola)
    boxe.ts                 — luta coreografada até o nocaute (leitura dos telegrafos)
    diretor.ts              — pequenas primitivas: at(t, fn), hold(key), sequências, esperas
scripts/capturar.mjs        — condutor node: playwright → drena quadros → PNG seq → ffmpeg
scripts/pósprodução.mjs     — (ou dentro do capturar.mjs) filtergraph: cortes, loop, grade, encode
public/videos/              — mp4 + webm + posters commitados (o que a home serve)
```

### A máquina do tempo

Instalada antes de qualquer import de jogo: substitui `window.requestAnimationFrame` por fila manual (o three.js chama `context.requestAnimationFrame` no window — confirmado no spike e em `three.module.js`), `performance.now` e `Date.now` pelo relógio virtual, e `Math.random` por um LCG com seed. `pump()`: avança 1000/60 ms, executa os callbacks de rAF com o timestamp virtual, e devolve o controle para a extração do quadro no mesmo task.

### O condutor (node)

Playwright com chromium headless; navega para `/scripts/capture/palco.html?sport=<esporte>&seed=<n>` no vite dev; chama `window.palco.pump(n)` em lotes; drena os PNGs para `capturas/<esporte>/frame-%05d.png`; ao fim do roteiro, roda o ffmpeg de pós-produção e deposita os artefatos em `public/videos/`.

Dependências novas de dev: `playwright` (navegador já em cache na máquina ou `npx playwright install chromium`) e `ffmpeg-static` (o ffmpeg do sistema pode estar ausente/quebrado; o binário estático completo vem com libx264, libvpx-vp9 e todos os filtros).

### A coreografia

Cada esporte exporta uma função `coreografia(game, diretor)` que é avançada quadro a quadro. Primitivas do diretor: agendar ações em timestamps virtuais, segurar/soltar teclas, emitir eventos de ação. Leitura de estado interno segue o padrão dos testes (`game as unknown as { ... }`) — acoplamento aceito por ser ferramenta de dev colada ao jogo por natureza; quebra alto e cedo se o jogo mudar, sem custo para produção.

(detalhes por esporte na seção seguinte — preenchido com o levantamento dos contratos de entrada)

## O palco na home

`<GameStage />` substitui `<SketchPad />` na HomePage; `SketchPad.tsx` e seu CSS saem do repositório (inclusive o estado `is-sketching` no body e os ganchos no header). O palco:

- um único vídeo em destaque, proporção 16:9, edge-to-edge ou quase (mesmo respiro da folha que substitui), em loop silencioso;
- rodízio entre os três esportes com crossfade de ~600 ms a cada loop completo do clipe (não no meio);
- poster estático enquanto o vídeo não carrega; `preload="none"` + carregamento ao entrar na viewport (IntersectionObserver); abaixo da dobra não custa nada no primeiro paint;
- reduced-motion: poster + botão de play; sem autoplay, sem crossfade animado;
- controle de pausa/retomada discreto em vidro (WCAG), e legenda de museu: o artefato final do arquivo — título, "artista" e ano na mesma tipografia dos cartões históricos;
- dark mode herda as variáveis; moldura na linguagem do acervo.

## Verificação

- `npm test && npm run lint && npm run build` verdes; testes novos para o diretor/coreografias puras e para o GameStage.
- Inspeção visual dos quadros extraídos (amostras por clipe) — a captura só é aceita com os momentos-chave visíveis: largada, chegada em foto-finish, impacto do saque, rali longo, nocaute.
- Peso dos artefatos medido e dentro do orçamento.

## Os contratos de entrada dos jogos (levantamento)

Fatos que a coreografia usa, com referências no código. Todos os tempos da coreografia são do relógio virtual; `performance.now()` e o timestamp do rAF andam juntos, então carimbar eventos com o tempo virtual reproduz o caminho de produção.

### Atletismo (`src/games/athletics/`)

- Ciclo da corrida (`race.ts`): `framing` → `warmup` (5 s; a referência de esforço é o percentil 80 do que se correu) → `countdown` (3 s) → `racing` → `finished`. O harness destrava `framing` chamando `setFraming(undefined)` uma vez (conselho `undefined` = quadro bom; sem isso a fase nunca avança porque o estado inicial é `null`).
- `setEffort(effort)` — a entrada é o escalar cru de esforço (não normalizado), sem teto. Omitir `sampleAtMs` é o caminho mais simples e determinístico: cada chamada conta como leitura nova e a idade avança pelo dt de simulação — basta alimentar a cada quadro (leituras com mais de 0,5 s viram descanso). Velocidade alvo = `effort01 × 8,5 m/s`, com `effort01 = leitura / (referência × 1,15)`, resposta suavizada (τ 0,5 s subindo, 1,4 s caindo). Aquecendo a 1,0 fixo, referência = 1,0 e a conta é direta: entrada constante 0,85 na corrida empata com Davi por ~0,02 s — a foto-chegada sai por construção, não por sorte.
- Rivais: Bia 5,1 / Caio 5,8 / Davi 6,5 m/s de base (±variação pelas 3 primeiras chamadas da rng — patch de `Math.random` com sequência controlada fixa o grid; o restante da sequência alimenta o granulado da pista). Sem rubber-banding: os rivais são relógios, o drama é todo do roteiro do jogador — e como a entrada na contagem é ignorada, dá para trocar do valor de aquecimento para o de corrida logo no fim do warm-up.
- Não existe cinematografia de chegada: nem câmera extra, nem slow-motion, nem confete — a câmera de perseguição segue o jogador desacelerando. O drama da chegada nasce na montagem (speed ramp para slow-motion na linha). A intro aérea de 2,2 s (Catmull-Rom) é o único movimento de câmera cinematográfico embutido e abre o clipe.
- O HUD não está no canvas em nenhum dos jogos (placar, contagem, banners são DOM do React) — a captura mostra só a cena 3D, o que é o visual cinematográfico desejado.
- O relógio virtual deve começar em valor não-zero (ex.: 1000 ms): `GameLoop` trata timestamp 0 como não-inicializado.
- Pré-corrida: ~1 s framing + 5 s warm-up + 3 s countdown ≈ 9 s antes da largada; corrida de foto-finish ~16,4 s; captura total de ~30–32 s cobre tudo com folga.

### Tênis (`src/games/tennis/`)

- Construir com `tutorial: false` e `randomSeed` fixo — jogo direto, determinístico.
- O jogador **não se move por input**: o avatar desliza sozinho para a posição da bola como nos Miis (`stepAvatars`). A coreografia de tênis é só saque + raquetadas no tempo.
- Saque: o ponto começa com a bola na mão (`tossBall` automático). `setTossHand(mãoLivre, t)` lança a bola na hora; qualquer raquetada durante a janela acerta — o timing contra `idealHitMs` só muda ritmo e ângulo. Coreografia: esperar fase `player-serve` → `setTossHand` → swing-start um pouco antes + swing com `peakTimestampMs = idealHitMs`, power ~0,9.
- Rali: bola vindo do adversário (`lastHitter === 'opponent'`, `velocity.z > 0,5`) — o cruzamento com o plano de contato se calcula com o mesmo `timeAtPlane` de `ballistics.ts` que o jogo usa. swing-start ~120 ms antes e swing com `peakTimestampMs` no cruzamento. Erro de timing cedo cruza a bola, tarde manda reto — variedade coreografada de direções.
- O adversário devolve conforme `opponentHitPlan`/rng com rubber-banding — os ralis emergem do jogo, não do roteiro. Estratégia: capturar minutos seguidos e escolher os melhores ralis na montagem, em vez de coreografar ponto a ponto.
- Leitura fechada: `(game as unknown as { ball, phase, score })` — mesmo padrão dos testes.

### Boxe (`src/games/boxing/`)

- Construir com `mode: 'fight'`, `opponent: 'aggressive'` ou `'technical'`, `holdResult: true` (o nocaute nunca reseta), rng semeado, `motionRng: () => 0` (o adversário não sai correndo dos socos). Sem áudio.
- 3 s de countdown queimados em tempo virtual; a luta começa sozinha. Round de 60 s ×3, HP 100; nocaute = HP 0 — o adversário cai de costas em 0,55 s e fica no chão (o money shot).
- Socos: pares `punch-start` (anima a luva) + `punch` (com `power01` até 1,0, `punchKind` straight/hook/uppercut, `punchTargetZone` head/body, `peakTimestampMs` na extensão). Uppercut em adversário aberto ×1,25; corpo atravessa a guarda; contra-ataque em até 1,1 s após esquiva ×1,5 e ignora guarda — o golpe de maior dano (23 no power 1). 5–9 socos bons nocauteiam.
- Defesas pela matriz: reto na cabeça → slip ou duck; reto no corpo → guarda ou sair do alcance; gancho → só duck (`setDuck(true)` — não existe duck de teclado); uppercut → só slip (setas ou `setDodgeZone`).
- Leitura fechada: `(game as unknown as { ai, fightMs, match, opponentPos, playerPos })` — `ai.phase` em `windup` entrega `impactAtMs`, `attackKind` e `targetZone` exatos: a coreografia esquiva na janela `[impactAtMs, +150 ms]` e contra-ataca na abertura.
- Ringue: primeira pessoa, luvas translúcidas, sparks laranja (acerto) / azul (bloqueio), hit-stop de 45 ms, tremor de câmera só ao levar soco, plateia estática, nevoa e fendas de luz. A câmera sempre persegue o adversário — a coreografia de ringue (WASD circling) já produz movimento cinematográfico.

## O filme de cada esporte

Cada captura roda alguns minutos de tempo virtual em uma passada; a montagem escolhe os segmentos. Alvo final: um clipe em loop por esporte, 8–15 s, 720p60.

- **Atletismo** (~30–40 s capturados): intro de câmera + largada + os últimos 40 m com a arrancada na linha. Loop: a chegada em foto-finish corta de volta para a largada com crossfade.
- **Tênis** (~2–4 min capturados): um saque completo + o rali mais longo e variado (6+ trocas, forehand e backhand, cruzado e reto), terminando em winner. Loop fecha no saque seguinte.
- **Boxe** (~1–2 min capturados): sequência de trocação com esquivas e contra-ataques, terminando no nocaute — o adversário caindo é o final do clipe; o loop volta à guarda alta do início com crossfade.

## Riscos e mitigações

- **Leitura de privados quebra com refactors** — aceito: ferramenta de dev, falha alto e cedo na próxima captura, sem custo de produção.
- **Peso dos vídeos** — orçamento com folga medido na montagem; se estourar, reduzir duração ou taxa de bits antes de mexer na home.
- **ffmpeg/playwright são dependências de dev pesadas** — ficam em devDependencies; quem não captura não precisa delas para nada (o postinstall do ffmpeg-static baixa binário; documentado).
- **SwiftShader e sombras** — a qualidade visual em headless é a mesma do tier 0; se algum efeito depender de GPU real, capturar com chrome headed na máquina (documentado no harness).
