# Plano de implementação — palco de vídeos de gameplay

> Implementar com subagentes por tarefa, revisão por tarefa e revisão final de branch. Spec vinculante: `docs/design-palco-videos.md` — ler junto; os contratos de entrada dos jogos estão lá.

**Meta:** três clipes em loop (atletismo, tênis, boxe) capturados dos jogos reais com relógio virtualizado, servidos num palco único que substitui o SketchPad na home.

**Arquitetura:** harness de captura em `scripts/capture/` (página vite-dev + máquina do tempo + coreografias), condutor node com playwright drenando PNGs, pós-produção ffmpeg para os artefatos finais em `public/videos/`. Nenhuma mudança no caminho de produção dos jogos.

## Restrições globais

- TypeScript strict, Biome limpo, `npm test && npm run lint && npm run build` verdes ao fim de cada tarefa.
- Detectores/ferramentas de captura não importam nada de `src/App.tsx` nem mexem em produção; a única exceção de escrita em produção é a home (GameStage) e seus testes.
- Commits pequenos, um por tarefa, em português ou inglês imperativo curto no estilo do histórico.
- `ffmpeg-static` e `playwright` são devDependencies pinadas; os vídeos finais são commitados em `public/videos/`.
- Tempo virtual: `performance.now`, `Date.now`, rAF e `Math.random` todos no mesmo relógio/seed; quadros avançam exatamente 1000/60 ms.

## Foco de revisão (o que nenhum teste cobre)

- Ordem de instalação da máquina do tempo: se qualquer módulo de jogo avaliar antes do patch, a captura fica não-determinística silenciosamente — esperado: script inline clássico no `<head>` antes dos módulos ES.
- `sampleAtMs` do esforço: se não for crescente, `effortAgeS` não zera e o corredor para — esperado: sempre o tempo virtual corrente.
- Eventos de soco/raquetada carimbados no passado além da janela de lookback são descartados em silêncio — esperado: sempre carimbar com o virtual now corrente.
- Loop crossfade errado produz um salto visível no fechamento — esperado: inspeção visual do quadro de emenda em todo clipe final.
- Vídeo grande demais derruba a home em 3G — esperado: medir bytes de cada artefato final contra o orçamento da spec.

---

### Tarefa 1: fundação de captura ponta a ponta

**Arquivos:**
- Criar: `scripts/capture/palco.html`, `scripts/capture/palco.ts`, `scripts/capture/timeMachine.ts`, `scripts/capture/frameSink.ts`, `scripts/capturar.mjs`
- Teste: `tests/timeMachine.test.ts`
- devDeps: `playwright`, `ffmpeg-static` (pinadas; rodar `npx playwright install chromium` se o cache não servir — documentar no cabeçalho do capturar.mjs)

**Interfaces:**
- `timeMachine.ts` exporta `installTimeMachine(seed: number): void` e `virtualNow(): number`; instalado por script inline no head do palco.html antes de qualquer módulo.
- `window.palco` na página: `{ ready: boolean, pump(frames: number): void, drain(): string[] /* dataURLs PNG */, stats(): { framesPumped: number, virtualMs: number } }`.
- `scripts/capturar.mjs` CLI: `node scripts/capturar.mjs --sport=athletics --seed=7 --seconds=40` → sobe vite dev próprio em porta dedicada, navega, bombeia, salva `capturas/<sport>/frame-%05d.png`, mata o server.

- [ ] Passo 1: teste falhando do timeMachine — install depois de install, rAF enfileira e executa em ordem com timestamps de 1000/60, performance.now/Date.now/Math.random determinísticos e reproduzíveis entre duas instalações com a mesma seed (testar a pureza do módulo com DOM mínima de happy-dom ou fakes de window).
- [ ] Passo 2: implementar timeMachine + teste verde.
- [ ] Passo 3: palco.html/ts — canvas 1280×720 fixo, boot por query `?sport=` instanciando o jogo correspondente sem áudio, pump: por quadro → coreografia do esporte (nesta tarefa, no-op), executa batch de rAF, extrai PNG por drawImage no mesmo task para canvas 2D. drenagem em lotes.
- [ ] Passo 4: capturar.mjs — playwright headless (SwiftShader; `--enable-unsafe-swiftshader`), viewport 1300×780 deviceScaleFactor 1, laço de pump+drain até N quadros, salva PNGs.
- [ ] Passo 5: verificação end-to-end manual: `node scripts/capturar.mjs --sport=athletics --seconds=10` produz 600 PNGs; inspecionar 3 quadros visualmente (lidos como imagem) — estádio nítido, cores corretas, cena evoluindo.
- [ ] Passo 6: commit.

