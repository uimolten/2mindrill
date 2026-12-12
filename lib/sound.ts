'use client';

/**
 * Procedural game audio built on the Web Audio API: no audio files to ship.
 * Every sound is synthesized from oscillators and filtered noise.
 */

import { useSyncExternalStore } from 'react';

let ctx: AudioContext | null = null;
let muted = false;
const listeners = new Set<() => void>();

if (typeof window !== 'undefined') {
  try {
    muted = window.localStorage.getItem('drill:muted') === '1';
  } catch {
    // Storage blocked by browser policy: keep the in-memory default
  }
}

function audio(): AudioContext | null {
  if (typeof window === 'undefined' || muted) return null;
  if (!ctx) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
    } catch {
      return null; // audio unavailable: play silently
    }
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function noiseBuffer(ac: AudioContext, seconds: number): AudioBuffer {
  const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * seconds), ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

function envGain(ac: AudioContext, peak: number, attack: number, hold: number, release: number, at = ac.currentTime) {
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + attack);
  g.gain.setValueAtTime(peak, at + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + hold + release);
  g.connect(ac.destination);
  return g;
}

/** Referee whistle: a warbling ~2.8kHz tone. */
export function whistle(duration = 0.35) {
  const ac = audio();
  if (!ac) return;
  const osc = ac.createOscillator();
  const lfo = ac.createOscillator();
  const lfoGain = ac.createGain();
  osc.type = 'square';
  osc.frequency.value = 2800;
  lfo.frequency.value = 28;
  lfoGain.gain.value = 140;
  lfo.connect(lfoGain).connect(osc.frequency);
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 2800;
  filter.Q.value = 6;
  osc.connect(filter).connect(envGain(ac, 0.12, 0.01, duration, 0.08));
  osc.start();
  lfo.start();
  osc.stop(ac.currentTime + duration + 0.12);
  lfo.stop(ac.currentTime + duration + 0.12);
}

/** Crowd roar: band-passed noise swell. `intensity` 0-1. */
export function crowd(intensity = 0.6, duration = 2.2) {
  const ac = audio();
  if (!ac) return;
  const src = ac.createBufferSource();
  src.buffer = noiseBuffer(ac, duration + 0.5);
  const bp = ac.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 900;
  bp.Q.value = 0.6;
  const lp = ac.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(1200, ac.currentTime);
  lp.frequency.linearRampToValueAtTime(2600 + intensity * 2000, ac.currentTime + duration * 0.4);
  src.connect(bp).connect(lp).connect(envGain(ac, 0.08 + intensity * 0.22, duration * 0.25, duration * 0.35, duration * 0.4));
  src.start();
}

/** Short low thump: tackles, card slams, banner hits. */
export function thud(pitch = 90, gain = 0.5) {
  const ac = audio();
  if (!ac) return;
  const osc = ac.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(pitch * 2, ac.currentTime);
  osc.frequency.exponentialRampToValueAtTime(pitch * 0.5, ac.currentTime + 0.18);
  osc.connect(envGain(ac, gain, 0.005, 0.02, 0.22));
  osc.start();
  osc.stop(ac.currentTime + 0.3);
}

/** Card flip / UI tick: a filtered noise click. */
export function tick(freq = 3200) {
  const ac = audio();
  if (!ac) return;
  const src = ac.createBufferSource();
  src.buffer = noiseBuffer(ac, 0.05);
  const hp = ac.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = freq;
  src.connect(hp).connect(envGain(ac, 0.18, 0.002, 0.005, 0.04));
  src.start();
}

/** Rising arpeggio for reveals and touchdowns. */
export function fanfare(steps = [523, 659, 784, 1046]) {
  const ac = audio();
  if (!ac) return;
  steps.forEach((f, i) => {
    const at = ac.currentTime + i * 0.09;
    const osc = ac.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = f;
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    osc.connect(lp).connect(envGain(ac, 0.06, 0.01, 0.08, 0.25, at));
    osc.start(at);
    osc.stop(at + 0.4);
  });
}

// ---------- mute store ----------

export function setMuted(next: boolean) {
  muted = next;
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem('drill:muted', next ? '1' : '0');
  } catch {
    // Storage blocked: the choice lasts for this session only
  }
  if (next && ctx) void ctx.suspend();
  listeners.forEach((l) => l());
}

export function useMuted(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => muted,
    () => false
  );
}
