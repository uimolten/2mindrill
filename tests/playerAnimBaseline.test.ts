import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

/**
 * The player mesh may be rebuilt (scripts/blender/build_player.py) but its rig and clips
 * must not change: every node transform, the skin's bind matrices and every animation
 * channel's key times and values have to match the recorded baseline byte for byte.
 */

const FILE = join(__dirname, '..', 'public', 'models', 'player.glb');
const BASELINE = join(__dirname, 'fixtures', 'player-anim-baseline.json');

interface Gltf {
  nodes: { name: string; mesh?: number; translation?: number[]; rotation?: number[]; scale?: number[]; children?: number[]; extras?: unknown }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
  skins?: { joints: number[]; inverseBindMatrices: number }[];
  animations: { name: string; channels: { sampler: number; target: { node: number; path: string } }[]; samplers: { input: number; output: number; interpolation?: string }[] }[];
}

function readGlb(file: string): { json: Gltf; bin: Buffer } {
  const buf = readFileSync(file);
  let off = 12;
  let json: Gltf | null = null;
  let bin: Buffer | null = null;
  while (off < buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    const chunk = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
    else if (type === 0x004e4942) bin = chunk;
    off += 8 + len;
  }
  if (!json || !bin) throw new Error('not a GLB with JSON and BIN chunks');
  return { json, bin };
}

const COMP: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const NUM: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

function summarize({ json, bin }: { json: Gltf; bin: Buffer }) {
  const hash = (i: number) => {
    const a = json.accessors[i];
    const bv = json.bufferViews[a.bufferView];
    const el = COMP[a.componentType] * NUM[a.type];
    const stride = bv.byteStride || el;
    const start = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const h = createHash('sha256');
    for (let k = 0; k < a.count; k++) h.update(bin.subarray(start + k * stride, start + k * stride + el));
    return h.digest('hex');
  };
  return {
    nodes: json.nodes.map((n) => ({
      name: n.name,
      translation: n.translation ?? null,
      rotation: n.rotation ?? null,
      scale: n.scale ?? null,
      children: (n.children ?? []).map((c) => json.nodes[c].name),
      extras: n.extras ?? null,
    })),
    skins: (json.skins ?? []).map((s) => ({ joints: s.joints.map((j) => json.nodes[j].name), inverseBindMatrices: hash(s.inverseBindMatrices) })),
    animations: json.animations.map((a) => ({
      name: a.name,
      channels: a.channels.map((c) => ({
        node: json.nodes[c.target.node].name,
        path: c.target.path,
        interpolation: a.samplers[c.sampler].interpolation ?? 'LINEAR',
        input: hash(a.samplers[c.sampler].input),
        output: hash(a.samplers[c.sampler].output),
      })),
    })),
  };
}

describe('player rig and clips', () => {
  const now = summarize(readGlb(FILE));
  const base = JSON.parse(readFileSync(BASELINE, 'utf8')) as ReturnType<typeof summarize>;

  it('keeps every node transform and hierarchy', () => {
    expect(now.nodes).toEqual(base.nodes);
  });

  it('keeps the skin joints and inverse bind matrices', () => {
    expect(now.skins).toEqual(base.skins);
  });

  it('keeps every animation channel bit for bit', () => {
    expect(now.animations.map((a) => a.name)).toEqual(base.animations.map((a) => a.name));
    for (let i = 0; i < base.animations.length; i++) expect(now.animations[i]).toEqual(base.animations[i]);
  });
});
