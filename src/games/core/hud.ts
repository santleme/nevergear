/**
 * One short message over the field. Every game numbers its own messages, so the UI can re-key the
 * element and restart the animation; the tone is either a judgement or what the message rewards.
 */
export interface HudFeedback {
  id: number;
  text: string;
  kind: 'hit' | 'clear' | 'coin' | 'good' | 'bad' | 'neutral' | 'blocked' | 'evaded';
}

/** Which movement a warm-up banner asks for; the UI draws a pictogram for it. */
export type TutorialCueKind =
  | 'guard'
  | 'punch'
  | 'left'
  | 'right'
  | 'duck'
  | 'proof'
  | 'swing-forehand'
  | 'swing-backhand'
  | 'toss'
  | 'serve'
  | 'run';
export type TutorialTone = 'defense' | 'attack' | 'dodge' | 'timing' | 'rhythm' | 'ready';

export interface HudBanner {
  title: string;
  detail?: string;
  cue?: TutorialCueKind;
  tone?: TutorialTone;
  /** Show the pictogram for the other hand than its default, the right one. */
  mirror?: boolean;
  /** The game cannot read the player right now: the guide pauses. */
  lost?: boolean;
  /** The movement was learned: the guide turns green and the banner leaves. */
  done?: boolean;
}

export interface HudLearn {
  progress01: number;
  step: number;
  steps: number;
  /** The raise-both-hands skip gesture, 0–1; absent when the warm-up cannot be skipped. */
  skip01?: number;
  /** Time to the instant of action, 0–1; drives the approach ring. */
  timing01?: number;
  /** The movement is being read this instant; absent when a game only knows its progress. */
  matching?: boolean;
}

export interface GameHudState {
  score: number;
  label: string;
  speed01: number;
  status: string;
  feedback?: HudFeedback;
  /** Large instruction over the court. */
  banner?: HudBanner;
  learn?: HudLearn;
  /** Secondary, persistent context that must not replace the current instruction. */
  notice?: string;
  tennis?: {
    points: Readonly<Record<'player' | 'opponent', string>>;
    games: Readonly<Record<'player' | 'opponent', number>>;
    server: 'player' | 'opponent';
    winner: 'player' | 'opponent' | null;
    secondServe: boolean;
    /** The raise-both-hands gesture after the match, 0–1. */
    restart01: number;
  };
}

/**
 * Value equality for plain HUD data: primitives, arrays and nested plain objects.
 * HUD states are small acyclic trees rebuilt on every publish tick, so a direct
 * field-by-field comparison is cheaper than serializing the state to a string
 * just to decide whether anything changed — and it cannot miss a field the way
 * a hand-maintained key string can.
 */
export function hudStatesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!hudStatesEqual(a[i], b[i])) return false;
    return true;
  }
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    // Iterate `a`'s keys directly; an own-key count on both sides proves the same set without
    // materializing a second key array for every nested object.
    let aKeys = 0;
    for (const key in a) {
      if (!Object.hasOwn(a, key)) continue;
      aKeys += 1;
      if (
        !Object.hasOwn(b, key) ||
        !hudStatesEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
      )
        return false;
    }
    return aKeys === Object.keys(b).length;
  }
  return false;
}

/**
 * Publishes HUD states only when their value changes, so an idle tick never
 * re-renders React. Each game owns one publisher for its own HUD type.
 */
interface HudPublisher<T> {
  publish(state: T): void;
}

function snapshotHudValue<T>(value: T): T {
  if (Array.isArray(value)) return value.map(snapshotHudValue) as T;
  if (value !== null && typeof value === 'object') {
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(value)) copy[key] = snapshotHudValue((value as Record<string, unknown>)[key]);
    return copy as T;
  }
  return value;
}

/**
 * Deep-copies the comparison baseline once in a while rather than on every publish. Producers
 * publish at 5–12 Hz; a data tree of a handful of small objects can afford that. The copy matters
 * when the producer owns a long-lived mutable tree, but a producer that rebuilds its state from
 * scratch each tick (every game here) never mutates a published value afterwards, and copying it
 * again would only cost allocations on the hot path. `SNAPSHOT_EVERY` re-copies the few states
 * that could have been kept alive, at a negligible, constant rate.
 *
 * Contract for producers: never mutate a state, or anything nested in it, after publishing it.
 * Build a new object for whatever changed. Except right after a delivery that kept a copy (the
 * first and every `SNAPSHOT_EVERY`th), a mutation in place is compared against itself and the HUD
 * does not see it; the next copy never comes, since nothing is delivered meanwhile.
 */
const SNAPSHOT_EVERY = 64;

/** Ceiling on HUD deliveries: the screen cannot show more than a dozen updates a second anyway. */
export const HUD_MIN_INTERVAL_MS = 80;

/**
 * A HUD publisher that also rate-limits how often it actually publishes. The games only *compute*
 * a HUD state when a cheap trigger fires and call `publish` on every fixed step; without a ceiling
 * a changing scoreboard would re-render React 60 times a second even though the screen cannot show
 * it. Publishing still depends on a value change, so an idle game stays completely quiet.
 */
interface ThrottledHudPublisher<T> {
  publish(state: T, atMs: number, options?: { immediate?: boolean }): void;
}

/**
 * @param minIntervalMs smallest gap between two delivered states; eager publishes from the game's
 *   own events pass `{ immediate: true }` to deliver immediately without shifting the clock ahead.
 */
export function createThrottledHudPublisher<T>(
  onHud: (state: T) => void,
  minIntervalMs: number,
): ThrottledHudPublisher<T> {
  const publisher = createHudPublisher<T>(onHud);
  let lastAtMs = Number.NEGATIVE_INFINITY;
  return {
    publish(state: T, atMs: number, options?: { immediate?: boolean }): void {
      const immediate = options?.immediate ?? false;
      if (!immediate && atMs - lastAtMs < minIntervalMs) return;
      lastAtMs = Math.max(lastAtMs, atMs);
      publisher.publish(state);
    },
  };
}

export function createHudPublisher<T>(onHud: (state: T) => void): HudPublisher<T> {
  let last: T | undefined;
  let hasLast = false;
  let publishes = 0;
  return {
    publish(state: T): void {
      if (hasLast && hudStatesEqual(last, state)) return;
      publishes += 1;
      // Copy on the first publish, then at the slower cadence: the baseline is a fresh tree.
      last = publishes === 1 || publishes % SNAPSHOT_EVERY === 0 ? snapshotHudValue(state) : state;
      hasLast = true;
      onHud(state);
    },
  };
}
