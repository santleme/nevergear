import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { disposeObjectTree } from '../games/core/GameLoop';
import { useLang } from '../i18n';
import { NerveGearOrbit } from '../lib/nerveGearOrbit';
import { createNerveGear } from './nerveGearMesh';
import VisionGearFallback from './VisionGearFallback';

function createLabelTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.lineJoin = 'round';
  context.lineCap = 'round';
  context.strokeStyle = '#101827';
  context.lineWidth = 16;
  const x = 112;
  const y = 42;
  const h = 86;
  const w = 54;
  // Procedural facsimile lettering: three simple mark shapes, not a copied bitmap.
  context.beginPath();
  context.moveTo(x, y + h); context.lineTo(x, y); context.lineTo(x + w, y + h); context.lineTo(x + w, y);
  context.moveTo(x + 78, y); context.lineTo(x + 104, y + h); context.lineTo(x + 132, y);
  context.moveTo(x + 220, y + 8); context.lineTo(x + 176, y + 8); context.lineTo(x + 176, y + h - 4); context.lineTo(x + 220, y + h - 4); context.lineTo(x + 220, y + 54); context.lineTo(x + 198, y + 54);
  context.stroke();
  context.fillStyle = '#101827';
  context.font = '700 28px ui-monospace, SFMono-Regular, Menlo, monospace';
  context.letterSpacing = '7px';
  context.fillText('NERVEGEAR', 112, 174);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createLedLabelTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 160;
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  context.fillStyle = '#eaf6ff';
  context.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  context.textAlign = 'center';
  context.fillText('POW', 64, 32);
  context.fillText('WAN', 64, 82);
  context.fillText('BLK', 64, 132);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createContactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  const gradient = context.createRadialGradient(128, 64, 8, 128, 64, 118);
  gradient.addColorStop(0, 'rgba(16, 22, 35, .24)');
  gradient.addColorStop(0.55, 'rgba(16, 22, 35, .11)');
  gradient.addColorStop(1, 'rgba(16, 22, 35, 0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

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
    const gear = createNerveGear({ labelTexture: createLabelTexture(), ledLabelTexture: createLedLabelTexture() });
    gear.group.rotation.y = -0.56;
    gear.group.rotation.x = 0.03;
    gear.group.scale.setScalar(0.92);
    pivot.add(gear.group);
    scene.add(pivot);

    scene.add(new THREE.HemisphereLight(0xfff0d0, 0x273149, 0.78));
    const key = new THREE.DirectionalLight(0xffe0b8, 1.72);
    key.position.set(-3.4, 4.3, 4.4);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x91b7ff, 0.55);
    fill.position.set(3.4, 0.8, 3.2);
    scene.add(fill);
    const rimLight = new THREE.DirectionalLight(0xe6efff, 1.15);
    rimLight.position.set(0.8, 2.1, -3.4);
    scene.add(rimLight);
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.9, 1.35),
      new THREE.MeshBasicMaterial({ map: createContactShadowTexture(), transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = -1.24;
    scene.add(shadow);

    const orbit = new NerveGearOrbit();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let drag: { id: number; x: number; y: number; time: number } | undefined;
    let frame = 0;
    let visible = true;
    let contextLost = false;
    let disposed = false;
    let lastTime = 0;

    const blocked = () => disposed || contextLost || !visible || document.hidden || document.body.classList.contains('intro-active');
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
      renderer.render(scene, camera);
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
      camera.aspect = width / height;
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
        ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.16], ArrowDown: [0, 0.16],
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
      ['pointerdown', onPointerDown], ['pointermove', onPointerMove], ['pointerup', endDrag], ['pointercancel', endDrag],
      ['pointerleave', onPointerLeave], ['keydown', onKeyDown], ['webglcontextlost', onContextLost], ['webglcontextrestored', onContextRestored],
    ] as Array<[string, EventListener]>;
    for (const [type, listener] of listeners) canvas.addEventListener(type, listener);

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    const intersectionObserver = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      wake();
    }, { rootMargin: '120px' });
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
