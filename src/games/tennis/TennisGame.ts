import * as THREE from 'three';
import type { Hand, SportActionEvent } from '../../cv/protocol';
import type { Lang } from '../../i18n';
import { localizedFramingAdvice } from '../../gameText';
import type { ArmMotion } from '../../kinematics/armMotion';
import type { SwingTracking } from '../../kinematics/actionPipeline';
import type { ProceduralAudio } from '../audio';
import { GameLoop } from '../core/GameLoop';
import { HUD_MIN_INTERVAL_MS, createThrottledHudPublisher, type GameHudState, type HudFeedback } from '../core/hud';
import { PoseTrackingClock } from '../core/poseTrackingClock';
import {
  elapsedSimulationSeconds,
  isBeforeOrAtPauseBoundary,
  mapWallTimestampToSimulationMs,
  MAX_FRAME_DELTA_SECONDS,
} from '../core/fixedStepTiming';
import { RestartGesture } from '../core/restartGesture';
import { createAthlete, createRacket, expDamp } from './athlete';
import { createTennisEffects } from './effects';
import { buildTennisStadium } from './stadium';
import { LEARNING_TRAVEL, TennisTutorial } from './tutorial';
import {
  advanceBall,
  createBall,
  DEFAULT_BALLISTICS,
  solveOutgoing,
  solveOverNet,
  timeAtPlane,
  type BallState,
} from './ballistics';
import {
  adjudicateContact,
  DEFAULT_GEOMETRY,
  strokeHeight,
  type ContactOutcome,
  type SwingAdjudicationDiagnostics,
  type SwingAdjudicationRecord,
  type SwingContactInput,
} from './contactAdjudicator';
import {
  adaptOpponentSkill,
  canContactBall,
  chooseOpponentTarget,
  createOpponentAi,
  observePlayerPlacement,
  opponentRecoveryX,
  stepOpponentMotion,
  type OpponentAiState,
} from './opponentAi';
import { ballAtPlannedContact, resolveScheduledOpponentReturn, type OpponentHitPlan } from './opponentReturn';
import { crossesNetBelowCord } from './rallyPhysics';
import { BASELINE_Z, COURT_HALF_WIDTH, groundImpact, legalLanding, NET_HEIGHT, serviceSide } from './court';
import { awardPoint, createScore, pointLabels, type PlayerSide, type TennisScoreState } from './tennisScore';
import { serveFlightSeconds } from './swingPower';
import { SERVE_CONTACT_AFTER_TOSS_APEX_MS, ServeTossTracker, type TossPoseFrame } from '../../kinematics/serveToss';

/**
 * Body-controlled tennis: timing remains the precise aim signal, while the measured swing can bias
 * direction and shape pace/spin. Outcomes are adjudicated against the ball rewound to the swing's
 * physical peak (docs/design-tenis.md §3).
 * Movement is automatic; the only skills are timing and reading the ball.
 *
 * Time base: performance.now() milliseconds, because peakTimestampMs lives in it.
 */

const OPPONENT_CONTACT_PLANE_Z = -7.2;
const PLAYER_HOME_Z = 8.3;
const OPPONENT_HOME_Z = -8.3;
const PLAYER_MOVE_SPEED = 5.5;
const RACKET_REACH_X = 0.6;
const TAPE_WINDOW_MS = 1200;
const POINT_PAUSE_S = 1.2;
const SWING_ANIM_START = 0.2;
/** A proper stroke gets until this long after the ideal instant; then movement alone will do. */
const HELP_AFTER_S = 0.18;
const HELP_BEFORE_S = 0.5;
const OPPONENT_REACH_X = 1.15;
const OPPONENT_REACH_Z = 1.4;
const OPPONENT_MIN_CONTACT_Y = 0.12;
const OPPONENT_MAX_CONTACT_Y = 2.5;
const OPPONENT_REACTION_MS = 200;
const SURE_RETURNS = 3;
const TOSS_VY = 6.4;
const SERVE_CONTACT_X_OFFSET = 0.35;
/** The ball is held out at arm's length, clear of the body, as seen from behind. */
const SERVE_HOLD_X_OFFSET = 0.85;
/** Carries the toss over the head to the racket side by the top of its arc. */
const TOSS_VX = (SERVE_HOLD_X_OFFSET + SERVE_CONTACT_X_OFFSET) / (TOSS_VY / 9.8); // apex ≈ 1.49 m above the release
const SERVE_HOLD_HEIGHT = 1.15;
const SERVE_REST_HEIGHT = 0.18;
/** The ball goes up by itself if no lifted hand is seen for this long. */
const SERVE_HOLD_MS = 6000;
/** A tossed ball waits this long to be struck before it goes back to the hand. */
const SERVE_WINDOW_MS = 2600;
/** A missed toss is visibly collected instead of freezing in mid-air and snapping to the hand. */
const SERVE_RETAKE_MS = 250;
/** Ideal contact slightly past the apex on the way down. */
const SERVE_IDEAL_MS = (TOSS_VY / 9.8 + 0.12) * 1000;
const OPPONENT_TOSS_MS = 800;
const FAST_SERVE_MS = 130;
const SERVE_CONTACT_HEIGHT = 2.4;
/** Fastest the toss may be replayed to catch up with a hand that peaked early. */
const MAX_TOSS_RATE = 8;
/** Beyond this, a mistimed serve would leave the service box. */
const SERVE_TIMING_SPREAD_MS = 150;
const SWING_TRACKING_STALE_MS = 300;
/** Keep serves safely above the cord; solveOverNet only lengthens flights that need more loft. */
const SERVE_NET_CLEARANCE_MARGIN = 0.15;
const CAMERA_FOV_DEG = 48;
const NET_SHAKE_S = 0.25;
/** Opponent returns from which a point counts as a long rally. */
const LONG_RALLY_RETURNS = 4;
const BOUNCE_RING_COLOR = 0xe7f8a4;
const OUT_RING_COLOR = 0xff5c5c;
const panAt = (x: number) => Math.max(-0.6, Math.min(0.6, x / 6));
const handSide = (hand: Hand): -1 | 1 => (hand === 'left' ? -1 : 1);
const oppositeHand = (hand: Hand): Hand => (hand === 'left' ? 'right' : 'left');
const serveHoldX = (playerX: number, tossHand: Hand) => playerX + handSide(tossHand) * SERVE_HOLD_X_OFFSET;
const serveContactXOffset = (tossHand: Hand) => -handSide(tossHand) * SERVE_CONTACT_X_OFFSET;
const serveTossVelocityX = (tossHand: Hand) => -handSide(tossHand) * TOSS_VX;

const TENNIS_TEXT_EN: Readonly<Record<string, string>> = {
  'Faça uma raquetada para sacar': 'Swing the racket to serve',
  Aquecimento: 'Warm-up',
  'Agora bata com a outra mão!': 'Now hit with the other hand!',
  'BATA!': 'HIT!',
  '✔ LANÇAMENTO': '✔ TOSS',
  '✔ SAQUE': '✔ SERVE',
  'OUTRO LADO!': 'OTHER SIDE!',
  'LANCE A BOLA PRIMEIRO!': 'TOSS THE BALL FIRST!',
  'ABAIXE A MÃO E LEVANTE DE NOVO!': 'LOWER YOUR HAND AND LIFT AGAIN!',
  'PRONTO! VAMOS JOGAR': "READY! LET'S PLAY",
  'LANCE A BOLA COM UMA MÃO': 'TOSS THE BALL WITH ONE HAND',
  'TOSS PERDIDO — TENTE DE NOVO': 'MISSED TOSS — TRY AGAIN',
  'BATA COM A OUTRA MÃO': 'HIT WITH THE OTHER HAND',
  'BATA COM A RAQUETE': 'HIT WITH THE RACKET',
  'CEDO DEMAIS': 'TOO EARLY',
  'TARDE DEMAIS': 'TOO LATE',
  'FORA DE ALCANCE': 'OUT OF REACH',
  'BOLA MORTA': 'DEAD BALL',
  'SMASH!': 'SMASH!',
  'NO PONTO!': 'GREAT SHOT!',
  'SAQUE FORTE!': 'POWERFUL SERVE!',
  'Saque diagonal': 'Cross-court serve',
  'Seu saque: lance com uma mão e bata com a outra': 'Your serve: toss with one hand, then hit with the other',
  'Saque do adversário — prepare-se': "Opponent's serve — get ready",
  'Saque do adversário…': "Opponent's serve…",
  'NA REDE!': 'INTO THE NET!',
  'FORA!': 'OUT!',
  'SEGUNDO QUIQUE': 'SECOND BOUNCE',
  'SEM DEVOLUÇÃO': 'NO RETURN',
  'DUPLA FALTA': 'DOUBLE FAULT',
  'FALTA · SEGUNDO SAQUE': 'FAULT · SECOND SERVE',
  'VOCÊ VENCEU A PARTIDA!': 'YOU WON THE MATCH!',
  'Adversário venceu a partida': 'Opponent won the match',
  'GAME SEU!': 'GAME TO YOU!',
  'Game do adversário': 'Game to the opponent',
  'Ponto seu!': 'Point to you!',
  'Ponto do adversário': 'Point to the opponent',
  'Fim de jogo': 'Game over',
  Game: 'Game',
};

function tennisText(text: string, language: Lang): string {
  if (language === 'pt') return text;
  const exact = TENNIS_TEXT_EN[text];
  if (exact) return exact;
  return text
    .replaceAll('CRUZADA', 'CROSS-COURT')
    .replaceAll('PARALELA', 'DOWN THE LINE')
    .replaceAll('CENTRO', 'CENTER')
    .replaceAll(' ALTO ↑', ' HIGH ↑')
    .replaceAll(' RASANTE ↓', ' LOW ↓')
    .replaceAll(' · ALTA', ' · HIGH')
    .replaceAll(' · RASANTE', ' · LOW');
}

type Phase =
  | { kind: 'player-serve'; idealHitMs: number }
  | { kind: 'opponent-serve'; hitAtMs: number }
  | { kind: 'rally' }
  | { kind: 'point-over'; resumeAtMs: number }
  | { kind: 'tutorial' }
  | { kind: 'match-over' };

interface SwingEventContext {
  eventId?: number;
  sourcePeakTimestampMs: number;
  swing: SwingContactInput & { hand?: Hand; peakTimestampMs: number };
  phase: string;
  source: SwingAdjudicationRecord['source'];
}

interface TapeEntry {
  tMs: number;
  ball: BallState;
  playerX?: number;
  playerSpeed?: number;
  opponentX?: number;
  opponentVelocity?: number;
  rngState?: number;
  snapshot?: RallySnapshot;
}

interface ServeRetake {
  readonly startedAtMs: number;
  readonly from: BallState['position'];
  readonly tossHand: Hand;
}

