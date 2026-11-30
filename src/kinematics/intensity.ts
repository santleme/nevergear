/**
 * Raw running effort: simply how much they move per second. Vertical speed of the
 * wrists (relative to the shoulders) plus that of the head, in shoulder widths, so distance to the
 * camera cancels out. It grows with both the pace and the size of the movement. A bounce shared
 * by the head and shoulders also registers when arm movement is small or the wrists are out of view.
 *
 * Real recordings, shoulder widths per second: standing 0.02–0.3, walking up to 0.7, running 1.2–2.8.
 * Chosen on one player; each race also learns the player's own maximum in the warm-up.
 */
const REST_SPEED = 0.35;
const REFERENCE_SPEED = 3.5;
/** The torso moves less than the arms, so give a confirmed bounce more weight. */
const BOUNCE_GAIN = 3;
/**
 * Marching or running flat shifts the body's weight sideways even when nothing moves vertically:
 * the torso's lateral speed is real exertion the vertical channels miss. It is amplified because
 * weight transfer is much smaller than arm travel: a compact running sway peaks under one shoulder
 * width per second, where an unweighted reading barely clears the rest floor. It only counts when
 * the gate is already open, so arm waving — where the weight stays centered — never reaches it.
 */
const LATERAL_GAIN = 3;
/** Landmark jitter is fast and tiny: smoothing the positions removes most of its apparent speed. */
const POSITION_SMOOTHING_MS = 50;
const AVERAGE_MS = 750;
const ATTACK_MS = 200;
const RELEASE_MS = 700;
/** A longer hole than this means two consecutive frames must not be differentiated into one velocity. */
const MAX_FRAME_GAP_MS = 250;
/** Brief dropped-frame hitches on 10–12 fps CPU streams preserve the rolling speed buffer rather than slamming to zero. */
const MAX_DROPOUT_PRESERVE_MS = 350;
/** Bent-arm running moves the elbows ~60–70% as far vertically as the wrists when hands dip out of frame. */
const ELBOW_TO_WRIST_SCALE = 1.5;
/** Alternating knee lift (when legs are visible) scales directly with running leg speed. */
const KNEE_GAIN = 0.8;

/**
 * Heights in the shoulder width's units; an arm or leg joint out of view is NaN.
 * `x` is the torso's lateral position. Optional elbow and knee cues preserve effort when wrists
 * drop below the webcam edge or when a full-body runner glides with a steady upper body.
 */
export interface Body {
  head: number;
  shoulders: number;
  width: number;
  leftWrist: number;
  rightWrist: number;
  x: number;
  leftElbow?: number;
  rightElbow?: number;
  hips?: number;
  kneeDelta?: number;
}

export class IntensityMeter {
  private previous?: { t: number; positions: number[] };
  private speeds: { t: number; value: number }[] = [];
  private level = 0;
  private at?: number;
  private measuredAtMs: number | null = null;

  get sampleAtMs(): number | null {
    return this.measuredAtMs;
  }

  /**
   * One frame; `body` is undefined when the player cannot be read, and the level then fades.
   * `moving` is the running gate: without it the movement is not running (arms waved in place
   * reach the same speeds), so it feeds nothing — the level fades through the normal release
   * instead of a hard cut, and reopens smoothly without a zero-slam when running returns.
   */
  update(t: number, body?: Body, moving = true): number {
    if (this.at !== undefined && t <= this.at) return this.level;
    const speed = body && moving ? this.measure(t, body) : undefined;
    if (!body || !moving) this.previous = undefined;
    if (!moving) {
      this.speeds.length = 0;
    } else if (speed === undefined) {
      // Preserve the rolling speed window across brief dropped-frame hitches (<= MAX_DROPOUT_PRESERVE_MS)
      // so a single blurred frame or 300 ms CPU stall never slams effort to zero; expire it once tracking has truly dropped.
      if (this.measuredAtMs === null || t - this.measuredAtMs > MAX_DROPOUT_PRESERVE_MS) {
        this.speeds.length = 0;
      } else {
        this.speeds = this.speeds.filter((sample) => t - sample.t <= AVERAGE_MS);
      }
    } else {
      // If returning stationary after a real tracking gap, discard leftover faded effort immediately;
      // if returning while running, ease seamlessly from the current level instead of slamming to 0.
      if (this.speeds.length === 0 && speed <= REST_SPEED) this.level = 0;
      this.measuredAtMs = t;
      this.speeds.push({ t, value: speed });
      this.speeds = this.speeds.filter((sample) => t - sample.t <= AVERAGE_MS);
    }
    const mean =
      speed !== undefined && this.speeds.length
        ? this.speeds.reduce((sum, sample) => sum + sample.value, 0) / this.speeds.length
        : 0;
    const raw = Math.max(0, (mean - REST_SPEED) / (REFERENCE_SPEED - REST_SPEED));
    const dt = this.at === undefined ? 0 : Math.max(0, t - this.at);
    this.at = t;
    this.level += (raw - this.level) * (1 - Math.exp(-dt / (raw > this.level ? ATTACK_MS : RELEASE_MS)));
    return this.level;
  }

