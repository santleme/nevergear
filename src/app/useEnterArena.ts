import { type MouseEvent, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { runWarp } from '../lib/warp';
import { useSiteHand } from './SiteHandContext';

/** Click handler for links into the arena: warp tunnel, then `/app`. `beforeLeave` releases page-owned resources. */
export function useEnterArena(beforeLeave?: () => void) {
  const navigate = useNavigate();
  const { stopCamera } = useSiteHand();
  const stopWarp = useRef<() => void>(() => undefined);
  useEffect(
    () => () => {
      stopWarp.current();
      document.body.classList.remove('is-falling');
    },
    [],
  );

  return (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (document.body.classList.contains('is-falling')) return;
    // The arena claims the camera and its own MediaPipe worker.
    stopCamera();
    beforeLeave?.();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      navigate('/app');
      return;
    }
    document.body.classList.add('is-falling');
    stopWarp.current = runWarp(() => {
      navigate('/app');
      // The arena is already covered by the white flash on mount; release the tunnel only then.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          stopWarp.current();
          document.body.classList.remove('is-falling');
        }),
      );
    });
  };
}
