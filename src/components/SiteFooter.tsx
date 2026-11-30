import { lazy, type PointerEvent, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLang } from '../i18n';

const FooterScene = lazy(() => import('./FooterScene'));

const BUBBLES = [1, 2, 3, 4, 5, 6, 7] as const;
const RETURN_MS = 3500;
/** Gaps between the letters of nevergear-logo.webp, in % of its width. */
const LETTER_CUTS = [0, 15.58, 26.58, 36.17, 47.17, 53.83, 67.33, 77.92, 89.08, 100];
const REACH = 100;

function Bubble({ id }: { id: number }) {
  const [popped, setPopped] = useState(false);
  useEffect(() => {
    if (!popped) return;
    const timer = window.setTimeout(() => setPopped(false), RETURN_MS);
    return () => window.clearTimeout(timer);
  }, [popped]);
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      className={`footer-bubble footer-bubble-${id}${popped ? ' is-popped' : ''}`}
      onClick={() => setPopped(true)}
    >
      <span />
    </button>
  );
}

/**
 * The closing scene of the top-level site pages. `full` has the slogan, logo, bubbles, a 3D meadow with Miis and one line of
 * links; `minimal` keeps a small logo, stacked links and Miis walking at the two edges, with no kicker or meadow.
 */
export default function SiteFooter({ variant = 'full' }: { variant?: 'full' | 'minimal' }) {
  const minimal = variant === 'minimal';
  const { tr } = useLang();
  const ref = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting);
      setInView(visible);
      if (visible) setSeen(true);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Bubbles drift away from a nearby pointer.
  const nudge = (event: PointerEvent<HTMLElement>) => {
    for (const bubble of event.currentTarget.querySelectorAll<HTMLElement>('.footer-bubble')) {
      const box = bubble.getBoundingClientRect();
      const dx = box.left + box.width / 2 - event.clientX;
      const dy = box.top + box.height / 2 - event.clientY;
      const distance = Math.hypot(dx, dy) || 1;
      const push = distance < REACH ? ((REACH - distance) / REACH) * 14 : 0;
      bubble.style.translate = `${(dx / distance) * push}px ${(dy / distance) * push}px`;
    }
  };

  const toTop = () => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduced ? 'instant' : 'smooth' });
  };

  const copyright = <small>© {new Date().getFullYear()} NeverGear</small>;

  return (
    <footer
      ref={ref}
      className={`site-footer${minimal ? ' is-minimal' : ''}`}
      data-seen={seen}
      data-active={inView}
      onPointerMove={nudge}
    >
      {BUBBLES.map((id) => (
        <Bubble key={id} id={id} />
      ))}
      <div className="site-footer-content">
        {!minimal && (
          <p className="footer-kicker" lang="en">
            The future is in your hands.
          </p>
        )}
        {/* Layers cut from nevergear-logo.webp: a static sticker base and one image per letter. */}
        <span className="footer-logo" role="img" aria-label="NeverGear">
          <img className="brand-logo" src="/images/logo-letters/base.webp" alt="" width={1200} height={234} />
          {LETTER_CUTS.slice(0, -1).map((from, index) => {
            const size = LETTER_CUTS[index + 1] - from;
            return (
              <span className="footer-letter" key={from} style={{ left: `${from}%`, width: `${size}%` }}>
                <img
                  src={`/images/logo-letters/${index}.webp`}
                  alt=""
                  style={{ width: `${10000 / size}%`, left: `${(-from / size) * 100}%` }}
                />
              </span>
            );
          })}
        </span>
        <p className="footer-line">
          {tr('Uma nova forma de interagir com o mundo.', 'A new way to interact with the world.')}
        </p>
      </div>
      <div className="site-footer-stage">
        {seen && (
          <Suspense fallback={null}>
            <FooterScene active={inView} meadow={!minimal} />
          </Suspense>
        )}
      </div>
      <div className="site-footer-bar">
        <nav aria-label={tr('Links do rodapé', 'Footer links')}>
          <Link to="/vision">vision</Link>
          <Link to="/papers">papers</Link>
          <Link to="/product">product</Link>
        </nav>
        {!minimal && copyright}
        <button type="button" onClick={toTop}>
          <span aria-hidden="true">↑</span> {tr('Voltar ao topo', 'Back to top')}
        </button>
        {minimal && copyright}
      </div>
    </footer>
  );
}
