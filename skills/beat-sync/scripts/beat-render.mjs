#!/usr/bin/env node
// One-shot: analyse the audio -> render the beat-synced visuals (video only) -> mux the original audio back in.
//
//   node scripts/beat-render.mjs --spec examples/pulse-demo.json --out out/pulse.mp4
//        [--audio song.mp3] [--template pulse] [--analysis existing.json] [--fps 30] [--width 1080 --height 1920]
//        [--duration 15] [--alpha]   (alpha -> ProRes 4444 .mov with the audio track)
//
// The spec's "audio" (path relative to the spec file) is used unless --audio is given.
// The spec's "template" picks templates/<name>.html unless --template is given.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve, dirname, basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const argv = process.argv.slice(2), args = {};
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith('--')) continue;
  const k = argv[i].slice(2), v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) args[k] = true; else { args[k] = v; i++; }
}
if (!args.spec && !args.audio) {
  console.error('Usage: node scripts/beat-render.mjs --spec spec.json --out out/video.mp4 [--audio song.mp3] [--template pulse] [--alpha]');
  process.exit(1);
}
const specPath = args.spec ? resolve(args.spec) : null;
const spec = specPath ? JSON.parse(readFileSync(specPath, 'utf8')) : {};
const specDir = specPath ? dirname(specPath) : process.cwd();
const audio = args.audio ? resolve(args.audio) : spec.audio ? resolve(specDir, spec.audio) : null;
if (!audio || !existsSync(audio)) { console.error(`Audio not found: ${audio || '(set "audio" in the spec or pass --audio)'}`); process.exit(1); }
const template = args.template || spec.template || 'pulse';
const page = existsSync(resolve(template)) && template.endsWith('.html') ? resolve(template) : join(root, 'templates', `${template}.html`);
if (!existsSync(page)) { console.error(`Template not found: ${page}`); process.exit(1); }
const alpha = Boolean(args.alpha || spec.alpha);
let out = resolve(args.out || join(root, 'out', `${basename(specPath || audio, extname(specPath || audio))}.${alpha ? 'mov' : 'mp4'}`));
if (alpha && extname(out).toLowerCase() !== '.mov') out = out.replace(/\.[^.]+$/, '') + '.mov';
mkdirSync(dirname(out), { recursive: true });
const stem = out.replace(/\.[^.]+$/, '');
const run = (cmd, a) => { const r = spawnSync(cmd, a, { stdio: 'inherit' }); if (r.status !== 0) { console.error(`${cmd} failed`); process.exit(r.status || 1); } };

// 1. analysis
let analysisPath = args.analysis ? resolve(args.analysis) : `${stem}.analysis.json`;
if (!args.analysis) run(process.execPath, [join(here, 'analyze.mjs'), audio, '--out', analysisPath, '--fps', String(args.fps || spec.fps || 30), ...(args.bpm || spec.bpm ? ['--bpm', String(args.bpm || spec.bpm)] : [])]);
const analysis = JSON.parse(readFileSync(analysisPath, 'utf8'));

// 2. render video only (spec written next to the original so relative image paths still resolve)
const tmpSpec = join(specDir, `.${basename(stem)}.beat-render.json`);
const merged = Object.assign({}, spec, { analysisData: analysis });
delete merged.analysis;
if (!merged.duration) merged.duration = analysis.duration;
writeFileSync(tmpSpec, JSON.stringify(merged));
const ext = extname(out).toLowerCase();
const silent = ext === '.gif' ? out : `${stem}.video${alpha || ext === '.mov' ? '.mov' : ext === '.webm' ? '.webm' : '.mp4'}`;
const pass = ['width', 'height', 'fps', 'duration'].flatMap(k => (args[k] ? [`--${k}`, String(args[k])] : []));
try {
  run(process.execPath, [join(here, 'render.mjs'), '--page', page, '--spec', tmpSpec, '--out', silent, ...pass, ...(alpha ? ['--alpha'] : [])]);
} finally { rmSync(tmpSpec, { force: true }); }

// 3. mux the original audio back in
if (ext !== '.gif') {
  const aCodec = ext === '.webm' ? ['-c:a', 'libopus'] : alpha || ext === '.mov' ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '192k'];
  run('ffmpeg', ['-y', '-loglevel', 'error', '-i', silent, '-i', audio, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', ...aCodec, '-shortest', ...(ext === '.mp4' ? ['-movflags', '+faststart'] : []), out]);
  rmSync(silent, { force: true });
}
console.log(`Done: ${out}  (tempo ${analysis.tempo} BPM, ${analysis.beats.length} beats, analysis: ${analysisPath})`);
