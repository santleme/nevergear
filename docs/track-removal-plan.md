# Track removal plan

> **Status: proposal, awaiting owner approval. No code has been removed.**
> Written against `main` @ `55e2cad` and re-checked against `7d4523a` (November 29, 2026). Line numbers drift; re-verify before executing. The HUD type rebase in step 1 has since been completed as independent type surgery; the game itself remains wired for compatibility.

The legacy obstacle-course game in `src/games/track/` predates the three-sport arena. It is not in the arena menu (`NevergearMenu.tsx` lists only challenge/athletics/boxing/tennis), and AGENTS.md already describes it as "the legacy `track/` obstacle course ... outside the menu". No menu path selects it; only the `Sport` type, the `GameCanvas` branch, and the `GameLobby`/HUD text entries still carry it. This document is the removal plan requested in the cleanup plan, with the evidence corrected against the current code.

## 1. What would be removed

### Game code — `src/games/track/` (12 files, 1,033 lines)

`TrackGame.ts`, `biomes.ts`, `feedback.ts`, `gait.ts`, `hurdleFlow.ts`, `itemAssets.ts`, `jump.ts`, `ranking.ts`, `scenery.ts`, `scroll.ts`, `spawn.ts`, `trackScore.ts` — the entire directory. Nothing outside `games/track/` imports these modules except the wiring below.

### Wiring

| Site | Current state | Removal |
|---|---|---|
| `src/ui/GameCanvas.tsx:55` | `type Sport = 'track' \| 'athletics' \| 'tennis' \| 'boxing'` | drop `'track'` |
| `src/ui/GameCanvas.tsx:318-319` | lazy `import('../games/track/TrackGame')` branch | drop branch (ternary chain collapses) |
| `src/ui/GameCanvas.tsx` | `GameHudState` is now based on `CoreHudState`; only the legacy `combo`/`result` fields remain structural | completed independently; no removal action needed |
| `src/ui/GameLobby.tsx:10` | `track: { name: 'Corrida/Track', ... }` entry | drop entry |
| `src/App.tsx:187-190` | `track \|\| athletics` guard around jump and step audio | **keep the guard for athletics** (it plays its step audio); drop only the `'track'` operand and the jump-audio line |
| `src/ui/hudText.ts:5` | `track` entry in `HUD_TEXT` | drop entry |
| `src/ui/GameCanvas.tsx:63`, `src/perception.ts:129` | `setLaneZone`, implemented only by `TrackGame` | drop the engine method and the call; keep `resetLaneZone`, which Boxing implements |

### Tests (13 files import `games/track` directly)

`biomes`, `feedback`, `hurdleFlow`, `itemAssets`, `pace`, `poseTrackingOrder`, `ranking`, `scroll`, `spawn`, `trackBlackout`, `trackLaneZone`, `trackScore`, `walk` (+ `recordedTrack.test.ts` which skips without recordings). Not all of them can be deleted: `walk.test.ts` tests `WalkDetector`, which stays, and only borrows `gaitFor` from `games/track`; `poseTrackingOrder.test.ts` also covers `PoseTrackingClock`, Athletics, and Tennis. Remove only the track cases from such files.

### Diagnostics

`src/cv/diagnostics/recordingScript.ts:12` — `track` segment script entry; the recording scripts for `run`/`jump` segments exist largely for track replay tests. Decide whether athletics replay coverage still needs them.

## 2. What becomes dead together — corrected against the plan

The cleanup plan claimed `step`/`sprint`/`jump` events in `actionPipeline.ts` and the `RunGate` become dead. **Verified corrections:**

- **`RunGate` does NOT die.** It lives in `src/games/core/runGate.ts` and `BoxingGame.ts:352` instantiates it (`BoxingGame.ts:15` import). Untouched by this removal.
- **`sprint`/`step` events stay alive.** `actionPipeline.ts` emits them from the torso channel, **Athletics is driven by the same locomotion cadence** (`sprintSpeed01`/`cadenceSpm`), and `App.tsx` plays `step` audio for Athletics.
- **`jump` events partially die.** The only gameplay consumer is the track game and its jump audio. After removal, `JumpDetector` events have no gameplay consumer — a candidate for a follow-up cleanup inside `actionPipeline`, with its own verification, including recording tooling and calibration.
- **Bounce, walk, and lane detectors are NOT track-only.** `BounceDetector` and `WalkDetector` are part of `CadenceTracker`, which `LocomotionAnalyzer` runs for Athletics. `LanePositionTracker` feeds `laneZone` to `AdaptiveCalibrator` for every sport. Removing the track does not make any of them dead.

## 3. What must be verified before deleting anything

1. `rg -w` every public export of `games/track/*` across `src/ tests/ scripts/ packages/ index.html vite.config.ts` — including string/`lazy`/worker references.
2. Re-derive `GameHudState` first and confirm all three remaining sports' HUDs render unchanged fields (the `feedback`/`banner` union shape is the migration risk).
3. Confirm no recording-replay tooling (`scripts/pose-replay*`, `recordingScript`) hard-requires the track segment list.
4. Confirm nothing in `src/data/` or the site links to a track route/screenshot (the home page `gameplay/` videos are athletics/tennis/boxing — verify).

## 4. Suggested execution order (each its own PR)

1. ~~Rebase HUD typing off `TrackHudState` (behaviour-preserving type surgery).~~ Completed independently.
2. Remove the `Sport` literal, `GameLobby` entry, `GameCanvas` branch, `App.tsx` guards — the game becomes unreachable.
3. Delete `src/games/track/` + the tests that cover only it; trim the track cases from the mixed files listed in §1.
4. Separately: check whether the jump branch is dead and prune only that with measurement of the per-frame cost saved in `ActionPipeline.update`.
5. Update AGENTS.md/docs that mention the legacy course.

## 5. Rollback checklist

- All removal PRs are pure deletions/reverts — rollback is `git revert` of each PR in reverse order; no data or storage keys are involved (track keeps no `localStorage` state — verify with `rg nevergear- src/games/track` before deleting).
- `tests/recordings/` personal recordings are not in git; deleting track does not delete anyone's local recordings, but the replay tests that used them will be gone — note this in the removal PR for owners of those files.

## Evidence inventory

- Track unreachable from menu: `NevergearMenu.tsx:9-14` (only challenge/athletics/boxing/tennis channels).
- No menu path reaches it: `HomeMenu.onPick` only passes the ids listed above.
- File/line counts measured with `wc -l` on `main` @ `55e2cad`; test-file import list via `grep -l "games/track" tests/`.
