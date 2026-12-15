#!/usr/bin/env node
// Audio analysis for beat-synced motion graphics. Pure JS (no native deps) + ffmpeg for decoding.
//
//   node scripts/analyze.mjs song.mp3 [--out analysis.json] [--fps 30] [--bpm 120] [--min-bpm 70 --max-bpm 180]
//
// Writes analysis.json AND a twin analysis.js (window.__ANALYSIS__ = ...) so templates opened from file://
// can load it with a <script> tag. Contents:
//   tempo, beatInterval, beats[], downbeats[], beatStrength[], onsets[{t,strength}],
//   frames: { rms, bass, lowmid, mid, high } (one 0..1 value per video frame at --fps),
//   spectrum: 32 log-spaced bins per frame (0..255), wave: peak envelope at 120 Hz (0..1)
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname, basename, extname, join } from 'node:path';

const argv = process.argv.slice(2);
const args = {}; const pos = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) { const k = argv[i].slice(2); const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) args[k] = true; else { args[k] = v; i++; } }
  else pos.push(argv[i]);
}
const input = pos[0] || args.audio;
if (!input) { console.error('Usage: node analyze.mjs <audio-file> [--out analysis.json] [--fps 30] [--bpm N]'); process.exit(1); }
const SR = 22050;
const FPS = Number(args.fps || 30);
const out = resolve(args.out || join(dirname(resolve(input)), 'analysis.json'));

// ---------- decode ----------
function decode(file) {
  return new Promise((res, rej) => {
    const ff = spawn('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-']);
    const chunks = []; let err = '';
    ff.stdout.on('data', c => chunks.push(c));
    ff.stderr.on('data', d => (err += d));
    ff.on('close', code => {
      if (code !== 0) return rej(new Error('ffmpeg failed: ' + err));
      const buf = Buffer.concat(chunks);
      res(new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4)));
    });
  });
}

// ---------- FFT (radix-2, in place) ----------
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}
const hann = n => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
function magSpectrum(x, center, N, win) {
  const re = new Float64Array(N), im = new Float64Array(N);
  const s = Math.round(center - N / 2);
  for (let i = 0; i < N; i++) { const k = s + i; re[i] = k >= 0 && k < x.length ? x[k] * win[i] : 0; }
  fft(re, im);
  const m = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) m[i] = Math.hypot(re[i], im[i]);
  return m;
}
const percentile = (arr, p) => { const a = Array.from(arr).sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(p * (a.length - 1)))] || 0; };
const r3 = v => Math.round(v * 1000) / 1000;

const x = await decode(input);
const duration = x.length / SR;
if (!x.length) { console.error('No audio decoded.'); process.exit(1); }

// ---------- onset envelope (spectral flux on log magnitude) ----------
const N_ON = 1024, HOP = 256; // ~11.6 ms hop
const winOn = hann(N_ON);
const nOn = Math.floor(x.length / HOP);
const flux = new Float64Array(nOn);
let prev = null;
const maxBin = Math.floor(8000 / (SR / N_ON));
for (let f = 0; f < nOn; f++) {
  const m = magSpectrum(x, f * HOP, N_ON, winOn);
  const lm = new Float64Array(maxBin);
  for (let i = 0; i < maxBin; i++) lm[i] = Math.log1p(1000 * m[i]);
  if (prev) { let s = 0; for (let i = 1; i < maxBin; i++) { const d = lm[i] - prev[i]; if (d > 0) s += d * (i < 24 ? 1.6 : 1); } flux[f] = s; }
  prev = lm;
}
const onT = f => f * HOP / SR;
// normalise + local mean subtraction
const fmax = percentile(flux, 0.99) || 1;
const env = flux.map(v => Math.min(1.5, v / fmax));

// ---------- onsets: adaptive-threshold peak picking ----------
const onsets = [];
{
  const W = Math.round(0.12 * SR / HOP), minGap = Math.round(0.07 * SR / HOP);
  let last = -1e9;
  for (let f = 1; f < nOn - 1; f++) {
    let sum = 0, cnt = 0, isMax = true;
    for (let k = Math.max(0, f - W); k <= Math.min(nOn - 1, f + W); k++) { sum += env[k]; cnt++; if (env[k] > env[f]) isMax = false; }
    const thr = 1.35 * (sum / cnt) + 0.07;
    if (isMax && env[f] > thr && f - last >= minGap) { onsets.push({ t: r3(onT(f)), strength: r3(Math.min(1, env[f])) }); last = f; }
  }
}

