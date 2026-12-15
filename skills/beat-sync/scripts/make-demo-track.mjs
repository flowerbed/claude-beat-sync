#!/usr/bin/env node
// Synthesises the royalty-free demo loop used by the examples (120 BPM, 10 s) with ffmpeg only:
// sine-sweep kick on every beat, noise snare on 2 & 4, high-passed noise hi-hats on 8ths,
// an off-beat sine bass line and a soft pad. No samples, no copyrighted audio.
//
// Usage: node scripts/make-demo-track.mjs [--out examples/assets/demo-120bpm.mp3] [--bpm 120] [--duration 10]
import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { mkdirSync } from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, k, i, arr) => (k.startsWith('--') ? [...a, [k.slice(2), arr[i + 1]]] : a), []));
const bpm = Number(args.bpm || 120);
const dur = Number(args.duration || 10);
const out = resolve(args.out || 'examples/assets/demo-120bpm.mp3');
mkdirSync(dirname(out), { recursive: true });

const B = 60 / bpm;            // beat length in seconds
const bar = 4 * B;
const tb = `mod(t,${B})`;                // time since beat
const ts = `mod(t+${B},${2 * B})`;      // time since snare (beats 2 & 4)
const th = `mod(t,${B / 2})`;            // time since 8th
const tq = `mod(t+${B / 2},${B})`;       // time since off-beat 8th
const n = `floor(mod(t/${bar},4))`;      // bar index 0..3 for the chord progression
const root = `(55*eq(${n},0)+43.65*eq(${n},1)+65.41*eq(${n},2)+49*eq(${n},3))`;

const kick = `0.95*sin(2*PI*(46*${tb}+3.4*(1-exp(-${tb}*35))))*exp(-${tb}*7.5)`;
const snare = `(0.5*(2*random(0)-1)*exp(-${ts}*15)+0.32*sin(2*PI*185*${ts})*exp(-${ts}*24))`;
const hat = `(2*random(1)-1)*exp(-${th}*48)*(0.22+0.08*eq(mod(floor(t/${B / 2}),2),1))`;
const bass = `0.32*(sin(2*PI*${root}*t)+0.35*sin(4*PI*${root}*t))*exp(-${tq}*4.5)*(1-exp(-${tq}*200))`;
const pad = `0.045*(sin(2*PI*${root}*4*t)+sin(2*PI*${root}*4*1.2599*t)+sin(2*PI*${root}*4*1.4983*t))*(0.6+0.4*sin(2*PI*t/${bar}))`;

const fc = [
  `aevalsrc='${kick}+${bass}+${pad}':s=44100:d=${dur}[a]`,
  `aevalsrc='${snare}':s=44100:d=${dur},highpass=f=180[s]`,
  `aevalsrc='${hat}':s=44100:d=${dur},highpass=f=6500[h]`,
  `[a][s][h]amix=inputs=3:normalize=0,alimiter=limit=0.9,afade=t=out:st=${dur - 0.4}:d=0.4[o]`,
].join(';');

const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-filter_complex', fc, '-map', '[o]', '-ac', '2', '-b:a', '192k', out], { stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status || 1);
console.log(`Wrote ${out} (${bpm} BPM, ${dur}s)`);
