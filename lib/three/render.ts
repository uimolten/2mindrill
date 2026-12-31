import * as THREE from 'three';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * Image pipeline for the field: a night-game environment for reflections, then
 * MSAA → ground-truth ambient occlusion → bloom on the stadium lights → filmic tone
 * mapping → a broadcast-style grade (gentle contrast, warm highlights, vignette).
 * Quality steps down on its own if the device can't hold the frame rate.
 *
 * Built by hand rather than on EffectComposer to keep the GPU cool: only the scene itself
 * is multisampled, ambient occlusion runs at half resolution, the shadow map is drawn once
 * a frame, and everything after bloom is a single full-screen pass straight to the canvas.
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

/**
 * The last pass: ambient occlusion and bloom over the scene, filmic tone mapping, sRGB, then
 * the grade (contrast, a touch of warmth in the highlights, saturation and a vignette).
 */
const FINAL_VERTEX = `precision highp float;
  uniform mat4 modelViewMatrix; uniform mat4 projectionMatrix; attribute vec3 position; attribute vec2 uv; varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FINAL_FRAGMENT = `precision highp float;
  uniform sampler2D tScene; uniform sampler2D tAo; uniform sampler2D tBloom;
  uniform float uAo; uniform float uBloom; uniform float uVignette; varying vec2 vUv;
  #include <tonemapping_pars_fragment>
  #include <colorspace_pars_fragment>
  void main() {
    vec3 c = texture2D(tScene, vUv).rgb;
    if (uAo > 0.0) c *= mix(vec3(1.0), texture2D(tAo, vUv).rgb, uAo);
    if (uBloom > 0.0) { vec4 b = texture2D(tBloom, vUv); c += b.rgb * b.a; }
    c = sRGBTransferOETF(vec4(ACESFilmicToneMapping(c), 1.0)).rgb;
    // Gentle S-curve around mid grey
    c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, 1.08);
    c += vec3(0.012, 0.006, -0.008) * smoothstep(0.45, 1.0, l);
    vec2 d = vUv - 0.5;
    c *= 1.0 - uVignette * dot(d, d) * 1.6;
    gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
  }`;

const BLUR_X = new THREE.Vector2(1, 0);
const BLUR_Y = new THREE.Vector2(0, 1);

/** Bloom that leaves its glow in a texture for the final pass, instead of blending it back over the frame. */
class BloomTexture extends UnrealBloomPass {
  get texture(): THREE.Texture {
    return this.renderTargetsHorizontal[0].texture;
  }

  renderFrom(renderer: THREE.WebGLRenderer, input: THREE.Texture) {
    const quad = this.fsQuad;
    const draw = (material: THREE.Material, target: THREE.WebGLRenderTarget) => {
      quad.material = material;
      renderer.setRenderTarget(target);
      quad.render(renderer);
    };
    const high = this.materialHighPassFilter;
    high.uniforms.tDiffuse.value = input;
    draw(high, this.renderTargetBright);
    let from = this.renderTargetBright;
    for (let i = 0; i < this.nMips; i++) {
      const blur = this.separableBlurMaterials[i];
      blur.uniforms.colorTexture.value = from.texture;
      blur.uniforms.direction.value = BLUR_X;
      draw(blur, this.renderTargetsHorizontal[i]);
      blur.uniforms.colorTexture.value = this.renderTargetsHorizontal[i].texture;
      blur.uniforms.direction.value = BLUR_Y;
      draw(blur, this.renderTargetsVertical[i]);
      from = this.renderTargetsVertical[i];
    }
    this.compositeMaterial.uniforms.bloomRadius.value = this.radius;
    draw(this.compositeMaterial, this.renderTargetsHorizontal[0]);
  }
}

/**
 * Marks an object for the depth/normal/shadow prepass: 'only' is drawn there and nowhere
 * else (a player's merged body), 'skip' is left out of it (the parts that body stands in for).
 */
export type PrepassRole = 'only' | 'skip';
export const setPrepass = (o: THREE.Object3D, role: PrepassRole) => {
  o.userData.prepass = role;
  if (role === 'only') o.visible = false;
};

export type Quality = 'high' | 'medium' | 'low';

export class RenderPipeline {
  private readonly target: THREE.WebGLRenderTarget;
  private readonly ao: GTAOPass | null = null;
  private aoOn = false;
  private readonly bloom: BloomTexture;
  private readonly final: THREE.RawShaderMaterial;
  private readonly quad: FullScreenQuad;
  private quality: Quality;
  /** Frame-time samples (ms) for stepping quality down. */
  private samples: number[] = [];
  private settledAt = 0;
  private readonly hidden: THREE.Object3D[] = [];
  private readonly shown: THREE.Object3D[] = [];

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    quality: Quality,
  ) {
    this.quality = quality;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: quality === 'low' ? 0 : 4, resolveDepthBuffer: false });
    if (quality === 'high') {
      const ao = new GTAOPass(scene, camera, Math.ceil(size.x / 2), Math.ceil(size.y / 2));
      ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, samples: 12 });
      // The denoise radius is in pixels: half as many at half resolution
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 3, rings: 2, samples: 12 });
      // Stops after the denoise; the final pass applies the result
      ao.output = GTAOPass.OUTPUT.Off;
      this.ao = ao;
      this.aoOn = true;
    }
    this.bloom = new BloomTexture(new THREE.Vector2(size.x, size.y), 0.55, 0.6, 1.6);
    this.bloom.enabled = quality !== 'low';
    this.final = new THREE.RawShaderMaterial({
      uniforms: {
        tScene: { value: this.target.texture },
        tAo: { value: this.ao?.gtaoMap ?? null },
        tBloom: { value: this.bloom.texture },
        uAo: { value: 0 },
        uBloom: { value: 0 },
        uVignette: { value: 0.32 },
        toneMappingExposure: { value: 1 },
      },
      vertexShader: FINAL_VERTEX,
      fragmentShader: FINAL_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.quad = new FullScreenQuad(this.final);
    // Each render() call would redraw the shadow map; once a frame is enough
    renderer.shadowMap.autoUpdate = false;
  }

  setSize(w: number, h: number) {
    const ratio = this.renderer.getPixelRatio();
    const x = Math.max(2, Math.floor(w * ratio));
    const y = Math.max(2, Math.floor(h * ratio));
    this.target.setSize(x, y);
    this.ao?.setSize(Math.ceil(x / 2), Math.ceil(y / 2));
    this.bloom.setSize(x, y);
  }

  /**
   * Shadow map, depth, normals and occlusion. The shadow map is drawn by whichever render()
   * comes first, so doing this before the scene lets each player's merged body cast it.
   */
  private prepass(ao: GTAOPass) {
    this.scene.traverseVisible((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
      // Overlays, glare and name tags aren't solid, so nothing should be shaded by them
      if (o.userData.prepass === 'skip' || (mat && !Array.isArray(mat) && !mat.depthWrite)) this.hidden.push(o);
    });
    this.scene.traverse((o) => {
      if (o.userData.prepass === 'only') this.shown.push(o);
    });
    for (const o of this.hidden) o.visible = false;
    for (const o of this.shown) o.visible = true;
    ao.render(this.renderer, this.target, this.target, 0, false);
    for (const o of this.hidden) o.visible = true;
    for (const o of this.shown) o.visible = false;
    this.hidden.length = this.shown.length = 0;
  }

  /** Renders a frame; `ms` is the time since the last one, to step quality down on a slow device. */
  render(ms?: number) {
    const r = this.renderer;
    r.shadowMap.needsUpdate = true;
    if (this.ao && this.aoOn) this.prepass(this.ao);
    r.setRenderTarget(this.target);
    r.render(this.scene, this.camera);
    if (this.bloom.enabled) this.bloom.renderFrom(r, this.target.texture);
    const u = this.final.uniforms;
    u.uAo.value = this.aoOn ? 0.85 : 0;
    u.uBloom.value = this.bloom.enabled ? 1 : 0;
    u.toneMappingExposure.value = r.toneMappingExposure;
    r.setRenderTarget(null);
    this.quad.render(r);
    this.adapt(ms);
  }

  private adapt(ms?: number) {
    if (ms === undefined || this.quality === 'low') return;
    const now = performance.now();
    if (now < this.settledAt) return;
    this.samples.push(ms);
    if (this.samples.length < 90) return;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    this.samples = [];
    // Below ~45 fps: drop the costliest effect first, then bloom
    if (median > 22) {
      if (this.aoOn) this.aoOn = false;
      else if (this.bloom.enabled) {
        this.bloom.enabled = false;
        this.quality = 'low';
      }
      this.settledAt = now + 1500;
    }
  }

  dispose() {
    this.target.dispose();
    this.ao?.dispose();
    this.bloom.dispose();
    this.final.dispose();
    this.quad.dispose();
  }
}
