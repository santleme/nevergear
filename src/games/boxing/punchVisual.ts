/**
 * The life of the player's glove on screen. The camera announces a punch well before it knows
 * whether it was one, so an announced punch travels out and stays there: confirmation lands with
 * the glove still on the target, and silence draws it back as a visible miss. Visual only. Pure.
 */
import type { Hand } from '../../cv/protocol';

/** The glove arrives fast and returns slower; together they are one punch animation. */
export const PUNCH_OUT_S = 0.08;
const PUNCH_RETURN_S = 0.18;
export const PUNCH_ANIM_S = PUNCH_OUT_S + PUNCH_RETURN_S;
/** Longest an extended glove waits for its confirmation. */
export const PUNCH_HOLD_MAX_S = 0.45;

interface Glove {
  /** Position along the animation; `PUNCH_ANIM_S` is at rest. */
  ageS: number;
  /** Time since thrown, never held: what an observer of the player would call punching. */
  sinceThrownS: number;
  /** Seconds it may still wait; undefined once nothing is awaited. */
  waitS?: number;
}

const resting = (): Glove => ({ ageS: PUNCH_ANIM_S, sinceThrownS: PUNCH_ANIM_S });

export class PunchVisual {
  private gloves: Record<Hand, Glove> = { left: resting(), right: resting() };
  private latest: Hand = 'right';

  throw(hand: Hand, awaitsConfirmation: boolean): void {
    this.gloves[hand] = { ageS: 0, sinceThrownS: 0, waitS: awaitsConfirmation ? PUNCH_HOLD_MAX_S : undefined };
    this.latest = hand;
  }

  /** Keeps an extended glove waiting while the game still holds back its verdict. */
  wait(hand: Hand): void {
    const glove = this.gloves[hand];
    if (glove.waitS !== undefined) glove.waitS = PUNCH_HOLD_MAX_S;
  }

  /** The punch is real. True when the glove was already back and had to be thrown again. */
  land(hand: Hand): boolean {
    const glove = this.gloves[hand];
    this.latest = hand;
    if (glove.ageS < PUNCH_ANIM_S) {
      glove.waitS = undefined;
      return false;
    }
    this.throw(hand, false);
    return true;
  }

  /** The punch was ruled out: a waiting glove starts back now. True when one was waiting. */
  miss(hand: Hand): boolean {
    if (!this.held(hand)) return false;
    this.gloves[hand].waitS = undefined;
    return true;
  }

  /** True when a glove gave up waiting during this step: the punch was never confirmed. */
  advance(dtS: number): boolean {
    let missed = false;
    for (const glove of Object.values(this.gloves)) {
      glove.sinceThrownS = Math.min(PUNCH_ANIM_S, glove.sinceThrownS + dtS);
      if (glove.waitS === undefined) {
        glove.ageS = Math.min(PUNCH_ANIM_S, glove.ageS + dtS);
        continue;
      }
      glove.ageS = Math.min(PUNCH_OUT_S, glove.ageS + dtS);
      glove.waitS -= dtS;
      if (glove.waitS <= 0) {
        glove.waitS = undefined;
        missed = true;
      }
    }
    return missed;
  }

  age(hand: Hand): number {
    return this.gloves[hand].ageS;
  }
  held(hand: Hand): boolean {
    return this.gloves[hand].waitS !== undefined;
  }

  /** The glove the screen should show, if any is out. */
  get active(): Hand | undefined {
    const other: Hand = this.latest === 'left' ? 'right' : 'left';
    return [this.latest, other].find((hand) => this.gloves[hand].ageS < PUNCH_ANIM_S);
  }

  get punching(): boolean {
    return Object.values(this.gloves).some((glove) => glove.sinceThrownS < PUNCH_ANIM_S);
  }

  reset(): void {
    this.gloves = { left: resting(), right: resting() };
  }
}
