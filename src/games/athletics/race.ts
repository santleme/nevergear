import { RestartGesture } from '../core/restartGesture';
import type { Lang } from '../../i18n';
import { gameText, localizedFramingAdvice } from '../../gameText';

export { RESTART_AFTER_S, RESTART_HOLD_S } from '../core/restartGesture';
/**
 * One athletics race, with no rendering. Before the start the player is framed and then runs flat out for a few
 * seconds, which sets what "full effort" means for that body, camera and angle. In the race the speed
 * follows that share of effort, with momentum, against three runners. Pure, so every rule is testable.
 */
/** Distances on offer: 800 m is too long to show anyone at a demo. */
export const GOALS = [100, 200, 400] as const;
export type Goal = (typeof GOALS)[number];
const SPLIT_METRES = 100;
/** Best time in seconds, keyed by distance in metres. */
export type Records = Record<string, number>;
export const COUNTDOWN_S = 3;
export const WARMUP_S = 5;
/** The picture has to stay good this long before the warm-up starts. */
export const FRAMED_S = 1;
/** Nobody gets stuck: with a body in view, an imperfect picture is accepted after this long. */
export const FRAMING_PATIENCE_S = 15;
export const NO_BODY_ADVICE = 'Apareça na câmera';
/** A warm-up the camera barely registered is repeated, with advice, this many times. */
export const WARMUP_RETRIES = 2;
/** A reading older than this is not believed: a camera that froze without an error stops the runner. */
export const EFFORT_EXPIRES_S = 0.5;
/** Fresh input is expected at camera cadence. Only delay beyond that delivery budget is staleness. */
const DEFAULT_INPUT_INTERVAL_S = 0.1;
const MIN_INPUT_INTERVAL_S = 1 / 30;
const MAX_INPUT_INTERVAL_S = 0.2;
const INPUT_INTERVAL_SLACK_S = 1 / 60;
const STALE_INPUT_HALF_LIFE_S = 0.15;
/** Camera readings under this are rest, not slow running. */
const REST_EFFORT = 0.05;
/** A warm-up this weak was not understood: repeat it, then fall back to the default reference. */
const MIN_TRIED_EFFORT = 0.12;
/** Require at least half of the three-second sampling window at a usable signal. */
const MIN_ACTIVE_WARMUP_S = 1.5;
/** Tolerates 10–12 fps CPU streams with a single dropped frame while still rejecting frozen/held readings (> 400 ms). */
const MAX_WARMUP_SAMPLE_GAP_MS = 350;
const DEFAULT_REFERENCE = 0.6;
/** Room above the warm-up: matching it is fast, and pushing harder still makes a difference. */
export const HEADROOM = 1.15;
/** Speed at the top of the scale; matching the warm-up gives about 7.4 m/s, 100 m in some 14 s. */
export const TOP_SPEED = 8.5;
/** How fast the speed catches up: quicker to build than to lose, so a missed stride costs little. */
const GAIN_TAU_S = 0.5;
const LOSS_TAU_S = 1.4;
export interface Rival {
  name: string;
  /** Top speed for this race, fixed once at the starting line. */
  pace: number;
  distance: number;
  speed: number;
  reactionS: number;
  accelerationS: number;
  /** Maximum proportional reduction in speed at the finish. */
  fade: number;
  finishS?: number;
}
export interface Standing {
  name: string;
  timeS: number;
  you: boolean;
  status: 'confirmed' | 'estimated';
  /** Competition rank: tied times share a place. */
  place: number;
}
export interface Split {
  metres: number;
  seconds: number;
}
export type Phase = 'framing' | 'warmup' | 'countdown' | 'racing' | 'finished';

/** Paces over 100 m; longer races are run a little slower, as people do. */
const RIVALS = [
  { name: 'Bia', pace: 5.1, reactionS: 0.24, accelerationS: 1.5, fade: 0.025 },
  { name: 'Caio', pace: 5.8, reactionS: 0.2, accelerationS: 1.8, fade: 0.015 },
  { name: 'Davi', pace: 6.5, reactionS: 0.16, accelerationS: 2, fade: 0.035 },
];
const GOAL_PACE: Record<Goal, number> = { 100: 1.012, 200: 0.978, 400: 0.888 };
/** The longer the event, the more speed the athletes lose in its second half. */
const GOAL_FADE: Record<Goal, number> = { 100: 1, 200: 2, 400: 4 };
const POST_FINISH_DISTANCE = 6;
const POST_FINISH_TAU_S = 0.8;

