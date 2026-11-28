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

const RADIAL_SEGMENTS = 14;
const RINGS = 8;

const PROFILE: Array<[number, number, number]> = [
  [0, 0.08, 1.12],
  [0.18, 0.68, 0.96],
  [0.42, 1.0, 0.48],
  [0.65, 1.05, -0.08],
  [0.86, 0.92, -0.68],
  [1, 0.72, -0.92],
];

const hexRgb = (hex: number): Rgb => ({
  r: ((hex >> 16) & 255) / 255,
  g: ((hex >> 8) & 255) / 255,
  b: (hex & 255) / 255,
});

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
  return new THREE.Vector3(
    Math.sin(u) * radius * 0.94,
    y,
    depth > 0 ? depth * 0.9 : depth * 1.12,
  );
}

function openingHalfWidth(y: number) {
  if (y > 0.52 || y < -0.68) return 0;
  if (y >= 0.02) return 0.78 - ((y - 0.02) / 0.5) * 0.16;
  return 0.78 - ((0.02 - y) / 0.7) * 0.4;
}

function insideOpening(point: THREE.Vector3) {
  const halfWidth = openingHalfWidth(point.y) + 0.16;
  return point.z > 0.1 && halfWidth > 0 && Math.abs(point.x) < halfWidth;
}

function shellColor(point: THREE.Vector3, i: number, j: number): Rgb {
  const dark = hexRgb(0x22315d);
  const mid = hexRgb(0x3e5c99);
  const light = hexRgb(0x5f83c4);
  let color = mix(dark, mid, 0.62);
  if (point.y > 0.48) color = mix(color, light, 0.68);
  if (point.z < -0.42) color = mix(color, dark, 0.48);
  if (Math.abs(point.x) > 0.78 && point.z > -0.2) color = mix(color, light, 0.18);
  const grain = (hash2(i, j) - 0.5) * 0.14;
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
    const center = a.clone().add(b).add(c).multiplyScalar(1 / 3);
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
      const center = a.clone().add(b).add(c).add(d).multiplyScalar(0.25);
      if (insideOpening(center)) continue;
      if ((i + j) % 2 === 0) {
        pushTriangle(a, c, b, i, j);
        pushTriangle(b, c, d, i, j);
        if (i % 3 === 0) pushEdge(a, c);
        if (j === 2 || j === 5) pushEdge(c, d);
        if ((i * 2 + j) % 5 === 2) pushEdge(a, d);
        if ((i * 2 + j) % 5 === 0) pushEdge(c, b);
      } else {
        pushTriangle(a, c, d, i, j);
        pushTriangle(a, d, b, i, j);
        if (i % 3 === 0) pushEdge(a, c);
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
    pushEdge(a, b);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.58,
    metalness: 0.03,
  });
  const shell = new THREE.Mesh(geometry, material);
  shell.name = 'nervegear-shell';

  const seamGeometry = new THREE.BufferGeometry();
  seamGeometry.setAttribute('position', new THREE.Float32BufferAttribute(seams, 3));
  const seamLines = new THREE.LineSegments(
    seamGeometry,
    new THREE.LineBasicMaterial({ color: 0x285cc9, transparent: true, opacity: 0.42 }),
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

function createVisor() {
  const geometry = new THREE.ShapeGeometry(createVisorShape(0.94), 3);
  const positions = geometry.attributes.position as THREE.BufferAttribute;
  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index);
    const y = positions.getY(index);
    positions.setZ(index, visorSurfaceZ(x, y));
  }
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  const visor = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color: 0x82d3f2,
      emissive: 0x163c59,
      emissiveIntensity: 0.32,
      roughness: 0.2,
      metalness: 0.02,
      transparent: true,
      opacity: 0.64,
      depthWrite: false,
      flatShading: true,
      side: THREE.DoubleSide,
    }),
  );
  visor.name = 'nervegear-visor';

  const cavityGeometry = new THREE.ShapeGeometry(createVisorShape(1.2), 3);
  const cavityPositions = cavityGeometry.attributes.position as THREE.BufferAttribute;
  for (let index = 0; index < cavityPositions.count; index += 1) {
    cavityPositions.setZ(index, visorSurfaceZ(cavityPositions.getX(index), cavityPositions.getY(index)) - 0.035);
  }
  cavityPositions.needsUpdate = true;
  cavityGeometry.computeVertexNormals();
  const cavity = new THREE.Mesh(
    cavityGeometry,
    new THREE.MeshBasicMaterial({ color: 0x07101d, side: THREE.DoubleSide }),
  );
  cavity.name = 'nervegear-face-cavity';

  const seamMaterial = new THREE.LineBasicMaterial({ color: 0xc9f0ff, transparent: true, opacity: 0.28 });
  const seams = new THREE.Group();
  seams.name = 'nervegear-visor-seams';
  const addLine = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => {
    const points = [new THREE.Vector2(x0, y0), new THREE.Vector2(x1, y1), new THREE.Vector2(x2, y2)].map(
      (point) => new THREE.Vector3(point.x, point.y, visorSurfaceZ(point.x, point.y) + 0.012),
    );
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), seamMaterial);
    seams.add(line);
  };
  addLine(-0.42, 0.48, -0.18, 0.04, -0.31, -0.66);
  addLine(0.42, 0.48, 0.18, 0.04, 0.31, -0.66);
  addLine(-0.18, 0.04, 0.18, 0.04, 0, -0.72);
  return { visor, cavity, seams };
}

