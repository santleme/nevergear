import * as THREE from 'three';
import { readStored, writeStored } from '../../lib/storage';
import { FaceCache } from '../../mii/faceCache';
import { FaceVisibilityController } from '../../mii/faceVisibility';
import { generateMiiFromSeed, loadPlayerMii } from '../../mii/miiSpec';
import type { ProceduralAudio } from '../audio';
import { GameLoop } from '../core/GameLoop';
import {
  HUD_MIN_INTERVAL_MS,
  createThrottledHudPublisher,
  type HudBanner,
  type HudFeedback,
  type HudLearn,
} from '../core/hud';
import { PoseTrackingClock } from '../core/poseTrackingClock';
import { createMiiRunner, type MiiRunner } from './miiRunner';
import {
  COUNTDOWN_S,
  formatTime,
  type Goal,
  NO_BODY_ADVICE,
  parseRecords,
  Race,
  recordTime,
  type Split,
  TOP_SPEED,
  WARMUP_S,
} from './race';
import { buildStadium, type Stadium } from './stadiumScene';
import { RaceEffects } from './raceEffects';
import { LANE_WIDTH, R_RUN, sampleTrack, type TrackSample } from './trackCurve';
import type { Lang } from '../../i18n';
import type { LocomotionReading, RunnerForm } from '../../kinematics/locomotion';
import { gameText, placeLabel } from '../../gameText';

export interface AthleticsHudState {
  score: number;
  label: string;
  speed01: number;
  status: string;
  banner?: HudBanner;
  /** Warm-up progress. */
  learn?: HudLearn;
  feedback?: HudFeedback;
  finished?: {
    title: string;
    detail: string;
    standings: { name: string; time: string; you: boolean; status: 'confirmed' | 'estimated'; place: number }[];
    standingsFinal: boolean;
    restart01: number;
  };
  energy?: { value01: number; label: string; coaching?: string };
  /** Where everyone is in the race, 0–1. */
  runners?: { name: string; progress01: number; you: boolean }[];
  /** The camera picture should be shown large. */
  framing?: boolean;
}

const INTRO_S = 2.2;
const CHASE_RATE = 6;
const RECORDS_KEY = 'nevergear-athletics-records';
/** The player runs in lane 1; the rivals, in this order, in lanes 2 to 4. */
const RIVAL_STYLES = [
  { shirt: 0xe8604c, accent: 0x8b2c31, shoes: 0xffd1a1, stride: 0.92 },
  { shirt: 0x4fbf58, accent: 0x196e62, shoes: 0xffffff, stride: 1.06 },
  { shirt: 0xf5b52e, accent: 0x913f87, shoes: 0x5c4bc2, stride: 1.14 },
] as const;
/** Arms and legs keep moving during the warm-up, so the player sees the Mii copy them on the spot. */
const WARMUP_STRIDE_SPEED = 7;
/** How long the praise for a good warm-up stays over the start of the countdown. */
const PRAISE_S = 0.9;

/** What it takes to draw one athlete; the player and the rivals share it. */
interface Athlete {
  mii: MiiRunner;
  lane: number;
  stridePhase: number;
  lean: number;
  strideRate: number;
}

const strideStep = (dt: number, speedMps: number) => dt * Math.PI * (1.4 + speedMps * 0.28);

/** The player's visible stride follows the measured body phase when present; speed remains the fallback. */
export function playerStridePhase(previous: number, dt: number, speedMps: number, measuredPhase?: number): number {
  if (measuredPhase !== undefined) return measuredPhase;
  return speedMps > 0.2 ? previous + strideStep(dt, speedMps) : previous;
}

/** Form and phase are mirror inputs, not persistent state: after the input coasting window they fall back to speed-driven animation. */
export function freshLocomotion<T extends { measuredAtMs: number }>(
  reading: T | undefined,
  wallTimeMs: number,
  freshnessMs = 600,
): T | undefined {
  return reading && wallTimeMs - reading.measuredAtMs <= freshnessMs ? reading : undefined;
}

/** Camera frames arrive at their own rate; between them the runner continues at the measured step rate. */
export function measuredPhaseAt(
  reading: Pick<LocomotionReading, 'stepPhaseRad' | 'phaseUpdatedAtMs' | 'phaseRateSpm'>,
  wallTimeMs: number,
): number {
  const ageS = Math.max(0, wallTimeMs - reading.phaseUpdatedAtMs) / 1000;
  return reading.stepPhaseRad + Math.PI * (reading.phaseRateSpm / 60) * ageS;
}

