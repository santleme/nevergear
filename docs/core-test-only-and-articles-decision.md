# Core test-only subsystems + duplicated English articles — decision document

> **Status: decided (2026-11-30).** Part 1: the test-only core subsystems are **kept as an intentional experimental API** — decision and rationale in §Part 1. Part 2: the canonical English article copy is `src/data/articles-en/` and the `docs/research/` duplicates are dropped — executed in a separate pull request.
> Written against `main` @ `55e2cad`. Consumer evidence: `grep` for each exported class name across `src/` — a hit in strings/lazy/worker context would count as alive; none was found for the modules below unless noted.

## Part 1 — `@nevergear/spatial-core` modules with no production consumer

| Module (file) | Lines | Production consumer? | Note |
|---|---|---|---|
| `intent/handIntentEngine.ts` | 107 | **none** | composes pinch/flick/bimanual into one intent stream |
| `intent/pinchClutch.ts` | 61 | **none** (class names unused in `src/`) | used internally by handIntentEngine |
| `intent/bimanualControls.ts` | 126 | **none** (`BimanualSeparationTracker`/`MagneticSnapFilter` unused in `src/`) | exported from core index |
| `ml/dtwRecognizer.ts` | 255 | **none** | DTW gesture recognition |
| `ml/gestureRecorder.ts` | 67 | **none** | records gestures for DTW templates |
| `ml/handGestureFeatures.ts` | 60 | **none** | feature extraction for DTW |
| `ml/posePrototype.ts` | 129 | **none** | prototype-based pose classification |
| `runtime/spatialInputBus.ts` | 38 | **none** | event bus for spatial input |
| `runtime/spatialRuntime.ts` | 267 | **none** — confirmed by `docs/architecture-progress.md` ("exported + tested but no production caller") | the composition root of the above |
| **Total test-only** | **~1,110** | | all covered by unit tests, none reachable from the app |

**Alive, do not touch:** `RotationalFlickDetector` (`intent/rotationalFlickDetector.ts`) is imported by `src/kinematics/handCursor.ts`; `OneEuroFilter`, `PalmBasis`, the providers and the pose/hand workers are the production backbone.

### Options and costs

**Option A — keep as an intentional library.**
Cost: ~1,110 lines of maintained surface in a package whose build runs on every `pretest`; cognitive load of a phantom architecture (new contributors assume the runtime is wired in). Benefit: zero churn; the modules are tested, pure, and may be the intended future input architecture (the spatial-runtime design reads like the planned successor of the hand-cursor wiring in `src/kinematics/`).

**Option B — move to `tests/` (or a `packages/core/lab/` non-published tree).**
Cost: medium — the modules have real unit tests that would move with them; the core package index shrinks to what the app actually uses, making the dependency truth visible. Benefit: keeps the code available for the future without pretending it is production API. Risk: npm package surface changes (irrelevant — the package is private to this repo).

**Option C — delete.**
Cost: irreversible-ish (recoverable from git history, but effectively dead). Benefit: largest simplification. Loss: the DTW/prototype gesture-recognition stack is the only existing scaffolding for custom gesture training — if the roadmap includes user-defined gestures, this is the seed.

**Recommendation: B if the roadmap does not include spatial-runtime adoption within a release cycle, A if it does.** Ask the owner: is `SpatialRuntime` the planned input architecture? If yes — keep and wire, do not prune. If the answer is "not soon" — move to `lab/` so the production graph is honest. Deleting (C) is not recommended: the code is tested, pure, and small.

### Decision (2026-11-30): Option A — keep as an intentional experimental API

The roadmap evidence answers the question above: `docs/architecture-backlog.md` lists `SpatialRuntime` adoption as open architecture work ("decide whether this is an official runtime, an extension API or code without a contractual consumer"; "do not remove yet"), and the hand-tracking expansion notes treat this layer as the scaffolding for planned gesture work, not as accident residue. The modules are tested, pure, and small, and the package is the semvered workspace boundary for exactly this kind of perception API.

The cost of option A — the phantom-architecture effect, where a reader assumes the runtime is wired in — is addressed in the package README instead of by moving code: the README now states which layer the application uses (the provider clients directly) and which layer is experimental and adopted by nothing yet. If adoption does not land within a release cycle, revisit option B with fresh evidence.

## Part 2 — duplicated English articles

At the time of this review, each of the 5 English research articles existed twice:

- `docs/research/0X-*.md` — figure links `figures/en/*.svg`
- `src/data/articles-en/0X-*.md` — **the copy actually bundled into the site**, figure links `figures/*.svg`

Measured: the pairs differ **only** in figure paths — exactly 3 rewritten `![]()` lines per pair (6 diff lines), zero prose differences today. No sync script exists — the copies are hand-maintained, and `scripts/check-articles.mjs` verifies presence/bundling but **not** that the two copies' prose stays identical, so drift is only a matter of time.

### Decision (2026-11-30)

**Canonical source: `src/data/articles-en/*.md`** (the live copy). The implementation removes the duplicate Markdown from `docs/research/` and keeps the article checker responsible for verifying that the canonical content is bundled:

1. English articles and figures live together in `src/data/articles-en/`.
2. `docs/research/` keeps the proposal index and does not duplicate article Markdown or figure assets.
3. `check-articles` verifies that the canonical articles and figures are bundled into the site.

The reverse direction (canonical in `docs/`) is equivalent in cost — what matters is picking one and enforcing it. The deciding factor: `src/data/articles-en/` is what ships; `docs/research/` imports into nothing.

## Execution record

- Part 1 decided 2026-11-30: keep as an intentional experimental API (above). No core module deleted or moved; the adoption truth is documented in `packages/core/README.md`.
- Part 2 decided 2026-11-30: `src/data/articles-en/` is canonical; the `docs/research/0X-*.md` duplicates were removed.
- Figure sources later followed the same decision: English SVGs now live in `src/data/articles-en/figures/` and are generated and bundled from there.