/** Integral of the zero-to-one acceleration ramp, in seconds. */
function accelerationIntegral(rival: Rival, timeS: number): number {
  const sinceStart = Math.max(0, timeS - rival.reactionS);
  return sinceStart < rival.accelerationS
    ? (sinceStart * sinceStart) / (2 * rival.accelerationS)
    : sinceStart - rival.accelerationS / 2;
}

function timeForAccelerationIntegral(rival: Rival, integral: number): number {
  return (
    rival.reactionS +
    (integral < rival.accelerationS / 2
      ? Math.sqrt(2 * rival.accelerationS * integral)
      : integral + rival.accelerationS / 2)
  );
}

function rivalSpeed(rival: Rival, elapsedS: number, goal: Goal): number {
  const acceleration = Math.min(1, Math.max(0, (elapsedS - rival.reactionS) / rival.accelerationS));
  const progress = Math.min(1, Math.max(0, rival.distance / goal));
  return rival.pace * acceleration * (1 - rival.fade * Math.max(0, (progress - 0.5) * 2));
}

/** Unfaded travel required to reach `to`, integrating the distance-dependent fade exactly. */
function travelRequired(rival: Rival, goal: Goal, to: number): number {
  const midpoint = goal / 2;
  const from = Math.min(goal, Math.max(0, rival.distance));
  let travel = Math.max(0, Math.min(to, midpoint) - from);
  const lateFrom = Math.max(midpoint, from);
  if (to <= lateFrom) return travel;
  if (rival.fade === 0) return travel + to - lateFrom;
  const scale = (2 * rival.fade) / goal;
  const fromFactor = 1 - scale * (lateFrom - midpoint);
  const toFactor = 1 - scale * (to - midpoint);
  travel += Math.log(fromFactor / toFactor) / scale;
  return travel;
}

function advanceRival(rival: Rival, goal: Goal, fromS: number, toS: number): void {
  if (rival.finishS !== undefined) {
    const dt = toS - fromS;
    const travelled = rival.speed * POST_FINISH_TAU_S * (1 - Math.exp(-dt / POST_FINISH_TAU_S));
    rival.distance = Math.min(goal + POST_FINISH_DISTANCE, rival.distance + travelled);
    rival.speed = rival.distance >= goal + POST_FINISH_DISTANCE ? 0 : rival.speed * Math.exp(-dt / POST_FINISH_TAU_S);
    return;
  }
  const initialIntegral = accelerationIntegral(rival, fromS);
  const available = rival.pace * (accelerationIntegral(rival, toS) - initialIntegral);
  const finishTravel = travelRequired(rival, goal, goal);
  if (available >= finishTravel && rival.pace > 0) {
    const crossedAt = timeForAccelerationIntegral(rival, initialIntegral + finishTravel / rival.pace);
    rival.finishS = crossedAt;
    rival.distance = goal;
    rival.speed = rivalSpeed(rival, crossedAt, goal);
    advanceRival(rival, goal, crossedAt, toS);
    return;
  }
  const midpoint = goal / 2;
  const beforeFade = Math.min(available, Math.max(0, midpoint - rival.distance));
  rival.distance += beforeFade;
  const lateTravel = Math.max(0, available - beforeFade);
  if (lateTravel > 0) {
    if (rival.fade === 0) rival.distance += lateTravel;
    else {
      const scale = (2 * rival.fade) / goal;
      const factor = 1 - scale * (rival.distance - midpoint);
      rival.distance += (factor * -Math.expm1(-scale * lateTravel)) / scale;
    }
  }
  rival.speed = rivalSpeed(rival, toS, goal);
}

export class Race {
  private language: Lang;
  phase: Phase = 'framing';
  countdown = COUNTDOWN_S;
  warmupLeft = WARMUP_S;
  /** What the camera asks the player to change; null until it has said anything. */
  advice: string | undefined | null = null;
  private framedFor = 0;
  private seenFor = 0;
  /** The camera reading that counts as this player's full effort. */
  reference = DEFAULT_REFERENCE;
  private readonly warmup: { value: number; normalized01: boolean }[] = [];
  private warmupSampleAtMs?: number;
  private warmupLastActiveAtMs?: number;
  private warmupActiveS = 0;
  /** Warm-ups repeated because the camera did not register any running. */
  retries = 0;
  private handsHidden = false;
  /** The warm-up ended on a reading of this player, not on the default after the retries. */
  calibrated = false;
  private readonly restart = new RestartGesture();
  elapsedS = 0;
  distance = 0;
  speed = 0;
  finishS?: number;
  readonly rivals: Rival[];
  readonly splits: Split[] = [];
  private effort = 0;
  private effortAgeS = 0;
  private effortSampleAtMs?: number | null;
  private effortWarmupEligible = true;
  private effortNormalized01 = false;
  private inputClockMs = 0;
  private effortRevision = 0;
  private effortDeliveredAtMs?: number;
  private effortDeliveryKey?: string;
  private effortDeliveryIntervalS = DEFAULT_INPUT_INTERVAL_S;

