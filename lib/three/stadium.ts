import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Defense } from '@/types/game';
import { appFont } from './textures';
import { uniformFor } from './uniforms';
import { makeTurf } from './grass';

/**
 * World coordinates: 1 unit = 1 yard. Field x (yards from your own goal line, end
 * zones at -10..0 and 100..110) runs along world -Z, so a camera behind the offense
 * looks down -Z. Field y (lateral, negative = left from behind the offense) is world X.
 */
export const W = (x: number, y: number, h = 0) => new THREE.Vector3(y, h, -x);
export const HALF_WIDTH = 160 / 6; // 53 1/3 yards
const HASH = 3.08; // NFL hashes: 70'9" in from each sideline

// The painted field texture covers the field plus the white border and a strip of sideline
const MARGIN = 4;
const TEX_LEN = 120 + MARGIN * 2;
const TEX_WID = HALF_WIDTH * 2 + MARGIN * 2;

function fieldTexture(defense: Defense, maxSize: number): THREE.CanvasTexture {
  const H = Math.min(4096, maxSize);
  const ppy = H / TEX_LEN;
  const Wd = Math.round(TEX_WID * ppy);
  const c = document.createElement('canvas');
  c.width = Wd;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const cx = (y: number) => (y + TEX_WID / 2) * ppy;
  const cy = (x: number) => (110 + MARGIN - x) * ppy;

  // Sideline turf
  ctx.fillStyle = '#25522A';
  ctx.fillRect(0, 0, Wd, H);
  // Field of play: mowing stripes every 5 yards
  for (let x = -10; x < 110; x += 5) {
    ctx.fillStyle = Math.floor((x + 10) / 5) % 2 ? '#2E6230' : '#2B5D2D';
    ctx.fillRect(cx(-HALF_WIDTH), cy(x + 5), HALF_WIDTH * 2 * ppy, 5 * ppy);
  }
  // Grain: fine speckle so the turf is not flat color up close
  const img = ctx.getImageData(0, 0, Wd, H);
  const d = img.data;
  let seed = 7;
  for (let i = 0; i < d.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const n = ((seed / 2147483647) - 0.5) * 16;
    d[i] += n * 0.6;
    d[i + 1] += n;
    d[i + 2] += n * 0.5;
  }
  ctx.putImageData(img, 0, 0);

  const home = uniformFor(defense.abbr, defense.year);
  const display = appFont('--font-display', 'Impact, sans-serif');
  const cond = appFont('--font-cond', '"Arial Narrow", sans-serif');

  // End zones
  const endZone = (x0: number, fill: string, text: string, ink: string, stroke: string) => {
    ctx.fillStyle = fill;
    ctx.fillRect(cx(-HALF_WIDTH), cy(x0 + 10), HALF_WIDTH * 2 * ppy, 10 * ppy);
    ctx.save();
    ctx.translate(cx(0), cy(x0 + 5));
    ctx.font = `400 ${6.2 * ppy}px ${display}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 0.5 * ppy;
    ctx.strokeStyle = stroke;
    ctx.strokeText(text, 0, 0, HALF_WIDTH * 1.7 * ppy);
    ctx.fillStyle = ink;
    ctx.fillText(text, 0, 0, HALF_WIDTH * 1.7 * ppy);
    ctx.restore();
  };
  endZone(-10, '#10183A', '2:00 DRILL', '#FF6A13', '#F2F0E6');
  const nickname = defense.team.split(' ').slice(-1)[0].toUpperCase();
  endZone(100, home.jersey, nickname, '#F2F0E6', home.trim);

  ctx.fillStyle = '#F4F4EE';
  const line = (x: number, w = 4 / 36) => ctx.fillRect(cx(-HALF_WIDTH), cy(x) - (w * ppy) / 2, HALF_WIDTH * 2 * ppy, Math.max(2, w * ppy));
  for (let x = 0; x <= 100; x += 5) line(x, x === 0 || x === 100 ? 8 / 36 : 4 / 36);
  // One-yard ticks along both sidelines and at the hashes
  for (let x = 1; x < 100; x++) {
    if (x % 5 === 0) continue;
    for (const y of [-HALF_WIDTH + 0.35, HALF_WIDTH - 0.35 - 0.67, -HASH - 0.67, HASH]) {
      ctx.fillRect(cx(y), cy(x) - 1, 0.67 * ppy, Math.max(2, (4 / 36) * ppy));
    }
  }
  // Two-point try marks
  ctx.fillRect(cx(-0.5), cy(2) - 1, ppy, Math.max(2, (4 / 36) * ppy));
  ctx.fillRect(cx(-0.5), cy(98) - 1, ppy, Math.max(2, (4 / 36) * ppy));

  // Sidelines and end lines: the 6-foot white border outside the field
  const border = 2;
  ctx.fillRect(cx(-HALF_WIDTH - border), cy(110 + border), border * ppy, (120 + border * 2) * ppy);
  ctx.fillRect(cx(HALF_WIDTH), cy(110 + border), border * ppy, (120 + border * 2) * ppy);
  ctx.fillRect(cx(-HALF_WIDTH - border), cy(110 + border), (HALF_WIDTH * 2 + border * 2) * ppy, border * ppy);
  ctx.fillRect(cx(-HALF_WIDTH - border), cy(-10), (HALF_WIDTH * 2 + border * 2) * ppy, border * ppy);

  // Yard numbers: tops 9 yards in from each sideline, read from that sideline
  ctx.font = `700 ${2.1 * ppy}px ${cond}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let x = 10; x <= 90; x += 10) {
    const label = String(x > 50 ? 100 - x : x);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(cx(side * (HALF_WIDTH - 10)), cy(x));
      ctx.rotate(side * Math.PI / 2);
      ctx.fillText(label.split('').join(' '), 0, 0);
      // Arrow pointing to the nearer goal line
      if (x !== 50) {
        const dir = (x < 50 ? 1 : -1) * side;
        ctx.beginPath();
        ctx.moveTo(dir * 2.4 * ppy, -0.55 * ppy);
        ctx.lineTo(dir * 2.4 * ppy, -0.05 * ppy);
        ctx.lineTo(dir * 2.95 * ppy, -0.3 * ppy);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // Midfield mark
  ctx.save();
  ctx.translate(cx(0), cy(50));
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = '#10183A';
  ctx.beginPath();
  ctx.arc(0, 0, 4.2 * ppy, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 0.35 * ppy;
  ctx.strokeStyle = '#FF6A13';
  ctx.stroke();
  ctx.fillStyle = '#F2F0E6';
  ctx.font = `400 ${3.6 * ppy}px ${display}`;
  ctx.fillText('2:00', 0, 0.2 * ppy);
  ctx.restore();

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** LED ad ribbon along the wall. */
function ribbonTexture(defense: Defense): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const home = uniformFor(defense.abbr, defense.year);
  ctx.fillStyle = '#060B1F';
  ctx.fillRect(0, 0, 2048, 64);
  const font = appFont('--font-cond', 'sans-serif');
  ctx.font = `800 40px ${font}`;
  ctx.textBaseline = 'middle';
  const words = ['2:00 DRILL', defense.team.toUpperCase(), 'WIN PROBABILITY LIVE', `${defense.year} ${defense.nickname.toUpperCase()}`];
  let x = 20;
  let i = 0;
  while (x < 2048) {
    const w = words[i % words.length];
    ctx.fillStyle = i % 2 ? home.jersey === '#F4F4F4' ? '#FF6A13' : '#F2F0E6' : '#FF6A13';
    ctx.fillText(w, x, 34);
    x += ctx.measureText(w).width + 60;
    i++;
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/**
 * A spectator: tapered torso with shoulders and a round head, one merged geometry for
 * instancing. `far` has under half the triangles, for stands where a fan is a few pixels tall.
 */
function fanGeometry(far: boolean): THREE.BufferGeometry {
  const head = new THREE.IcosahedronGeometry(0.105, far ? 0 : 1);
  // Low detail comes flat-shaded; light it as the ball it stands for
  if (far) {
    const p = head.getAttribute('position');
    const n = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      n.fromBufferAttribute(p, i).normalize();
      head.getAttribute('normal').setXYZ(i, n.x, n.y, n.z);
    }
  }
  const parts = [
    new THREE.CylinderGeometry(0.19, 0.15, 0.5, far ? 6 : 7, 1, far).translate(0, 0.3, 0),
    new THREE.SphereGeometry(0.21, far ? 6 : 7, far ? 2 : 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.45, 0.7).translate(0, 0.54, 0),
    head.scale(1, 1.12, 1).translate(0, 0.72, 0.01),
  ].map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = new THREE.BufferGeometry();
  for (const name of ['position', 'normal']) {
    const arrays = parts.map((g) => g.getAttribute(name).array as Float32Array);
    const out = new Float32Array(arrays.reduce((n, x) => n + x.length, 0));
    let o = 0;
    for (const x of arrays) {
      out.set(x, o);
      o += x.length;
    }
    merged.setAttribute(name, new THREE.BufferAttribute(out, 3));
  }
  // Mark head vertices so the shader can keep them skin-toned
  const counts = parts.map((g) => g.getAttribute('position').count);
  const isHead = new Float32Array(counts.reduce((n, c) => n + c, 0));
  isHead.fill(1, counts[0] + counts[1]);
  merged.setAttribute('aHead', new THREE.BufferAttribute(isHead, 1));
  // Shared corners are then transformed once instead of once per triangle
  return mergeVertices(merged);
}

/** Seat rows for the decks: team-colored seat backs with shadowed gaps, one row per texel row. */
function seatTexture(color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#101218';
  ctx.fillRect(0, 0, 64, 32);
  for (let y = 0; y < 32; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.55;
      ctx.fillRect(x + 1, y + 1, 6, 4);
      ctx.globalAlpha = 1;
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** The upper deck's crowd, painted: at that distance a texture reads better than geometry. */
function crowdTexture(palette: string[]): THREE.CanvasTexture {
  const W = 1024;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#14151c';
  ctx.fillRect(0, 0, W, H);
  let seed = 3;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rows = 16;
  const rh = H / rows;
  for (let row = 0; row < rows; row++) {
    for (let x = 0; x < W; x += 6 + r() * 3) {
      if (r() < 0.06) continue;
      const y = row * rh + rh * 0.35;
      ctx.fillStyle = palette[Math.floor(r() * palette.length)];
      ctx.globalAlpha = 0.65 + r() * 0.35;
      ctx.beginPath();
      ctx.ellipse(x, y + rh * 0.32, 2.6, rh * 0.32, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ['#6b4a35', '#8a6247', '#3e2a1e', '#b38866'][Math.floor(r() * 4)];
      ctx.beginPath();
      ctx.arc(x, y - rh * 0.05, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Soft radial glare for the floodlights; the bloom pass spreads it further. */
function glareTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,250,235,1)');
  g.addColorStop(0.12, 'rgba(255,244,220,0.55)');
  g.addColorStop(0.4, 'rgba(255,236,200,0.12)');
  g.addColorStop(1, 'rgba(255,236,200,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/** Yards of stand per block of crowd, and how far a block must be to use the simpler fan. */
const CROWD_BLOCK = 19;
const FAR_FANS = 60;

export class Stadium {
  readonly group = new THREE.Group();
  private readonly los: THREE.Mesh;
  private readonly ltg: THREE.Mesh;
  private readonly crowdUniforms = { uTime: { value: 0 }, uExcite: { value: 0.15 } };
  private excite = 0.15;
  private readonly crowd: { block: THREE.InstancedMesh; at: THREE.Sphere }[] = [];
  private fans!: { near: THREE.BufferGeometry; far: THREE.BufferGeometry };
  private ribbon: THREE.CanvasTexture;

  constructor(defense: Defense, maxTexture: number, private readonly lite = false) {
    const g = this.group;
    // Ground around the field
    const groundMat = new THREE.MeshStandardMaterial({ color: '#244A27', roughness: 0.95 });
    makeTurf(groundMat, { stripeYards: 0, widthYards: 130, lengthYards: 220 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(130, 220), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.copy(W(50, 0, -0.02));
    ground.receiveShadow = true;
    g.add(ground);

    const fieldMat = new THREE.MeshStandardMaterial({ map: fieldTexture(defense, maxTexture), roughness: 0.92, metalness: 0 });
    makeTurf(fieldMat, { widthYards: TEX_WID, lengthYards: TEX_LEN });
    const field = new THREE.Mesh(new THREE.PlaneGeometry(TEX_WID, TEX_LEN), fieldMat);
    field.rotation.x = -Math.PI / 2;
    field.position.copy(W(50, 0, 0));
    field.receiveShadow = true;
    g.add(field);

    // Line of scrimmage and line to gain, painted on like a broadcast
    const lineGeo = new THREE.PlaneGeometry(HALF_WIDTH * 2, 0.22);
    const lineMat = (color: string) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, toneMapped: false });
    this.los = new THREE.Mesh(lineGeo, lineMat('#2F80FF'));
    this.ltg = new THREE.Mesh(lineGeo, lineMat('#FFD400'));
    for (const m of [this.los, this.ltg]) {
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 2;
      g.add(m);
    }

    this.buildGoalposts();
    this.buildPylons();
    this.ribbon = ribbonTexture(defense);
    this.buildBowl(defense);
    // Nothing here moves but the two lines: place it once instead of every frame
    g.updateMatrixWorld(true);
    g.traverse((o) => {
      o.matrixAutoUpdate = o === this.los || o === this.ltg;
    });
  }

  setLines(los: number, lineToGain: number | null) {
    this.los.position.copy(W(los, 0, 0.02));
    this.ltg.visible = lineToGain !== null && lineToGain < 100;
    if (lineToGain !== null) this.ltg.position.copy(W(lineToGain, 0, 0.021));
  }

  /** Crowd energy from 0 (quiet) to 1 (touchdown). */
  setExcitement(v: number) {
    this.excite = v;
  }

  update(dt: number, time: number, camera: THREE.Vector3) {
    for (const { block, at } of this.crowd) block.geometry = at.distanceToPoint(camera) > FAR_FANS ? this.fans.far : this.fans.near;
    const u = this.crowdUniforms;
    u.uTime.value = time;
    u.uExcite.value += (this.excite - u.uExcite.value) * Math.min(1, dt * 2);
    this.ribbon.offset.x = (time * 0.02) % 1;
  }

  private buildGoalposts() {
    const yellow = new THREE.MeshStandardMaterial({ color: '#F2C200', roughness: 0.4, metalness: 0.2 });
    const tube = (pts: THREE.Vector3[], r: number) => new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.1), 24, r, 10, false), yellow);
    for (const [endLine, dir] of [[110, 1], [-10, -1]] as const) {
      const base = endLine + dir * 2;
      const post = tube([W(base, 0, 0), W(base, 0, 2.6), W(base - dir * 0.9, 0, 3.33), W(endLine, 0, 3.33)], 0.11);
      const bar = tube([W(endLine, -HASH, 3.33), W(endLine, HASH, 3.33)], 0.08);
      const up1 = tube([W(endLine, -HASH, 3.33), W(endLine, -HASH, 13.3)], 0.06);
      const up2 = tube([W(endLine, HASH, 3.33), W(endLine, HASH, 13.3)], 0.06);
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 2.2, 12), new THREE.MeshStandardMaterial({ color: '#10183A', roughness: 0.8 }));
      pad.position.copy(W(base, 0, 1.1));
      for (const m of [post, bar, up1, up2, pad]) {
        m.castShadow = true;
        this.group.add(m);
      }
    }
  }

  private buildPylons() {
    const mat = new THREE.MeshStandardMaterial({ color: '#FF6A13', roughness: 0.6 });
    const geo = new THREE.BoxGeometry(0.11, 0.5, 0.11);
    for (const x of [-10, 0, 100, 110]) {
      for (const y of [-HALF_WIDTH, HALF_WIDTH]) {
        const p = new THREE.Mesh(geo, mat);
        p.position.copy(W(x, y + Math.sign(y) * 0.06, 0.25));
        this.group.add(p);
      }
    }
  }

  /** Walls, LED ribbon, seating bowl with an instanced crowd, and light banks. */
  private buildBowl(defense: Defense) {
    const g = this.group;
    const home = uniformFor(defense.abbr, defense.year);
    const wallMat = new THREE.MeshStandardMaterial({ color: '#0A1230', roughness: 0.8 });
    const ribbonMat = new THREE.MeshBasicMaterial({ map: this.ribbon, toneMapped: false });

    // Rectangular bowl: four sections around the field
    const sections = [
      // rot turns the section so its local +z (the side facing the field) points at the field
      { cx: 50, cy: -(HALF_WIDTH + 11), len: 150, rot: Math.PI / 2 },
      { cx: 50, cy: HALF_WIDTH + 11, len: 150, rot: -Math.PI / 2 },
      { cx: 128, cy: 0, len: 88, rot: 0 },
      { cx: -28, cy: 0, len: 88, rot: Math.PI },
    ];
    const rows = this.lite ? 14 : 26;
    const seatGap = this.lite ? 1 : 0.75;
    const rowDepth = 0.95;
    const rowRise = 0.62;
    const nearFan = fanGeometry(false);
    const farFan = fanGeometry(true);
    const fanMat = new THREE.MeshStandardMaterial({ roughness: 0.85 });
    const uniforms = this.crowdUniforms;
    fanMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uExcite = uniforms.uExcite;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uExcite;\nattribute float aHead;\nvarying float vHead;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vHead = aHead;
          float h = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
          // Fans bounce and stand up as the crowd gets louder
          float bounce = max(0.0, sin(uTime * (6.0 + h * 4.0) + h * 30.0));
          transformed.y += bounce * uExcite * 0.35 * step(0.35, h) + uExcite * 0.25 * step(0.6, h);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vHead;')
        .replace('#include <color_fragment>', '#include <color_fragment>\nif (vHead > 0.5) diffuseColor.rgb = vec3(0.45, 0.32, 0.24) * (0.6 + 0.4 * diffuseColor.r);');
    };
    const palette = [home.jersey, home.jersey, home.jersey, home.trim, '#F2F2F2', home.jersey, '#1d1d1d', home.trim, '#3a4a7a', '#8a1c1c'];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const color = new THREE.Color();
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

    const seats = seatTexture(home.jersey);
    const concrete = new THREE.MeshStandardMaterial({ color: '#2a2d36', roughness: 0.9 });
    const fascia = new THREE.MeshStandardMaterial({ color: '#0c1226', roughness: 0.55, metalness: 0.3 });
    const steel = new THREE.MeshStandardMaterial({ color: '#1d212b', roughness: 0.5, metalness: 0.6 });
    const suiteGlass = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffcf8a').multiplyScalar(1.15) });
    // Floodlights are far brighter than anything else, so the bloom pass picks only them
    const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff6e4').multiplyScalar(6) });
    const glareMat = new THREE.SpriteMaterial({ map: glareTexture(), color: new THREE.Color('#fff4dc').multiplyScalar(2.2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    const upperCrowd = crowdTexture([home.jersey, home.jersey, home.trim, '#e8e8e8', '#262626', '#3a4a7a', home.jersey]);
    for (const s of sections) {
      const sec = new THREE.Group();
      sec.position.copy(W(s.cx, s.cy, 0));
      sec.rotation.y = s.rot;
      g.add(sec);
      // Padded wall with the LED ribbon, facing the field (+z in section space)
      const wall = new THREE.Mesh(new THREE.BoxGeometry(s.len, 1.6, 0.4), wallMat);
      wall.position.set(0, 0.8, 2.6);
      sec.add(wall);
      const rib = new THREE.Mesh(new THREE.PlaneGeometry(s.len, 0.7), ribbonMat);
      rib.position.set(0, 1.15, 2.82);
      sec.add(rib);
      // Lower deck: seat rows under the instanced crowd
      const deckLen = rows * Math.hypot(rowDepth, rowRise);
      const seatMat = new THREE.MeshStandardMaterial({ map: seats.clone(), roughness: 0.8 });
      seatMat.map!.repeat.set((s.len + 8) / 0.75 / 8, rows / 4);
      seatMat.map!.needsUpdate = true;
      const deck = new THREE.Mesh(new THREE.PlaneGeometry(s.len + 8, deckLen), seatMat);
      deck.rotation.x = -(Math.PI / 2 - Math.atan2(rowRise, rowDepth));
      deck.position.set(0, 1.6 + (rows * rowRise) / 2, 2.2 - (rows * rowDepth) / 2);
      sec.add(deck);
      const top = 1.6 + rows * rowRise;
      const backZ = 2.2 - rows * rowDepth;
      // Suite level: a band of lit glass between the decks
      const suites = new THREE.Mesh(new THREE.BoxGeometry(s.len + 8, 4, 3), fascia);
      suites.position.set(0, top + 2, backZ - 1.2);
      sec.add(suites);
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(s.len + 6, 1.5), suiteGlass);
      glass.position.set(0, top + 1.8, backZ + 0.32);
      sec.add(glass);
      // Upper deck, steeper and set back, its crowd painted on
      const upRows = this.lite ? 10 : 18;
      const upRise = 0.78;
      const upDepth = 0.9;
      const upY = top + 4.2;
      const upZ = backZ - 1.5;
      const upLen = upRows * Math.hypot(upDepth, upRise);
      const upMat = new THREE.MeshStandardMaterial({ map: upperCrowd.clone(), roughness: 0.9 });
      upMat.map!.repeat.set((s.len + 12) / 60, 1);
      upMat.map!.offset.x = s.cx * 0.013 + s.cy * 0.007;
      upMat.map!.needsUpdate = true;
      const upper = new THREE.Mesh(new THREE.PlaneGeometry(s.len + 12, upLen), upMat);
      upper.rotation.x = -(Math.PI / 2 - Math.atan2(upRise, upDepth));
      upper.position.set(0, upY + (upRows * upRise) / 2, upZ - (upRows * upDepth) / 2);
      sec.add(upper);
      const upFront = new THREE.Mesh(new THREE.BoxGeometry(s.len + 12, 1.2, 0.5), fascia);
      upFront.position.set(0, upY - 0.2, upZ + 0.2);
      sec.add(upFront);
      const upRib = new THREE.Mesh(new THREE.PlaneGeometry(s.len + 12, 0.55), ribbonMat);
      upRib.position.set(0, upY - 0.2, upZ + 0.46);
      sec.add(upRib);
      // Roof canopy over the upper deck, floodlights along its edge
      const roofY = upY + upRows * upRise + 5;
      const roofZ = upZ - (upRows * upDepth) / 2 + 2;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(s.len + 16, 0.8, upRows * upDepth + 10), steel);
      roof.position.set(0, roofY, roofZ);
      sec.add(roof);
      const back = new THREE.Mesh(new THREE.BoxGeometry(s.len + 16, roofY - upY + 2, 1), concrete);
      back.position.set(0, (roofY + upY) / 2, upZ - upRows * upDepth - 0.5);
      sec.add(back);
      const lampZ = roofZ + (upRows * upDepth + 10) / 2 - 0.4;
      const banks = Math.max(3, Math.round(s.len / 22));
      for (let i = 0; i < banks; i++) {
        const x = -s.len / 2 + ((i + 0.5) * s.len) / banks;
        const bank = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.6), lamp);
        bank.position.set(x, roofY - 0.9, lampZ);
        bank.rotation.x = -0.6;
        sec.add(bank);
        const glare = new THREE.Sprite(glareMat);
        glare.position.set(x, roofY - 0.9, lampZ + 0.6);
        glare.scale.setScalar(this.lite ? 10 : 14);
        sec.add(glare);
      }

      sec.updateMatrixWorld(true);
      const perRow = Math.floor(s.len / seatGap);
      // Blocks of seats, so the ones behind the camera are skipped and the far ones use the simpler fan
      const blockCount = Math.ceil(s.len / CROWD_BLOCK);
      const blocks = Array.from({ length: blockCount }, () => {
        const block = new THREE.InstancedMesh(nearFan, fanMat, Math.ceil(perRow / blockCount) * rows);
        block.count = 0;
        return block;
      });
      for (let r = 0; r < rows; r++) {
        for (let k = 0; k < perRow; k++) {
          if (rnd() < 0.04) continue; // an empty seat here and there
          const local = new THREE.Vector3(-s.len / 2 + (k + 0.5) * seatGap + (rnd() - 0.5) * 0.12, 1.6 + r * rowRise + 0.05, 2.0 - r * rowDepth - 0.3);
          local.applyMatrix4(sec.matrixWorld);
          q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.rot + (rnd() - 0.5) * 0.3);
          const sc = 0.85 + rnd() * 0.3;
          m.compose(local, q, new THREE.Vector3(sc, sc, sc));
          const block = blocks[Math.floor((k * blockCount) / perRow)];
          block.setMatrixAt(block.count, m);
          color.set(rnd() < 0.08 ? '#3a3f55' : palette[Math.floor(rnd() * palette.length)]);
          color.multiplyScalar(0.75 + rnd() * 0.35);
          block.setColorAt(block.count, color);
          block.count++;
        }
      }
      for (const block of blocks) {
        block.computeBoundingSphere();
        const at = block.boundingSphere!;
        // Room for fans jumping, which happens in the shader
        at.radius += 1;
        g.add(block);
        this.crowd.push({ block, at });
      }
    }
    this.fans = { near: nearFan, far: farFan };
  }

  dispose() {
    this.crowd.forEach((c) => c.block.dispose());
    this.fans.near.dispose();
    this.fans.far.dispose();
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of mats) {
        (m as THREE.MeshStandardMaterial).map?.dispose();
        m.dispose();
      }
    });
  }
}
