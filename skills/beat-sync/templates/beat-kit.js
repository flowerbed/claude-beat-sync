// beat-kit.js — loads analysis.json data and answers "what is the music doing at time t?" deterministically.
(function () {
  const S = mg.spec();
  const W = S.width || 1920, H = S.height || 1080;

  function loadScript(src) {
    return new Promise(res => { const s = document.createElement('script'); s.src = src; s.onload = () => res(true); s.onerror = () => res(false); document.head.appendChild(s); });
  }
  async function loadAnalysis() {
    if (S.analysisData) return S.analysisData;              // inlined by beat-render.mjs
    if (window.__ANALYSIS__) return window.__ANALYSIS__;
    if (S.analysis) {
      const base = S.specDir || location.href;
      const url = new URL(S.analysis, base).href;
      if (!url.startsWith('file:')) try { const r = await fetch(url); if (r.ok) return await r.json(); } catch (e) { /* file:// fetch is blocked; fall back */ }
      const js = url.replace(/\.json($|\?)/i, '.js$1');
      if (await loadScript(js) && window.__ANALYSIS__) return window.__ANALYSIS__;
      console.error('beat-kit: could not load analysis from ' + url + ' (run scripts/analyze.mjs, which also writes the .js twin)');
    }
    // no analysis: synthesise a steady grid so templates still preview
    const bpm = S.bpm || 120, dur = S.duration || 8, iv = 60 / bpm;
    const beats = []; for (let t = 0; t < dur; t += iv) beats.push(+t.toFixed(3));
    const n = Math.ceil(dur * 30), z = Array.from({ length: n }, (_, f) => { const ph = ((f / 30) % iv) / iv; return +Math.exp(-ph * 6).toFixed(3); });
    return { tempo: bpm, beatInterval: iv, duration: dur, fps: 30, beats, downbeats: beats.filter((_, i) => i % 4 === 0), beatStrength: beats.map(() => 1), onsets: beats.map(t => ({ t, strength: 1 })),
      frames: { rms: z, bass: z, lowmid: z, mid: z, high: z }, spectrum: z.map(v => Array.from({ length: 32 }, (_, i) => Math.round(255 * v * (1 - i / 40)))), spectrumBins: 32, wave: [], waveRate: 120, synthetic: true };
  }

  const BK = { S, W, H, A: null };
  BK.ready = loadAnalysis().then(a => {
    BK.A = a;
    a.beats = a.beats || []; a.downbeats = a.downbeats || [];
    a._down = new Set(a.downbeats.map(t => t.toFixed(3)));
    return a;
  });
  const off = () => (S.offset || 0); // shift visuals vs audio (seconds); positive = visuals later
  BK.duration = () => S.duration || (BK.A && BK.A.duration) || 8;

  // per-frame feature, linearly interpolated: name in rms|bass|lowmid|mid|high
  BK.feature = (name, t) => {
    const A = BK.A, arr = A && A.frames && A.frames[name]; if (!arr || !arr.length) return 0;
    const f = (t - off()) * (A.fps || 30), i = Math.floor(f), k = f - i;
    const a = arr[Math.max(0, Math.min(arr.length - 1, i))], b = arr[Math.max(0, Math.min(arr.length - 1, i + 1))];
    return a + (b - a) * k;
  };
  BK.spectrum = (t) => {
    const A = BK.A; if (!A || !A.spectrum || !A.spectrum.length) return new Array(32).fill(0);
    const f = (t - off()) * (A.fps || 30), i = Math.max(0, Math.min(A.spectrum.length - 1, Math.floor(f))), j = Math.min(A.spectrum.length - 1, i + 1), k = Math.max(0, Math.min(1, f - Math.floor(f)));
    return A.spectrum[i].map((v, n) => (v + (A.spectrum[j][n] - v) * k) / 255);
  };
  BK.wave = (t) => { const A = BK.A; if (!A || !A.wave || !A.wave.length) return 0; const i = Math.round((t - off()) * A.waveRate); return A.wave[Math.max(0, Math.min(A.wave.length - 1, i))] || 0; };
  // index of the last beat at or before t (-1 before the first beat)
  BK.beatIndex = (t, list) => {
    const b = list || (BK.A ? BK.A.beats : []); const tt = t - off();
    let lo = 0, hi = b.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (b[m] <= tt + 1e-6) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans;
  };
  BK.beatTime = (i, list) => { const b = list || BK.A.beats; if (i < 0) return -Infinity; if (i < b.length) return b[i] + off(); const iv = BK.A.beatInterval || 0.5; return b[b.length - 1] + (i - b.length + 1) * iv + off(); };
  BK.sinceBeat = (t, list) => { const i = BK.beatIndex(t, list); return i < 0 ? Infinity : t - BK.beatTime(i, list); };
  // 1 on the beat, decaying exponentially (decay in seconds)
  BK.pulse = (t, decay = 0.18, list) => { const s = BK.sinceBeat(t, list); return s === Infinity ? 0 : Math.exp(-s / decay); };
  BK.downPulse = (t, decay = 0.3) => BK.pulse(t, decay, BK.A.downbeats);
  BK.isDownbeat = i => BK.A && BK.A._down.has((BK.A.beats[i] || -1).toFixed(3));
  // progress 0..1 between the current beat and the next
  BK.beatPhase = t => { const i = BK.beatIndex(t); if (i < 0) return 0; const a = BK.beatTime(i), b = BK.beatTime(i + 1); return Math.min(1, (t - a) / Math.max(1e-3, b - a)); };
  BK.onsetPulse = (t, decay = 0.12, minStrength = 0.3) => {
    const A = BK.A; if (!A || !A.onsets) return 0; let best = 0; const tt = t - off();
    for (let i = A.onsets.length - 1; i >= 0; i--) { const o = A.onsets[i]; if (o.t > tt) continue; const d = tt - o.t; if (d > decay * 6) break; if (o.strength >= minStrength) best = Math.max(best, o.strength * Math.exp(-d / decay)); }
    return best;
  };
  // palette helper
  BK.colors = (def) => (S.colors && S.colors.length ? S.colors : def);
  BK.hexToRgb = hex => { let h = String(hex).replace('#', ''); if (h.length === 3) h = h.split('').map(c => c + c).join(''); const n = parseInt(h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  BK.rgba = (hex, a) => { const [r, g, b] = BK.hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };
  BK.mix = (h1, h2, p) => { const a = BK.hexToRgb(h1), b = BK.hexToRgb(h2); return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * p).toString(16).padStart(2, '0')).join(''); };
  // global intro/outro envelope (0..1)
  BK.envelope = (t, dur) => { const i = mg.prog(t, 0, S.fadeIn != null ? S.fadeIn : 0.4, 'outCubic'); const o = S.hold ? 0 : mg.prog(t, dur - (S.fadeOut != null ? S.fadeOut : 0.5), S.fadeOut != null ? S.fadeOut : 0.5, 'inCubic'); return i * (1 - o); };
  // canvas sized to the viewport
  BK.canvas = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'; document.body.appendChild(c); return c; };
  window.BK = BK;
})();