  constructor(
    readonly goal: Goal = 100,
    rng: () => number = () => 0.5,
    language: Lang = 'pt',
  ) {
    this.language = language;
    this.rivals = RIVALS.map((rival) => {
      const sample = rng();
      const variation = Number.isFinite(sample) ? Math.min(1, Math.max(0, sample)) : 0.5;
      return {
        ...rival,
        pace: rival.pace * GOAL_PACE[goal] * (0.985 + variation * 0.03),
        fade: (rival.fade * GOAL_FADE[goal]) / 2,
        distance: 0,
        speed: 0,
      };
    });
  }

  /**
   * The camera's latest effort. Legacy raw effort can exceed 1 and stays warmup-eligible; the
   * locomotion input is normalized and carries whether the current gait is sprint calibration evidence.
   */
  setEffort(
    effort: number,
    sampleAtMs?: number | null,
    options: { warmupEligible?: boolean; normalized01?: boolean } = {},
  ): void {
    this.effort = Number.isFinite(effort) ? Math.max(0, effort) : 0;
    this.effortRevision += 1;
    this.effortWarmupEligible = options.warmupEligible ?? true;
    this.effortNormalized01 = options.normalized01 ?? false;
    if (sampleAtMs === null || (sampleAtMs !== undefined && !Number.isFinite(sampleAtMs))) this.effortAgeS = Infinity;
    else if (sampleAtMs === undefined || sampleAtMs !== this.effortSampleAtMs) this.effortAgeS = 0;
    this.effortSampleAtMs = sampleAtMs;
  }

  setLanguage(language: Lang): void {
    this.language = language;
  }

  get displayAdvice(): string | undefined | null {
    return this.advice === null ? null : localizedFramingAdvice(this.language, this.advice);
  }

  /**
   * The latest reading. A steady camera stream is fresh for the expected interval between genuine
   * measurements; after that budget the input coasts down, with capture-time expiry as a backstop.
   */
  private get reading(): number {
    if (this.effortAgeS > EFFORT_EXPIRES_S) return 0;
    if (this.effortDeliveredAtMs === undefined) return this.effort;
    const deliveryAgeS = Math.max(0, (this.inputClockMs - this.effortDeliveredAtMs) / 1000);
    const staleS = Math.max(0, deliveryAgeS - this.effortDeliveryIntervalS - INPUT_INTERVAL_SLACK_S);
    return this.effort * 0.5 ** (staleS / STALE_INPUT_HALF_LIFE_S);
  }

  /** Walking is useful race input, but it is not evidence that the sprint warm-up signal is good. */
  private get warmupSignal(): number {
    return this.phase === 'warmup' && !this.effortWarmupEligible ? 0 : this.reading;
  }

  /** Undefined advice means the picture is good. */
  setFraming(advice: string | undefined, handsHidden = false): void {
    this.advice = advice;
    this.handsHidden = handsHidden;
  }

  get handsOutOfView(): boolean {
    return this.handsHidden;
  }

  setHandsRaised(raised: boolean, atMs: number | null): void {
    this.restart.setHandsRaised(raised, atMs);
  }

  /** How far the raise-both-hands gesture is, 0–1; 1 asks for a new race. */
  get restart01(): number {
    return this.restart.progress01;
  }

  /** Shows whether the camera detects enough motion to calibrate, then shows race effort. */
  get energy01(): number {
    return this.phase === 'framing' || this.phase === 'warmup'
      ? Math.min(1, this.warmupSignal / MIN_TRIED_EFFORT)
      : this.effort01;
  }

  /** What to do when the bar will not fill; undefined while it is filling. */
  get coaching(): string | undefined {
    if (
      this.phase !== 'warmup' ||
      (this.retries === 0 && this.warmupLeft > WARMUP_S - 2) ||
      this.warmupSignal >= MIN_TRIED_EFFORT
    )
      return undefined;
    return this.handsHidden
      ? gameText(this.language, 'Mostre as mãos na câmera', 'Keep your hands in view')
      : gameText(
          this.language,
          'Corra no lugar — levante os pés e mexa os braços',
          'Run in place — lift your feet and pump your arms',
        );
  }