function apertureCurvePoints(zOffset = 0) {
  return [
    [-0.64, 0.5, 0.84], [-0.32, 0.57, 0.9], [0, 0.58, 0.92], [0.32, 0.57, 0.9], [0.64, 0.5, 0.84],
    [0.7, 0.34, 0.82], [0.82, 0.02, 0.78], [0.74, -0.3, 0.71], [0.54, -0.56, 0.63], [0.28, -0.68, 0.58],
    [0, -0.7, 0.57], [-0.28, -0.68, 0.58], [-0.54, -0.56, 0.63], [-0.74, -0.3, 0.71], [-0.82, 0.02, 0.78], [-0.7, 0.34, 0.82],
  ].map(([x, y, z]) => new THREE.Vector3(x, y, z + zOffset));
}

function createRim() {
  const curve = new THREE.CatmullRomCurve3(apertureCurvePoints(0.025), true, 'centripetal', 0.55);
  const rim = new THREE.Mesh(
    new THREE.TubeGeometry(curve, 24, 0.03, 5, true),
    new THREE.MeshStandardMaterial({ color: 0x64172b, roughness: 0.43, metalness: 0.04, flatShading: true }),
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
  const capMaterial = new THREE.MeshStandardMaterial({ color: 0x42598a, roughness: 0.52, metalness: 0.04, flatShading: true });
  const darkMaterial = new THREE.MeshStandardMaterial({ color: 0x1b2542, roughness: 0.5, metalness: 0.02, flatShading: true });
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
    new THREE.MeshStandardMaterial({ color: 0x3f5688, roughness: 0.57, metalness: 0.02, flatShading: true }),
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
    const z = 0.5 - index * 0.015;
    const x = 0.8 + index * 0.012;
    const bezel = new THREE.Mesh(new THREE.SphereGeometry(0.066, 8, 5), bezelMaterial);
    bezel.position.set(x, y, z);
    bezel.scale.set(1, 0.82, 0.58);
    group.add(bezel);
    const light = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 8, 5),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: key === 'brain' ? 0.18 : 0.82,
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

export function createNerveGear(options: { labelTexture?: THREE.Texture; ledLabelTexture?: THREE.Texture } = {}): NerveGearModel {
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

  if (options.labelTexture) {
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.96, 0.34),
      new THREE.MeshBasicMaterial({ map: options.labelTexture, transparent: true, depthWrite: false }),
    );
    label.name = 'nervegear-front-label';
    label.position.set(0, 0.78, 0.88);
    label.rotation.x = -0.16;
    group.add(label);
  }

  if (options.ledLabelTexture) {
    const labels = new THREE.Mesh(
      new THREE.PlaneGeometry(0.3, 0.3),
      new THREE.MeshBasicMaterial({ map: options.ledLabelTexture, transparent: true, depthWrite: false }),
    );
    labels.name = 'nervegear-led-labels';
    labels.position.set(0.76, 0.16, 0.62);
    labels.rotation.y = -0.5;
    group.add(labels);
  }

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
