# Claude Beat Sync

Give Claude a song and get back motion graphics that hit on every beat, rendered with the audio already in.

![demo](docs/demo.gif)

> The GIF is silent. Each template renders to an MP4 with the original audio muxed back in.

## What it does

- **Analyses any audio file** (mp3, wav, m4a and anything else ffmpeg reads) in pure JS: tempo, beat grid, downbeats, onsets, per-frame loudness, bass, mid and high energy, a 32-bin spectrum and a waveform envelope. There are no native dependencies.
- **Renders beat-reactive visuals** that are fully deterministic, so every frame lands exactly on the music.
- **One command** to analyse, render and mux the audio back: `beat-render.mjs`.
- Four templates: shockwave **pulse**, kinetic **lyric hits**, spectrum **bars** with a waveform, and **cuts** every N beats.
- Any palette, 16:9 or 9:16, MP4 with audio, or a transparent ProRes MOV for overlays.
- Ships with a **royalty-free 120 BPM loop synthesised from sine waves and noise** (`scripts/make-demo-track.mjs`). The analyser detects it as 120.06 BPM.

## Install

**As a Claude Code plugin**

```
/plugin marketplace add flowerbed/claude-beat-sync
/plugin install beat-sync@claude-beat-sync
```

**Or manually**

```bash
git clone https://github.com/flowerbed/claude-beat-sync
cp -r claude-beat-sync/skills/beat-sync ~/.claude/skills/
cd ~/.claude/skills/beat-sync && npm install
```

Needs Node 18+ and `ffmpeg` on your PATH.

## Example prompts

- "Here's my track `intro.mp3`. Make a 10-second pulse visual that hits on the beat with 'SEASON 2' in the middle."
- "Kinetic lyrics: put one word per beat from 'we build the future one line at a time', with the big words on downbeats."
- "Make a podcast audiogram with spectrum bars, a waveform and the episode title, vertical for Shorts."
- "Cut between these five images every two beats with whip transitions, synced to `promo.wav`."
- "What's the BPM of this song, and where are the downbeats?"
- "Render the pulse as a transparent overlay so I can drop it over my footage."

## Templates

| Template | Reacts to | Look |
|---|---|---|
| `pulse` | beats, downbeats, bass, highs, spectrum | glowing core, shockwave rings, radial spectrum, orbiting particles, downbeat flash |
| `lyric-hits` | beats, downbeats, bass | words slam in on beats with blur, overshoot, an outline echo and a downbeat highlight; `build` mode for phrases |
| `bars` | spectrum, beats, waveform | mirrored-frequency bars with falling peak caps and reflections, a scrolling waveform, title and BPM |
| `cuts` | every N beats, beats | colour, image or text cards with hard cut, whip or zoom transitions, a punch zoom and shake |

## Spec reference (short)

```json
{
  "template": "lyric-hits",
  "audio": "assets/demo-120bpm.mp3",
  "words": ["Every", "word", "lands", "on", "the", "beat"],
  "every": 1,
  "colors": ["#ffffff", "#ffd400", "#ff4fa3"],
  "background": "#0d0b14"
}
```

The full field list for each template is in [`skills/beat-sync/SKILL.md`](skills/beat-sync/SKILL.md), and `examples/` has seven specs.

## Rendering CLI

```bash
cd skills/beat-sync
# analyse -> render -> mux audio, in one go
node scripts/beat-render.mjs --spec examples/pulse-demo.json --out out/pulse.mp4
node scripts/beat-render.mjs --spec examples/bars-demo.json --audio ~/Music/song.mp3 --width 1080 --height 1920 --out out/bars-vertical.mp4
node scripts/beat-render.mjs --spec examples/pulse-demo.json --alpha --out out/pulse-overlay.mov

# just the analysis
node scripts/analyze.mjs song.mp3 --out analysis.json        # prints tempo, beats and onsets

# a single preview frame (spec points at a pre-computed analysis.json)
node scripts/render.mjs --page templates/cuts.html --spec examples/cuts-demo.json --still 2.02 --out out/frame.png

# regenerate the royalty-free demo loop (any BPM)
node scripts/make-demo-track.mjs --bpm 120 --duration 10 --out examples/assets/demo-120bpm.mp3
```

## Output formats

| Output | Audio | How |
|---|---|---|
| MP4 (H.264 + AAC) | yes | `--out file.mp4` |
| ProRes 4444 MOV with alpha | yes (PCM) | `--alpha` |
| WebM (VP9 + Opus) | yes | `--out file.webm` |
| GIF | no | `--out file.gif` |
| PNG still | no | `render.mjs --still T` |

## How it works

1. **Analyse.** `analyze.mjs` decodes the audio with ffmpeg to mono PCM. A hand-written radix-2 FFT computes a
   spectral-flux onset envelope. Tempo comes from its autocorrelation, with a tempo prior and octave correction.
   Beats come from dynamic-programming beat tracking, and downbeats from the bar phase with the most low end.
   Per-frame band energies and a log spectrum are sampled at the video frame rate.
2. **Render.** Each template is an HTML page whose `seek(t)` draws the frame purely from `t` and the analysis.
   Playwright steps through every frame and ffmpeg encodes them, so there's no real-time playback and no drift.
3. **Mux.** The original audio is copied back in, so the hits are frame-accurate.

## License

MIT © 2026 AI Samson. The demo track is synthesised by the included script and is free to use.

---

Part of the Claude Motion Skills collection: 10 repos that turn Claude into a motion designer.
