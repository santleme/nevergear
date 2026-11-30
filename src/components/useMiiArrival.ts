import { type RefObject, useEffect, useState } from 'react';

// One welcome per page load: scrolling or navigating back shows the finished scene.
let welcomed = false;

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** `staged` is false when the scene should simply be shown; `arrived` starts the entrance. */
export function useMiiArrival(section: RefObject<HTMLElement | null>) {
  const [staged] = useState(() => !welcomed && !reducedMotion() && typeof IntersectionObserver !== 'undefined');
  const [arrived, setArrived] = useState(!staged);
  useEffect(() => {
    const element = section.current;
    if (!staged || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        welcomed = true;
        setArrived(true);
        observer.disconnect();
      },
      // The section top has to climb past the lower third of the screen.
      { rootMargin: '0px 0px -35% 0px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [section, staged]);
  return { staged, arrived };
}
