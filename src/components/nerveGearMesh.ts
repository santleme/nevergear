import * as THREE from 'three';

export type NerveGearStatusLight = 'power' | 'network' | 'brain';

export type NerveGearModel = {
  group: THREE.Group;
  shell: THREE.Mesh;
  visor: THREE.Mesh;
  rim: THREE.Mesh;
  cable: THREE.Mesh;
  statusLights: Record<NerveGearStatusLight, THREE.Mesh>;
  setBrainLink: (intensity01: number) => void;
};

type Rgb = { r: number; g: number; b: number };

const RADIAL_SEGMENTS = 18;
const RINGS = 10;

const PROFILE: Array<[number, number, number]> = [
  [0, 0.08, 1.12],
  [0.18, 0.68, 0.96],
  [0.42, 1.0, 0.48],
  [0.65, 1.05, -0.08],
  [0.86, 0.86, -0.68],
  [1, 0.52, -0.92],
];

const hexRgb = (hex: number): Rgb => {
  const color = new THREE.Color(hex);
  return { r: color.r, g: color.g, b: color.b };
};

const mix = (a: Rgb, b: Rgb, t: number): Rgb => ({
  r: a.r + (b.r - a.r) * t,
  g: a.g + (b.g - a.g) * t,
  b: a.b + (b.b - a.b) * t,
});

const hash2 = (a: number, b: number) => {
  const value = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

function profileAt(v: number) {
  for (let index = 0; index < PROFILE.length - 1; index += 1) {
    const [v0, r0, y0] = PROFILE[index];
    const [v1, r1, y1] = PROFILE[index + 1];
    if (v <= v1) {
      const t = (v - v0) / (v1 - v0);
      return { radius: r0 + (r1 - r0) * t, y: y0 + (y1 - y0) * t };
    }
  }
  const last = PROFILE[PROFILE.length - 1];
  return { radius: last[1], y: last[2] };
}

function shellPoint(i: number, j: number) {
  const v = j / RINGS;
  const u = (i / RADIAL_SEGMENTS) * Math.PI * 2;
  const { radius, y } = profileAt(v);
  const depth = Math.cos(u) * radius;
  return new THREE.Vector3(Math.sin(u) * radius * 0.94, y, depth > 0 ? depth * 0.9 : depth * 1.12);
}

function openingHalfWidth(y: number) {
  if (y > 0.56 || y < -0.68) return 0;
  if (y >= 0.02) return 0.79 - ((y - 0.02) / 0.54) * 0.17;
  return 0.79 - ((0.02 - y) / 0.7) * 0.45;
}

function insideOpening(point: THREE.Vector3) {
  const halfWidth = openingHalfWidth(point.y) + 0.04;
  return point.z > 0.1 && halfWidth > 0 && Math.abs(point.x) < halfWidth;
}

function shellColor(point: THREE.Vector3, i: number, j: number): Rgb {
  const dark = hexRgb(0x252b36);
  const mid = hexRgb(0x5c6675);
  const light = hexRgb(0xa7b1bf);
  let color = mix(dark, mid, 0.62);
  if (point.y > 0.48) color = mix(color, light, 0.46);
  if (point.z < -0.42) color = mix(color, dark, 0.48);
  if (Math.abs(point.x) > 0.78 && point.z > -0.2) color = mix(color, light, 0.18);
  const panelA = Math.floor((i + j * 0.65) / 2);
  const panelB = Math.floor((j + i * 0.27) / 2);
  const panelTone = (hash2(panelA + 17, panelB + 11) - 0.5) * 0.52;
  const grain = panelTone + (hash2(i, j) - 0.5) * 0.045;
  return {
    r: Math.max(0, Math.min(1, color.r + grain)),
    g: Math.max(0, Math.min(1, color.g + grain)),
    b: Math.max(0, Math.min(1, color.b + grain)),
  };
}

function createShell() {
  const positions: number[] = [];
  const colors: number[] = [];
  const seams: number[] = [];
  const pushVertex = (point: THREE.Vector3, color: Rgb) => {
    positions.push(point.x, point.y, point.z);
    colors.push(color.r, color.g, color.b);
  };
  const pushTriangle = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, i: number, j: number) => {
    const center = a
      .clone()
      .add(b)
      .add(c)
      .multiplyScalar(1 / 3);
    if (insideOpening(center)) return;
    const color = shellColor(center, i, j);
    pushVertex(a, color);
    pushVertex(b, color);
    pushVertex(c, color);
  };
  const pushEdge = (a: THREE.Vector3, b: THREE.Vector3) => {
    seams.push(a.x, a.y, a.z, b.x, b.y, b.z);
  };

  for (let j = 0; j < RINGS; j += 1) {
    for (let i = 0; i < RADIAL_SEGMENTS; i += 1) {
      const nextI = (i + 1) % RADIAL_SEGMENTS;
      const a = shellPoint(i, j);
      const b = shellPoint(nextI, j);
      const c = shellPoint(i, j + 1);
      const d = shellPoint(nextI, j + 1);
      if ((i + j) % 2 === 0) {
        pushTriangle(a, c, b, i, j);
        pushTriangle(b, c, d, i, j);
        if (i % 3 === 0 && j > 0) pushEdge(a, c);
        if (j === 2 || j === 5) pushEdge(c, d);
        if ((i * 2 + j) % 5 === 2 && j > 1) pushEdge(a, d);
        if ((i * 2 + j) % 5 === 0 && j > 1) pushEdge(c, b);
      } else {
        pushTriangle(a, c, d, i, j);
        pushTriangle(a, d, b, i, j);
        if (i % 3 === 0 && j > 0) pushEdge(a, c);
        if (j === 2 || j === 5) pushEdge(c, d);
      }
    }
  }

  const crown = new THREE.Vector3(0, 1.15, 0);
  for (let i = 0; i < RADIAL_SEGMENTS; i += 1) {
    const nextI = (i + 1) % RADIAL_SEGMENTS;
    const a = shellPoint(i, 0);
    const b = shellPoint(nextI, 0);
    pushTriangle(crown, a, b, i, 0);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.78,
    metalness: 0,
  });
  const shell = new THREE.Mesh(geometry, material);
  shell.name = 'nervegear-shell';

  const seamGeometry = new THREE.BufferGeometry();
  seamGeometry.setAttribute('position', new THREE.Float32BufferAttribute(seams, 3));
  const seamLines = new THREE.LineSegments(
    seamGeometry,
    new THREE.LineBasicMaterial({ color: 0x111827, transparent: true, opacity: 0.34 }),
  );
  seamLines.name = 'nervegear-shell-seams';
  return { shell, seamLines };
}

