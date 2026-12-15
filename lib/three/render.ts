import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/**
 * Image pipeline for the field: a night-game environment for reflections, then
 * MSAA → ground-truth ambient occlusion → bloom on the stadium lights → filmic tone
 * mapping → a broadcast-style grade (gentle contrast, warm highlights, vignette).
 * Quality steps down on its own if the device can't hold the frame rate.
 */

/**
 * A night stadium as seen from the field, for image-based lighting: a dark sky, a ring
 * of floodlight banks on the rim, the lit bowl below them and green turf bounce. Helmets,
 * facemasks and the ball reflect this, and it fills shadows with cool, skylike light.
 */
export function stadiumEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const env = new THREE.Scene();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(100, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {},
      vertexShader: 'varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec3 vDir;
        void main() {
          float h = vDir.y;
          vec3 sky = mix(vec3(0.05, 0.07, 0.14), vec3(0.012, 0.016, 0.04), smoothstep(0.25, 0.9, h));
          // Lit seating bowl between the turf and the rim
          vec3 bowl = vec3(0.16, 0.15, 0.17);
          vec3 turf = vec3(0.09, 0.2, 0.08);
          vec3 c = h > 0.32 ? sky : h > 0.0 ? mix(bowl, sky, smoothstep(0.22, 0.32, h)) : turf;
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  env.add(dome);
  // Floodlight banks on the rim, all the way around
  const bank = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.96, 0.88).multiplyScalar(14) });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(16, 3.2), bank);
    m.position.set(Math.cos(a) * 80, 34, Math.sin(a) * 80);
    m.lookAt(0, 0, 0);
    env.add(m);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(env, 0.02).texture;
  pm.dispose();
  env.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    (m.material as THREE.Material | undefined)?.dispose();
  });
  return tex;
}

/** Contrast, a touch of warmth in the highlights, saturation and a vignette, after tone mapping. */
const GradeShader = {
  uniforms: { tDiffuse: { value: null as THREE.Texture | null }, uVignette: { value: 0.32 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uVignette; varying vec2 vUv;
    void main() {
      vec4 t = texture2D(tDiffuse, vUv);
      vec3 c = t.rgb;
      // Gentle S-curve around mid grey
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 1.08);
      c += vec3(0.012, 0.006, -0.008) * smoothstep(0.45, 1.0, l);
      vec2 d = vUv - 0.5;
      c *= 1.0 - uVignette * dot(d, d) * 1.6;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), t.a);
    }`,
};

export type Quality = 'high' | 'medium' | 'low';

export class RenderPipeline {
  private readonly composer: EffectComposer;
  private readonly ao: GTAOPass | null;
  private readonly bloom: UnrealBloomPass;
  private quality: Quality;
  /** Frame-time samples (ms) for stepping quality down. */
  private samples: number[] = [];
  private settledAt = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    quality: Quality,
  ) {
    this.quality = quality;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: quality === 'low' ? 0 : 4 });
    const c = (this.composer = new EffectComposer(renderer, target));
    c.addPass(new RenderPass(scene, camera));
    this.ao = null;
    if (quality === 'high') {
      const ao = new GTAOPass(scene, camera, size.x, size.y);
      ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, samples: 12 });
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
      ao.blendIntensity = 0.85;
      c.addPass(ao);
      this.ao = ao;
    }
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.55, 0.6, 1.6);
    this.bloom.enabled = quality !== 'low';
    c.addPass(this.bloom);
    c.addPass(new OutputPass());
    c.addPass(new ShaderPass(GradeShader));
  }

  setSize(w: number, h: number) {
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
  }

  /** Renders a frame; `ms` is the time since the last one, to step quality down on a slow device. */
  render(ms?: number) {
    this.composer.render();
    if (ms === undefined || this.quality === 'low') return;
    const now = performance.now();
    if (now < this.settledAt) return;
    this.samples.push(ms);
    if (this.samples.length < 90) return;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    this.samples = [];
    // Below ~45 fps: drop the costliest effect first, then bloom and MSAA's extra resolution
    if (median > 22) {
      if (this.ao?.enabled) this.ao.enabled = false;
      else if (this.bloom.enabled) {
        this.bloom.enabled = false;
        this.quality = 'low';
      }
      this.settledAt = now + 1500;
    }
  }

  dispose() {
    this.composer.dispose();
    this.ao?.dispose();
    this.bloom.dispose();
  }
}
