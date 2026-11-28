import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createNerveGear } from '../src/components/nerveGearMesh';

function triangleCount(root: THREE.Object3D) {
  let total = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.geometry) return;
    total += Math.floor(
      (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.attributes.position!.count) / 3,
    );
  });
  return total;
}

function positionHash(geometry: THREE.BufferGeometry) {
  const positions = geometry.attributes.position!;
  let hash = 0;
  for (let index = 0; index < positions.count; index += 1) {
    hash = (hash * 31 + Math.round(positions.getX(index) * 10000)) >>> 0;
    hash = (hash * 31 + Math.round(positions.getY(index) * 10000)) >>> 0;
    hash = (hash * 31 + Math.round(positions.getZ(index) * 10000)) >>> 0;
  }
  return hash;
}

describe('createNerveGear', () => {
  it('builds the named canonical parts', () => {
    const gear = createNerveGear();
    expect(gear.shell.name).toBe('nervegear-shell');
    expect(gear.visor.name).toBe('nervegear-visor');
    expect(gear.rim.name).toBe('nervegear-rim');
    expect(gear.cable.name).toBe('nervegear-cable');
    expect(gear.group.getObjectByName('nervegear-rear-pad')).toBeDefined();
    expect(gear.group.getObjectByName('nervegear-neck-pad')).toBeDefined();
    expect(Object.keys(gear.statusLights)).toEqual(['power', 'network', 'brain']);
  });

  it('is deterministic and stays inside the low-poly budget', () => {
    const first = createNerveGear();
    const second = createNerveGear();
    expect(positionHash(first.shell.geometry)).toBe(positionHash(second.shell.geometry));
    expect(positionHash(first.visor.geometry)).toBe(positionHash(second.visor.geometry));
    expect(triangleCount(first.group)).toBeLessThanOrEqual(3200);
  });

  it('has helmet proportions broad enough to read as a full head shell', () => {
    const gear = createNerveGear();
    const box = new THREE.Box3().setFromObject(gear.group);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThanOrEqual(1.9);
    expect(size.x).toBeLessThanOrEqual(2.35);
    expect(size.y).toBeGreaterThanOrEqual(2.0);
    expect(size.y).toBeLessThanOrEqual(2.55);
    expect(size.z).toBeGreaterThanOrEqual(1.65);
    expect(size.z).toBeLessThanOrEqual(2.35);
  });

  it('caps the crown instead of leaving a hole at the top pole', () => {
    const gear = createNerveGear();
    const positions = gear.shell.geometry.attributes.position!;
    let hasCenterCap = false;
    for (let index = 0; index < positions.count; index += 1) {
      const radial = Math.max(Math.abs(positions.getX(index)), Math.abs(positions.getZ(index)));
      if (positions.getY(index) > 1.12 && radial < 0.001) hasCenterCap = true;
    }
    expect(hasCenterCap).toBe(true);
  });

  it('puts the rear pad and cable on the outside of the back shell', () => {
    const gear = createNerveGear();
    const pad = gear.group.getObjectByName('nervegear-rear-pad')!;
    expect(pad.position.z).toBeLessThan(-0.95);
    const cableBox = new THREE.Box3().setFromObject(gear.cable);
    expect(cableBox.min.z).toBeLessThan(-1.0);
  });

  it('uses faceted colored shell materials and distinct status lights', () => {
    const gear = createNerveGear();
    const shellMaterial = gear.shell.material as THREE.MeshStandardMaterial;
    expect(shellMaterial.flatShading).toBe(true);
    expect(shellMaterial.vertexColors).toBe(true);
    const colors = ['power', 'network', 'brain'].map((key) =>
      (gear.statusLights[key as keyof typeof gear.statusLights].material as THREE.MeshStandardMaterial).color.getHex(),
    );
    expect(colors).toEqual([0xd8322a, 0x35c768, 0x2f9dff]);
  });

  it('maps interaction intensity into the blue brain-link LED', () => {
    const gear = createNerveGear();
    const brain = gear.statusLights.brain.material as THREE.MeshStandardMaterial;
    const before = brain.emissiveIntensity;
    gear.setBrainLink(1);
    expect(brain.emissiveIntensity).toBeGreaterThan(before);
    gear.setBrainLink(0);
    expect(brain.emissiveIntensity).toBeCloseTo(before, 5);
  });

  it('keeps the face aperture wide and helmet-like rather than circular', () => {
    const gear = createNerveGear();
    const box = new THREE.Box3().setFromObject(gear.rim);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x / size.y).toBeGreaterThan(1.16);
    expect(gear.rim.geometry.type).toBe('BufferGeometry');
    expect(gear.statusLights.brain.position.x).toBeGreaterThan(0.7);
    const visorMaterial = gear.visor.material as THREE.MeshStandardMaterial;
    expect(visorMaterial.transparent).toBe(true);
    expect(visorMaterial.opacity).toBeLessThan(0.32);
    const cavity = gear.group.getObjectByName('nervegear-face-cavity') as THREE.Mesh;
    const cavityMaterial = cavity.material as THREE.MeshBasicMaterial;
    expect(cavityMaterial.colorWrite).toBe(false);
    expect(cavityMaterial.depthWrite).toBe(true);
  });
});