/**
 * The athletics race: the Athletics HD stadium, Mii and chase camera, driven only by how hard the
 * player runs in front of the camera (`setLocomotion`). Rules live in `Race`; this class draws them.
 */
export class AthleticsGame {
  private language: Lang;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(54, 1, 0.1, 350);
  private readonly faceCache = new FaceCache();
  private readonly faceVisibility: FaceVisibilityController;
  private readonly player: Athlete = {
    mii: createMiiRunner(0x2f9be8, loadPlayerMii()),
    lane: 0,
    stridePhase: 0,
    lean: 0,
    strideRate: 1,
  };
  private readonly rivals: Athlete[];
  private readonly loop: GameLoop;
  /** Absent only under a renderer-less loop (tests); the scene itself does not need one. */
  private readonly stadium: Stadium | undefined;
  private readonly effects: RaceEffects;
  private readonly race: Race;
  private latestLocomotion?: LocomotionReading;
  /** Capture time of the newest pose label applied; older ones are dropped. */
  private readonly trackingClock = new PoseTrackingClock();
  private readonly intro: THREE.CatmullRomCurve3;
  private readonly lookTarget = new THREE.Vector3();
  private readonly chasePosition = new THREE.Vector3();
  private readonly chaseTarget = new THREE.Vector3();
  private introTime = 0;
  private rivalSpeeds: number[];
  private record?: { best: number; isNew: boolean };
  private feedback?: HudFeedback;
  private cue = '';
  private readonly hudPublisher = createThrottledHudPublisher<AthleticsHudState>(
    (state) => this.onHud(state),
    HUD_MIN_INTERVAL_MS,
  );