  get effort01(): number {
    return this.reading < REST_EFFORT ? 0 : Math.min(1, this.reading / (this.reference * HEADROOM));
  }

  step(dt: number, wallTimeMs?: number): void {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    this.inputClockMs =
      wallTimeMs !== undefined && Number.isFinite(wallTimeMs) ? wallTimeMs : this.inputClockMs + dt * 1000;
    this.effortAgeS =
      wallTimeMs !== undefined &&
      Number.isFinite(wallTimeMs) &&
      typeof this.effortSampleAtMs === 'number' &&
      Number.isFinite(this.effortSampleAtMs)
        ? Math.max(0, (wallTimeMs - this.effortSampleAtMs) / 1000)
        : this.effortAgeS + dt;
    this.observeEffortDelivery();
    if (this.phase === 'framing') {
      this.framedFor = this.advice === undefined ? this.framedFor + dt : 0;
      // Patience counts a body in view: like framedFor, it restarts when the body leaves.
      if (this.advice === NO_BODY_ADVICE) this.seenFor = 0;
      else if (this.advice !== null) this.seenFor += dt;
      if (this.framedFor >= FRAMED_S || this.seenFor >= FRAMING_PATIENCE_S) this.phase = 'warmup';
      return;
    }
    if (this.phase === 'warmup') {
      this.warmupLeft -= dt;
      // The first seconds are getting up to pace.
      if (this.warmupLeft < WARMUP_S - 2) this.sampleWarmup();
      if (this.warmupLeft <= 1e-9) {
        // Near the top of what was read, ignoring one-off spikes.
        const samples = [...this.warmup].sort((a, b) => a.value - b.value);
        const measuredPeak = samples[Math.floor(samples.length * 0.8)]?.value ?? 0;
        const normalized01 = samples.some((sample) => sample.normalized01);
        // A normalized input cannot exceed 1, so reserving 15% above a stronger reference would make
        // the top unreachable. Cap only that input class; legacy raw effort keeps its >1 headroom.
        const peak = normalized01 ? Math.min(measuredPeak, 1 / HEADROOM) : measuredPeak;
        const ready = this.warmupActiveS >= MIN_ACTIVE_WARMUP_S && peak >= MIN_TRIED_EFFORT;
        if (!ready && this.retries < WARMUP_RETRIES) {
          this.retries += 1;
          this.warmupLeft = WARMUP_S;
          this.warmup.length = 0;
          this.warmupSampleAtMs = this.warmupLastActiveAtMs = undefined;
          this.warmupActiveS = 0;
          return;
        }
        this.reference = ready ? peak : DEFAULT_REFERENCE;
        this.calibrated = ready;
        this.phase = 'countdown';
      }
      return;
    }
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 1e-9) this.phase = 'racing';
      return;
    }
    this.elapsedS += dt;
    for (const rival of this.rivals) advanceRival(rival, this.goal, this.elapsedS - dt, this.elapsedS);
    if (this.phase === 'finished') {
      this.restart.step(dt, wallTimeMs);
      this.speed *= Math.exp(-dt / GAIN_TAU_S);
      this.distance += this.speed * dt;
      return;
    }
    const target = this.effort01 * TOP_SPEED;
    this.speed += (target - this.speed) * (1 - Math.exp(-dt / (target > this.speed ? GAIN_TAU_S : LOSS_TAU_S)));
    const from = this.distance;
    this.distance += this.speed * dt;
    const mark = Math.min(this.goal, (this.splits.length + 1) * SPLIT_METRES);
    if (this.distance < mark) return;
    // Timed inside the step, not at its end: at 8 m/s a 1/60 s step is 13 cm.
    const crossed = this.elapsedS - dt + (mark - from) / Math.max(this.speed, 1e-6);
    this.splits.push({ metres: mark, seconds: crossed });
    if (mark === this.goal) {
      this.finishS = crossed;
      this.phase = 'finished';
    }
  }

  /**
   * A repeated coasting estimate is not a new measurement; only a new capture timestamp is.
   * Untimestamped input has no capture identity, so each producer update is its measurement evidence.
   */
  private observeEffortDelivery(): void {
    if (this.effortRevision === 0) return;
    const sampleAtMs = this.effortSampleAtMs;
    const key =
      typeof sampleAtMs === 'number' && Number.isFinite(sampleAtMs)
        ? `capture:${sampleAtMs}`
        : sampleAtMs === undefined
          ? `untimestamped:${this.effortRevision}`
          : undefined;
    if (key === undefined || key === this.effortDeliveryKey) return;
    if (this.effortDeliveredAtMs !== undefined) {
      const intervalS = (this.inputClockMs - this.effortDeliveredAtMs) / 1000;
      if (intervalS > 0.02 && intervalS < EFFORT_EXPIRES_S) {
        const clamped = Math.min(MAX_INPUT_INTERVAL_S, Math.max(MIN_INPUT_INTERVAL_S, intervalS));
        this.effortDeliveryIntervalS += (clamped - this.effortDeliveryIntervalS) * 0.25;
      }
    }
    this.effortDeliveredAtMs = this.inputClockMs;
    this.effortDeliveryKey = key;
  }

  private sampleWarmup(): void {
    const atMs = this.effortSampleAtMs === undefined ? (WARMUP_S - this.warmupLeft) * 1000 : this.effortSampleAtMs;
    if (atMs === null || this.effortAgeS > MAX_WARMUP_SAMPLE_GAP_MS / 1000) {
      this.warmupLastActiveAtMs = undefined;
      return;
    }
    if (this.warmupSampleAtMs !== undefined && atMs <= this.warmupSampleAtMs) return;
    this.warmupSampleAtMs = atMs;

    if (!this.effortWarmupEligible) {
      this.warmupLastActiveAtMs = undefined;
      return;
    }
    const reading = this.reading;
    this.warmup.push({ value: reading, normalized01: this.effortNormalized01 });
    if (reading < MIN_TRIED_EFFORT) {
      this.warmupLastActiveAtMs = undefined;
      return;
    }
    const gapMs = this.warmupLastActiveAtMs === undefined ? Infinity : atMs - this.warmupLastActiveAtMs;
    if (gapMs <= MAX_WARMUP_SAMPLE_GAP_MS) this.warmupActiveS += gapMs / 1000;
    this.warmupLastActiveAtMs = atMs;
  }

  /** A pending time is an estimate, not a result. Finished times are never recalculated. */
  get standings(): Standing[] {
    const rivals: Standing[] = this.rivals.map((rival) => {
      if (rival.finishS !== undefined) {
        return { name: rival.name, timeS: rival.finishS, you: false, status: 'confirmed', place: 0 };
      }
      // Estimate using the mean of current and expected end speed, including fade.
      const remaining = Math.max(0, this.goal - rival.distance);
      const endSpeed = rival.pace * (1 - rival.fade);
      const currentSpeed = Math.max(rival.speed, rival.pace * 0.5);
      const timeS = this.elapsedS + remaining / Math.max((currentSpeed + endSpeed) / 2, 1e-6);
      return { name: rival.name, timeS, you: false, status: 'estimated', place: 0 };
    });
    const you: Standing[] =
      this.finishS === undefined
        ? []
        : [
            {
              name: gameText(this.language, 'Você', 'You'),
              timeS: this.finishS,
              you: true,
              status: 'confirmed',
              place: 0,
            },
          ];
    const sorted = [...rivals, ...you].sort((a, b) => a.timeS - b.timeS);
    return sorted.map((standing, index) => ({
      ...standing,
      place:
        index > 0 && sorted[index - 1]!.timeS === standing.timeS
          ? sorted.findIndex((other) => other.timeS === standing.timeS) + 1
          : index + 1,
    }));
  }

  get standingsFinal(): boolean {
    return this.rivals.every((rival) => rival.finishS !== undefined);
  }

  /** 1 for first: rivals already across the line, or further along, are ahead. */
  get place(): number {
    return (
      1 +
      this.rivals.filter((rival) =>
        this.finishS === undefined
          ? rival.distance > this.distance
          : rival.finishS !== undefined && rival.finishS < this.finishS,
      ).length
    );
  }
}

/** Stored data is untrusted: anything that is not a positive time is dropped. */
export function parseRecords(raw: string | null): Records {
  try {
    const data: unknown = JSON.parse(raw ?? '{}');
    if (!data || typeof data !== 'object') return {};
    return Object.fromEntries(
      Object.entries(data).filter((entry): entry is [string, number] => Number.isFinite(entry[1]) && entry[1] > 0),
    );
  } catch {
    return {};
  }
}

export function recordTime(records: Records, goal: number, seconds: number) {
  const previous = records[goal];
  const isNew = previous === undefined || seconds < previous;
  const best = isNew ? seconds : previous;
  return { records: { ...records, [goal]: best }, best, isNew };
}

export function formatTime(seconds: number): string {
  const tenths = Math.floor(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  return `${minutes}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
}
