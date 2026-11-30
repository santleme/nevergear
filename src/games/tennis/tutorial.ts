import type { Hand } from '../../cv/protocol';
import type { Lang } from '../../i18n';
import type { HudBanner } from '../core/hud';

/** No progress for this long and the step explains itself. Only doing it, or skipping, moves on. */
export const HINT_AFTER_S = 10;
/** Strokes are accepted shorter than usual while learning them. */
export const LEARNING_TRAVEL = 1.6;
const DEFAULT_TRAVEL = 1.9;

type Side = 'forehand' | 'backhand';
type StepKind = 'swings' | 'other-side' | 'toss' | 'serve';
const oppositeHand = (hand: Hand): Hand => (hand === 'left' ? 'right' : 'left');

const STEPS: readonly {
  kind: StepKind;
  needed: number;
  title: { pt: string; en: string };
  hint: { pt: string; en: string };
}[] = [
  {
    kind: 'swings',
    needed: 3,
    title: { pt: 'Dê 3 raquetadas', en: 'Swing the racket 3 times' },
    hint: {
      pt: 'Mostre o braço inteiro e bata de um lado ao outro',
      en: 'Show your whole arm and swing from side to side',
    },
  },
  {
    kind: 'other-side',
    needed: 2,
    title: { pt: 'Agora do outro lado', en: 'Now from the other side' },
    hint: { pt: 'Comece com o braço do lado contrário', en: 'Start with the arm on the opposite side' },
  },
  {
    kind: 'toss',
    needed: 2,
    title: { pt: 'Lance a bola com uma mão', en: 'Toss the ball with one hand' },
    hint: { pt: 'Suba uma das mãos até a altura do rosto', en: 'Raise either hand to face height' },
  },
  {
    kind: 'serve',
    needed: 2,
    title: { pt: 'Saque: lance e bata', en: 'Serve: toss and hit' },
    hint: { pt: 'Uma mão lança, a outra bate', en: 'Toss with one hand and hit with the other' },
  },
];

/**
 * The on-court warm-up: no opponent, one instruction at a time, advancing as each movement is
 * recognised. It learns which arm holds the racket and how short this player's strokes are. Pure.
 */
export class TennisTutorial {
  private language: Lang;
  private index = 0;
  private count = 0;
  private idleS = 0;
  private tossedWith?: Hand;
  private readonly travels: number[] = [];
  private readonly hands: Hand[] = [];
  private readonly serveHands: Hand[] = [];
  private readonly sides: Side[] = [];

  constructor(language: Lang = 'pt') {
    this.language = language;
  }

  setLanguage(language: Lang): void {
    this.language = language;
  }

  get done(): boolean {
    return this.index >= STEPS.length;
  }
  get step(): StepKind | undefined {
    return STEPS[this.index]?.kind;
  }
  get racketHand(): Hand {
    const fromServes = this.majorityHand(this.serveHands);
    return fromServes ?? this.majorityHand(this.hands) ?? 'right';
  }
  /** A live serve toss switches the guide and avatar to the opposite striking hand. */
  get serveRacketHand(): Hand {
    return this.tossedWith ? oppositeHand(this.tossedWith) : this.racketHand;
  }

  /** Most of this player's stroke length, never stricter than the default nor loose enough to misfire. */
  get strokeTravel(): number {
    if (this.travels.length < 3) return DEFAULT_TRAVEL;
    const sorted = [...this.travels].sort((a, b) => a - b);
    return Math.min(DEFAULT_TRAVEL, Math.max(LEARNING_TRAVEL, sorted[sorted.length >> 1]! * 0.75));
  }

  get stepCount(): number {
    return STEPS.length;
  }
  get stepIndex(): number {
    return Math.min(this.index, STEPS.length - 1);
  }
  get progress01(): number {
    const step = STEPS[this.index];
    return step ? this.count / step.needed : 1;
  }

  /** The serve step has a ball in the air, waiting for the stroke. */
  get tossed(): boolean {
    return this.tossedWith !== undefined;
  }

  get text(): HudBanner & { detail: string } {
    const step = STEPS[this.index];
    if (!step)
      return this.language === 'en'
        ? { title: 'Ready!', detail: "Let's play", tone: 'ready' }
        : { title: 'Pronto!', detail: 'Vamos jogar', tone: 'ready' };
    const cue =
      step.kind === 'swings'
        ? 'swing-forehand'
        : step.kind === 'other-side'
          ? this.usualSide === 'forehand'
            ? 'swing-backhand'
            : 'swing-forehand'
          : step.kind;
    const guideHand = step.kind === 'serve' ? this.serveRacketHand : this.racketHand;
    return {
      title: step.title[this.language],
      detail: `${this.count} ${this.language === 'en' ? 'of' : 'de'} ${step.needed}${this.idleS >= HINT_AFTER_S ? ` · ${step.hint[this.language]}` : ''}`,
      cue,
      mirror: guideHand === 'left',
      tone: step.kind === 'toss' || step.kind === 'serve' ? 'timing' : 'attack',
    };
  }

  /** The side the first step saw most. */
  private get usualSide(): Side {
    return this.sides.filter((side) => side === 'forehand').length * 2 >= this.sides.length ? 'forehand' : 'backhand';
  }

  swing(swing: { hand: Hand; side: Side; travel?: number }): boolean {
    const step = this.step;
    if (step === 'swings' || step === 'other-side') {
      // The second step wants the side the first one saw less of.
      if (step === 'other-side' && swing.side === this.usualSide) return false;
      if (step === 'swings') this.sides.push(swing.side);
      this.hands.push(swing.hand);
      if (swing.travel !== undefined) this.travels.push(swing.travel);
      return this.advance();
    }
    if (step === 'serve' && this.tossedWith && swing.hand !== this.tossedWith) {
      this.serveHands.push(swing.hand);
      this.tossedWith = undefined;
      return this.advance();
    }
    return false;
  }

  toss(hand?: Hand): boolean {
    if (this.step === 'toss') return this.advance();
    if (this.step !== 'serve' || hand === undefined || this.tossedWith !== undefined) return false;
    this.tossedWith = hand;
    return true;
  }

  /** A missed practice toss can be tried again after the ball leaves the court. */
  missToss(): void {
    if (this.step === 'serve') this.tossedWith = undefined;
  }

  /** Time only counts while the camera can see the player. */
  tick(dt: number, seen: boolean): void {
    if (this.done || !seen) return;
    this.idleS += dt;
  }

  skip(): void {
    this.index = STEPS.length;
  }

  private advance(): boolean {
    this.count += 1;
    this.idleS = 0;
    if (this.count >= STEPS[this.index]!.needed) this.nextStep();
    return true;
  }

  private nextStep(): void {
    this.index += 1;
    this.count = 0;
    this.idleS = 0;
    this.tossedWith = undefined;
  }

  private majorityHand(hands: readonly Hand[]): Hand | undefined {
    const left = hands.filter((hand) => hand === 'left').length;
    const right = hands.length - left;
    if (left === right) return undefined;
    return left > right ? 'left' : 'right';
  }
}