  constructor(
    canvas: HTMLCanvasElement,
    private readonly onHud: (state: AthleticsHudState) => void,
    private readonly audio?: ProceduralAudio,
    goal: Goal = 100,
    language: Lang = 'pt',
  ) {
    this.language = language;
    this.race = new Race(goal, Math.random, language);
    this.loop = new GameLoop(canvas, this.scene, this.camera, (dt, _simulationTimeMs, wallTimeMs) =>
      this.update(dt, wallTimeMs),
    );
    // Tests swap the loop for one without a renderer; the scene itself does not need it.
    const { renderer } = this.loop;
    this.stadium = renderer ? buildStadium(this.scene, renderer) : undefined;
    this.effects = new RaceEffects(this.scene);
    this.loop.onQualityChange = (tier) => {
      this.stadium?.setShadows(tier === 0);
      this.effects.setQuality(tier);
    };
    this.rivals = RIVAL_STYLES.map((style, i) => ({
      mii: createMiiRunner(style.shirt, generateMiiFromSeed(`athletics-rival-${i}`), style),
      lane: i + 1,
      stridePhase: i,
      lean: 0,
      strideRate: 1 / style.stride,
    }));
    this.rivalSpeeds = this.rivals.map(() => 0);
    this.faceVisibility = new FaceVisibilityController({ cache: this.faceCache, renderer });
    this.faceVisibility.register(this.player.mii.facePatch);
    for (const rival of this.rivals) this.faceVisibility.register(rival.mii.facePatch);
    // Once per rendered frame, after the fixed steps have posed the runners and the camera.
    this.loop.onBeforeRender = (wallTimeMs) => this.faceVisibility.update(this.camera, wallTimeMs);
    // Points at the player's own runner.
    const marker = new THREE.Mesh(
      new THREE.ConeGeometry(0.16, 0.28, 4),
      new THREE.MeshBasicMaterial({ color: 0xff8a2a }),
    );
    marker.rotation.x = Math.PI;
    marker.position.y = 1.85;
    this.player.mii.root.add(marker);
    this.scene.add(this.player.mii.root, ...this.rivals.map((rival) => rival.mii.root));
    this.drawAll(0);
    const end = this.chasePosition.clone();
    this.intro = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-40, 55, 100),
      new THREE.Vector3(-5, 30, 75),
      new THREE.Vector3(end.x - 18, 9, end.z + 8),
      end,
    ]);
    this.camera.position.copy(this.intro.getPoint(0));
    this.camera.lookAt(this.lookTarget);
    this.stadium?.follow(this.player.mii.root.position, this.camera.position);
    this.publishHud();
  }

  onAction(): void {}

  setLanguage(language: Lang): void {
    this.language = language;
    this.race.setLanguage(language);
    this.publishHud(true);
  }

  setLocomotion(reading: LocomotionReading): void {
    if (this.latestLocomotion && reading.measuredAtMs < this.latestLocomotion.measuredAtMs) return;
    this.latestLocomotion = reading;
    this.race.setEffort(reading.intensity01, reading.measuredAtMs, {
      warmupEligible: reading.gait === 'run',
      normalized01: true,
    });
  }

  setFraming(advice: string | undefined, handsHidden?: boolean): void {
    this.race.setFraming(advice, handsHidden);
  }

  setHandsRaised(raised: boolean, atMs: number | null): void {
    this.race.setHandsRaised(raised, atMs);
  }

  setTracking(tracking: string): void {
    this.applyTracking(tracking);
  }

  /** Pose callbacks carry capture time: a late one can never undo a newer state. */
  setPoseTracking(tracking: string, atMs: number): void {
    if (this.trackingClock.accept(atMs)) this.applyTracking(tracking);
  }

  private applyTracking(tracking: string): void {
    // A player the camera lost stops pushing; momentum fades on its own.
    if (tracking !== 'SEM POSE') return;
    this.race.setHandsRaised(false, null);
    if (this.race.advice !== null) this.race.setFraming(NO_BODY_ADVICE);
  }

  /**
   * Places and animates one athlete. Distance is offset by the goal, so every lane finishes on the
   * painted line and outer lanes get the staggered start of a real track.
   */
  private draw(
    athlete: Athlete,
    distance: number,
    speedMps: number,
    dt: number,
    finishS?: number,
    measuredForm?: RunnerForm,
  ): TrackSample {
    const at = sampleTrack(distance - this.race.goal, athlete.lane);
    const { root } = athlete.mii;
    root.position.set(at.x, 0, at.z);
    root.rotation.y = Math.atan2(-at.tangentX, -at.tangentZ);
    const radius = R_RUN + athlete.lane * LANE_WIDTH;
    const lean = Math.abs(at.tangentZ) > 1e-3 ? Math.atan((speedMps * speedMps) / (9.81 * radius)) : 0;
    athlete.lean = THREE.MathUtils.damp(athlete.lean, lean, 6, dt);
    const celebration = finishS === undefined ? 0 : THREE.MathUtils.smoothstep(this.race.elapsedS - finishS, 0.5, 1.5);
    athlete.mii.animate(
      athlete.stridePhase,
      Math.min(1, speedMps / TOP_SPEED),
      athlete.lean,
      celebration,
      measuredForm,
    );
    return at;
  }

  private drawAll(dt: number, wallTimeMs = 0): void {
    const { race } = this;
    race.rivals.forEach((rival, i) => {
      this.draw(this.rivals[i]!, rival.distance, this.rivalSpeeds[i]!, dt, rival.finishS);
    });
    // While warming up the Mii runs on the spot, at the speed the player shows.
    const shown = race.phase === 'warmup' ? race.effort01 * WARMUP_STRIDE_SPEED : race.speed;
    const locomotion = freshLocomotion(this.latestLocomotion, wallTimeMs);
    const at = this.draw(this.player, race.distance, shown, dt, race.finishS, locomotion?.form);
    this.chasePosition.set(at.x - at.tangentX * 6, 3.2, at.z - at.tangentZ * 6);
    this.chaseTarget.set(at.x + at.tangentX * 5, 1.1, at.z + at.tangentZ * 5);
  }

  private update(dt: number, wallTimeMs: number): void {
    const { race } = this;
    if (this.introTime < INTRO_S) this.introTime = Math.min(INTRO_S, this.introTime + dt);
    // The countdown waits for the opening shot; framing and warm-up can run under it.
    if (this.introTime >= INTRO_S || race.phase === 'framing' || race.phase === 'warmup') {
      const before = race.rivals.map((rival) => rival.distance);
      const splits = race.splits.length;
      race.step(dt, wallTimeMs);
      this.rivalSpeeds = race.rivals.map((rival, i) => (rival.distance - before[i]!) / Math.max(dt, 1e-6));
      for (const split of race.splits.slice(splits)) this.announce(split);
    }
    const shown = race.phase === 'warmup' ? race.effort01 * WARMUP_STRIDE_SPEED : race.speed;
    const locomotion = freshLocomotion(this.latestLocomotion, wallTimeMs);
    this.player.stridePhase = playerStridePhase(
      this.player.stridePhase,
      dt,
      shown,
      locomotion && locomotion.gait !== 'still' ? measuredPhaseAt(locomotion, wallTimeMs) : undefined,
    );
    this.rivals.forEach((rival, i) => {
      if (this.rivalSpeeds[i]! > 0.2) rival.stridePhase += strideStep(dt, this.rivalSpeeds[i]!) * rival.strideRate;
    });
    this.playCues();
    this.drawAll(dt, wallTimeMs);
    this.effects.update(
      dt,
      race.phase === 'racing',
      [
        {
          x: this.player.mii.root.position.x,
          z: this.player.mii.root.position.z,
          phase: this.player.stridePhase,
          speed: race.speed,
        },
        ...this.rivals.map((rival, i) => ({
          x: rival.mii.root.position.x,
          z: rival.mii.root.position.z,
          phase: rival.stridePhase,
          speed: this.rivalSpeeds[i]!,
        })),
      ],
      race.finishS !== undefined,
    );
    // The HUD only needs a state built when one of its own triggers moved; the publisher drops
    // unchanged states and rate-limits the rest, so this costs a few comparisons per step.
    this.publishHud();

    if (this.introTime < INTRO_S) {
      const t = THREE.MathUtils.smoothstep(this.introTime / INTRO_S, 0, 1);
      this.intro.getPoint(t, this.camera.position);
      this.lookTarget.set(0, 0, 0).lerp(this.chaseTarget, t);
    } else {
      const blend = 1 - Math.exp(-CHASE_RATE * dt);
      this.camera.position.lerp(this.chasePosition, blend);
      this.lookTarget.lerp(this.chaseTarget, blend);
    }
    this.camera.lookAt(this.lookTarget);
    this.stadium?.follow(this.player.mii.root.position, this.camera.position);
  }

  /** A beep per countdown number, then the start and a win. */
  private playCues(): void {
    const { race } = this;
    const cue = race.phase === 'countdown' ? `count-${Math.ceil(race.countdown)}` : race.phase;
    if (cue === this.cue) return;
    this.cue = cue;
    if (race.phase === 'countdown') this.audio?.bounce(1);
    if (race.phase === 'racing' || (race.phase === 'finished' && race.place === 1)) this.audio?.success(1);
  }

  private announce(split: Split): void {
    if (split.metres === this.race.goal) this.saveRecord();
    else this.audio?.milestone();
    this.feedback = {
      id: (this.feedback?.id ?? 0) + 1,
      kind: 'clear',
      text: `${split.metres} m · ${formatTime(split.seconds)}`,
    };
    this.publishHud(true);
  }

  /** The record lives in this browser only; blocked storage just means it is not remembered. */
  private saveRecord(): void {
    const result = recordTime(parseRecords(readStored(RECORDS_KEY)), this.race.goal, this.race.finishS!);
    writeStored(RECORDS_KEY, JSON.stringify(result.records));
    this.record = { best: result.best, isNew: result.isNew };
  }

  /** One instruction at a time; the running guide stays from framing to the end of the warm-up. */
  private banner(): HudBanner | undefined {
    const { race } = this;
    const text = (portuguese: string, english: string) => gameText(this.language, portuguese, english);
    const guide = { cue: 'run', tone: 'rhythm' } as const;
    if (race.phase === 'framing') {
      // Not the success colour nor its words: nothing has been learned yet.
      const framing = { cue: 'run', tone: 'defense', lost: true } as const;
      return race.advice === undefined
        ? { ...framing, title: text('Boa posição', 'Good position'), detail: text('Fique aí', 'Stay there') }
        : {
            ...framing,
            title: text('Ajuste a câmera', 'Adjust the camera'),
            detail: race.displayAdvice ?? text('Ligue a câmera para correr', 'Turn on the camera to race'),
          };
    }
    if (race.phase === 'warmup') {
      // The race's clock keeps going while the player is out of view: only the guide stops.
      const reframe =
        race.advice === NO_BODY_ADVICE
          ? race.displayAdvice!
          : race.handsOutOfView
            ? text('Mostre as mãos na câmera', 'Keep your hands in view')
            : undefined;
      return {
        ...guide,
        title: text('Corra no lugar!', 'Run in place!'),
        detail: reframe ?? text('Repita o movimento.', 'Copy the movement.'),
        lost: reframe !== undefined,
      };
    }
    if (this.introTime < INTRO_S || race.phase !== 'countdown') return undefined;
    const count = {
      title: String(Math.ceil(race.countdown)),
      detail: text('Pare. Corra quando zerar', 'Stop. Run when the countdown ends'),
    };
    return race.calibrated && race.countdown > COUNTDOWN_S - PRAISE_S
      ? { cue: 'run', tone: 'ready', title: text('Muito bem!', 'Great!'), detail: count.detail, done: true }
      : count;
  }

  /** `immediate` skips the rate limit for a moment the player must see at once. */
  private publishHud(immediate = false): void {
    const { race } = this;
    const metres = Math.min(race.goal, Math.floor(race.distance));
    const banner = this.banner();
    const record = this.record?.isNew
      ? gameText(this.language, 'Novo recorde pessoal!', 'New personal record!')
      : this.record
        ? `${gameText(this.language, 'Recorde pessoal', 'Personal record')}: ${formatTime(this.record.best)}`
        : '';
    const finished =
      race.finishS !== undefined
        ? {
            title: !race.standingsFinal
              ? gameText(this.language, 'PROVA EM ANDAMENTO', 'RACE IN PROGRESS')
              : race.place === 1
                ? gameText(this.language, 'VOCÊ VENCEU!', 'YOU WIN!')
                : placeLabel(race.place, this.language),
            detail: [`${formatTime(race.finishS)} ${gameText(this.language, 'nos', 'in the')} ${race.goal} m`, record]
              .filter(Boolean)
              .join(' · '),
            standings: race.standings.map((runner) => ({
              name: runner.name,
              time: formatTime(runner.timeS),
              you: runner.you,
              status: runner.status,
              place: runner.place,
            })),
            standingsFinal: race.standingsFinal,
            restart01: Math.floor(race.restart01 * 20) / 20,
          }
        : undefined;
    const state: AthleticsHudState = {
      score: metres,
      label: formatTime(race.elapsedS),
      speed01: Math.round(race.effort01 * 100) / 100,
      // Coarse steps, so a steady run does not republish the HUD every tick.
      energy: finished
        ? undefined
        : {
            value01: Math.round(race.energy01 * 20) / 20,
            label:
              race.phase === 'warmup' || race.phase === 'framing'
                ? gameText(this.language, 'SINAL DA CORRIDA', 'RUN SIGNAL')
                : gameText(this.language, 'SUA ENERGIA', 'YOUR ENERGY'),
            coaching: race.coaching,
          },
      runners:
        race.phase === 'racing'
          ? [
              { name: gameText(this.language, 'Você', 'You'), progress01: metres / race.goal, you: true },
              ...race.rivals.map((rival) => ({
                name: rival.name,
                progress01: Math.min(1, Math.floor(rival.distance) / race.goal),
                you: false,
              })),
            ]
          : undefined,
      status:
        race.phase === 'racing'
          ? `${placeLabel(race.place, this.language)} · ${metres} / ${race.goal} m`
          : race.phase === 'finished'
            ? gameText(this.language, 'Chegada!', 'Finish!')
            : gameText(this.language, 'Corra no lugar, mexendo os braços', 'Run in place and swing your arms'),
      banner,
      learn:
        race.phase === 'warmup'
          ? {
              progress01: Math.round(Math.max(0, Math.min(1, 1 - race.warmupLeft / WARMUP_S)) * 50) / 50,
              step: 1,
              steps: 1,
              matching: race.energy01 >= 1,
            }
          : undefined,
      feedback: this.feedback,
      finished,
      framing: race.phase === 'framing' || race.phase === 'warmup',
    };
    this.hudPublisher.publish(state, this.loop.simulationClockMs, immediate ? { immediate: true } : undefined);
  }

  dispose(): void {
    this.faceVisibility.dispose();
    this.faceCache.disposeAll();
    this.stadium?.dispose();
    this.loop.dispose();
  }
}