function visorSurfaceZ(x: number, y: number) {
  return 0.71 - 0.13 * (x / 0.74) ** 2 - 0.055 * ((y + 0.1) / 0.72) ** 2;
}

function createVisorShape(scale = 1) {
  const shape = new THREE.Shape();
  const right: THREE.Vector2[] = [];
  const left: THREE.Vector2[] = [];
  for (let step = 0; step <= 8; step += 1) {
    const y = 0.52 - (step / 8) * 1.2;
    const half = openingHalfWidth(y) * scale;
    const scaledY = -0.08 + (y + 0.08) * scale;
    right.push(new THREE.Vector2(half, scaledY));
    left.unshift(new THREE.Vector2(-half, scaledY));
  }
  const points = [...right, ...left];
  shape.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) shape.lineTo(point.x, point.y);
  shape.closePath();
  return shape;
}

function createFacetedVisorGeometry(scale: number) {
  const rows = [0.52, 0.36, 0.18, 0.02, -0.18, -0.36, -0.52, -0.68];
  const fractions = [-1, -0.48, 0, 0.48, 1];
  const vertices = rows.map((y, rowIndex) => {
    const half = openingHalfWidth(y) * scale;
    const scaledY = -0.08 + (y + 0.08) * scale;
    return fractions.map((fraction) => {
      const interior = Math.abs(fraction) < 1 ? 1 - Math.abs(fraction) : 0;
      const offset = interior * (rowIndex % 2 === 0 ? -0.035 : 0.045);
      const x = half * fraction + offset;
      return new THREE.Vector3(x, scaledY, visorSurfaceZ(x, scaledY));
    });
  });
  const positions: number[] = [];
  const push = (point: THREE.Vector3) => positions.push(point.x, point.y, point.z);
  const triangle = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    push(a);
    push(b);
    push(c);
  };
  for (let row = 0; row < rows.length - 1; row += 1) {
    for (let column = 0; column < fractions.length - 1; column += 1) {
      const a = vertices[row][column];
      const b = vertices[row][column + 1];
      const c = vertices[row + 1][column];
      const d = vertices[row + 1][column + 1];
      if ((row + column) % 2 === 0) {
        triangle(a, c, b);
        triangle(b, c, d);
      } else {
        triangle(a, c, d);
        triangle(a, d, b);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function createVisor() {
  const geometry = createFacetedVisorGeometry(0.94);
  const visor = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color: 0xaebdca,
      emissive: 0x10202e,
      emissiveIntensity: 0.08,
      roughness: 0.12,
      metalness: 0.02,
      transparent: true,
      opacity: 0.27,
      depthWrite: false,
      flatShading: true,
      side: THREE.DoubleSide,
    }),
  );
  visor.name = 'nervegear-visor';

  const cavityGeometry = new THREE.ShapeGeometry(createVisorShape(1.2), 3);
  const cavityPositions = cavityGeometry.attributes.position as THREE.BufferAttribute;
  for (let index = 0; index < cavityPositions.count; index += 1) {
    const x = cavityPositions.getX(index);
    const y = cavityPositions.getY(index);
    cavityPositions.setZ(index, 0.34 + 0.2 * (x / 0.95) ** 2 + 0.11 * ((y + 0.08) / 0.78) ** 2);
  }
  cavityPositions.needsUpdate = true;
  cavityGeometry.computeVertexNormals();
  const cavityMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, depthWrite: true });
  cavityMaterial.colorWrite = false;
  const cavity = new THREE.Mesh(cavityGeometry, cavityMaterial);
  cavity.name = 'nervegear-face-cavity';

  const seamMaterial = new THREE.MeshBasicMaterial({
    color: 0x7cecff,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
  });
  const seams = new THREE.Group();
  seams.name = 'nervegear-visor-seams';
  const addLine = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => {
    const points = [new THREE.Vector2(x0, y0), new THREE.Vector2(x1, y1), new THREE.Vector2(x2, y2)].map(
      (point) => new THREE.Vector3(point.x, point.y, visorSurfaceZ(point.x, point.y) + 0.018),
    );
    const curve = new THREE.QuadraticBezierCurve3(points[0], points[1], points[2]);
    const line = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.011, 4, false), seamMaterial);
    seams.add(line);
  };
  addLine(-0.46, 0.46, -0.2, 0.02, -0.31, -0.66);
  addLine(0.44, 0.44, 0.18, 0.02, 0.29, -0.64);
  return { visor, cavity, seams };
}

