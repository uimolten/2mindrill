import { describe, expect, it, vi } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CLIPS, loadPlayerAsset } from '@/lib/three/gltfPlayer';

const FILE = join(__dirname, '..', 'public', 'models', 'player.glb');

function parse(): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }> {
  const buf = readFileSync(FILE);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Promise((resolve, reject) => new GLTFLoader().parse(ab, '', resolve, reject));
}

describe('player model file', () => {
  it('is small enough to ship', () => {
    expect(statSync(FILE).size).toBeLessThan(3 * 1024 * 1024);
  });

  it('has every clip the field plays and the rig joints', async () => {
    const gltf = await parse();
    const names = gltf.animations.map((a) => a.name);
    for (const c of CLIPS) expect(names).toContain(c);
    for (const j of ['pelvis', 'chest', 'head', 'wrR', 'anL']) expect(gltf.scene.getObjectByName(j)).toBeTruthy();
  });

  it('exports the stride lengths the run blend uses, sprint longer than jog', async () => {
    const gltf = await parse();
    let strides: { jog: number; run: number } | null = null;
    gltf.scene.traverse((o) => {
      if (typeof o.userData?.strides === 'string') strides = JSON.parse(o.userData.strides);
    });
    expect(strides).not.toBeNull();
    const s = strides as unknown as { jog: number; run: number };
    expect(s.jog).toBeGreaterThan(1);
    expect(s.run).toBeGreaterThan(s.jog * 1.6);
    expect(s.run).toBeLessThan(4.5);
  });

  it('has recolorable material slots and jersey UVs', async () => {
    const gltf = await parse();
    const mats = new Map<string, THREE.SkinnedMesh>();
    gltf.scene.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh) mats.set((m.material as THREE.Material).name, m);
    });
    for (const n of ['helmet', 'jersey', 'pants', 'socks', 'trim', 'mask']) expect(mats.has(n)).toBe(true);
    expect(mats.get('jersey')!.geometry.getAttribute('uv')).toBeTruthy();
  });
});

describe('loadPlayerAsset', () => {
  it('resolves to null when the file cannot be loaded, so the procedural players stay', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(loadPlayerAsset('http://127.0.0.1:9/missing.glb')).resolves.toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
