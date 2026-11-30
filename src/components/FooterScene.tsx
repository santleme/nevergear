import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { disposeObjectTree } from '../games/core/GameLoop';
import { CPU_MIIS } from '../miis/miiCatalog';
import { createMiiLights, createMiiModel } from '../miis/miiMesh';
import { siteMiiFromProfile } from '../miis/siteMii';
import { createFooterScenery, groundY } from './footerScenery';
import { edgeLane, poke, type Stroller, stepStroller, TRICK_SECONDS } from './footerStroll';

const SCALE = 36;
const MARGIN = 28;
const CAST = 5;
// Without the meadow the Miis stay at the two edges: two per side, one per side on narrow screens.
const EDGE_CAST = 4;
const NARROW = 640;
const FLOOR = 6;
const HIT_RADIUS = 34;

/** Catalog Miis walking on the footer landscape, or at its edges without one. Draws only while `active`. */
export default function FooterScene({ active, meadow = true }: { active: boolean; meadow?: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(active);
  const wakeRef = useRef<() => void>(() => {});

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return; // The footer works without its walkers.
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    host.append(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(...createMiiLights());
    const camera = new THREE.OrthographicCamera(0, 1, 1, 0, -500, 500);
    camera.position.z = 100;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');

    const actors = CPU_MIIS.slice(1, 1 + (meadow ? CAST : EDGE_CAST)).map((profile, index) => {
      const model = createMiiModel(siteMiiFromProfile(profile));
      model.root.scale.multiplyScalar(SCALE);
      scene.add(model.root);
      const stroller: Stroller = {
        x: 0,
        direction: index % 2 ? -1 : 1,
        trickFor: TRICK_SECONDS,
        trick: 'spin',
        cooldown: 0,
      };
      return { model, stroller, phase: index, index };
    });

    let width = 1;
    let height = 1;
    // Each Mii keeps to its own slice of the floor, so they spread out and never pile up.
    const lane = (index: number): [number, number] => {
      if (!meadow) return edgeLane(index, width, width < NARROW ? 1 : 2);
      const slice = (width - MARGIN * 2) / CAST;
      return [MARGIN + slice * index + 8, MARGIN + slice * (index + 1) - 8];
    };
    let scenery: ReturnType<typeof createFooterScenery> | null = null;
    let time = 0;
    const pointer = { x: -1e4, y: -1e4 };
    const ground = (x: number) => (meadow ? groundY(x, width) : FLOOR);
    const feet = (x: number) => height - (ground(x) + SCALE);
    const draw = (dt: number) => {
      time += dt;
      for (const [i, cloud] of (scenery?.clouds ?? []).entries())
        cloud.position.x += Math.sin(time * 0.12 + i * 2) * dt * 3;
      for (const actor of actors) {
        const { model, stroller } = actor;
        const distance = Math.hypot(pointer.x - stroller.x, pointer.y - feet(stroller.x));
        if (!still.matches) stepStroller(stroller, dt, lane(actor.index), distance);
        const busy = stroller.trickFor < TRICK_SECONDS;
        const t = busy ? stroller.trickFor / TRICK_SECONDS : 0;
        if (!busy && !still.matches) actor.phase += dt * 7;
        model.pose(actor.phase, busy || still.matches ? 0 : 1);
        model.wave(busy && stroller.trick === 'wave' ? t : 0);
        const hop = busy && stroller.trick === 'jump' ? Math.abs(Math.sin(t * Math.PI * 2)) * 22 : 0;
        // Face the pointer during a trick, the direction of travel otherwise.
        let yaw = still.matches ? 0 : stroller.direction * 1.1;
        if (busy) yaw = THREE.MathUtils.clamp((pointer.x - stroller.x) / 120, -0.6, 0.6);
        if (busy && stroller.trick === 'spin') yaw = t * Math.PI * 2;
        model.root.rotation.set(0.12, yaw, 0);
        model.root.position.set(stroller.x, ground(stroller.x) - 4 + hop, 20);
      }
      renderer.render(scene, camera);
    };

    let placed = false;
    const resize = () => {
      width = host.clientWidth || 1;
      height = host.clientHeight || 1;
      renderer.setSize(width, height, false);
      camera.right = width;
      camera.top = height;
      camera.updateProjectionMatrix();
      if (scenery) {
        scene.remove(scenery.root);
        disposeObjectTree(scenery.root);
      }
      if (meadow) {
        scenery = createFooterScenery(width, height);
        scene.add(scenery.root);
      }
      for (const actor of actors) actor.model.root.visible = meadow || width >= NARROW || actor.index < 2;
      for (const actor of actors) {
        const [min, max] = lane(actor.index);
        actor.stroller.x = placed
          ? Math.min(max, Math.max(min, actor.stroller.x))
          : min + (max - min) * (actor.index % 2 ? 0.7 : 0.3);
      }
      placed = true;
      draw(0);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    const move = (event: PointerEvent) => {
      const box = host.getBoundingClientRect();
      pointer.x = event.clientX - box.left;
      pointer.y = event.clientY - box.top;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerdown', move);

    const under = (event: MouseEvent) => {
      const box = host.getBoundingClientRect();
      const x = event.clientX - box.left;
      const y = event.clientY - box.top;
      return actors.find(
        (actor) =>
          actor.model.root.visible && Math.hypot(x - actor.stroller.x, y - feet(actor.stroller.x)) < HIT_RADIUS,
      );
    };
    const hover = (event: PointerEvent) => {
      host.style.cursor = under(event) ? 'pointer' : '';
    };
    const click = (event: MouseEvent) => {
      const actor = under(event);
      if (actor && !still.matches) poke(actor.stroller);
    };
    host.addEventListener('pointermove', hover);
    host.addEventListener('click', click);

    let frame = 0;
    let previous = 0;
    const tick = (now: number) => {
      draw(Math.min(0.05, (now - previous) / 1000));
      previous = now;
      frame = activeRef.current && !still.matches ? requestAnimationFrame(tick) : 0;
    };
    wakeRef.current = () => {
      if (frame || !activeRef.current || still.matches) return;
      previous = performance.now();
      frame = requestAnimationFrame(tick);
    };
    wakeRef.current();

    return () => {
      wakeRef.current = () => {};
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', move);
      host.removeEventListener('pointermove', hover);
      host.removeEventListener('click', click);
      disposeObjectTree(scene);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [meadow]);

  useEffect(() => {
    activeRef.current = active;
    wakeRef.current();
  }, [active]);

  return <div ref={hostRef} className="site-footer-scene" aria-hidden="true" />;
}
