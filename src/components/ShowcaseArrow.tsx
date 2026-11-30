// Original 8-bit console-style arrows from one gameplay video to the next, hopping in sequence.
const BODY = 'M0 3h6v-3h1v1h1v1h1v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-1v1h-1v1h-1v-3h-6z';
const SHINE = 'M0 3h6v-3h1v1h1v1h1v1h1v1h1v1h-1v-1h-1v-1h-1v-1h-1v-1h-1v3h-6z';
const SHADE = 'M0 7h7v3h1v-1h1v-1h1v-1h1v-1h1v1h-1v1h-1v1h-1v1h-1v1h-1v-3h-7z';

export default function ShowcaseArrow({ flip }: { flip: boolean }) {
  return (
    <svg
      className={flip ? 'showcase-arrow is-flipped' : 'showcase-arrow'}
      viewBox="0 0 48 17"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {[0, 1, 2].map((step) => (
        <g key={step} transform={`translate(${2 + step * 16} ${2 + step * 2})`}>
          <g className="sa-hop" style={{ animationDelay: `${step * 0.2}s` }}>
            <path className="sa-body" d={BODY} />
            <path className="sa-shine" d={SHINE} />
            <path className="sa-shade" d={SHADE} />
          </g>
        </g>
      ))}
    </svg>
  );
}
