import * as THREE from 'three';

/** One shared, bounded draw call for footfalls and the player's finish celebration. */
const CAPACITY = 120;
const HIDDEN = -1000;
interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  r: number;
  g: number;
  b: number;
}
interface EffectRunner {
  x: number;
  z: number;
  phase: number;
  speed: number;
}

export class RaceEffects {
  readonly points: THREE.Points;
  private readonly positions = new Float32Array(CAPACITY * 3);
  private readonly colors = new Float32Array(CAPACITY * 3);
  private readonly particles: (Particle | undefined)[] = new Array(CAPACITY);
  private readonly lastSteps: number[] = [];
  private cursor = 0;
  private serial = 0;
  private quality = 0;
  private finished = false;

  constructor(scene: THREE.Scene) {
    this.positions.fill(HIDDEN);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        size: 0.16,
        vertexColors: true,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      }),
    );
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  setQuality(tier: number): void {
    this.quality = tier;
  }

  /** Called on fixed simulation steps. Particles are visual only and never affect race state. */
  update(dt: number, racing: boolean, runners: readonly EffectRunner[], playerFinished: boolean): void {
    for (let i = 0; i < runners.length; i += 1) {
      const runner = runners[i]!;
      const step = Math.floor(runner.phase / Math.PI);
      const previous = this.lastSteps[i];
      this.lastSteps[i] = step;
      if (racing && previous !== undefined && step !== previous && runner.speed > 2 && (this.quality < 2 || i === 0)) {
        this.emit(runner.x, 0.12, runner.z, i === 0 ? 0x7ad8ff : 0xffc9a4, 2, false);
      }
    }
    if (playerFinished && !this.finished && runners[0]) {
      this.finished = true;
      this.emit(runners[0].x, 1, runners[0].z, 0xffdc70, this.quality === 0 ? 32 : 16, true);
    }
    for (let i = 0; i < CAPACITY; i += 1) {
      const p = this.particles[i];
      if (!p) continue;
      p.age += dt;
      const offset = i * 3;
      if (p.age >= p.life) {
        this.particles[i] = undefined;
        this.positions[offset + 1] = HIDDEN;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 2 * dt;
      this.positions[offset] = p.x;
      this.positions[offset + 1] = p.y;
      this.positions[offset + 2] = p.z;
      const fade = (1 - p.age / p.life) ** 2;
      this.colors[offset] = p.r * fade;
      this.colors[offset + 1] = p.g * fade;
      this.colors[offset + 2] = p.b * fade;
    }
    this.points.geometry.getAttribute('position').needsUpdate = true;
    this.points.geometry.getAttribute('color').needsUpdate = true;
  }

  private emit(x: number, y: number, z: number, color: number, count: number, celebration: boolean): void {
    for (let i = 0; i < count; i += 1) {
      // Deterministic variation avoids introducing randomness into race simulation or tests.
      const n = this.serial++;
      const angle = n * 2.399963;
      const spread = celebration ? 2.1 : 0.28;
      const life = celebration ? 0.9 + (n % 5) * 0.1 : 0.3 + (n % 3) * 0.05;
      this.particles[this.cursor] = {
        x,
        y,
        z,
        vx: Math.cos(angle) * spread,
        vy: celebration ? 1.8 + (n % 4) * 0.3 : 0.35,
        vz: Math.sin(angle) * spread,
        age: 0,
        life,
        r: ((color >> 16) & 255) / 255,
        g: ((color >> 8) & 255) / 255,
        b: (color & 255) / 255,
      };
      this.cursor = (this.cursor + 1) % CAPACITY;
    }
  }
}
