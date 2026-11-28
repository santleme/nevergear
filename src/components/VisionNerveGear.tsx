import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { disposeObjectTree } from '../games/core/GameLoop';
import { useLang } from '../i18n';
import { NerveGearOrbit } from '../lib/nerveGearOrbit';
import { createNerveGearAsciiPass } from './nerveGearAsciiPass';
import { createNerveGear } from './nerveGearMesh';
import VisionGearFallback from './VisionGearFallback';

export default function VisionNerveGear() {
  const { tr } = useLang();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [noWebgl, setNoWebgl] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setNoWebgl(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 40);
    camera.position.set(0, 0.34, 5.1);
    camera.lookAt(0, 0, 0);

    const pivot = new THREE.Group();
    const gear = createNerveGear();
    gear.group.rotation.y = -0.55;
    gear.group.rotation.x = 0.03;
    gear.group.scale.setScalar(1.02);
    pivot.add(gear.group);
    scene.add(pivot);
    const ascii = createNerveGearAsciiPass(renderer, () => wake());

    scene.add(new THREE.HemisphereLight(0xeaf3ff, 0x182542, 0.48));
    const key = new THREE.DirectionalLight(0xfff1df, 2.05);
    key.position.set(-3.4, 4.3, 4.4);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xc7d8ff, 0.9);
    fill.position.set(3.4, 0.8, 3.2);
    scene.add(fill);
    const rimLight = new THREE.DirectionalLight(0xffffff, 1.85);
    rimLight.position.set(0.8, 2.1, -3.4);
    scene.add(rimLight);
    const orbit = new NerveGearOrbit();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let drag: { id: number; x: number; y: number; time: number } | undefined;
    let frame = 0;
    let visible = true;
    let contextLost = false;
    let disposed = false;
    let lastTime = 0;

    const blocked = () =>
      disposed || contextLost || !visible || document.hidden || document.body.classList.contains('intro-active');
    const render = (now: number) => {
      const dt = lastTime ? Math.min(0.05, Math.max(0, (now - lastTime) / 1000)) : 0;
      lastTime = now;
      const sample = orbit.step(dt);
      const idleYaw = reducedMotion.matches ? 0 : Math.sin(now * 0.00042) * 0.045;
      pivot.rotation.set(sample.pitch, sample.yaw + idleYaw, 0);
      pivot.position.y = reducedMotion.matches ? 0 : Math.sin(now * 0.0011) * 0.028;
      gear.setBrainLink(reducedMotion.matches ? 0.25 : sample.activity01);
      const network = gear.statusLights.network.material as THREE.MeshStandardMaterial;
      network.emissiveIntensity = reducedMotion.matches ? 0.72 : 0.62 + Math.sin(now * 0.0022) * 0.22;
      ascii.render(scene, camera);
    };
    const tick = (now: number) => {
      frame = 0;
      if (blocked()) return;
      render(now);
      if (!reducedMotion.matches) wake();
    };
    const wake = () => {
      if (!frame && !blocked()) frame = requestAnimationFrame(tick);
    };

    const resize = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      ascii.setSize(width);
      camera.aspect = width / height;
      const fitScale = Math.max(1, 1.16 / camera.aspect);
      camera.position.z = 5.1 * fitScale;
      camera.updateProjectionMatrix();
      wake();
    };

    const hoverFrom = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      orbit.setHover((event.clientX - box.left) / box.width - 0.5, (event.clientY - box.top) / box.height - 0.5);
      wake();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
      orbit.beginDrag();
      canvas.classList.add('is-dragging');
      canvas.setPointerCapture(event.pointerId);
      wake();
    };
    const onPointerMove = (event: PointerEvent) => {
      if (drag?.id === event.pointerId) {
        const elapsed = Math.max(1, event.timeStamp - drag.time);
        orbit.dragBy(event.clientX - drag.x, event.clientY - drag.y, elapsed);
        drag = { id: drag.id, x: event.clientX, y: event.clientY, time: event.timeStamp };
      } else if (event.pointerType === 'mouse' && !reducedMotion.matches) {
        hoverFrom(event);
      }
      wake();
    };
    const endDrag = () => {
      if (!drag) return;
      drag = undefined;
      orbit.endDrag();
      canvas.classList.remove('is-dragging');
      wake();
    };
    const onPointerLeave = () => {
      if (!drag) orbit.clearHover();
      wake();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const steps: Record<string, [number, number]> = {
        ArrowLeft: [-0.2, 0],
        ArrowRight: [0.2, 0],
        ArrowUp: [0, -0.16],
        ArrowDown: [0, 0.16],
      };
      if (event.key === 'Home' || event.key === '0') {
        event.preventDefault();
        orbit.reset();
      } else {
        const step = steps[event.key];
        if (!step) return;
        event.preventDefault();
        orbit.nudge(step[0], step[1]);
      }
      wake();
    };
    const onContextLost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const onContextRestored = () => {
      contextLost = false;
      wake();
    };

    const listeners = [
      ['pointerdown', onPointerDown],
      ['pointermove', onPointerMove],
      ['pointerup', endDrag],
      ['pointercancel', endDrag],
      ['pointerleave', onPointerLeave],
      ['keydown', onKeyDown],
      ['webglcontextlost', onContextLost],
      ['webglcontextrestored', onContextRestored],
    ] as Array<[string, EventListener]>;
    for (const [type, listener] of listeners) canvas.addEventListener(type, listener);

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        wake();
      },
      { rootMargin: '120px' },
    );
    intersectionObserver.observe(canvas);
    const bodyObserver = new MutationObserver(wake);
    bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', wake);
    reducedMotion.addEventListener('change', wake);
    resize();

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      bodyObserver.disconnect();
      document.removeEventListener('visibilitychange', wake);
      reducedMotion.removeEventListener('change', wake);
      for (const [type, listener] of listeners) canvas.removeEventListener(type, listener);
      disposeObjectTree(scene);
      ascii.dispose();
      renderer.dispose();
    };
  }, []);

  if (noWebgl) return <VisionGearFallback />;
  return (
    <canvas
      ref={canvasRef}
      className="vision-gear-canvas"
      role="img"
      tabIndex={0}
      aria-label={tr(
        'Gire o NerveGear: arraste com o mouse ou use as setas do teclado. Home ou zero recentraliza.',
        'Rotate the NerveGear: drag with the mouse or use the arrow keys. Home or zero recenters it.',
      )}
    />
  );
}