function apertureCurvePoints(zOffset = 0) {
  const rows = [0.56, 0.5, 0.34, 0.02, -0.3, -0.52, -0.62, -0.68];
  const right = rows.map((y) => {
    const x = Math.max(0.18, openingHalfWidth(y) - 0.015);
    const z = 0.91 - 0.08 * (x / 0.86) ** 2 - 0.13 * ((y + 0.1) / 0.9) ** 2;
    return new THREE.Vector3(x, y, z + zOffset);
  });
  const left = right
    .slice(1, -1)
    .reverse()
    .map((point) => new THREE.Vector3(-point.x, point.y, point.z));
  return [...right, ...left];
}

function createRim() {
  const boundary = apertureCurvePoints(0.035);
  const positions: number[] = [];
  const width = 0.082;
  const centerY = -0.06;
  const bandPoint = (point: THREE.Vector3, side: -1 | 1) => {
    const radial = new THREE.Vector2(point.x, point.y - centerY);
    if (radial.lengthSq() < 0.0001) radial.set(0, 1);
    radial.normalize();
    const amount = side > 0 ? width * 0.58 : -width * 0.42;
    return new THREE.Vector3(point.x + radial.x * amount, point.y + radial.y * amount, point.z);
  };
  const push = (point: THREE.Vector3) => positions.push(point.x, point.y, point.z);
  for (let index = 0; index < boundary.length; index += 1) {
    const nextIndex = (index + 1) % boundary.length;
    const innerA = bandPoint(boundary[index], -1);
    const outerA = bandPoint(boundary[index], 1);
    const innerB = bandPoint(boundary[nextIndex], -1);
    const outerB = bandPoint(boundary[nextIndex], 1);
    push(outerA);
    push(innerA);
    push(outerB);
    push(innerA);
    push(innerB);
    push(outerB);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const rim = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color: 0xc32135,
      emissive: 0x65000e,
      emissiveIntensity: 0.5,
      roughness: 0.48,
      metalness: 0.02,
      flatShading: true,
      side: THREE.DoubleSide,
    }),
  );
  rim.name = 'nervegear-rim';
  return rim;
}

function createRearPad() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.28, 0.43);
  shape.lineTo(0.28, 0.43);
  shape.lineTo(0.34, 0.18);
  shape.lineTo(0.24, -0.48);
  shape.lineTo(0, -0.56);
  shape.lineTo(-0.24, -0.48);
  shape.lineTo(-0.34, 0.18);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.11, bevelEnabled: false });
  geometry.center();
  const pad = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ color: 0x344e83, roughness: 0.62, metalness: 0.02, flatShading: true }),
  );
  pad.name = 'nervegear-rear-pad';
  pad.position.set(0, -0.62, -1.03);
  pad.rotation.x = 0.12;
  return pad;
}

