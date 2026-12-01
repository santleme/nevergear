# Documentation

## Current reference

| Document | About |
| --- | --- |
| [jogos-pelo-corpo.md](jogos-pelo-corpo.md) | **Start here.** Current menu sports and the Iron Man challenge: camera framing, gameplay, measured evidence, diagnostic tools and remaining work. |
| [design-tenis.md](design-tenis.md) | Nevergear Sports-style tennis rules and decisions: direction from swing timing and retrospective contact adjudication. |
| [tennis-next-level.md](tennis-next-level.md) | Research and plan for advancing tennis motion tracking: intensity, direction, spin, serve, toss, and validation. |
| [plano-boxe.md](plano-boxe.md) | Boxing plan: punch type and target tracking, defense, validation on external datasets and adaptive tutorial. |
| [pesquisa-pipeline-cv.md](pesquisa-pipeline-cv.md) and [auditoria-mediapipe.md](auditoria-mediapipe.md) | How MediaPipe is used in the browser. Read before changing the pose worker. |
| [monocular-pose-cadence.md](monocular-pose-cadence.md) | Primary-source cadence/depth analysis for monocular pose: what `worldLandmarks.z` can and cannot measure. |
| [website-design.md](website-design.md) | The website's visual system. |
| [mii-photo-feasibility.md](mii-photo-feasibility.md) | Technical research: manual creation versus one-shot suggestions from a photo or webcam using `FaceLandmarker`. |
| [mii-unification.md](mii-unification.md) | The canonical Mii model: one face, two storage keys as intentional layers, and the mechanisms the site and arena editors share. |
| [athletics-next-level-research.md](athletics-next-level-research.md) and [athletics-next-level-design.md](athletics-next-level-design.md) | Locomotion intensity research and the approved design behind the measured athletics cadence fusion. |
| [pesquisa-ia-npcs.md](pesquisa-ia-npcs.md) and [plano-ia-npcs.md](plano-ia-npcs.md) | Research and implementation plan for opponent behavior in tennis, boxing, and athletics. |
| [HAND_ROTATIONAL_GESTURE.md](HAND_ROTATIONAL_GESTURE.md) | The palm-rotation gesture that turns the menu channel carousel. |
| [language-support.md](language-support.md) | How the site and games select and persist Portuguese/English. |
| [auto-upgrade.md](auto-upgrade.md) | Instructions for terminal AI agents when the user asks to start the auto upgrader. |
| [architecture-progress.md](architecture-progress.md) and [architecture-backlog.md](architecture-backlog.md) | Record of the architectural refactoring rounds and the prioritized backlog of remaining ownership work. |
| [core-test-only-and-articles-decision.md](core-test-only-and-articles-decision.md) | Decision record: the test-only `@nevergear/spatial-core` subsystems and the duplicated English article copies. |
| [adr/](adr/) | Architectural decision records (currently ADR 0001, provider-owned video capture). |
| [research/](research/) | Collection notes and an index for research proposals. English and Portuguese article figures live beside their sources in `src/data/articles-en/figures/` and `src/data/articles-pt/figures/`. |

## Background research

These studies began with the legacy obstacle-course game. Some findings still apply to the current pose pipeline and detectors:
[pesquisa-deteccao-pelo-torso.md](pesquisa-deteccao-pelo-torso.md),
[pesquisa-robustez-gestos.md](pesquisa-robustez-gestos.md),
[pesquisa-tracking-robusto.md](pesquisa-tracking-robusto.md),
[pesquisa-inclinacao-tronco.md](pesquisa-inclinacao-tronco.md),
[pesquisa-neutro-e-projecao.md](pesquisa-neutro-e-projecao.md),
[pesquisa-calibracao-corpo-parcial.md](pesquisa-calibracao-corpo-parcial.md).

## Historical record

These documents describe earlier decisions and code states and may not reflect current behavior.

- Analyses: [analise-de-gargalos.md](analise-de-gargalos.md), [analise-gargalos-corrida.md](analise-gargalos-corrida.md).
- Calibration: [calibracao-adaptativa-continua.md](calibracao-adaptativa-continua.md), [autocalibracao-tolerancia-perda.md](autocalibracao-tolerancia-perda.md), [pesquisa-exposicao-minima-calibracao.md](pesquisa-exposicao-minima-calibracao.md) (prior implementation snapshot).
- PR reviews: [revisao-pr-1-ciclo-de-vida-cv.md](revisao-pr-1-ciclo-de-vida-cv.md), [revisao-pr-2-cache-versionado.md](revisao-pr-2-cache-versionado.md), [revisao-pr2-verificacao.md](revisao-pr2-verificacao.md), [revisao-pr-3-teste-de-score.md](revisao-pr-3-teste-de-score.md).
- Website integration: [plano-integracao-guzzbr1-santleme.md](plano-integracao-guzzbr1-santleme.md).