// ---------- tempo: autocorrelation of onset envelope with a log-normal prior around 120 BPM ----------
const minBpm = Number(args['min-bpm'] || 70), maxBpm = Number(args['max-bpm'] || 180);
let tempo, period; // period in onset frames
{
  const e = env.map(v => v); const mean = e.reduce((a, b) => a + b, 0) / e.length;
  for (let i = 0; i < e.length; i++) e[i] = Math.max(0, e[i] - mean);
  const fpsOn = SR / HOP;
  const lagMin = Math.floor(60 * fpsOn / maxBpm), lagMax = Math.ceil(60 * fpsOn / minBpm);
  const ac = new Float64Array(lagMax + 2);
  for (let L = lagMin - 1; L <= lagMax + 1; L++) { let s = 0; for (let i = 0; i + L < e.length; i++) s += e[i] * e[i + L]; ac[L] = s / (e.length - L); }
  let best = -1, bestL = lagMin;
  for (let L = lagMin; L <= lagMax; L++) {
    const bpm = 60 * fpsOn / L;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
    // also reward the double-period (helps pick the beat, not the 8th note)
    const score = (ac[L] + 0.5 * (ac[2 * L] || 0)) * prior;
    if (score > best) { best = score; bestL = L; }
  }
  // octave correction: very fast tempi are usually 8th notes when the half-tempo also correlates well
  const peakNear = L0 => { let bl = Math.round(L0), bv = -Infinity; for (let L = Math.round(L0) - 2; L <= Math.round(L0) + 2; L++) if (L > 1 && L < ac.length && ac[L] > bv) { bv = ac[L]; bl = L; } return [bl, bv]; };
  if (60 * fpsOn / bestL > 150 && 2 * bestL <= lagMax + 1) { const [l2, v2] = peakNear(2 * bestL); if (v2 >= 0.5 * ac[bestL]) bestL = l2; }
  else if (60 * fpsOn / bestL < 72) { const [l2, v2] = peakNear(bestL / 2); if (v2 >= 0.5 * ac[bestL]) bestL = l2; }
  // parabolic refinement
  const a = ac[bestL - 1], b = ac[bestL], c = ac[bestL + 1];
  const d = (a - 2 * b + c) !== 0 ? 0.5 * (a - c) / (a - 2 * b + c) : 0;
  period = bestL + Math.max(-0.5, Math.min(0.5, d));
  tempo = 60 * fpsOn / period;
  if (args.bpm) { tempo = Number(args.bpm); period = 60 * fpsOn / tempo; }
}

// ---------- beat tracking: dynamic programming (Ellis 2007) ----------
let beats = [];
{
  const n = env.length, P = period, tight = 100;
  const score = new Float64Array(n), back = new Int32Array(n).fill(-1);
  const loc = env.map(v => v); // local score
  for (let i = 0; i < n; i++) {
    let bestS = 0, bestJ = -1;
    const lo = Math.max(0, Math.round(i - 2 * P)), hi = Math.round(i - P / 2);
    for (let j = lo; j <= hi && j < i; j++) {
      const s = score[j] - tight * Math.pow(Math.log((i - j) / P), 2);
      if (bestJ < 0 || s > bestS) { bestS = s; bestJ = j; }
    }
    score[i] = loc[i] + (bestJ >= 0 ? Math.max(0, bestS) : 0);
    back[i] = bestJ >= 0 && bestS > 0 ? bestJ : -1;
  }
  // best end point within the last period
  let end = n - 1, bs = -Infinity;
  for (let i = Math.max(0, Math.floor(n - P)); i < n; i++) if (score[i] > bs) { bs = score[i]; end = i; }
  const path = []; for (let i = end; i >= 0; i = back[i]) path.push(i);
  path.reverse();
  beats = path.map(onT);
  // extend the grid to cover silence at the start / end of the track
  const Ps = P * HOP / SR;
  if (beats.length) {
    while (beats[0] - Ps > -0.02) beats.unshift(beats[0] - Ps);
    while (beats[beats.length - 1] + Ps < duration - 0.02) beats.push(beats[beats.length - 1] + Ps);
  }
  beats = beats.filter(b => b >= -0.03).map(b => r3(Math.max(0, b)));
}

