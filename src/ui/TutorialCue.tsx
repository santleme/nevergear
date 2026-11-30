import { useId } from 'react';
import type { TutorialCueKind } from '../games/core/hud';
import { fistClosed, handRacket, palmOpen, runArm, torsoDuck, torsoLean, twoHands } from './handLibrary';

export type TutorialCueState = 'idle' | 'recognizing' | 'good' | 'bad' | 'lost';

const at = (x: number, y: number, shape: React.ReactNode, scale = 1) => (
  <g transform={`translate(${x} ${y}) scale(${scale})`}>{shape}</g>
);
const ball = <circle className="cue-ball" r="7" />;

/** Where the movement goes: a dashed line and its arrow head, with a white edge for dark courts. */
const path = (line: string, head: string) => (
  <g className="cue-path">
    <path className="cue-path-edge" d={`${line}${head}`} />
    <path className="cue-path-dash" d={line} />
    <path d={head} />
  </g>
);

/**
 * A moving part with two translucent echoes trailing it. The keyframes live on the inner group, so
 * the echo's opacity multiplies with the fade that hides the way back to the start.
 */
const moving = (motion: string, shape: React.ReactNode) => (
  <>
    {(['cue-echo-2', 'cue-echo-1', 'cue-lead'] as const).map((layer) => (
      <g key={layer} className={layer}>
        <g className={`cue-move ${motion}`}>{shape}</g>
      </g>
    ))}
  </>
);

/** The hand without the racket: the library draws right hands. */
const freeHand = <g transform="scale(-1 1)">{palmOpen}</g>;

/** Right to left, for a right-handed player. */
const forehand = (
  <>
    {path('M104 40C88 14 40 14 20 40', 'M18 30L20 41L31 39')}
    {moving('move-swing', at(62, 70, handRacket))}
  </>
);

const flipped = (shape: React.ReactNode) => <g transform="translate(124 0) scale(-1 1)">{shape}</g>;

/** The head and trunk the fists belong to, see-through so the fists stay the subject. */
const ghost = (shape: React.ReactNode) => <g className="cue-ghost">{shape}</g>;
const rightFist = fistClosed;
const leftFist = <g transform="scale(-1 1)">{fistClosed}</g>;
/** Fists by the chin, as a guard that stays up while the body moves. */
const guardFists = (
  <>
    {at(-24, 6, leftFist, 0.6)}
    {at(24, 6, rightFist, 0.6)}
  </>
);
const guarded = (
  <>
    {ghost(torsoLean)}
    {guardFists}
  </>
);

const leanLeft = (
  <>
    {path('M72 14C58 6 40 8 28 22', 'M26 12L28 23L39 22')}
    {moving('move-left', at(66, 56, guarded))}
  </>
);

const PICTOGRAMS: Record<TutorialCueKind, React.ReactNode> = {
  guard: (
    <>
      {ghost(at(62, 50, torsoLean))}
      {path('M12 88V62', 'M6 69L12 60L18 69')}
      {path('M112 88V62', 'M106 69L112 60L118 69')}
      {moving('move-guard', at(62, 42, twoHands(fistClosed, 34), 0.8))}
    </>
  ),
  // The right glove leaves the guard and comes at the screen; the other one stays home.
  punch: (
    <>
      {ghost(at(56, 52, torsoLean, 0.95))}
      {at(30, 66, leftFist, 0.75)}
      {path('M52 14L64 26M112 14L100 26', 'M55 25L65 27L63 17M109 25L99 27L101 17')}
      {moving('move-punch', at(82, 50, rightFist))}
    </>
  ),
  left: leanLeft,
  right: flipped(leanLeft),
  duck: (
    <>
      {path('M108 24V68', 'M101 60L108 70L115 60')}
      {moving(
        'move-duck',
        at(
          60,
          38,
          <>
            {ghost(torsoDuck)}
            {at(-24, 0, leftFist, 0.6)}
            {at(24, 0, rightFist, 0.6)}
          </>,
        ),
      )}
    </>
  ),
  proof: (
    <>
      {path('M70 14C84 8 98 12 108 24', 'M110 14L108 25L97 23')}
      {moving('move-right', at(70, 58, guarded, 0.85))}
      {moving('move-incoming', at(24, 52, rightFist, 0.75))}
    </>
  ),
  'swing-forehand': forehand,
  'swing-backhand': flipped(forehand),
  toss: (
    <>
      {path('M96 76V18', 'M89 27L96 16L103 27')}
      <g className="cue-move move-toss-ball">{at(54, 34, ball)}</g>
      {moving('move-toss-hand', at(54, 70, freeHand, 0.95))}
    </>
  ),
  serve: (
    <>
      {path('M12 70V18', 'M6 27L12 16L18 27')}
      {path('M106 38C100 22 74 20 62 40', 'M61 29L62 41L73 37')}
      <g className="cue-move move-serve-ball">{at(32, 36, ball)}</g>
      <g className="cue-move move-serve-toss">{at(32, 70, freeHand, 0.8)}</g>
      {moving('move-serve-hit', at(88, 72, handRacket, 0.95))}
    </>
  ),
  // Arms only: the camera reads the shoulders' bounce and the arms, never the legs.
  run: (
    <>
      {path('M7 30V70', 'M2 38L7 28L12 38M2 62L7 72L12 62')}
      {path('M117 30V70', 'M112 38L117 28L122 38M112 62L117 72L122 62')}
      <g className="run-bob">
        {ghost(at(62, 52, torsoLean))}
        {moving('move-run-a', flipped(runArm))}
        {moving('move-run-b', runArm)}
      </g>
    </>
  ),
};

interface Props {
  cue: TutorialCueKind;
  state?: TutorialCueState;
  /** Show the movement for the other hand. */
  mirror?: boolean;
}

/** Animated guide for the movement a warm-up step asks for. Decorative: the banner says it in words. */
export function TutorialCue({ cue, state = 'idle', mirror = false }: Props) {
  const pearl = `pearl-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;
  return (
    <svg className={`tutorial-cue ${cue} is-${state}`} viewBox="0 0 124 100" aria-hidden="true">
      <linearGradient id={pearl} x1="0" y1="0" x2="0" y2="1">
        <stop className="pearl-top" offset="0.15" />
        <stop className="pearl-bottom" offset="1" />
      </linearGradient>
      <g fill={`url(#${pearl})`} transform={mirror ? 'translate(124 0) scale(-1 1)' : undefined}>
        {PICTOGRAMS[cue]}
      </g>
    </svg>
  );
}
