import * as THREE from 'three';
import type { Uniform } from './uniforms';

/** Font family behind one of the app's next/font CSS variables, for drawing on canvases. */
export function appFont(variable: '--font-display' | '--font-cond' | '--font-body', fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
  return v ? `${v}, ${fallback}` : fallback;
}

/** Waits for the jersey font so numbers are not drawn in a fallback face. */
export async function loadFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const cond = appFont('--font-cond', 'sans-serif');
  const display = appFont('--font-display', 'sans-serif');
  await Promise.all([document.fonts.load(`800 100px ${cond}`), document.fonts.load(`400 100px ${display}`)]).catch(() => undefined);
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Light mesh-knit pattern so jerseys read as fabric up close. */
function knit(ctx: CanvasRenderingContext2D, w: number, h: number, alpha: number) {
  ctx.save();
  ctx.globalAlpha = alpha;
  for (let y = 0; y < h; y += 4) {
    for (let x = (y / 4) % 2 ? 2 : 0; x < w; x += 4) {
      ctx.fillStyle = '#000';
      ctx.fillRect(x, y, 1.4, 1.4);
    }
  }
  ctx.restore();
}

function drawNumber(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, u: Uniform, font: string) {
  ctx.font = `800 ${size}px ${font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  // Condensed face stretched wide, like block jersey numerals
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1.35, 1);
  ctx.lineWidth = size * 0.11;
  ctx.strokeStyle = u.outline;
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = u.number;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

/**
 * Jersey texture for the torso lathe. The lathe's seam sits on the player's right
 * side, so u = 0.75 is the chest and u = 0.25 is the back; v runs waist (bottom) to collar (top).
 */
export function jerseyTexture(u: Uniform, number: number | undefined, name: string | undefined): THREE.CanvasTexture {
  const W = 512;
  const H = 256;
  const [c, ctx] = canvas(W, H);
  ctx.fillStyle = u.jersey;
  ctx.fillRect(0, 0, W, H);
  knit(ctx, W, H, 0.07);
  // Collar trim
  ctx.fillStyle = u.trim;
  ctx.fillRect(0, 0, W, 10);
  // Side panels
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 18, H);
  ctx.fillRect(W / 2 - 18, 0, 36, H);
  ctx.fillRect(W - 18, 0, 18, H);
  ctx.globalAlpha = 1;
  void number;
  void name;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Front or back number (with the name plate on the back), drawn on a transparent decal over the pads. */
export function numberDecalTexture(u: Uniform, number: number | undefined, name?: string): THREE.CanvasTexture {
  const [c, ctx] = canvas(256, 256);
  const font = appFont('--font-cond', '"Arial Narrow", sans-serif');
  if (number !== undefined) drawNumber(ctx, String(number), 128, name ? 150 : 132, name ? 168 : 178, u, font);
  if (name) {
    ctx.font = `700 34px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = u.number;
    ctx.fillText(name.toUpperCase(), 128, 34, 220);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Shoulder numbers on the pads (TV numbers). */
export function sleeveTexture(u: Uniform, number: number | undefined): THREE.CanvasTexture {
  const [c, ctx] = canvas(256, 128);
  ctx.fillStyle = u.jersey;
  ctx.fillRect(0, 0, 256, 128);
  knit(ctx, 256, 128, 0.07);
  if (number !== undefined) {
    const font = appFont('--font-cond', 'sans-serif');
    // Sphere UVs: left shoulder near u = 0, right near u = 0.5
    // Sphere UVs: the right shoulder sits on the seam (u = 0 and 1), the left at u = 0.5
    drawNumber(ctx, String(number), 0, 128 * 0.3, 26, u, font);
    drawNumber(ctx, String(number), 256, 128 * 0.3, 26, u, font);
    drawNumber(ctx, String(number), 128, 128 * 0.3, 26, u, font);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Name plate shown above a drafted player before the snap. */
export function nameTagTexture(name: string, number: number | undefined): THREE.CanvasTexture {
  const [c, ctx] = canvas(512, 96);
  const font = appFont('--font-cond', 'sans-serif');
  ctx.font = `800 54px ${font}`;
  const label = name.toUpperCase();
  const tw = ctx.measureText(label).width;
  const nw = number !== undefined ? 70 : 0;
  const total = tw + nw + 36;
  const x0 = (512 - total) / 2;
  ctx.fillStyle = 'rgba(4,8,26,.82)';
  ctx.fillRect(x0, 14, total, 68);
  if (number !== undefined) {
    ctx.fillStyle = '#FF6A13';
    ctx.fillRect(x0, 14, nw, 68);
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(number), x0 + nw / 2, 50);
  }
  ctx.fillStyle = '#F2F0E6';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x0 + nw + 18, 50);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