### Tarefa 2: diretor + coreografia de atletismo

**Arquivos:**
- Criar: `scripts/capture/coreografia/diretor.ts`, `scripts/capture/coreografia/atletismo.ts`
- Teste: `tests/diretor.test.ts`

**Interfaces:**
- `diretor.ts`: `agendar(atMs, fn)`, `segurar(tecla, deMs, ateMs)`, `cancelarAgendamentos()` — avaliados por `passo(nowMs)` a cada quadro; produz chamadas em cima do jogo.
- `atletismo.ts`: `coreografiaAtletismo(game: AthleticsGameControls): { quadro(nowMs): void; terminou(): boolean }` — contrato do jogo digitado estruturalmente no próprio arquivo (setEffort, setFraming, e leitura de fase via cast documentado).

- [ ] Passo 1: teste do diretor — agendamento dispara uma vez no tempo certo, segurar emite keydown/keyup nos tempos, nada dispara fora de ordem.
- [ ] Passo 2: implementar diretor + verde.
- [ ] Passo 3: coreografia de atletismo conforme a spec: setFraming(undefined) no primeiro quadro; esforço 1.0 no warm-up; na corrida a curva de drama — arrancada 1.15+ (teto), meio ~0.8×, arrancada final a 1.15 nos últimos 30 m; alimentar esforço a cada quadro com sampleAtMs = virtual now; termina após cruzar a linha + 2 s de slowdown.
- [ ] Passo 4: captura real: `--sport=athletics --seconds=45` → inspeção visual de 6+ quadros amostrados — fase avança, corredor corre, rivais aparecem, chegada acontece. Iterar até a corrida ser boa de ver.
- [ ] Passo 5: commit.

### Tarefa 3: coreografia de tênis

**Arquivos:**
- Criar: `scripts/capture/coreografia/tenis.ts`
- Teste: `tests/coreografiaTenis.test.ts` (matemática de timing pura extraída)

**Interfaces:**
- `coreografiaTenis(game, opts): { quadro(nowMs), terminou() }` — serve: esperar `player-serve`, `setTossHand(mão livre)`, swing-start ~120 ms antes do ideal + swing power 0.85–0.95 com `peakTimestampMs` no `idealHitMs`. Rali: lendo `(game as unknown as { ball, phase })`, bola do adversário com `velocity.z > 0.5` → cruzamento com o plano de contato por `timeAtPlane` importado de `src/games/tennis/ballistics.ts`; alternar direções (cedo cruza/tarde reto) e lados conforme o lado da bola.

- [ ] Passo 1: teste da seleção de lado/direção e do cálculo de janela com bolas sintéticas.
- [ ] Passo 2: implementar + verde.
- [ ] Passo 3: captura real `--sport=tennis --seconds=180` → inspeção visual + log de pontos (o harness pode registrar eventos de feedback/placar no console para a curadoria achar os ralis bons). Iterar até haver ralis de 6+ trocas.
- [ ] Passo 4: commit.

### Tarefa 4: coreografia de boxe

**Arquivos:**
- Criar: `scripts/capture/coreografia/boxe.ts`
- Teste: `tests/coreografiaBoxe.test.ts` (máquina de defesa pura)

