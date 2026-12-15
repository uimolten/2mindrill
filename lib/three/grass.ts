import * as THREE from 'three';

/**
 * Turf: the painted field texture (markings, logos) over procedural grass. A tiling
 * blade texture breaks up the flat color at two scales so the repeat doesn't show,
 * a matching normal map catches the floodlights, and the mowing stripes change with
 * the viewing angle the way cut grass does: a band whose blades lean away from the
 * camera looks lighter, the next band (mowed the other way) darker.
 */

const SIZE = 512;

function rng(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

/** Blade height field: thousands of short strokes, brighter at the tips. */
function bladeHeights(): Float32Array {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, SIZE, SIZE);
  const r = rng(29);
  ctx.lineCap = 'round';
  for (let i = 0; i < 26000; i++) {
    const x = r() * SIZE;
    const y = r() * SIZE;
    const len = 3 + r() * 7;
    const a = -Math.PI / 2 + (r() - 0.5) * 0.9;
    const v = 70 + r() * 185;
    ctx.strokeStyle = `rgb(${v},${v},${v})`;
    ctx.lineWidth = 0.6 + r() * 0.9;
    // Draw wrapped so the texture tiles
    for (const dx of [-SIZE, 0, SIZE]) {
      for (const dy of [-SIZE, 0, SIZE]) {
        if (x + dx < -12 || x + dx > SIZE + 12 || y + dy < -12 || y + dy > SIZE + 12) continue;
        ctx.beginPath();
        ctx.moveTo(x + dx, y + dy);
        ctx.lineTo(x + dx + Math.cos(a) * len, y + dy + Math.sin(a) * len);
        ctx.stroke();
      }
    }
  }
  const d = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const h = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < h.length; i++) h[i] = d[i * 4] / 255;
  return h;
}

export interface GrassMaps {
  detail: THREE.DataTexture;
  normal: THREE.DataTexture;
}

let maps: GrassMaps | null = null;

/** Shared detail (height in r, soil gaps in g) and normal maps, built once. */
export function grassMaps(): GrassMaps {
  if (maps) return maps;
  const h = bladeHeights();
  const at = (x: number, y: number) => h[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  const det = new Uint8Array(SIZE * SIZE * 4);
  const nor = new Uint8Array(SIZE * SIZE * 4);
  const r = rng(5);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const dx = (at(x + 1, y) - at(x - 1, y)) * 2.2;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 2.2;
      const len = Math.hypot(dx, dy, 1);
      nor[i * 4] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      nor[i * 4 + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      nor[i * 4 + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      nor[i * 4 + 3] = 255;
      det[i * 4] = Math.round(h[i] * 255);
      det[i * 4 + 1] = Math.round(r() * 255);
      det[i * 4 + 2] = 0;
      det[i * 4 + 3] = 255;
    }
  }
  const tex = (data: Uint8Array<ArrayBuffer>) => {
    const t = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  maps = { detail: tex(det), normal: tex(nor) };
  return maps;
}

/**
 * Turns a MeshStandardMaterial into turf. `stripeYards` is the mowing band width along
 * the field's length (world -z); 0 turns the stripes off.
 */
export function makeTurf(mat: THREE.MeshStandardMaterial, opts: { stripeYards?: number; widthYards: number; lengthYards: number }) {
  const { detail, normal } = grassMaps();
  const n = normal.clone();
  // About one tile per yard and a quarter
  n.repeat.set(opts.widthYards / 1.25, opts.lengthYards / 1.25);
  n.needsUpdate = true;
  mat.normalMap = n;
  mat.normalScale = new THREE.Vector2(0.55, 0.55);
  mat.roughness = 0.86;
  mat.envMapIntensity = 0.5;
  const stripe = opts.stripeYards ?? 5;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDetail = { value: detail };
    shader.uniforms.uStripe = { value: stripe };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTurfPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTurfPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uDetail;\nuniform float uStripe;\nvarying vec3 vTurfPos;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec2 p = vTurfPos.xz;
          float near = texture2D(uDetail, p / 1.25).r;
          float far = texture2D(uDetail, p / 5.3 + 0.37).r;
          float gaps = texture2D(uDetail, p / 9.1).g;
          float wear = texture2D(uDetail, p / 31.0 + 0.11).g * 0.6 + texture2D(uDetail, p / 13.0 + 0.53).g * 0.4;
          float blade = mix(near, far, 0.35);
          // Blades lighter at the tips, a little soil between them, patchy wear at large scale
          diffuseColor.rgb *= 0.78 + 0.42 * blade;
          diffuseColor.rgb *= 0.96 + 0.08 * gaps;
          // Large, soft patches: worn and lush areas, slightly yellower where worn
          diffuseColor.rgb *= mix(vec3(1.06, 1.02, 0.92), vec3(0.9, 0.97, 0.95), wear);
          // Pull the green toward a natural, slightly olive turf
          float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          diffuseColor.rgb = mix(vec3(lum), diffuseColor.rgb, 0.82);
          if (uStripe > 0.0) {
            float band = mod(floor((10.0 - p.y) / uStripe), 2.0) * 2.0 - 1.0;
            vec3 toCam = normalize(cameraPosition - vTurfPos);
            diffuseColor.rgb *= 1.0 + band * (0.12 + 0.1 * toCam.z);
          }
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor - 0.18 * texture2D(uDetail, vTurfPos.xz / 1.25).r + 0.06, 0.0, 1.0);',
      );
  };
  mat.customProgramCacheKey = () => `turf-${stripe}`;
  mat.needsUpdate = true;
}