function createNeckPad() {
  const pad = new THREE.Mesh(
    new THREE.TorusGeometry(0.53, 0.095, 5, 8),
    new THREE.MeshStandardMaterial({ color: 0x111a32, roughness: 0.72, metalness: 0.01, flatShading: true }),
  );
  pad.name = 'nervegear-neck-pad';
  pad.rotation.x = Math.PI / 2;
  pad.scale.y = 0.78;
  pad.position.set(0, -0.89, -0.12);
  return pad;
}

function createSideAssembly() {
  const group = new THREE.Group();
  group.name = 'nervegear-side-assemblies';
  const capMaterial = new THREE.MeshStandardMaterial({
    color: 0x707b8c,
    roughness: 0.52,
    metalness: 0.04,
    flatShading: true,
  });
  const darkMaterial = new THREE.MeshStandardMaterial({
    color: 0x242b37,
    roughness: 0.5,
    metalness: 0.02,
    flatShading: true,
  });
  for (const side of [-1, 1]) {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.14, 6, 1, false), capMaterial);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(side * 0.94, 0.02, 0.05);
    cap.name = side > 0 ? 'nervegear-right-side-cap' : 'nervegear-left-side-cap';
    group.add(cap);
    const inset = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.025, 6), darkMaterial);
    inset.rotation.z = Math.PI / 2;
    inset.position.set(side * 1.02, 0.02, 0.05);
    inset.name = side > 0 ? 'nervegear-right-side-inset' : 'nervegear-left-side-inset';
    group.add(inset);
  }
  const port = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.032, 8), darkMaterial);
  port.rotation.z = Math.PI / 2;
  port.position.set(-1.035, -0.13, 0.22);
  port.name = 'nervegear-side-port';
  group.add(port);
  return group;
}

function createCable() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.1, -1.08, -0.98),
    new THREE.Vector3(-0.32, -1.18, -1.12),
    new THREE.Vector3(-0.55, -1.12, -1.04),
    new THREE.Vector3(-0.69, -0.96, -0.84),
  ]);
  const cable = new THREE.Mesh(
    new THREE.TubeGeometry(curve, 18, 0.035, 5, false),
    new THREE.MeshStandardMaterial({ color: 0x626e80, roughness: 0.57, metalness: 0.02, flatShading: true }),
  );
  cable.name = 'nervegear-cable';
  return cable;
}

function createStatusLights() {
  const group = new THREE.Group();
  group.name = 'nervegear-status-lights';
  const definitions: Array<[NerveGearStatusLight, number, number]> = [
    ['power', 0xd8322a, 0.26],
    ['network', 0x35c768, 0.08],
    ['brain', 0x2f9dff, -0.1],
  ];
  const statusLights = {} as Record<NerveGearStatusLight, THREE.Mesh>;
  const bezelMaterial = new THREE.MeshBasicMaterial({ color: 0x080d18 });
  definitions.forEach(([key, color, y], index) => {
    const z = 0.56 - index * 0.012;
    const x = 0.83 + index * 0.012;
    const bezel = new THREE.Mesh(new THREE.SphereGeometry(0.092, 8, 5), bezelMaterial);
    bezel.position.set(x, y, z);
    bezel.scale.set(1, 0.82, 0.58);
    group.add(bezel);
    const light = new THREE.Mesh(
      new THREE.SphereGeometry(0.074, 8, 5),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: key === 'brain' ? 0.18 : 1.55,
        roughness: 0.25,
        metalness: 0,
      }),
    );
    light.position.set(x + 0.018, y, z + 0.018);
    light.scale.set(1, 0.82, 0.58);
    light.name = `nervegear-led-${key}`;
    group.add(light);
    statusLights[key] = light;
  });
  return { group, statusLights };
}

export function createNerveGear(): NerveGearModel {
  const group = new THREE.Group();
  group.name = 'nervegear-model';
  const { shell, seamLines } = createShell();
  const { visor, cavity, seams } = createVisor();
  const rim = createRim();
  const rearPad = createRearPad();
  const sides = createSideAssembly();
  const neckPad = createNeckPad();
  const cable = createCable();
  const status = createStatusLights();
  group.add(cavity, visor, seams, shell, seamLines, rim, rearPad, neckPad, sides, cable, status.group);

  const brainMaterial = status.statusLights.brain.material as THREE.MeshStandardMaterial;
  const brainBaseIntensity = 0.18;
  return {
    group,
    shell,
    visor,
    rim,
    cable,
    statusLights: status.statusLights,
    setBrainLink(intensity01: number) {
      const intensity = Math.max(0, Math.min(1, intensity01));
      brainMaterial.emissiveIntensity = brainBaseIntensity + intensity * 2.4;
    },
  };
}
