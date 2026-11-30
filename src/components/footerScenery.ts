import * as THREE from 'three';

/** Ground height in px for the footer meadow; walkers stand on this curve. */
export const groundY = (x: number, width: number) => 30 + 9 * Math.sin((x / Math.max(1, width)) * Math.PI * 3 + 0.6);

// Back to front: base height, swell, waves across the width, phase, depth (z), crest, body, foot.
const LAYERS = [
  [78, 22, 1.7, 0.4, -230, '#dcf3e4', '#b9e3cd', '#d5efe4'],
  [60, 18, 2.4, 2.6, -190, '#cdeec2', '#99d4a4', '#c3e7cc'],
  [45, 13, 3.1, 4.4, -150, '#bde89a', '#78c77e', '#b0dfb2'],
] as const;

/** A strip from the floor to a curved crest, shaded lit crest → body → soft foot. */
function hillStrip(width: number, crest: (x: number) => number, [top, body, foot]: readonly [string, string, string]) {
  const steps = 96;
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const tones = [top, body, foot].map((tone) => new THREE.Color(tone));
  for (let i = 0; i <= steps; i++) {
    const x = (i / steps) * width;
    const y = crest(x);
    [y, y * 0.68, 0].forEach((vertexY, row) => {
      positions.push(x, vertexY, 0);
      colors.push(tones[row].r, tones[row].g, tones[row].b);
    });
    if (i === steps) continue;
    const a = i * 3;
    for (const row of [0, 1]) index.push(a + row, a + row + 1, a + row + 3, a + row + 3, a + row + 1, a + row + 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}

/** Deterministic scatter, so a resize does not reshuffle the meadow. */
const scatter = (i: number, salt: number) => {
  const value = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
};

/** Layered rolling hills, a meadow with grass tufts and small flowers, and a few clouds (px, origin bottom left). */
export function createFooterScenery(width: number, height: number) {
  const root = new THREE.Group();
  const sphere = new THREE.SphereGeometry(1, 24, 16);

  for (const [base, swell, waves, phase, z, top, body, foot] of LAYERS) {
    const crest = (x: number) => {
      const turn = (x / Math.max(1, width)) * Math.PI * waves + phase;
      return base + swell * Math.sin(turn) + swell * 0.3 * Math.sin(turn * 2.3 + 1);
    };
    const hill = hillStrip(width, crest, [top, body, foot]);
    hill.position.z = z;
    root.add(hill);
  }

  const meadow = hillStrip(width, (x) => groundY(x, width), ['#b4e66f', '#68bf58', '#c4e8bd']);
  meadow.position.z = -60;
  root.add(meadow);

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const sprinkle = (
    geometry: THREE.BufferGeometry,
    count: number,
    z: number,
    tones: string[],
    place: (i: number, x: number) => void,
  ) => {
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), count);
    for (let i = 0; i < count; i++) {
      const x = ((i + scatter(i, z)) / count) * width;
      place(i, x);
      dummy.position.z = z;
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, tint.set(tones[i % tones.length]));
    }
    root.add(mesh);
  };
  const blade = new THREE.ConeGeometry(1, 1, 5).translate(0, 0.5, 0);
  sprinkle(blade, Math.round(width / 5), -45, ['#5fb450', '#78c95c', '#94d96a'], (i, x) => {
    dummy.position.set(x, groundY(x, width) - 4 - scatter(i, 2) * 12, 0);
    dummy.rotation.set(0, 0, (scatter(i, 3) - 0.5) * 0.7);
    dummy.scale.set(1.8, 5 + scatter(i, 4) * 6, 1.8);
  });
  sprinkle(sphere, Math.round(width / 46), -35, ['#ffffff', '#fff1a8', '#ffffff', '#bfeaff'], (i, x) => {
    dummy.position.set(x, groundY(x, width) * (0.45 + scatter(i, 5) * 0.45), 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1.4 + scatter(i, 6) * 1.1);
  });

  const white = new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#8fa9b8', emissiveIntensity: 0.35 });
  const clouds = [0.17, 0.6, 0.83].map((at, index) => {
    const cloud = new THREE.Group();
    for (const [x, y, r] of [
      [-22, 0, 13],
      [-4, 7, 19],
      [18, 2, 15],
      [34, -3, 9],
    ]) {
      const puff = new THREE.Mesh(sphere, white);
      puff.scale.set(r, r * 0.72, r * 0.6);
      puff.position.set(x, y, 0);
      cloud.add(puff);
    }
    cloud.position.set(at * width, height - 34 - (index % 2) * 18, -150);
    cloud.scale.setScalar(index === 1 ? 0.75 : 1);
    root.add(cloud);
    return cloud;
  });

  return { root, clouds };
}
