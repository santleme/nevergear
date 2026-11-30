import { useState } from 'react';

// To use your own GIF, replace public/images/under-construction.gif or point this elsewhere.
const GIF_SRC = '/images/under-construction.gif';
const STILL_SRC = '/images/under-construction-still.png';

/** Pixel "under construction" digger, with an inline SVG if the GIF cannot be loaded. */
export default function ConstructionSign() {
  const [failed, setFailed] = useState(false);
  return (
    <span className="uc-sign" aria-hidden="true">
      {failed ? (
        <DiggingFallback />
      ) : (
        <picture>
          <source media="(prefers-reduced-motion: reduce)" srcSet={STILL_SRC} />
          <img src={GIF_SRC} alt="" width={48} height={48} onError={() => setFailed(true)} />
        </picture>
      )}
    </span>
  );
}

/** Two-frame pixel digger. */
function DiggingFallback() {
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" width="48" height="48" shapeRendering="crispEdges">
      <path d="M6 28h3v-7h-3zM13 22h2v6h-2zM8 18h5v5H8zM2 29h28v1H2zM18 29l6-5 5 5z" />
      <g className="uc-frame-a">
        <path d="M9 5h6v2H9zM8 7h8v1H8zM10 8h4v4h-4zM9 12h4v7H9zM12 13h5v2h-5zM15 12h2v2h-2zM17 14h2v2h-2zM19 16h2v2h-2zM21 18h4v3h-4z" />
      </g>
      <g className="uc-frame-b">
        <path d="M12 8h6v2h-6zM11 10h8v1h-8zM13 11h4v4h-4zM10 15h4v5h-4zM14 17h4v2h-4zM16 18h2v2h-2zM18 20h2v2h-2zM20 22h2v3h-2zM21 25h4v3h-4z" />
      </g>
    </svg>
  );
}
