/** Footer Mii strolling in its own lane. Pure logic: x in px, no DOM or Three.js. */
type Trick = 'wave' | 'jump' | 'spin';

export interface Stroller {
  x: number;
  /** 1 walks right, -1 walks left. */
  direction: 1 | -1;
  /** Seconds since the trick started; `TRICK_SECONDS` or more means walking. */
  trickFor: number;
  trick: Trick;
  /** Seconds before a nearby pointer may be greeted again. */
  cooldown: number;
}

export const TRICK_SECONDS = 1.6;
const GREET_COOLDOWN = 4;
const NOTICE_RADIUS = 90;
const SPEED = 18;
const AFTER_CLICK: Record<Trick, Trick> = { wave: 'jump', jump: 'spin', spin: 'wave' };

const start = (stroller: Stroller, trick: Trick) => {
  stroller.trick = trick;
  stroller.trickFor = 0;
  stroller.cooldown = TRICK_SECONDS + GREET_COOLDOWN;
};

/** A click: each one plays the next trick. */
export const poke = (stroller: Stroller) => start(stroller, AFTER_CLICK[stroller.trick]);

export function stepStroller(
  stroller: Stroller,
  dt: number,
  [min, max]: readonly [number, number],
  pointerDistance: number,
) {
  stroller.cooldown = Math.max(0, stroller.cooldown - dt);
  if (stroller.trickFor < TRICK_SECONDS) {
    stroller.trickFor += dt;
    return;
  }
  if (pointerDistance < NOTICE_RADIUS && stroller.cooldown === 0) {
    start(stroller, 'wave');
    return;
  }
  stroller.x += stroller.direction * SPEED * dt;
  if (stroller.x >= max) stroller.direction = -1;
  if (stroller.x <= min) stroller.direction = 1;
  stroller.x = Math.min(max, Math.max(min, stroller.x));
}

/** Lane at one edge of a floor `width` px wide: even indexes go left, odd ones right, outermost first. */
export function edgeLane(index: number, width: number, perSide: number): [number, number] {
  const zone = Math.min(220, Math.max(56, width * 0.18));
  const slice = zone / perSide;
  const from = 16 + slice * (Math.floor(index / 2) % perSide);
  const to = from + Math.max(0, slice - 12);
  return index % 2 ? [width - to, width - from] : [from, to];
}