interface RallySnapshot {
  readonly phase: Phase;
  readonly score: TennisScoreState;
  readonly faults: number;
  readonly servingFlight: boolean;
  readonly opponentAi: OpponentAiState;
  readonly opponentReturns: number;
  readonly opponentBeaten: boolean;
  readonly opponentHitPlan: OpponentHitPlan | null;
  readonly pendingPoint?: { deadAt: number; winner: PlayerSide; label: string };
  readonly readySide: -1 | 0 | 1;
  readonly playerLateralSpeed: number;
  readonly opponentServed: boolean;
}

interface DeferredAssist {
  /** The tape array is replaced with every new flight or point, so its identity scopes the assist. */
  flightTape: readonly TapeEntry[];
  hand: Hand;
  swing: {
    side: 'forehand' | 'backhand';
    power01: number;
    verticalSpeed: number;
    contactY: number;
    peakTimestampMs: number;
  };
  swingDirection: 1 | -1;
}

const nowMs = () => performance.now();

export class TennisGame {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, 1, 0.1, 200);
  private readonly ballMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.17, 16, 12),
    new THREE.MeshStandardMaterial({ color: 0xd8ff54, emissive: 0x4d7020, emissiveIntensity: 0.45 }),
  );
  private readonly player = createAthlete(0xf79432, 0);
  private readonly opponent = createAthlete(0x49b5dd, Math.PI);
  private readonly ballShadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.16, 16),
    new THREE.MeshBasicMaterial({ color: 0x163529, transparent: true, opacity: 0.38 }),
  );
  private readonly bounceRing = new THREE.Mesh(
    new THREE.RingGeometry(0.78, 1, 28),
    new THREE.MeshBasicMaterial({ color: BOUNCE_RING_COLOR, transparent: true, depthWrite: false }),
  );
  private bounceAge = 1;
  private playerStride = 0;
  private opponentStride = 0;
  private opponentMotion = 0;
  private swingDirection = 1;
  private serveStroke = false;
  private fastServe = false;
  private serveView = 0;
  /** Last clear arm movement and when it was seen, for the last-moment help. */
  private armMotion?: ArmMotion & { atMs: number };
  private swingTracking?: SwingTracking & { atMs: number };
  private deferredAssist?: DeferredAssist;
  private tutorial?: TennisTutorial;
  private readonly skipGesture = new RestartGesture();
  /** The skip button was pressed; the next warm-up step consumes it, like a completed gesture. */
  private skipRequested = false;
  /** Last hand seen raised in the warm-up, so a wrong arm is pointed out once per lift. */
  private tutorialHand?: Hand;
  /** Simulation time of the warm-up toss, for the ring that marks the top of the ball. */
  private tutorialTossAtMs = 0;
  private framingAdvice?: string;
  private seen = false;
  /** Capture time of the newest pose label applied; older ones are dropped. */
  private readonly trackingClock = new PoseTrackingClock();
  private tossArmed = false;
  /** Last accepted strike, used to choose the hitter when a toss was automatic and unmeasured. */
  private racketHand: Hand;
  /** Hand holding the next toss; retained across a missed-toss recovery. */
  private serveTossHand: Hand = 'left';
  /** The hand that threw this serve; the other hand must strike. Unset on an automatic toss. */
  private tossedWith?: Hand;
  private swingLift: -1 | 0 | 1 = 0;
  private opponentBeaten = false;
  private opponentReturns = 0;
  private opponentVelocity = 0;
  private opponentStepStartX = 0;
  private opponentStepMs = 0;
  private randomState = 0;
  /** Already applied strokes form a commit boundary for older input events. */
  private lastPlayerHitMs = Number.NEGATIVE_INFINITY;
  /** Audio already emitted on a speculative flight is never replayed twice. */
  private readonly playedEvents = new Set<string>();
  private opponentServed = false;
  private readySide: -1 | 0 | 1 = 0;
  private tossAtMs = 0;
  private readonly serveTossTracker = new ServeTossTracker();
  private readonly loop: GameLoop;
  private readonly effects: ReturnType<typeof createTennisEffects>;
  private readonly crowd: THREE.Object3D[];
  private readonly swingAdjudicationCounts = {
    received: 0,
    armAssists: 0,
    contacts: 0,
    whiffs: 0,
    ignored: 0,
    armAssistContacts: 0,
    armAssistWhiffs: 0,
    armAssistIgnored: 0,
    tutorials: 0,
  };
  private readonly recentSwingAdjudications: SwingAdjudicationRecord[] = [];
  private nextSwingAdjudicationId = 1;
  private cheerS = 0;
  private readonly net: THREE.Object3D;
  private netShakeS = 0;
  /** A smash or a clean winner leaves a streak while it is the player's ball. */
  private hotShot = false;
  private swingPower = 0.6;
  /** Drawn positions that ease toward the simulated ones; the simulation never reads them. */
  private visualPlayerX = 0;
  private camX = 0;
  private lookX = 0;
  private readonly ballAxis = new THREE.Vector3();
  private renderedAtMs = 0;

  private ball: BallState | null = null;
  private tape: TapeEntry[] = [];
  private serveRetake?: ServeRetake;
  private phase: Phase = { kind: 'point-over', resumeAtMs: 0 };
  private score: TennisScoreState = createScore('player');
  private playerX = 0;
  private opponentX = 0;
  private playerLateralSpeed = 0;
  private swingAnimT = 1;
  private opponentSwingT = 1;
  private opponentHitPlan: OpponentHitPlan | null = null;
  private wallToSimulationOffsetMs = 0;
  private lastSimulationTimeMs = Number.NEGATIVE_INFINITY;
  private lastWallTimeMs = Number.NEGATIVE_INFINITY;
  private pauseBoundaryWallTimeMs = Number.NEGATIVE_INFINITY;
  private opponentAi: OpponentAiState = createOpponentAi();
  private status = 'Faça uma raquetada para sacar';
  private feedback: HudFeedback | undefined;
  private feedbackCounter = 0;
  private readonly hudPublisher = createThrottledHudPublisher<GameHudState>(
    (state) => this.onHud(state),
    HUD_MIN_INTERVAL_MS,
  );
  private faults = 0;
  private servingFlight = false;
  private pendingPoint?: { deadAt: number; winner: PlayerSide; label: string };
  private readonly restart = new RestartGesture();
  private language: Lang = 'pt';

  private get serveX(): number {
    return serviceSide(this.score.points) * (this.score.server === 'player' ? 1.65 : -1.65);
  }

  constructor(
    canvas: HTMLCanvasElement,
    private readonly onHud: (state: GameHudState) => void,
    private readonly audio?: ProceduralAudio,
    private readonly options: {
      tutorial?: boolean;
      language?: Lang;
      initialRacketHand?: Hand;
      onRacketHand?: (hand: Hand) => void;
      onStrokeTravel?: (travel: number) => void;
      /** Stable seed makes gameplay decisions reproducible; visual randomness is separate. */
      randomSeed?: number;
    } = {},
  ) {
    this.language = options.language ?? 'pt';
    this.randomState = (options.randomSeed ?? Math.floor(Math.random() * 0x100000000)) >>> 0;
    this.racketHand = options.initialRacketHand ?? 'right';
    this.serveTossHand = oppositeHand(this.racketHand);
    const stadium = buildTennisStadium(this.scene);
    this.crowd = stadium.crowd;
    this.net = stadium.net;
    this.effects = createTennisEffects(this.scene);
    const playerRacket = createRacket(0x2563c9);
    this.player.grips.right.add(playerRacket);
    this.player.grips.left.add(playerRacket.clone(true));
    this.opponent.grips.right.add(createRacket(0xcf3d3d));
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.bounceRing.rotation.x = -Math.PI / 2;
    this.scene.add(this.player.root, this.opponent.root, this.ballMesh, this.ballShadow, this.bounceRing);
    this.loop = new GameLoop(canvas, this.scene, this.camera, (dt, simulationTimeMs, wallTimeMs) =>
      this.update(dt, simulationTimeMs, wallTimeMs),
    );
    // The scene is posed from the fixed step but drawn once per rendered frame: a catch-up
    // frame would otherwise re-render identical sub-steps and re-apply the camera shake.
    this.loop.onBeforeRender = (wallTimeMs) => this.render(wallTimeMs);
    // Lower render cost with adaptive resolution and a shorter ball trail on slower machines.
    this.loop.onQualityChange = (tier) => this.effects.setQuality(tier);
    if (options.tutorial) {
      this.tutorial = new TennisTutorial(this.language);
      this.phase = { kind: 'tutorial' };
      this.status = 'Aquecimento';
      options.onStrokeTravel?.(LEARNING_TRAVEL);
    }
  }

  // ---------------------------------------------------------------- input

  setLanguage(language: Lang): void {
    this.language = language;
    this.tutorial?.setLanguage(language);
    this.publishHud();
  }

  /** Drop the camera shake, keep the ring, the flash and the trail. */
  setReducedMotion(reduced: boolean): void {
    this.effects.setReducedMotion(reduced);
  }

  getTennisSwingDiagnostics = (): SwingAdjudicationDiagnostics => ({
    ...this.swingAdjudicationCounts,
    handledPipelineEvents: this.swingAdjudicationCounts.received + this.swingAdjudicationCounts.tutorials,
    recent: this.recentSwingAdjudications.map((record) => ({ ...record })),
  });

  onAction(event: SportActionEvent): void {
    if (event.type === 'swing-start') {
      // The ball is still in the hand: nothing to strike yet.
      const wallNow = nowMs();
      if (this.holdingServe(this.simulationTimestampAt(wallNow, wallNow))) return;
      // The arm that threw the ball coming down is not the serve.
      if (this.phase.kind === 'player-serve' && event.hand === this.tossedWith) return;
      // A right-hander's forehand starts on the right, the backhand across the body; mirrored for the left.
      this.swingDirection = (event.hand === 'right') === (event.side === 'forehand') ? 1 : -1;
      // By the time the stroke is recognised the arm is well on its way; so is the racket.
      this.swingAnimT = SWING_ANIM_START;
      this.swingLift = 0;
      this.serveStroke = this.phase.kind === 'player-serve';
      this.swingPower = 0.6;
      this.audio?.whoosh(0.45, panAt(this.ball?.position.x ?? this.playerX));
      return;
    }
    if (event.type !== 'swing') return;
    const swing = {
      hand: event.hand,
      side: event.side,
      power01: event.power01,
      verticalSpeed: event.verticalSpeed ?? 0,
      contactY: event.contactY ?? 0,
      peakTimestampMs: event.peakTimestampMs ?? event.timestampMs,
      ...(event.measurement ? { measurement: event.measurement } : {}),
    };
    if (this.tutorial) {
      this.recordSwingAdjudication(
        swing,
        event.id,
        swing.peakTimestampMs,
        'tutorial',
        'tutorial',
        'tutorial',
        undefined,
        'tutorial',
      );
      this.tutorialSwing(event);
      return;
    }
    this.swingPower = event.power01;
    const height = strokeHeight(event.contactY ?? 0, event.side);
    this.swingLift = height === 'high' ? 1 : height === 'low' ? -1 : 0;
    this.resolveSwing(swing, event.id);
  }

  setHandsRaised(raised: boolean, atMs: number | null): void {
    this.restart.setHandsRaised(raised, atMs);
    this.skipGesture.setHandsRaised(raised, atMs);
  }

  skipTutorial(): void {
    if (this.tutorial) this.skipRequested = true;
  }

  setTracking(tracking: string): void {
    this.applyTracking(tracking);
  }

  /** Pose callbacks carry capture time: a late one can never undo a newer state. */
  setPoseTracking(tracking: string, atMs: number): void {
    if (this.trackingClock.accept(atMs)) this.applyTracking(tracking);
  }

  private applyTracking(tracking: string): void {
    this.seen = tracking.startsWith('TRACKING');
    if (tracking === 'SEM POSE') this.setHandsRaised(false, null);
  }

  setFraming(advice: string | undefined): void {
    this.framingAdvice = advice;
  }

  /**
   * A fresh one-hand lift starts the toss. The toss hand is chosen per serve; learned handedness
   * must not prevent a player from switching which hand throws and which one strikes.
   */
  setTossHand(hand: Hand | undefined, atMs = nowMs()): void {
    if (this.tutorial) {
      this.tutorialToss(hand);
      return;
    }
    if (!hand) {
      this.tossArmed = true;
      return;
    }
    // The hand has to come up during this serve: one left up from before does not throw.
    const wallNow = nowMs();
    const now = Math.max(this.lastSimulationTimeMs, this.simulationTimestampAt(wallNow, wallNow));
    if (!this.tossArmed || !this.holdingServe(now) || isBeforeOrAtPauseBoundary(atMs, this.pauseBoundaryWallTimeMs))
      return;
    this.tossArmed = false;
    const tossAtMs = Math.max(this.lastSimulationTimeMs, this.simulationTimestampAt(atMs, wallNow));
    this.tossedWith = hand;
    this.serveTossHand = hand;
    this.tossAtMs = Math.min(now, tossAtMs);
    this.serveTossTracker.begin(hand, atMs);
    const fallbackWallIdealMs = this.serveTossTracker.fallbackIdealHitMs(atMs, SERVE_IDEAL_MS);
    this.phase = { kind: 'player-serve', idealHitMs: this.tossAtMs + fallbackWallIdealMs - atMs };
    if (this.ball) {
      this.ball = createBall(
        { x: serveHoldX(this.playerX, hand), y: SERVE_HOLD_HEIGHT, z: BASELINE_Z + 0.25 },
        { x: 0, y: 0, z: 0 },
        'player',
      );
      this.replaceFlightTape([{ tMs: this.tossAtMs, ball: this.ball }]);
    }
    this.status = 'Agora bata com a outra mão!';
    this.setFeedback('BATA!', 'good');
  }

  /** Pose observations refine the serve window to this player's measured hand arc. */
  setTossObservation(frame: TossPoseFrame): void {
    const apex = this.serveTossTracker.observe(frame);
    if (!apex || this.phase.kind !== 'player-serve' || apex.hand !== this.tossedWith) return;
    const wallNow = nowMs();
    const apexSimulationMs = this.simulationTimestampAt(apex.apexAtMs, wallNow);
    this.phase = {
      kind: 'player-serve',
      idealHitMs: apexSimulationMs + SERVE_CONTACT_AFTER_TOSS_APEX_MS,
    };
  }

  private holdingServe(simulationTimeMs: number): boolean {
    return this.phase.kind === 'player-serve' && simulationTimeMs < this.tossAtMs;
  }

  private learnRacketHand(hand: Hand): void {
    this.racketHand = hand;
    this.options.onRacketHand?.(hand);
  }

  private isServeHittingHand(hand: Hand): boolean {
    if (this.phase.kind !== 'player-serve') return true;
    return this.tossedWith === undefined ? hand === this.racketHand : hand !== this.tossedWith;
  }

  setArmMotions(motions: readonly ArmMotion[]): void {
    // The arm that threw the serve is not the one hitting it.
    const motion = motions.find((candidate) => this.isServeHittingHand(candidate.hand));
    if (motion) this.armMotion = { ...motion, atMs: nowMs() };
  }

  setSwingTracking(tracking: SwingTracking): void {
    this.swingTracking = { ...tracking, atMs: nowMs() };
  }

  private hasSwingCandidate(): boolean {
    const tracking = this.swingTracking;
    if (!tracking || nowMs() - tracking.atMs > SWING_TRACKING_STALE_MS) return false;
    return tracking.wrists.some((wrist) => (wrist.pending || wrist.arbitrating) && this.isServeHittingHand(wrist.hand));
  }

  /**
   * Last-moment help: if no proper stroke was read and the ball is about to get past, any clear arm
   * movement made around its arrival returns it, softly and to the middle. A recognised stroke always
   * comes first, and is what earns pace and direction.
   */
  private helpWithMotion(now: number): void {
    const saved = this.deferredAssist;
    if (saved?.flightTape === this.tape) {
      if (this.hasSwingCandidate()) return;
      this.deferredAssist = undefined;
      this.commitAssist(saved);
      return;
    }
    this.deferredAssist = undefined;

    const motion = this.armMotion;
    const ball = this.ball;
    if (!motion || !ball) return;
    let lateS: number;
    if (this.phase.kind === 'player-serve') {
      // Serving: a movement made after the throw, once the best moment has gone by.
      if (this.holdingServe(now) || now < this.phase.idealHitMs + HELP_AFTER_S * 1000) return;
      lateS = (now - this.phase.idealHitMs) / 1000;
      if (nowMs() - motion.atMs > now - this.tossAtMs - 300) return;
    } else {
      if (this.phase.kind !== 'rally' || ball.lastHitter !== 'opponent' || ball.velocity.z <= 0.5) return;
      lateS = (ball.position.z - DEFAULT_GEOMETRY.contactPlaneZ) / ball.velocity.z;
      if (lateS < HELP_AFTER_S || (nowMs() - motion.atMs) / 1000 > lateS + HELP_BEFORE_S) return;
    }
    const forehand = (motion.hand === 'right') === motion.sideways > 0;
    const assist = {
      hand: motion.hand,
      swing: {
        side: forehand ? ('forehand' as const) : ('backhand' as const),
        power01: 0.35,
        verticalSpeed: 0,
        contactY: 0,
        // Judged as if it met the ball at the ideal instant.
        peakTimestampMs: nowMs() - (this.phase.kind === 'player-serve' ? 0 : lateS * 1000),
      },
      swingDirection: (forehand === (motion.hand === 'right') ? 1 : -1) as 1 | -1,
    };
    if (this.hasSwingCandidate()) {
      this.deferredAssist ??= { flightTape: this.tape, ...assist };
      return;
    }
    this.commitAssist(assist);
  }

  private commitAssist(assist: Omit<DeferredAssist, 'flightTape'>): void {
    this.armMotion = undefined;
    // Only assisted serves learn handedness: rally assists historically have no hand attribution.
    const swing = this.phase.kind === 'player-serve' ? { ...assist.swing, hand: assist.hand } : assist.swing;
    this.resolveSwing(swing, undefined, 'arm-motion-assist');
    this.swingDirection = assist.swingDirection;
    this.swingAnimT = SWING_ANIM_START;
    this.swingLift = 0;
  }

  // ---------------------------------------------------------------- warm-up

  private tutorialToss(hand: Hand | undefined): void {
    const step = this.tutorial!.step;
    if (!hand) {
      this.tossArmed = true;
      this.tutorialHand = undefined;
      return;
    }
    if (step !== 'toss' && step !== 'serve') {
      this.tossArmed = false;
      this.tutorialHand = hand;
      return;
    }
    const raisedNow = hand !== this.tutorialHand;
    this.tutorialHand = hand;
    const lifted = this.tossArmed;
    this.tossArmed = false;
    if (!lifted) {
      if (raisedNow) this.setFeedback('ABAIXE A MÃO E LEVANTE DE NOVO!', 'neutral');
      return;
    }
    if (!this.tutorial!.toss(hand)) return;
    this.tutorialTossAtMs = this.lastSimulationTimeMs;
    this.tossedWith = hand;
    this.serveTossHand = hand;
    this.ball = createBall(
      { x: serveHoldX(this.playerX, hand), y: SERVE_HOLD_HEIGHT, z: BASELINE_Z + 0.25 },
      { x: serveTossVelocityX(hand), y: TOSS_VY, z: 0 },
      'player',
    );
    this.setFeedback(step === 'serve' ? 'BATA!' : '✔ LANÇAMENTO', 'good');
    this.audio?.bounce(0.5, panAt(this.ball.position.x));
    this.checkTutorialDone();
  }

  private tutorialSwing(event: Extract<SportActionEvent, { type: 'swing' }>): void {
    const step = this.tutorial!.step;
    if (!this.tutorial!.swing(event)) {
      if (step === 'other-side') this.setFeedback('OUTRO LADO!', 'bad');
      else if (step === 'serve')
        this.setFeedback(this.tutorial!.tossed ? 'BATA COM A RAQUETE' : 'LANCE A BOLA PRIMEIRO!', 'bad');
      return;
    }
    const name = event.side === 'forehand' ? 'FOREHAND' : 'BACKHAND';
    this.setFeedback(step === 'serve' ? '✔ SAQUE' : `✔ ${name}`, 'good');
    this.audio?.racket(0.6, panAt(this.playerX));
    // Send a ball off the racket, so the stroke is felt here too.
    const from = { x: this.playerX + SERVE_CONTACT_X_OFFSET, y: 1.2, z: PLAYER_HOME_Z - 0.6 };
    this.ball = createBall(from, solveOverNet(from, { x: event.side === 'forehand' ? -2 : 2, z: -7 }, 1), 'player');
    this.tossedWith = undefined;
    this.effects.impact(from, 0.6);
    this.checkTutorialDone();
  }

  private checkTutorialDone(): void {
    const tutorial = this.tutorial!;
    if (!tutorial.done) return;
    this.learnRacketHand(tutorial.racketHand);
    this.options.onStrokeTravel?.(tutorial.strokeTravel);
    this.tutorial = undefined;
    this.ball = null;
    this.tossedWith = undefined;
    this.audio?.milestone();
    this.setFeedback('PRONTO! VAMOS JOGAR', 'good');
    const wallNow = nowMs();
    const now = Math.max(this.lastSimulationTimeMs, this.simulationTimestampAt(wallNow, wallNow));
    this.phase = { kind: 'point-over', resumeAtMs: now + 1800 };
  }

  private stepTutorial(dt: number, wallNow: number): void {
    this.skipGesture.step(dt, wallNow);
    if (this.skipRequested || this.skipGesture.progress01 >= 1) this.tutorial!.skip();
    this.skipRequested = false;
    this.tutorial!.tick(dt, this.seen);
    if (this.ball) {
      this.ball = advanceBall(this.ball, dt);
      if (this.ball.bounces > 1 || this.ball.position.z < -12) {
        this.ball = null;
        this.tutorial!.missToss();
        this.tossedWith = undefined;
      }
    }
    this.checkTutorialDone();
  }

  // ---------------------------------------------------------------- swing resolution

  private resolveSwing(
    swing: SwingContactInput & { hand?: Hand; peakTimestampMs: number },
    eventId?: number,
    source: SwingAdjudicationRecord['source'] = 'pose-event',
  ): void {
    const sourcePeakTimestampMs = swing.peakTimestampMs;
    const wallNow = nowMs();
    this.notePauseBoundary(wallNow);
    if (isBeforeOrAtPauseBoundary(swing.peakTimestampMs, this.pauseBoundaryWallTimeMs)) {
      this.recordSwingAdjudication(
        swing,
        eventId,
        sourcePeakTimestampMs,
        this.phase.kind,
        'ignored',
        'pause-boundary',
        undefined,
        source,
      );
      return;
    }
    const now = Math.max(this.lastSimulationTimeMs, this.simulationTimestampAt(wallNow, wallNow));
    const simulationSwing = {
      ...swing,
      peakTimestampMs: Math.min(now, this.simulationTimestampAt(swing.peakTimestampMs, wallNow)),
    };

    if (this.phase.kind === 'player-serve') {
      this.resolveServe(simulationSwing, now, wallNow, eventId, sourcePeakTimestampMs, source);
      return;
    }
    if (this.phase.kind !== 'rally' || !this.ball) {
      this.recordSwingAdjudication(
        simulationSwing,
        eventId,
        sourcePeakTimestampMs,
        this.phase.kind,
        'ignored',
        'rally-not-active',
        undefined,
        source,
      );
      return;
    }

    if (simulationSwing.peakTimestampMs <= this.lastPlayerHitMs) {
      this.recordSwingAdjudication(
        simulationSwing,
        eventId,
        sourcePeakTimestampMs,
        'rally',
        'ignored',
        'older-than-last-hit',
        undefined,
        source,
      );
      return;
    }
    const ballAtPeak = this.rewind(simulationSwing.peakTimestampMs);
    if (!ballAtPeak || (this.servingFlight && ballAtPeak.bounces === 0)) {
      this.recordSwingAdjudication(
        simulationSwing,
        eventId,
        sourcePeakTimestampMs,
        'rally',
        'ignored',
        'ball-not-contactable',
        undefined,
        source,
      );
      return;
    }

    if (
      this.pendingPoint &&
      (simulationSwing.peakTimestampMs >= this.pendingPoint.deadAt || now >= this.pendingPoint.deadAt + 650)
    ) {
      this.recordSwingAdjudication(
        simulationSwing,
        eventId,
        sourcePeakTimestampMs,
        'rally',
        'ignored',
        'point-already-ended',
        undefined,
        source,
      );
      return;
    }
    const anchor = this.tapeAt(simulationSwing.peakTimestampMs);
    const outcome = adjudicateContact({
      ballAtPeak,
      playerX: anchor?.playerX ?? this.playerX,
      movementPenalty01: Math.min(1, (anchor?.playerSpeed ?? this.playerLateralSpeed) / PLAYER_MOVE_SPEED),
      swing: simulationSwing,
    });
    if (outcome.kind === 'contact' && swing.hand) this.learnRacketHand(swing.hand);
    if (outcome.kind === 'contact') {
      const arc = outcome.height === 'high' ? ' ALTO ↑' : outcome.height === 'low' ? ' RASANTE ↓' : '';
      this.setFeedback(`${swing.side === 'forehand' ? 'FOREHAND' : 'BACKHAND'}${arc}`, 'good');
    }
    this.applyPlayerOutcome(
      outcome,
      ballAtPeak,
      simulationSwing.peakTimestampMs,
      now,
      false,
      wallNow,
      simulationSwing.peakTimestampMs,
      {
        eventId,
        sourcePeakTimestampMs,
        swing: simulationSwing,
        phase: 'rally',
        source,
      },
    );
  }

  /**
   * Serving cannot be missed, as in the console game: any stroke during the toss strikes the ball
   * from the top and lands in the right box. Timing against the apex only changes pace and angle.
   */
  private resolveServe(
    swing: SwingContactInput & { hand?: Hand; peakTimestampMs: number },
    now: number,
    wallNow: number,
    eventId: number | undefined,
    sourcePeakTimestampMs: number,
    source: SwingAdjudicationRecord['source'],
  ): void {
    if (this.phase.kind !== 'player-serve') {
      this.recordSwingAdjudication(
        swing,
        eventId,
        sourcePeakTimestampMs,
        this.phase.kind,
        'ignored',
        'serve-not-active',
        undefined,
        source,
      );
      return;
    }
    if (this.holdingServe(now)) {
      this.recordSwingAdjudication(
        swing,
        eventId,
        sourcePeakTimestampMs,
        'player-serve',
        'ignored',
        'toss-not-released',
        undefined,
        source,
      );
      this.setFeedback('LANCE A BOLA COM UMA MÃO', 'neutral');
      return;
    }
    if (this.serveRetake && swing.peakTimestampMs >= this.serveRetake.startedAtMs) {
      this.recordSwingAdjudication(
        swing,
        eventId,
        sourcePeakTimestampMs,
        'player-serve',
        'ignored',
        'serve-toss-recovering',
        undefined,
        source,
      );
      this.setFeedback('TOSS PERDIDO — TENTE DE NOVO', 'neutral');
      return;
    }
    if (swing.hand && swing.hand === this.tossedWith) {
      this.recordSwingAdjudication(
        swing,
        eventId,
        sourcePeakTimestampMs,
        'player-serve',
        'ignored',
        'toss-hand-used',
        undefined,
        source,
      );
      this.setFeedback('BATA COM A OUTRA MÃO', 'neutral');
      return;
    }
    const hitMs = Math.min(now, Math.max(this.tossAtMs, swing.peakTimestampMs));
    const tossBall = this.ballAtTapedTime(hitMs);
    if (this.isRestingServeToss(tossBall)) {
      this.recordSwingAdjudication(
        swing,
        eventId,
        sourcePeakTimestampMs,
        'player-serve',
        'ignored',
        'serve-toss-landed',
        undefined,
        source,
      );
      this.setFeedback('TOSS PERDIDO — TENTE DE NOVO', 'neutral');
      return;
    }
    const hitX = this.avatarAt(hitMs)?.playerX ?? this.playerX;
    const contact =
      tossBall ??
      createBall(
        {
          x: hitX + serveContactXOffset(this.tossedWith ?? this.serveTossHand),
          y: SERVE_CONTACT_HEIGHT,
          z: BASELINE_Z + 0.35,
        },
        { x: 0, y: -1, z: 0 },
        'player',
      );
    const outcome = adjudicateContact({
      ballAtPeak: contact,
      playerX: contact.position.x,
      movementPenalty01: 0,
      swing,
      timingErrorOverrideMs: Math.max(
        -SERVE_TIMING_SPREAD_MS,
        Math.min(SERVE_TIMING_SPREAD_MS, swing.peakTimestampMs - this.phase.idealHitMs),
      ),
      geometry: { playerZ: BASELINE_Z + 1 },
    });
    if (outcome.kind === 'contact' && swing.hand) this.learnRacketHand(swing.hand);
    this.applyPlayerOutcome(outcome, contact, hitMs, now, true, wallNow, swing.peakTimestampMs, {
      eventId,
      sourcePeakTimestampMs,
      swing,
      phase: 'player-serve',
      source,
    });
  }

  private applyPlayerOutcome(
    outcome: ContactOutcome,
    ballAtPeak: BallState,
    peakMs: number,
    now: number,
    isServe = false,
    wallNow = nowMs(),
    struckAtMs = peakMs,
    swingContext?: SwingEventContext,
  ): void {
    if (swingContext && outcome.kind !== 'contact') {
      const result = outcome.kind === 'whiff' ? 'whiff' : 'ignored';
      const reason =
        outcome.kind === 'whiff' ? outcome.reason : outcome.kind === 'ignore' ? 'adjudicator-ignore' : undefined;
      this.recordSwingAdjudication(
        swingContext.swing,
        swingContext.eventId,
        swingContext.sourcePeakTimestampMs,
        swingContext.phase,
        result,
        reason,
        outcome,
        swingContext.source,
      );
    }
    if (outcome.kind === 'ignore') return;
    if (outcome.kind === 'whiff') {
      const labels: Record<typeof outcome.reason, string> = {
        early: 'CEDO DEMAIS',
        late: 'TARDE DEMAIS',
        'out-of-reach': 'FORA DE ALCANCE',
        'dead-ball': 'BOLA MORTA',
      };
      this.setFeedback(labels[outcome.reason], 'bad');
      this.audio?.failure();
      return;
    }

    // Rewind + fast-forward: the new flight starts at the physical peak instant,
    // then advances to now — detection latency never enters the physics.
    const lagSec = Math.max(0, (now - peakMs) / 1000);
    const measuredServeIdealMs = isServe && this.phase.kind === 'player-serve' ? this.phase.idealHitMs : undefined;
    // This flight is re-simulated from the swing's physical instant. The opponent's
    // movement must be restored with the ball, rather than starting from its present position.
    const avatarAtPeak = this.avatarAt(peakMs);
    if (avatarAtPeak) {
      this.playerX = avatarAtPeak.playerX;
      this.opponentX = avatarAtPeak.opponentX;
      this.opponentVelocity = avatarAtPeak.opponentVelocity;
      this.randomState = avatarAtPeak.rngState;
      const snapshot = avatarAtPeak.snapshot;
      if (snapshot) {
        this.phase = snapshot.phase;
        this.score = snapshot.score;
        this.faults = snapshot.faults;
        this.servingFlight = snapshot.servingFlight;
        this.opponentAi = snapshot.opponentAi;
        this.opponentReturns = snapshot.opponentReturns;
        this.opponentBeaten = snapshot.opponentBeaten;
        this.opponentHitPlan = snapshot.opponentHitPlan;
        this.pendingPoint = snapshot.pendingPoint;
        this.readySide = snapshot.readySide;
        this.playerLateralSpeed = snapshot.playerLateralSpeed;
        this.opponentServed = snapshot.opponentServed;
      }
    }
    // The serve target may have been refined from a toss-hand apex after this tape snapshot.
    if (measuredServeIdealMs !== undefined && this.phase.kind === 'player-serve') {
      this.phase = { ...this.phase, idealHitMs: measuredServeIdealMs };
    }
    const alignedServe =
      isServe && this.phase.kind === 'player-serve' && Math.abs(struckAtMs - this.phase.idealHitMs) <= FAST_SERVE_MS;
    this.fastServe = alignedServe && outcome.powerBand === 'strong' && outcome.quality01 >= 0.6;
    const serveTarget = isServe
      ? {
          x: -serviceSide(this.score.points) * (1.6 + outcome.timingErrorMs / 110),
          z: -4 - outcome.timingErrorMs / 150,
        }
      : undefined;
    let outgoing = outcome.outgoing;
    if (serveTarget) {
      const strongServeSeconds = serveFlightSeconds('strong', outcome.quality01);
      const fastestLegalServe = solveOverNet(
        ballAtPeak.position,
        serveTarget,
        strongServeSeconds,
        NET_HEIGHT + SERVE_NET_CLEARANCE_MARGIN,
        outcome.spin,
      );
      // A low toss can make solveOverNet stretch every band to the same duration. Anchor on
      // the fastest legal (strong) serve, then preserve each band's original time difference.
      const fastestLegalSeconds = (serveTarget.z - ballAtPeak.position.z) / fastestLegalServe.z;
      const bandDelaySeconds = Math.max(
        0,
        serveFlightSeconds(outcome.powerBand, outcome.quality01) - strongServeSeconds,
      );
      outgoing =
        bandDelaySeconds === 0
          ? fastestLegalServe
          : solveOutgoing(
              ballAtPeak.position,
              serveTarget,
              fastestLegalSeconds + bandDelaySeconds,
              DEFAULT_BALLISTICS,
              outcome.spin,
            );
    }
    if (swingContext) {
      this.recordSwingAdjudication(
        swingContext.swing,
        swingContext.eventId,
        swingContext.sourcePeakTimestampMs,
        swingContext.phase,
        'contact',
        undefined,
        outcome,
        swingContext.source,
        serveTarget,
      );
    }
    this.pendingPoint = undefined;
    this.serveRetake = undefined;
    this.lastPlayerHitMs = peakMs;
    this.servingFlight = isServe;
    this.ball = createBall(ballAtPeak.position, outgoing, 'player', outcome.spin);
    this.phase = { kind: 'rally' };
    this.opponentHitPlan = null;
    this.replaceFlightTape([{ tMs: peakMs, ball: this.ball }]);
    this.lastSimulationTimeMs = Math.max(this.lastSimulationTimeMs, now);
    this.lastWallTimeMs = wallNow;
    this.wallToSimulationOffsetMs = now - wallNow;
    this.playOnce('player-racket', peakMs, () =>
      this.audio?.racket(0.4 + 0.6 * outcome.quality01, panAt(ballAtPeak.position.x)),
    );
    this.hotShot = outcome.smash || outcome.quality01 > 0.85;
    // A smash or a fast serve hits as hard as it gets, however clean the timing was.
    this.effects.impact(
      ballAtPeak.position,
      outcome.smash || (isServe && outcome.powerBand === 'strong') ? 1 : outcome.quality01,
    );
    for (let elapsed = 0; elapsed < lagSec && this.phase.kind === 'rally'; ) {
      const dt = Math.min(1 / 60, lagSec - elapsed);
      elapsed += dt;
      const replayNow = peakMs + elapsed * 1000;
      this.stepAvatars(dt, replayNow);
      this.stepBall(dt, replayNow);
    }
    if (this.phase.kind !== 'rally') return;

    const spinLabel = outcome.spin > 0.4 ? ' · TOPSPIN' : outcome.spin < -0.4 ? ' · SLICE' : '';
    const dirLabel = outcome.direction === 'cross' ? 'CRUZADA' : outcome.direction === 'line' ? 'PARALELA' : 'CENTRO';
    if (outcome.smash) this.setFeedback('SMASH!', 'good');
    else if (outcome.quality01 > 0.85) this.setFeedback('NO PONTO!', 'good');
    if (isServe && outcome.powerBand === 'strong') this.setFeedback('SAQUE FORTE!', 'good');
    const heightLabel = outcome.height === 'high' ? ' · ALTA' : outcome.height === 'low' ? ' · RASANTE' : '';
    this.status = isServe ? 'Saque diagonal' : `${dirLabel}${heightLabel}${spinLabel}`;
  }

  private recordSwingAdjudication(
    swing: SwingContactInput & { hand?: Hand; peakTimestampMs: number },
    eventId: number | undefined,
    sourcePeakTimestampMs: number,
    phase: string,
    result: SwingAdjudicationRecord['result'],
    reason?: string,
    outcome?: ContactOutcome,
    source: SwingAdjudicationRecord['source'] = 'pose-event',
    serveTarget?: { readonly x: number; readonly z: number },
  ): void {
    const contactDetails =
      outcome?.kind === 'contact'
        ? {
            timingErrorMs: outcome.timingErrorMs,
            ...(serveTarget
              ? { direction: 'serve' as const, serveTarget }
              : { aimX: outcome.aimX, direction: outcome.direction }),
            quality01: outcome.quality01,
            powerBand: outcome.powerBand,
            spin: outcome.spin,
          }
        : {};
    this.recentSwingAdjudications.push({
      id: this.nextSwingAdjudicationId++,
      ...(eventId === undefined ? {} : { eventId }),
      source,
      peakTimestampMs: sourcePeakTimestampMs,
      phase,
      ...(swing.hand ? { hand: swing.hand } : {}),
      side: swing.side,
      power01: swing.power01,
      result,
      ...(reason ? { reason } : {}),
      ...contactDetails,
    });
    if (source === 'arm-motion-assist') {
      this.swingAdjudicationCounts.armAssists += 1;
      if (result === 'contact') this.swingAdjudicationCounts.armAssistContacts += 1;
      else if (result === 'whiff') this.swingAdjudicationCounts.armAssistWhiffs += 1;
      else if (result === 'ignored') this.swingAdjudicationCounts.armAssistIgnored += 1;
    } else if (source === 'tutorial' && eventId !== undefined) {
      this.swingAdjudicationCounts.tutorials += 1;
    } else if (eventId !== undefined) {
      this.swingAdjudicationCounts.received += 1;
      if (result === 'contact') this.swingAdjudicationCounts.contacts += 1;
      else if (result === 'whiff') this.swingAdjudicationCounts.whiffs += 1;
      else this.swingAdjudicationCounts.ignored += 1;
    }
    if (this.recentSwingAdjudications.length > 100) this.recentSwingAdjudications.shift();
  }

  private replaceFlightTape(entries: TapeEntry[], keepBeforeMs?: number): void {
    const retained =
      keepBeforeMs === undefined
        ? []
        : this.tape.filter((entry) => entry.tMs < keepBeforeMs && entry.tMs >= keepBeforeMs - TAPE_WINDOW_MS);
    this.tape = [
      ...retained,
      ...entries.map((entry) => ({
        playerX: this.playerX,
        playerSpeed: this.playerLateralSpeed,
        opponentX: this.opponentX,
        opponentVelocity: this.opponentVelocity,
        rngState: this.randomState,
        snapshot: this.captureRallySnapshot(),
        ...entry,
      })),
    ];
    this.deferredAssist = undefined;
  }

  /** Ball state at the given timestamp, reconstructed from the tape of the current flight. */
  private rewind(tMs: number): BallState | null {
    const anchor = this.tapeAt(tMs);
    return anchor ? advanceBall(anchor.ball, (tMs - anchor.tMs) / 1000) : null;
  }

  private tapeAt(tMs: number): TapeEntry | undefined {
    for (let i = this.tape.length - 1; i >= 0; i -= 1) {
      const entry = this.tape[i]!;
      if (entry.tMs <= tMs) return entry;
    }
    return undefined;
  }

  /** Interpolates the time-warped toss tape; regular rewind uses physical seconds instead. */
  private ballAtTapedTime(tMs: number): BallState | null {
    const before = this.tapeAt(tMs);
    if (!before) return null;
    const beforeIndex = this.tape.indexOf(before);
    const after = this.tape[beforeIndex + 1];
    if (!after || after.tMs <= before.tMs) return before.ball;
    const fraction = Math.max(0, Math.min(1, (tMs - before.tMs) / (after.tMs - before.tMs)));
    const mix = (a: number, b: number) => a + (b - a) * fraction;
    return {
      position: {
        x: mix(before.ball.position.x, after.ball.position.x),
        y: mix(before.ball.position.y, after.ball.position.y),
        z: mix(before.ball.position.z, after.ball.position.z),
      },
      velocity: {
        x: mix(before.ball.velocity.x, after.ball.velocity.x),
        y: mix(before.ball.velocity.y, after.ball.velocity.y),
        z: mix(before.ball.velocity.z, after.ball.velocity.z),
      },
      bounces: fraction < 1 ? before.ball.bounces : after.ball.bounces,
      lastHitter: before.ball.lastHitter,
      spin01: mix(before.ball.spin01, after.ball.spin01),
    };
  }

  private captureRallySnapshot(): RallySnapshot {
    return {
      phase: this.phase,
      score: this.score,
      faults: this.faults,
      servingFlight: this.servingFlight,
      opponentAi: this.opponentAi,
      opponentReturns: this.opponentReturns,
      opponentBeaten: this.opponentBeaten,
      opponentHitPlan: this.opponentHitPlan,
      pendingPoint: this.pendingPoint,
      readySide: this.readySide,
      playerLateralSpeed: this.playerLateralSpeed,
      opponentServed: this.opponentServed,
    };
  }

  /** Restore positions from the flight tape; interpolate rather than borrowing a later tick. */
  private avatarAt(
    tMs: number,
  ):
    | { playerX: number; opponentX: number; opponentVelocity: number; rngState: number; snapshot?: RallySnapshot }
    | undefined {
    let index = this.tape.length - 1;
    while (index >= 0 && this.tape[index]!.tMs > tMs) index -= 1;
    if (index < 0) return undefined;
    const before = this.tape[index]!;
    const after = this.tape[index + 1];
    const fraction = after && after.tMs > before.tMs ? Math.min(1, (tMs - before.tMs) / (after.tMs - before.tMs)) : 0;
    const mix = (a: number, b: number) => a + (b - a) * fraction;
    return {
      playerX: mix(before.playerX ?? this.playerX, after?.playerX ?? before.playerX ?? this.playerX),
      opponentX: mix(before.opponentX ?? this.opponentX, after?.opponentX ?? before.opponentX ?? this.opponentX),
      opponentVelocity: mix(before.opponentVelocity ?? 0, after?.opponentVelocity ?? before.opponentVelocity ?? 0),
      rngState: before.rngState ?? this.randomState,
      snapshot: before.snapshot,
    };
  }

  private playOnce(kind: string, atMs: number, play: () => void): void {
    const id = `${kind}:${Math.round(atMs * 10)}`;
    if (this.playedEvents.has(id)) return;
    this.playedEvents.add(id);
    play();
  }

  private random(): number {
    // A compact stateful generator; its state is captured by flight snapshots.
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
    return this.randomState / 0x100000000;
  }

  private simulationTimestampAt(wallTimestampMs: number, observedWallTimestampMs: number): number {
    this.notePauseBoundary(observedWallTimestampMs);
    return mapWallTimestampToSimulationMs(
      wallTimestampMs,
      observedWallTimestampMs,
      this.wallToSimulationOffsetMs,
      this.lastSimulationTimeMs,
      this.lastWallTimeMs,
      MAX_FRAME_DELTA_SECONDS * 1000,
    );
  }

  // ---------------------------------------------------------------- update

  private update(fixedDt: number, now: number, wallNow: number): void {
    this.notePauseBoundary(wallNow);
    // An input can land between fixed steps and advance the ball beyond this queued step.
    // Skipping that stale step keeps the tape and physics clock ordered.
    if (now < this.lastSimulationTimeMs) return;
    this.wallToSimulationOffsetMs = now - wallNow;
    this.lastWallTimeMs = wallNow;
    const dt = elapsedSimulationSeconds(this.lastSimulationTimeMs, now, fixedDt);
    this.lastSimulationTimeMs = now;
    this.stepPhase(dt, now, wallNow);
    this.stepAvatars(dt, now);
    this.helpWithMotion(now);
    this.stepBall(dt, now);
    this.stepAnimations(dt);
    // Change-driven: the publisher drops an unchanged state, so an idle rally stays silent.
    this.publishHud();
  }

  private notePauseBoundary(wallNow: number): void {
    if (Number.isFinite(this.lastWallTimeMs) && wallNow - this.lastWallTimeMs > MAX_FRAME_DELTA_SECONDS * 1000) {
      this.pauseBoundaryWallTimeMs = Math.max(this.pauseBoundaryWallTimeMs, this.lastWallTimeMs);
    }
  }

  private stepPhase(dt: number, now: number, wallNow = nowMs()): void {
    switch (this.phase.kind) {
      case 'tutorial':
        this.stepTutorial(dt, wallNow);
        break;
      case 'point-over':
        if (now >= this.phase.resumeAtMs) this.startPoint(now);
        break;
      case 'match-over':
        this.restart.step(dt, wallNow);
        break;
      case 'player-serve': {
        // Let a queued swing land before collecting the missed toss.
        if (now >= this.tossAtMs + SERVE_WINDOW_MS && !this.serveRetake && !this.hasSwingCandidate()) {
          const position = this.ball?.position;
          if (!position) break;
          this.serveRetake = {
            startedAtMs: now,
            from: { ...position },
            tossHand: this.tossedWith ?? this.serveTossHand,
          };
          this.setFeedback('TOSS PERDIDO — TENTE DE NOVO', 'neutral');
          this.status = 'Seu saque: lance com uma mão e bata com a outra';
        }
        break;
      }
      case 'opponent-serve':
        if (now < this.phase.hitAtMs && this.ball) {
          // The ball rises out of the opponent's hand, so the serve can be seen coming.
          const rise = 1 - Math.max(0, this.phase.hitAtMs - now) / OPPONENT_TOSS_MS;
          const y =
            SERVE_HOLD_HEIGHT +
            (SERVE_CONTACT_HEIGHT - SERVE_HOLD_HEIGHT) * Math.sin((Math.max(0, rise) * Math.PI) / 2);
          this.ball = createBall({ ...this.ball.position, y }, { x: 0, y: 0, z: 0 }, 'opponent');
        }
        if (now >= this.phase.hitAtMs && this.ball) {
          // The serve is not a return: always in, modest pace, slight lateral variety.
          const from = { x: this.serveX, y: SERVE_CONTACT_HEIGHT, z: -BASELINE_Z - 0.35 };
          // Diagonal: into the box across from where the server stands.
          const targetX = -Math.sign(this.serveX) * (1.2 + this.random() * 1.3);
          const velocity = solveOutgoing(from, { x: targetX, z: 3.5 + this.random() }, 1.25);
          this.ball = createBall(from, velocity, 'opponent');
          this.opponentSwingT = 0;
          this.opponentServed = true;
          this.servingFlight = true;
          this.phase = { kind: 'rally' };
          this.replaceFlightTape([{ tMs: now, ball: this.ball }]);
          this.audio?.racket(0.5, panAt(from.x));
          this.status = 'Saque do adversário — prepare-se';
        }
        break;
      case 'rally':
        break;
    }
  }

  private startPoint(now: number): void {
    this.servingFlight = false;
    this.fastServe = false;
    this.playedEvents.clear();
    this.lastPlayerHitMs = Number.NEGATIVE_INFINITY;
    this.playerX = this.score.server === 'player' ? this.serveX : 0;
    // Drawn there at once, so the player never starts apart from the ball in the hand.
    this.visualPlayerX = this.playerX;
    this.opponentX = this.score.server === 'opponent' ? this.serveX : 0;
    this.opponentVelocity = 0;
    this.opponentReturns = 0;
    this.opponentHitPlan = null;
    this.opponentBeaten = false;
    if (this.score.server === 'player') {
      this.tossBall(now);
      this.status = 'Seu saque: lance com uma mão e bata com a outra';
    } else {
      this.ball = createBall(
        { x: this.serveX, y: SERVE_HOLD_HEIGHT, z: -BASELINE_Z - 0.35 },
        { x: 0, y: 0, z: 0 },
        'opponent',
      );
      this.phase = { kind: 'opponent-serve', hitAtMs: now + OPPONENT_TOSS_MS };
      this.replaceFlightTape([{ tMs: now, ball: this.ball }]);
      this.status = 'Saque do adversário…';
    }
  }

  private tossBall(now: number, tossHand = oppositeHand(this.racketHand)): void {
    this.serveRetake = undefined;
    this.tossedWith = undefined;
    this.serveTossHand = tossHand;
    this.hotShot = false;
    const from = { x: serveHoldX(this.playerX, tossHand), y: SERVE_HOLD_HEIGHT, z: BASELINE_Z + 0.25 };
    // Held until a hand is lifted (setTossHand); thrown anyway after a while, so nobody gets stuck.
    this.ball = createBall({ ...from, y: SERVE_HOLD_HEIGHT }, { x: 0, y: 0, z: 0 }, 'player');
    this.tossAtMs = now + SERVE_HOLD_MS;
    this.phase = { kind: 'player-serve', idealHitMs: this.tossAtMs + SERVE_IDEAL_MS };
    this.replaceFlightTape([{ tMs: now, ball: this.ball }]);
    this.tossArmed = false;
  }

  private stepBall(dt: number, now: number): void {
    // Ball physics runs in rally and during the serve toss; everything else is paused.
    if ((this.phase.kind !== 'rally' && this.phase.kind !== 'player-serve') || !this.ball) return;

    if (this.pendingPoint) {
      const { winner, label, deadAt } = this.pendingPoint;
      if (now >= deadAt + 650) this.endPoint(winner, label, now);
      return;
    }
    if (this.phase.kind === 'player-serve' && this.serveRetake) {
      this.stepServeRetake(now);
      return;
    }
    if (this.phase.kind === 'player-serve') {
      if (now < this.tossAtMs) return;
      if (this.isRestingServeToss(this.ball)) return;
      // A held ball has no sideways speed either; a tossed one may have none upward at its very top.
      if (this.ball.velocity.x === 0) {
        this.ball = createBall(
          this.ball.position,
          { x: serveTossVelocityX(this.serveTossHand), y: TOSS_VY, z: 0 },
          'player',
        );
      }
    }
    const before = this.ball;
    let after = advanceBall(before, this.phase.kind === 'player-serve' ? this.tossStepSeconds(before, dt, now) : dt);
    const missedServeToss = this.phase.kind === 'player-serve' && after.bounces > before.bounces;
    if (missedServeToss) {
      after = createBall(
        { x: after.position.x, y: SERVE_REST_HEIGHT, z: after.position.z },
        { x: 0, y: 0, z: 0 },
        'player',
      );
    }
    this.ball = after;
    this.tape.push({
      tMs: now,
      ball: after,
      playerX: this.playerX,
      playerSpeed: this.playerLateralSpeed,
      opponentX: this.opponentX,
      opponentVelocity: this.opponentVelocity,
      rngState: this.randomState,
      snapshot: this.captureRallySnapshot(),
    });
    while (this.tape.length > 0 && this.tape[0]!.tMs < now - TAPE_WINDOW_MS) this.tape.shift();

    if (this.phase.kind !== 'rally') return;

    const receiver: PlayerSide = before.lastHitter === 'player' ? 'opponent' : 'player';
    if (crossesNetBelowCord(before, after, dt, NET_HEIGHT)) {
      if (this.servingFlight && before.bounces === 0) this.serveFault(receiver, now);
      else {
        const crossing = timeAtPlane(before, 0, undefined, dt);
        const deadAt = now - dt * 1000 + Math.min(dt, crossing?.timeSeconds ?? dt) * 1000;
        this.netShakeS = NET_SHAKE_S;
        this.playOnce('net', deadAt, () => {
          this.audio?.netHit(panAt(after.position.x));
          if (this.opponentReturns >= 2) this.audio?.crowdReact(0.35);
        });
        this.finishFlight(receiver, 'NA REDE!', now, deadAt);
      }
      return;
    }
    if (after.bounces > before.bounces) {
      const impact = groundImpact(before);
      if (before.bounces === 0) {
        if (
          !legalLanding(
            impact.x,
            impact.z,
            before.lastHitter,
            this.servingFlight ? serviceSide(this.score.points) : undefined,
          )
        ) {
          if (this.servingFlight && before.bounces === 0) this.serveFault(receiver, now);
          else {
            this.markBounce(impact, OUT_RING_COLOR);
            this.finishFlight(receiver, 'FORA!', now, now - dt * 1000 + impact.seconds * 1000);
          }
          return;
        }
        this.markBounce(impact, BOUNCE_RING_COLOR);
        const bounceAtMs = now - dt * 1000 + impact.seconds * 1000;
        this.playOnce('bounce', bounceAtMs, () => this.audio?.bounce(0.35, panAt(impact.x)));
      }
      if (after.bounces >= 2) {
        const impactAtMs = now - dt * 1000 + impact.seconds * 1000;
        // A scheduled contact earlier in this same step beats the second bounce.
        // Resolve at the crossing first; otherwise we would score a ball already hit.
        if (this.opponentHitPlan && this.opponentHitPlan.hitAtMs < impactAtMs) {
          this.stepOpponentPlan(now);
          if (this.ball !== after) return;
        }
        this.finishFlight(after.lastHitter, 'SEGUNDO QUIQUE', now, impactAtMs);
        return;
      }
    }
    if (
      Math.abs(after.position.z) > 15 ||
      Math.abs(after.position.x) > 8 ||
      (after.velocity.x === 0 && after.velocity.y === 0 && after.velocity.z === 0)
    ) {
      if (this.servingFlight && before.bounces === 0) this.serveFault(receiver, now);
      else if (after.bounces > 0) this.finishFlight(after.lastHitter, 'SEM DEVOLUÇÃO', now);
      else this.finishFlight(receiver, 'FORA!', now);
      return;
    }

    this.stepOpponentPlan(now);
  }

  private isRestingServeToss(ball: BallState | null): boolean {
    return Boolean(
      ball &&
        ball.position.y <= SERVE_REST_HEIGHT &&
        ball.velocity.x === 0 &&
        ball.velocity.y === 0 &&
        ball.velocity.z === 0,
    );
  }

  /** Collects a missed toss over a short, visible path instead of snapping it back to the hand. */
  private stepServeRetake(now: number): void {
    const retake = this.serveRetake;
    if (!retake || this.phase.kind !== 'player-serve') return;
    const progress = Math.max(0, Math.min(1, (now - retake.startedAtMs) / SERVE_RETAKE_MS));
    if (progress >= 1) {
      this.tossBall(now, retake.tossHand);
      return;
    }
    const eased = progress * progress * (3 - 2 * progress);
    const target = {
      x: serveHoldX(this.playerX, retake.tossHand),
      y: SERVE_HOLD_HEIGHT,
      z: BASELINE_Z + 0.25,
    };
    const position = {
      x: retake.from.x + (target.x - retake.from.x) * eased,
      y: retake.from.y + (target.y - retake.from.y) * eased,
      z: retake.from.z + (target.z - retake.from.z) * eased,
    };
    this.ball = createBall(position, { x: 0, y: 0, z: 0 }, 'player');
  }

  /**
   * The toss keeps its path, so the ball still meets the racket in the same place, but runs on the
   * player's clock: it tops out as far ahead of the ideal hit as the measured hand does.
   */
  private tossStepSeconds(ball: BallState, dt: number, now: number): number {
    if (this.phase.kind !== 'player-serve' || ball.velocity.y <= 0) return dt;
    const toApexOnPath = ball.velocity.y / DEFAULT_BALLISTICS.gravity;
    const toApexInTime = (this.phase.idealHitMs - SERVE_CONTACT_AFTER_TOSS_APEX_MS - now) / 1000 + dt;
    if (toApexInTime <= dt) return Math.min(dt * MAX_TOSS_RATE, Math.max(dt, toApexOnPath));
    return dt * Math.min(MAX_TOSS_RATE, toApexOnPath / toApexInTime);
  }

  private markBounce(impact: { x: number; z: number }, color: number): void {
    this.bounceRing.material.color.setHex(color);
    this.bounceRing.position.set(impact.x, 0.027, impact.z);
    this.bounceAge = 0;
  }

  private stepOpponentPlan(now: number): void {
    if (!this.ball) return;
    if (this.ball.lastHitter !== 'player' || this.ball.velocity.z >= 0) {
      this.opponentHitPlan = null;
      return;
    }
    if (this.opponentBeaten) return;
    if (!this.opponentHitPlan) {
      const crossing = timeAtPlane(this.ball, OPPONENT_CONTACT_PLANE_Z);
      if (!crossing) return;
      this.opponentHitPlan = {
        hitAtMs: now + crossing.timeSeconds * 1000,
        contactAfterSeconds: crossing.timeSeconds,
        fromBall: this.ball,
      };
    }

    if (now >= this.opponentHitPlan.hitAtMs) {
      const plan = this.opponentHitPlan;
      const contactBall = ballAtPlannedContact(plan);
      // Evaluate at the actual crossing inside this step, before the remaining movement.
      const fraction =
        this.opponentStepMs > 0
          ? Math.max(0, Math.min(1, (plan.hitAtMs - (now - this.opponentStepMs)) / this.opponentStepMs))
          : 1;
      const contactX = this.opponentStepStartX + (this.opponentX - this.opponentStepStartX) * fraction;
      const reachable = canContactBall(
        {
          x: contactX,
          z: OPPONENT_HOME_Z,
          lateralReach: OPPONENT_REACH_X,
          forwardReach: OPPONENT_REACH_Z,
          minimumHeight: OPPONENT_MIN_CONTACT_Y,
          maximumHeight: OPPONENT_MAX_CONTACT_Y,
        },
        contactBall.position,
      );
      const legalServe = !this.servingFlight || contactBall.bounces > 0;
      const observedForMs = plan.contactAfterSeconds * 1000;
      if (observedForMs >= OPPONENT_REACTION_MS)
        this.opponentAi = observePlayerPlacement(this.opponentAi, contactBall.position.x);
      this.opponentHitPlan = null;
      if (!reachable || !legalServe || observedForMs < OPPONENT_REACTION_MS) {
        this.opponentBeaten = true;
        return;
      }
      this.opponentReturns += 1;
      // The first three reachable contacts stay assisted; all shots use the observed court.
      const pressure = this.opponentReturns <= SURE_RETURNS ? 0 : this.pressureOnOpponent(contactBall);
      const observedPlayer = this.tapeAt(plan.hitAtMs - OPPONENT_REACTION_MS)?.playerX ?? 0;
      const target = chooseOpponentTarget(observedPlayer, contactX, pressure, this.opponentAi.skill, () =>
        this.random(),
      );
      this.ball = resolveScheduledOpponentReturn(plan, now, { x: target.x, z: target.z }, target.flightSeconds);
      this.servingFlight = false;
      const returnedAtContact = resolveScheduledOpponentReturn(
        plan,
        plan.hitAtMs,
        { x: target.x, z: target.z },
        target.flightSeconds,
      );
      this.replaceFlightTape(
        [
          { tMs: plan.hitAtMs, ball: returnedAtContact },
          { tMs: now, ball: this.ball },
        ],
        plan.hitAtMs,
      );
      this.opponentSwingT = 0;
      this.opponentServed = false;
      const contactPan = panAt(returnedAtContact.position.x);
      this.playOnce('opponent-racket', plan.hitAtMs, () => this.audio?.racket(0.4, contactPan));
      this.effects.impact(this.ball.position, 0.1);
    }
  }

  /** How much the player's last shot pressures the opponent — pace and width raise faults. */
  private pressureOnOpponent(ball = this.ball): number {
    if (!ball) return 0;
    const speed = Math.hypot(ball.velocity.x, ball.velocity.z);
    const width = Math.abs(ball.position.x) / COURT_HALF_WIDTH;
    return Math.min(1, Math.max(0, (speed - 10) / 12) * 0.7 + width * 0.3);
  }

  private serveFault(receiver: PlayerSide, now: number): void {
    this.faults += 1;
    if (this.faults >= 2) {
      this.endPoint(receiver, 'DUPLA FALTA', now);
      return;
    }
    this.startPoint(now);
    this.setFeedback('FALTA · SEGUNDO SAQUE', 'bad');
  }

  private finishFlight(winner: PlayerSide, label: string, now: number, deadAt = now): void {
    this.pendingPoint = { winner, label, deadAt };
    // Only advance the score after the player's late-input window closes.
    if (now >= deadAt + 650) this.endPoint(winner, label, now);
  }

  private endPoint(winner: PlayerSide, headline: string, now = nowMs()): void {
    this.pendingPoint = undefined;
    this.faults = 0;
    const result = awardPoint(this.score, winner);
    this.score = result.state;
    this.opponentHitPlan = null;
    this.opponentAi = adaptOpponentSkill(this.opponentAi, winner);

    const youWon = winner === 'player';
    this.setFeedback(headline, youWon ? 'good' : 'bad');
    if (result.matchWonBy) {
      this.phase = { kind: 'match-over' };
      this.status = result.matchWonBy === 'player' ? 'VOCÊ VENCEU A PARTIDA!' : 'Adversário venceu a partida';
      if (youWon) this.audio?.milestone();
      else this.audio?.failure();
    } else if (result.gameWonBy) {
      this.phase = { kind: 'point-over', resumeAtMs: now + POINT_PAUSE_S * 1500 };
      this.status = result.gameWonBy === 'player' ? 'GAME SEU!' : 'Game do adversário';
      if (youWon) this.audio?.milestone();
      else this.audio?.failure();
    } else {
      this.phase = { kind: 'point-over', resumeAtMs: now + POINT_PAUSE_S * 1000 };
      this.status = youWon ? 'Ponto seu!' : 'Ponto do adversário';
      if (youWon) this.audio?.success(1);
      else this.audio?.failure();
    }
    if (this.opponentReturns >= LONG_RALLY_RETURNS) this.audio?.crowdReact(0.55);
    this.ball = null;
    this.replaceFlightTape([]);
    if (youWon) {
      this.cheerS = 1.8;
      this.audio?.cheer(result.gameWonBy ? 1.6 : 1);
    }
  }

  private stepAvatars(dt: number, now = this.lastSimulationTimeMs): void {
    // Auto-movement like the Miis: glide toward the incoming ball's lateral position.
    let targetX = this.phase.kind === 'player-serve' ? this.serveX : 0;
    if (this.ball && this.ball.velocity.z > 0.5 && this.ball.position.z < PLAYER_HOME_Z + 2) {
      const arrival = advanceBall(this.ball, timeAtPlane(this.ball, 7.2)?.timeSeconds ?? 0).position.x;
      // Stand beside the ball, so the racket meets it rather than the body: forehand unless it is far left.
      if (this.readySide === 0) this.readySide = arrival >= this.playerX - 0.3 ? 1 : -1;
      targetX = Math.max(-2.8, Math.min(2.8, arrival - this.readySide * RACKET_REACH_X));
    } else this.readySide = 0;
    const before = this.playerX;
    const delta = targetX - this.playerX;
    const step = Math.sign(delta) * Math.min(Math.abs(delta), PLAYER_MOVE_SPEED * dt);
    this.playerX += step;
    this.playerLateralSpeed = Math.abs(this.playerX - before) / Math.max(dt, 1e-6);

    let oppTarget = this.phase.kind === 'opponent-serve' ? this.serveX : opponentRecoveryX(this.opponentAi);
    if (
      this.ball &&
      this.ball.velocity.z < -0.5 &&
      this.opponentHitPlan &&
      now >= this.opponentHitPlan.hitAtMs - this.opponentHitPlan.contactAfterSeconds * 1000 + OPPONENT_REACTION_MS
    ) {
      oppTarget = Math.max(
        -2.5,
        Math.min(
          2.5,
          this.opponentHitPlan ? ballAtPlannedContact(this.opponentHitPlan).position.x : this.ball.position.x,
        ),
      );
    }
    if (this.opponentBeaten) oppTarget = this.opponentX;
    this.opponentStepStartX = this.opponentX;
    this.opponentStepMs = dt * 1000;
    const motion = stepOpponentMotion(
      { x: this.opponentX, velocity: this.opponentVelocity },
      oppTarget,
      dt,
      2.5 + this.opponentAi.skill * 3.5,
      14,
      2.5,
    );
    const oppStep = motion.x - this.opponentX;
    this.opponentX = motion.x;
    this.opponentVelocity = motion.velocity;
    this.opponentMotion = oppStep / Math.max(dt, 1e-6);
    this.playerStride += Math.abs(step);
    this.opponentStride += Math.abs(oppStep);
  }

  private stepAnimations(dt: number): void {
    this.bounceAge += dt;
    this.swingAnimT = Math.min(1, this.swingAnimT + dt / 0.45);
    this.opponentSwingT = Math.min(1, this.opponentSwingT + dt / 0.45);
  }

  private render(wallNowMs = nowMs()): void {
    const dt = Math.min(0.05, Math.max(0, (wallNowMs - this.renderedAtMs) / 1000));
    this.renderedAtMs = wallNowMs;
    this.cheerS = Math.max(0, this.cheerS - dt);
    const cheering = this.cheerS > 0 && !this.effects.reducedMotion;
    for (const part of this.crowd) part.position.y = cheering ? Math.abs(Math.sin(wallNowMs / 90)) * 0.22 : 0;
    this.netShakeS = Math.max(0, this.netShakeS - dt);
    const quiver = this.effects.reducedMotion ? 0 : Math.sin(this.netShakeS * 70) * (this.netShakeS / NET_SHAKE_S);
    this.net.position.set(0, quiver * 0.02, quiver * 0.07);
    // A heavy contact holds the ball and the player for an instant; only the picture, never the physics.
    const frozen = this.effects.hitstopS > 0;
    if (this.ball) {
      this.ballMesh.visible = true;
      if (!frozen) this.poseBall(this.ball);
    } else {
      this.ballMesh.visible = false;
    }
    this.bounceRing.visible = this.bounceAge < 0.28;
    this.bounceRing.material.opacity = Math.max(0, 0.72 * (1 - this.bounceAge / 0.28));
    this.bounceRing.scale.setScalar(0.11 + this.bounceAge * 1.25);
    this.ballShadow.visible = this.ball !== null;
    if (this.ball) {
      const { x, y, z } = this.ball.position;
      this.ballShadow.position.set(x, 0.024, z);
      this.ballShadow.scale.setScalar(1 + y * 0.14);
      this.ballShadow.material.opacity = 0.45 / (1 + y * 0.35);
    }
    const playerServing = this.phase.kind === 'player-serve';
    const opponentServing = this.phase.kind === 'opponent-serve';
    const drawnBefore = this.visualPlayerX;
    this.visualPlayerX = expDamp(this.visualPlayerX, this.playerX, 28, dt);
    // The legs follow what is on screen, not the simulated glide.
    const drawnSpeed = dt > 0 ? (this.visualPlayerX - drawnBefore) / dt : 0;
    this.player.root.position.set(this.visualPlayerX, 0, playerServing ? BASELINE_Z + 0.45 : PLAYER_HOME_Z);
    this.opponent.root.visible = this.phase.kind !== 'tutorial';
    this.opponent.root.position.set(this.opponentX, 0, opponentServing ? -BASELINE_Z - 0.45 : OPPONENT_HOME_Z);
    const serving =
      this.phase.kind === 'player-serve' ? (this.holdingServe(this.lastSimulationTimeMs) ? 'hold' : 'toss') : undefined;
    const struck = this.serveStroke && this.swingAnimT < 1;
    const avatarRacketHand =
      this.tutorial?.step === 'serve'
        ? this.tutorial.serveRacketHand
        : this.tutorial
          ? this.tutorial.racketHand
          : playerServing || struck
            ? oppositeHand(this.tossedWith ?? this.serveTossHand)
            : this.racketHand;
    if (!frozen)
      this.player.animate(
        this.playerStride,
        drawnSpeed,
        this.swingAnimT,
        this.swingDirection,
        this.readySide,
        struck ? 'strike' : serving,
        this.swingLift,
        dt,
        this.swingPower,
        avatarRacketHand,
      );
    const opponentToss =
      this.phase.kind === 'opponent-serve'
        ? 'toss'
        : this.opponentServed && this.opponentSwingT < 1
          ? 'strike'
          : undefined;
    this.opponent.animate(this.opponentStride, -this.opponentMotion, this.opponentSwingT, 1, 0, opponentToss, 0, dt);
    const portrait = Math.max(0, 1.35 - this.camera.aspect);
    // Low and just behind the player, drifting with them, as in the console game; it steps in closer
    // for the player's own serve, so the ball in the hand and the toss can be read.
    const follow = this.playerX * 0.45;
    const practisingServe = this.tutorial?.step === 'serve' && this.tutorial.tossed && this.ball !== null;
    const closeUp = practisingServe || this.phase.kind === 'player-serve' || (this.serveStroke && this.swingAnimT < 1);
    this.serveView += ((closeUp ? 1 : 0) - this.serveView) * Math.min(1, dt * 4);
    const blend = (rally: number, close: number) => rally + (close - rally) * this.serveView;
    this.camX = expDamp(this.camX, blend(follow, this.playerX * 0.85), 7, dt);
    this.lookX = expDamp(this.lookX, blend(follow * 0.5, this.playerX * 0.6), 9, dt);
    this.camera.position.set(this.camX, blend(5.2, 4.1) + portrait * 3, blend(16.2, 15.2) + portrait * 8);
    this.camera.lookAt(this.lookX, blend(0.2, 0.5), blend(0, 3));
    const fov = CAMERA_FOV_DEG - this.effects.zoomDeg;
    if (this.camera.fov !== fov) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    const ball = this.ball;
    const incoming = ball && this.phase.kind === 'rally' && ball.lastHitter === 'opponent' && ball.velocity.z > 0.5;
    const toServeS =
      this.phase.kind === 'player-serve' && !this.holdingServe(this.lastSimulationTimeMs)
        ? (this.phase.idealHitMs - this.lastSimulationTimeMs) / 1000
        : practisingServe
          ? (this.tutorialTossAtMs + SERVE_IDEAL_MS - this.lastSimulationTimeMs) / 1000
          : undefined;
    if (toServeS !== undefined && Math.abs(toServeS) <= FAST_SERVE_MS / 1000) {
      // The same ring as in a rally marks the top of the toss, where a stroke makes a fast serve.
      this.effects.timing(this.visualPlayerX, BASELINE_Z + 0.35, toServeS, FAST_SERVE_MS / 1000);
    } else {
      this.effects.timing(
        this.playerX,
        DEFAULT_GEOMETRY.contactPlaneZ,
        incoming ? (DEFAULT_GEOMETRY.contactPlaneZ - ball.position.z) / ball.velocity.z : undefined,
        DEFAULT_GEOMETRY.maxTimingMs / 1000,
      );
    }
    const streak = ball && ((this.fastServe && this.servingFlight) || (this.hotShot && ball.lastHitter === 'player'));
    this.effects.step(dt, streak ? this.ballMesh.position : undefined, this.camera);
  }

  /** Flattened for an instant on a bounce, drawn out along its path when travelling fast. */
  private poseBall(ball: BallState): void {
    const mesh = this.ballMesh;
    mesh.position.set(ball.position.x, Math.max(0.18, ball.position.y), ball.position.z);
    const squash = this.bounceAge < 0.08 ? 1 - this.bounceAge / 0.08 : 0;
    const speed = Math.hypot(ball.velocity.x, ball.velocity.y, ball.velocity.z);
    if (squash > 0 || speed === 0) {
      mesh.quaternion.identity();
      mesh.scale.set(1 + 0.15 * squash, 1 - 0.3 * squash, 1 + 0.15 * squash);
      return;
    }
    const stretch = 0.22 * Math.max(0, Math.min(1, (speed - 12) / 12));
    this.ballAxis.set(ball.velocity.x, ball.velocity.y, ball.velocity.z).divideScalar(speed);
    mesh.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, this.ballAxis);
    mesh.scale.set(1 - stretch * 0.3, 1 + stretch, 1 - stretch * 0.3);
  }

  // ---------------------------------------------------------------- hud & lifecycle

  private setFeedback(text: string, kind: HudFeedback['kind']): void {
    this.feedbackCounter += 1;
    this.feedback = { id: this.feedbackCounter, text, kind };
  }

  private publishHud(): void {
    const display = (text: string) => tennisText(text, this.language);
    if (this.tutorial) {
      const text = this.tutorial.text;
      this.emitHud({
        score: 0,
        label: '',
        speed01: 0,
        status: display(this.status),
        feedback: this.feedback ? { ...this.feedback, text: display(this.feedback.text) } : undefined,
        banner: {
          ...text,
          detail: this.framingAdvice ? localizedFramingAdvice(this.language, this.framingAdvice) : text.detail,
        },
        learn: {
          progress01: Math.round(this.tutorial.progress01 * 50) / 50,
          step: this.tutorial.stepIndex + 1,
          steps: this.tutorial.stepCount,
          skip01: Math.round(this.skipGesture.progress01 * 20) / 20,
        },
      });
      return;
    }
    const labels = pointLabels(this.score);
    this.emitHud({
      score: this.score.games.player,
      label: `${labels.player} × ${labels.opponent}`,
      speed01: 0,
      status: display(this.status),
      feedback: this.feedback ? { ...this.feedback, text: display(this.feedback.text) } : undefined,
      tennis: {
        points: labels,
        games: this.score.games,
        server: this.score.server,
        winner: this.score.matchWinner,
        secondServe: this.faults === 1,
        restart01: Math.floor(this.restart.progress01 * 20) / 20,
      },
    });
  }

  /** Publishes only changes, so an idle tick does not re-render React. */
  private emitHud(state: GameHudState, immediate = false): void {
    const clock = this.loop.simulationClockMs;
    this.hudPublisher.publish(state, clock, immediate ? { immediate: true } : undefined);
  }

  dispose(): void {
    this.serveTossTracker.reset();
    this.loop.dispose();
  }
}
