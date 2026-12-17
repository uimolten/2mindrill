'use client';

/**
 * Game audio on the Web Audio API. Crowd and the QB's cadence are recorded samples
 * (public/sounds, see public/sounds/CREDITS.md); everything else, and any sample that
 * hasn't loaded yet, is synthesized from oscillators and filtered noise.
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

// ---------- recorded samples ----------

type SampleName = 'crowd-bed' | 'crowd-swell' | 'crowd-cheer' | 'crowd-gasp' | 'qb-hut' | 'qb-hup';
const samples = new Map<SampleName, AudioBuffer>();
const loading = new Map<SampleName, Promise<AudioBuffer | null>>();

function loadSample(ac: AudioContext, name: SampleName): Promise<AudioBuffer | null> {
  let p = loading.get(name);
  if (!p) {
    p = fetch(`/sounds/${name}.mp3`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.statusText))))
      .then((b) => ac.decodeAudioData(b))
      .then((buf) => {
        samples.set(name, buf);
        return buf;
      })
      .catch(() => null);
    loading.set(name, p);
  }
  return p;
}

/** Fetch and decode every sample now, so the first cadence and roar aren't late. */
export function preloadStadium() {
  const ac = audio();
  if (!ac) return;
  (['crowd-bed', 'crowd-swell', 'crowd-cheer', 'crowd-gasp', 'qb-hut', 'qb-hup'] as SampleName[]).forEach((n) => void loadSample(ac, n));
}

/** A short, bright stadium echo for voices on the field. */
let echo: ConvolverNode | null = null;
function stadiumEcho(ac: AudioContext): ConvolverNode {
  if (echo && echo.context === ac) return echo;
  const len = Math.floor(ac.sampleRate * 1.4);
  const ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < len; i++) {
      const t = i / ac.sampleRate;
      // Sparse early slaps off the stands, then a diffuse tail
      const slap = t > 0.09 && t < 0.1 ? 0.5 : t > 0.21 && t < 0.22 ? 0.3 : 0;
      d[i] = ((Math.random() * 2 - 1) * 0.35 + slap * (Math.random() * 2 - 1)) * Math.exp(-t * 4.2);
    }
  }
  echo = ac.createConvolver();
  echo.buffer = ir;
  const wet = ac.createGain();
  wet.gain.value = 0.35;
  echo.connect(wet).connect(ac.destination);
  return echo;
}

function playSample(ac: AudioContext, buf: AudioBuffer, opts: { gain: number; rate?: number; at?: number; fadeAfter?: number; wet?: boolean }) {
  const src = ac.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = opts.rate ?? 1;
  const g = ac.createGain();
  const at = opts.at ?? ac.currentTime;
  g.gain.setValueAtTime(opts.gain, at);
  src.connect(g).connect(ac.destination);
  if (opts.wet) g.connect(stadiumEcho(ac));
  src.start(at);
  if (opts.fadeAfter !== undefined) {
    g.gain.setValueAtTime(opts.gain, at + opts.fadeAfter);
    g.gain.exponentialRampToValueAtTime(0.0001, at + opts.fadeAfter + 1.2);
    src.stop(at + opts.fadeAfter + 1.3);
  }
  return src;
}

/**
 * The QB's cadence: "Hut!" calls with a little variation in pitch, echoing off the
 * stands. `calls` huts, `gap` seconds apart; the first one sounds now.
 */
export function cadence(calls = 1, gap = 0.32, loud = 1) {
  const ac = audio();
  if (!ac) return;
  const buf = samples.get('qb-hut') ?? samples.get('qb-hup');
  if (!buf) {
    void loadSample(ac, 'qb-hut');
    thud(70, 0.5);
    return;
  }
  for (let i = 0; i < calls; i++) {
    playSample(ac, buf, { gain: 0.9 * loud, rate: 0.93 + Math.random() * 0.08, at: ac.currentTime + i * gap, wet: true });
  }
}

/** Crowd roar for big moments: the recorded cheer, faded out after `duration` seconds. */
export function crowd(intensity = 0.6, duration = 2.2) {
  const ac = audio();
  if (!ac) return;
  const cheer = samples.get('crowd-cheer');
  if (cheer) {
    playSample(ac, cheer, { gain: 0.25 + intensity * 0.55, rate: 0.97 + Math.random() * 0.06, fadeAfter: duration });
    return;
  }
  void loadSample(ac, 'crowd-cheer');
  synthCrowd(ac, intensity, duration);
}

/** The crowd catching its breath: a turnover, a big hit. */
export function gasp(gain = 0.6) {
  const ac = audio();
  if (!ac) return;
  const buf = samples.get('crowd-gasp');
  if (buf) playSample(ac, buf, { gain, fadeAfter: 2.2 });
  else void loadSample(ac, 'crowd-gasp');
}

/**
 * The stadium underneath the game: a looping crowd bed plus a swell layer whose volume
 * follows `pressure` (0 calm .. 1 the whole place on its feet before a big snap).
 */
const bed: { ac: AudioContext | null; base: GainNode | null; swell: GainNode | null; srcs: AudioBufferSourceNode[]; on: boolean; pressure: number } = {
  ac: null,
  base: null,
  swell: null,
  srcs: [],
  on: false,
  pressure: 0,
};

async function startBed() {
  const ac = audio();
  if (!ac || (bed.ac === ac && bed.srcs.length)) return;
  const [b, s] = await Promise.all([loadSample(ac, 'crowd-bed'), loadSample(ac, 'crowd-swell')]);
  if (!bed.on || !b || bed.srcs.length) return;
  bed.ac = ac;
  bed.base = ac.createGain();
  bed.base.gain.value = 0.0001;
  bed.base.connect(ac.destination);
  bed.swell = ac.createGain();
  bed.swell.gain.value = 0.0001;
  bed.swell.connect(ac.destination);
  const loop = (buf: AudioBuffer, to: GainNode) => {
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(to);
    src.start(ac.currentTime, Math.random() * buf.duration);
    bed.srcs.push(src);
  };
  loop(b, bed.base);
  if (s) loop(s, bed.swell);
  applyPressure(1.5);
}

function applyPressure(ramp: number) {
  const ac = bed.ac;
  if (!ac || !bed.base || !bed.swell) return;
  const p = bed.pressure;
  const t = ac.currentTime;
  bed.base.gain.cancelScheduledValues(t);
  bed.base.gain.setTargetAtTime(0.16 + p * 0.22, t, ramp / 3);
  bed.swell.gain.cancelScheduledValues(t);
  bed.swell.gain.setTargetAtTime(0.0001 + Math.max(0, p - 0.15) * 0.75, t, ramp / 3);
}

export function stadiumOn() {
  bed.on = true;
  void startBed();
}

export function stadiumOff() {
  bed.on = false;
  bed.srcs.forEach((s) => {
    try {
      s.stop();
    } catch {
      // already stopped
    }
  });
  bed.srcs = [];
  bed.base?.disconnect();
  bed.swell?.disconnect();
  bed.base = bed.swell = null;
  bed.ac = null;
}

/** How loud the stands are: rises before a big snap, settles during and after the play. */
export function setCrowdPressure(p: number, ramp = 1.2) {
  bed.pressure = Math.max(0, Math.min(1, p));
  if (bed.on && !bed.srcs.length) void startBed();
  applyPressure(ramp);
}

function synthCrowd(ac: AudioContext, intensity: number, duration: number) {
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
  // Unmuted with the stadium on: start the crowd that couldn't start while muted
  if (!next && bed.on && !bed.srcs.length) void startBed();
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
