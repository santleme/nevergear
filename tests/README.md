# Tests

`npm test` runs the deterministic suite: synthetic fixtures, replay logic and pure detectors, green on any machine and in CI. `syntheticReplayFloor.test.ts` also replays jittered, noisy traces with dropped frames through calibration and the action pipeline; it provides a CI safety floor, not a replacement for recording-based evaluation.

## The recordings suite is manual and local

Eight files replay **local recording traces** through the detectors and scoreboards. These include real webcam recordings and pose replays derived from UTD-MHAD. They use `describe.skipIf` and skip silently when the recordings are absent — which is always the case in CI and on a fresh clone, because `tests/recordings/` is gitignored personal data that must never be committed (see the privacy rules in `AGENTS.md`). The deterministic synthetic suite is the CI safety floor; recording-based evaluations remain a manual floor each developer runs on their own machine when changing a detector.

### Running it

1. Record clips in the app (`npm run dev`, then `?debug` or a development build): **G** starts a guided recording for the active sport, **E** saves the last 20 seconds. See `docs/jogos-pelo-corpo.md` for the tools.
2. Place the JSON files under `tests/recordings/` using the prefixes each suite globs:

   | Files | Suites |
   | --- | --- |
   | `erro-CPU-*.json` | `recordedLocomotion.test.ts` |
   | `tenis-*.json` | `recordedTennis.test.ts` (two suites), `armMotion.test.ts` |
   | `boxe-*.json` | `recordedBoxing.test.ts`, `boxingScoreboard.eval.test.ts`, `boxingRuler.eval.test.ts` |
   | `utd-mhad/a*_s*_t*.json` | `utdMhadBoxing.test.ts`, `utdMhadNegatives.test.ts` — local pose replays of the public UTD-MHAD clips, never committed either |

3. Run `npm test` again — the suites stop skipping and their floors guard the detectors. Vitest reports them as skipped files otherwise; that count is the only CI-visible trace, by design.

The floors are calibrated per recording and document what the detector scored when they were set. Raising a floor means the detector improved; lowering one is accepting a regression — treat it like a test deletion.
