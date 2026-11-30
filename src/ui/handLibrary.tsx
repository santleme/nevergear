/**
 * Original 2D hand poses for the warm-up guides. Every pose is centred on (0, 0), spans about
 * 50 × 60 units, and draws shapes only: pearl fill, outline colour and width come from `arena.css`,
 * so all poses share one finish. Hands are drawn palm forward with the thumb on the left, which on
 * screen (a mirror) reads as the player's right hand; mirror a pose for the left one.
 */

/** Four fingers and a thumb, spread just enough to be counted. */
export const palmOpen = (
  <g>
    <path d="M-10 29C-10 23-12 19-15 15L-23 4C-26-1-21-6-17-2L-12 4V-17C-12-23-5-23-5-17V-4V-23C-5-29 2-29 2-23V-4V-20C2-26 9-26 9-20V-3V-12C9-18 16-18 16-12V8C16 17 11 21 11 29Z" />
    <path className="hand-crease" d="M-8 8C-3 10-2 15-3 20" />
  </g>
);

/** Fingers loose and slightly curled, thumb resting. */
export const handRelaxed = (
  <g>
    <path d="M-9 29C-9 23-12 20-14 16L-20 7C-22 2-17-1-14 3L-11 7V-8C-11-14-4-14-4-8V-3V-14C-4-20 3-20 3-14V-3V-12C3-18 10-18 10-12V-2V-6C10-12 16-11 16-5V9C16 17 11 22 11 29Z" />
    <path className="hand-crease" d="M-7 9C-2 11-1 15-2 20" />
  </g>
);

/** Four curled fingers seen from the front with the thumb folded across them. */
export const fistClosed = (
  <g>
    <path d="M-10 25V18C-16 14-17 8-17 0V-10C-17-17-9-17-9-11C-9-19 0-19 0-12C0-19 9-18 9-11C9-16 17-15 17-8V6C17 12 14 16 10 19V25Z" />
    <path className="hand-crease" d="M-9-11V-2M0-12V-2M9-11V-2" />
    <path d="M-17 0C-9-2 2 0 6 4C10 8 6 13 1 11C-4 9-10 10-15 11" />
  </g>
);

/** A clean racket, its grip held at (0, 0) by four wrapped fingers and the thumb. */
export const handRacket = (
  <g>
    <ellipse cx="0" cy="-34" rx="15" ry="19" />
    <ellipse className="racket-bed" cx="0" cy="-34" rx="10.5" ry="14.5" />
    <path className="racket-string" d="M-7-34H7M0-46V-22" />
    <path className="racket-shaft" d="M-7-18L0-10L7-18M0-10V16" />
    <path d="M-1 15L2 27Q3 30 6 30H12Q15 30 14 27L12 14Z" />
    <path d="M-8-6C-12-6-12 0-8 0C-12 0-12 6-8 6C-12 6-12 12-8 12C-12 12-11 18-6 18H7C12 18 13 13 13 7V-1C13-5 9-7 5-6Z" />
    <path className="hand-crease" d="M-8 0H4M-8 6H4M-8 12H4" />
    <path d="M13 1C9-8-1-8-3-3C-4 2 3 3 6 5" />
  </g>
);

/** Thumb and index touching, the other three fingers raised. */
export const handPinch = (
  <g>
    <path d="M-9 29C-9 23-12 19-15 15L-22 3C-26-4-23-12-17-14C-11-16-6-12-5-6V-22C-5-28 2-28 2-22V-4V-20C2-26 9-26 9-20V-3V-13C9-19 16-19 16-13V8C16 17 11 21 11 29Z" />
    <path d="M-16-7C-12-10-9-6-9-1C-9 4-14 6-16 2C-18-1-18-5-16-7Z" className="hand-hole" />
  </g>
);

/** Index extended, the rest curled under the thumb. */
export const handPoint = (
  <g>
    <path d="M-9 27V20C-15 16-16 10-16 3V-4C-16-9-12-10-10-8V-23C-10-30-1-30-1-23V-6C0-12 7-11 7-5C8-10 15-9 15-3V8C15 14 12 18 10 21V27Z" />
    <path className="hand-crease" d="M-1-6V3M7-5V3" />
    <path d="M-16 5C-9 2 0 3 4 7C7 11 3 15-2 13C-6 11-10 12-13 13" />
  </g>
);

/** The hand edge-on: a mitten profile with the thumb in front. */
export const handSide = (
  <g>
    <path d="M-7 29V17C-10 12-10 6-9 0L-8-20C-8-29 5-29 6-20L8 4C9 14 7 19 7 29Z" />
    <path d="M-9 14C-17 8-18-2-14-6C-10-9-7-5-6 0L-3 9" />
    <path className="hand-crease" d="M-1-22V-4" />
  </g>
);

/** An open palm tipped to one side. */
export const handTilt = <g transform="rotate(22)">{palmOpen}</g>;

/** A symmetric pair, `gap` units apart from the centre line to each hand's centre. */
export const twoHands = (pose: React.ReactNode, gap = 24) => (
  <>
    <g transform={`translate(${-gap} 0) scale(-1 1)`}>{pose}</g>
    <g transform={`translate(${gap} 0)`}>{pose}</g>
  </>
);

const bust = (
  <>
    <circle cx="0" cy="-20" r="13" />
    <path d="M-23 30C-23 6-14-3 0-3C14-3 23 6 23 30Z" />
  </>
);

/** Head and shoulders, hips at y = 30: rotate about the hips to show a lean. */
export const torsoLean = (
  <g>
    {bust}
    <path className="hand-crease" d="M0 2V26" />
  </g>
);

/** Head and shoulders with bent arms, for moving the whole upper body down. */
export const torsoDuck = (
  <g>
    <path d="M-16 8C-24 12-32 20-31 26C-30 31-24 32-20 29L-10 21L-15 15L-23 23L-17 8Z" />
    <path d="M16 8C24 12 32 20 31 26C30 31 24 32 20 29L10 21L15 15L23 23L17 8Z" />
    {bust}
  </g>
);

/**
 * The right arm of a runner, elbow bent, ending in a relaxed hand. Unlike the poses above it keeps
 * its place beside `torsoLean` centred on (62, 52): its shoulder is near (73, 52).
 */
export const runArm = (
  <g>
    <path d="M73 47C80 49 87 58 92 68L93 59C93 55 94 54 98 54C102 54 104 56 103 60L101 76C100 83 93 85 88 80C83 73 77 63 71 58C67 54 68 46 73 47Z" />
    <g transform="translate(98 46) scale(.55)">{handRelaxed}</g>
  </g>
);