// ---------- per-frame features at video fps ----------
const N_F = 2048, winF = hann(N_F);
const nFrames = Math.ceil(duration * FPS);
const binHz = SR / N_F;
const bandDefs = { bass: [20, 160], lowmid: [160, 600], mid: [600, 2500], high: [2500, 9000] };
const raw = { rms: [], bass: [], lowmid: [], mid: [], high: [] };
const NB = 32, specRaw = [];
const edges = Array.from({ length: NB + 1 }, (_, i) => 40 * Math.pow(10000 / 40, i / NB));
for (let f = 0; f < nFrames; f++) {
  const c = (f / FPS) * SR;
  let s = 0, cnt = 0;
  const half = Math.round(SR / FPS);
  for (let k = Math.max(0, Math.round(c - half)); k < Math.min(x.length, Math.round(c + half)); k++) { s += x[k] * x[k]; cnt++; }
  raw.rms.push(Math.sqrt(s / Math.max(1, cnt)));
  const m = magSpectrum(x, c, N_F, winF);
  for (const [name, [lo, hi]] of Object.entries(bandDefs)) {
    let e = 0; for (let i = Math.floor(lo / binHz); i <= Math.min(m.length - 1, Math.ceil(hi / binHz)); i++) e += m[i] * m[i];
    raw[name].push(Math.sqrt(e));
  }
  const bins = [];
  for (let b = 0; b < NB; b++) {
    const lo = Math.floor(edges[b] / binHz), hi = Math.max(lo, Math.floor(edges[b + 1] / binHz));
    let e = 0; for (let i = lo; i <= hi; i++) e = Math.max(e, m[i]);
    bins.push(Math.log1p(50 * e));
  }
  specRaw.push(bins);
}
const frames = {};
for (const [k, arr] of Object.entries(raw)) {
  const ref = percentile(arr, 0.98) || 1;
  // light attack/release smoothing so visuals don't flicker
  let y = 0;
  frames[k] = arr.map(v => { const z = Math.min(1, v / ref); y = z > y ? z : y + (z - y) * 0.35; return r3(y); });
}
const specRef = percentile(specRaw.flat(), 0.985) || 1;
const spectrum = specRaw.map(b => b.map(v => Math.round(255 * Math.min(1, v / specRef))));
// waveform peak envelope at 120 Hz
const WR = 120, wave = [];
for (let i = 0; i < Math.ceil(duration * WR); i++) {
  let p = 0; for (let k = Math.floor(i * SR / WR); k < Math.min(x.length, Math.floor((i + 1) * SR / WR)); k++) p = Math.max(p, Math.abs(x[k]));
  wave.push(p);
}
const wref = percentile(wave, 0.99) || 1;

// ---------- beat strength + downbeats (bar phase with the most low-end energy) ----------
const frameAt = (arr, t) => arr[Math.max(0, Math.min(arr.length - 1, Math.round(t * FPS)))] || 0;
const beatStrength = beats.map(b => { let s = 0; for (const o of onsets) if (Math.abs(o.t - b) < 0.07) s = Math.max(s, o.strength); return r3(s); });
let barPhase = 0, bestPh = -1; let first = true;
for (let ph = 0; ph < 4; ph++) {
  // downbeats: strong low end, little snare/hat energy; ties go to the earliest phase
  let s = 0, nb = 0; beats.forEach((b, i) => { if (i % 4 === ph && b > 0.15) nb++; if (i % 4 === ph && b > 0.15) s += frameAt(frames.bass, b) - 0.6 * frameAt(frames.high, b) + 0.3 * beatStrength[i]; });
  s /= Math.max(1, nb);
  if (first || s > bestPh + Math.abs(bestPh) * 0.04 + 1e-6) { bestPh = s; barPhase = ph; first = false; }
}
const downbeats = beats.filter((_, i) => i % 4 === barPhase);

const analysis = {
  version: 1, source: basename(input), duration: r3(duration), fps: FPS,
  tempo: Math.round(tempo * 100) / 100, beatInterval: r3(60 / tempo), barPhase,
  beats, downbeats, beatStrength, onsets,
  frames, spectrum, spectrumBins: NB,
  wave: wave.map(v => r3(Math.min(1, v / wref))), waveRate: WR,
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(analysis));
const jsOut = out.replace(/\.json$/i, '') + '.js';
writeFileSync(jsOut, 'window.__ANALYSIS__ = ' + JSON.stringify(analysis) + ';\n');
console.log(`Analysed ${basename(input)}: ${duration.toFixed(2)}s, tempo ${analysis.tempo} BPM, ${beats.length} beats, ${onsets.length} onsets`);
console.log(`Wrote ${out} (+ ${basename(jsOut)})`);