**Interfaces:**
- `coreografiaBoxe(game, opts): { quadro(nowMs), terminou() }` — fight vs `aggressive`, `holdResult`, rng semeado, `motionRng: () => 0` (passados na construção pelo palco conforme a spec). Máquina reativa lendo `(game as unknown as { ai, fightMs, match, opponentPos, playerPos })`: em windup → defesa correta na janela (duck p/ gancho, slip p/ uppercut, slip ou duck p/ reto na cabeça, guarda/recuo p/ corpo); fora de windup → aproximar (WASD) e socar em pares punch-start+punch alternando mãos/kinds; após esquiva → contra-uppercut power 1. Termina no KO + 1.5 s do corpo no chão.

- [ ] Passo 1: teste da máquina de defesa: para cada attackKind×target, a defesa escolhida é a da matriz.
- [ ] Passo 2: implementar + verde.
- [ ] Passo 3: captura real `--sport=boxing --seconds=120` → inspeção visual: sparks, luvas, adversário reagindo, KO com queda. Iterar.
- [ ] Passo 4: commit.

### Tarefa 5: pós-produção ffmpeg

**Arquivos:**
- Criar: `scripts/montar.mjs`, `scripts/capture/edicao.mjs` (config de curadoria commitado: por clipe, lista de segmentos `[inicioFim]` em quadros, retime, zoom), teste leve do construtor de filtergraph se houver lógica pura.

**Interfaces:**
- `node scripts/montar.mjs <clipe>` lê `edicao.mjs`, monta filtergraph: concat de segmentos (trim sobre a sequência PNG), retime por setpts onde marcado, xfade de fechamento de loop (0,5 s), eq leve de saturação/contraste, saída `public/videos/<clipe>.mp4` (h264 yuv420p crf 22 preset slow, faststart) + `<clipe>.webm` (vp9 crf 32) + `<clipe>.jpg` (poster do primeiro quadro). Folha de contato: `--contato` gera grade jpg de 1 quadro a cada 30 para a curadoria.

- [ ] Passo 1: implementar montar.mjs + folha de contato.
- [ ] Passo 2: validar numa captura existente: gerar contato, escolher segmentos no edicao.mjs, produzir mp4/webm/jpg; inspecionar visualmente emenda de loop e grades; medir bytes vs orçamento.
- [ ] Passo 3: commit.

### Tarefa 6: produção dos três clipes finais

Tarefa do controlador (curadoria visual), não de subagente: capturas completas dos três esportes, folhas de contato inspecionadas quadro a quadro, `edicao.mjs` curado, artefatos finais dentro do orçamento, commitados. Iteração de coreografia onde o filme não estiver bom.

### Tarefa 7: GameStage na home + remoção do SketchPad

**Arquivos:**
- Criar: `src/components/GameStage.tsx` (+ CSS em site.css), teste `tests/gameStage.test.tsx`
- Modificar: `src/pages/HomePage.tsx` (troca SketchPad→GameStage), `src/site.css` (remove blocos sketch*, is-sketching), `src/components/SiteHeader.tsx` se houver gancho de sketching, `docs/website-design.md` (seção Home), `docs/README.md` (índice)
- Remover: `src/components/SketchPad.tsx` e testes/usos associados (verificar grep antes)

**Interfaces:**
- `<GameStage />` sem props: lê a lista de clipes de `src/data/gameClips.ts` (criar: `{ id, titulo: Bilingual, credito: Bilingual, mp4, webm, poster, duracaoS }[]`).

- [ ] Passo 1: teste — renderiza poster primeiro, não autoplay sob reduced-motion, controle de pausa presente e acessível, rodízio por ended/loop com crossfade, lazy via IntersectionObserver (mock).
- [ ] Passo 2: implementar GameStage + CSS + integração; remover SketchPad e seus ganchos.
- [ ] Passo 3: verificação visual manual com dev server em desktop/640/320, light e dark.
- [ ] Passo 4: `npm test && npm run lint && npm run build` verdes; commit.

### Tarefa 8: documentação e fechamento

- [ ] `docs/website-design.md` — reescrever a linha da folha de desenho como palco de vídeos; `docs/README.md` — indexar os dois novos docs; AGENTS.md — nota curta sobre a ferramenta de captura em scripts/ se couber.
- [ ] Revisão final de branch com subagente revisor; correções; verificação final completa.