  private measure(t: number, body: Body): number | undefined {
    const {
      head,
      shoulders,
      width,
      leftWrist,
      rightWrist,
      x,
      leftElbow = Number.NaN,
      rightElbow = Number.NaN,
      hips = Number.NaN,
      kneeDelta = Number.NaN,
    } = body;
    const positions = [
      head,
      shoulders,
      leftWrist - shoulders,
      rightWrist - shoulders,
      x,
      leftElbow - shoulders,
      rightElbow - shoulders,
      hips,
      kneeDelta,
    ];
    const previous = this.previous;
    const dt = previous ? t - previous.t : 0;
    if (!previous || dt <= 0 || dt > MAX_FRAME_GAP_MS) {
      this.previous = { t, positions };
      return undefined;
    }
    const alpha = 1 - Math.exp(-dt / POSITION_SMOOTHING_MS);
    const smoothed = positions.map((now, i) => {
      const before = previous.positions[i]!;
      return Number.isFinite(before) ? before + (now - before) * alpha : now;
    });
    const velocity = smoothed.map((now, i) => (now - previous.positions[i]!) / width / (dt / 1000));
    const [
      headVelocity = Number.NaN,
      shoulderVelocity = Number.NaN,
      leftHand = Number.NaN,
      rightHand = Number.NaN,
      lateralVelocity = Number.NaN,
      leftElbowVelocity = Number.NaN,
      rightElbowVelocity = Number.NaN,
      hipVelocity = Number.NaN,
      kneeVelocity = Number.NaN,
    ] = velocity;
    const leftArm = Number.isFinite(leftHand)
      ? Math.abs(leftHand)
      : Number.isFinite(leftElbowVelocity)
        ? Math.abs(leftElbowVelocity) * ELBOW_TO_WRIST_SCALE
        : Number.NaN;
    const rightArm = Number.isFinite(rightHand)
      ? Math.abs(rightHand)
      : Number.isFinite(rightElbowVelocity)
        ? Math.abs(rightElbowVelocity) * ELBOW_TO_WRIST_SCALE
        : Number.NaN;
    const arms = [leftArm, rightArm].filter(Number.isFinite);
    const headSpeed = Number.isFinite(headVelocity) ? Math.abs(headVelocity) : 0;
    const armSpeed = arms.length ? arms.reduce((sum, speed) => sum + speed, 0) / arms.length : 0;
    const headBounce = headVelocity * shoulderVelocity > 0 ? Math.min(headSpeed, Math.abs(shoulderVelocity)) : 0;
    const hipBounce =
      Number.isFinite(hipVelocity) && hipVelocity * shoulderVelocity > 0
        ? Math.min(Math.abs(hipVelocity), Math.abs(shoulderVelocity))
        : 0;
    const bounce = Math.max(headBounce, hipBounce);
    const lateralSpeed = Number.isFinite(lateralVelocity) ? Math.abs(lateralVelocity) * LATERAL_GAIN : 0;
    const kneeSpeed = Number.isFinite(kneeVelocity) ? Math.abs(kneeVelocity) * KNEE_GAIN : 0;
    this.previous = { t, positions: smoothed };
    const hasReading =
      Number.isFinite(headVelocity) ||
      Number.isFinite(hipVelocity) ||
      arms.length > 0 ||
      Number.isFinite(lateralVelocity) ||
      Number.isFinite(kneeVelocity);
    return hasReading ? Math.max(headSpeed + armSpeed, bounce * BOUNCE_GAIN) + lateralSpeed + kneeSpeed : undefined;
  }

  reset(): void {
    this.previous = this.at = undefined;
    this.measuredAtMs = null;
    this.speeds = [];
    this.level = 0;
  }
}
