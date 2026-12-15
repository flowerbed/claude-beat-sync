---
name: beat-sync
description: Make audio-reactive, beat-synced motion graphics from any song or audio file and render them to an MP4 with the original audio muxed back in. It analyses the track (tempo, beat grid, downbeats, onsets, loudness, bass/mid/high energy, spectrum), then animates pulsing shapes and shockwave rings, lyric or word hits that land on the beat, a spectrum-bar visualiser with a scrolling waveform, or hard cuts between colour, image and text cards every N beats. Use whenever someone says "sync this to the music", "make it hit on the beat", "beat-synced intro", "audio visualizer", "music visualiser for my podcast", "kinetic lyrics", "words on every beat", "cut to the beat", "make a reel that pulses with the bass", "detect the BPM", or hands over an mp3 or wav and wants visuals that move with it.
---

# Beat Sync

Analyse audio, then render deterministic visuals that react to it: beats, downbeats, bass, loudness and spectrum.
One command does analysis, rendering and audio muxing.

## One-time setup

```bash
cd "<folder containing this SKILL.md>"   # e.g. ~/.claude/skills/beat-sync
npm install                               # Playwright + Chromium. ffmpeg must be on PATH.
```

## Quick start (the one command you usually want)

```bash
node scripts/beat-render.mjs --spec examples/pulse-demo.json --out out/pulse.mp4
```

`beat-render.mjs` runs `analyze.mjs` on the spec's `audio`, inlines the analysis into a temporary spec,
renders the video with `render.mjs`, then muxes the original audio back in, so the beats line up frame-accurately.
Flags: `--audio song.mp3` (overrides spec.audio), `--template bars` (overrides spec.template),
`--analysis existing.json` (skip re-analysis), `--bpm 128` (force tempo), `--width 1080 --height 1920`,
`--fps 30`, `--duration 15` (render only the first 15 s), `--alpha` (ProRes 4444 .mov with audio).

## Templates

| Template | What it does | Good for |
|---|---|---|
| `pulse` | Glowing core scaled by the bass, shockwave rings on every beat (bigger on downbeats), radial spectrum, orbiting particles that tick forward on each beat, downbeat flash, optional title | intros, drops, music promos, podcast visualiser |
| `lyric-hits` | Words slam in on beats (blur-in, overshoot, tilt, outlined echo), with a highlight block on downbeats and a bar meter. `mode: "build"` accumulates words into phrases | kinetic lyrics, hype text, countdowns, reels |
| `bars` | Spectrum bars (lows in the middle) with falling peak caps, reflections, a beat glow, a scrolling waveform with playhead and beat ticks, plus title, BPM and time | "now playing", podcast audiograms, music posts |
| `cuts` | Cycles colour, image or text cards, cutting every N beats with a punch zoom, shake and flash, or `whip` / `zoom` transitions. Text bumps on every beat | trailers, event promos, beat-cut montages |

## Spec (common fields)

```jsonc
{
  "template": "pulse",               // pulse | lyric-hits | bars | cuts
  "audio": "assets/song.mp3",        // relative to the spec file (used by beat-render.mjs)
  "analysis": "analysis.json",       // optional: pre-computed analysis (relative to the spec). beat-render inlines it for you
  "colors": ["#7c5cff", "#22d3ee", "#ff4fa3"],
  "background": "#07060d",           // CSS colour (pulse/bars/lyric-hits)
  "font": "Inter",
  "offset": 0,                       // seconds; shift visuals vs audio if you want them to hit early/late
  "fadeIn": 0.4, "fadeOut": 0.5, "hold": false,
  "duration": null,                  // default = audio length
  "width": 1920, "height": 1080
}
```

**pulse**: `title`, `subtitle`, `titleSize`, `sides` (0 = circle, 3 = triangle, 4 = square, 6 = hexagon), `spin` (0.5),
`size` (core radius as a fraction of min(W,H), 0.15), `center` [x, y] (0..1), `particles` (90), `flash` (true), `flashColor`.

**lyric-hits**: `words` (array of strings, or objects `{text, beat, every, color, size}`), `every` (beats per word, 1),
`startBeat` (0), `beats` (explicit list of beat indices, one per word), `mode` ("single" | "build"),
`"/"` as a word starts a new phrase in build mode (or `phraseLength`), `uppercase` (true), `size`, `textColor`,
`highlight` (downbeat highlight block, true), `tilt` (3), `meter` (true).

**bars**: `title`, `artist`, `kicker` ("Now playing"), `style` ("floor" | "mirror"), `bars` (48), `text` (false hides the labels).

**cuts**: `cards` (array of `{text, sub, color, textColor, image, size}`; plain strings work too: "#hex" for colour,
otherwise text), `every` (beats per card, 2), `startBeat`, `transition` ("cut" | "whip" | "zoom"), `shake` (10),
`flash` (true), `counter` (true). Images are relative to the spec file.

## Analysis only

```bash
node scripts/analyze.mjs song.mp3 --out examples/analysis.json [--fps 30] [--bpm 128] [--min-bpm 70 --max-bpm 180]
```

It decodes with ffmpeg to mono 22.05 kHz PCM, then in plain JS (no native deps): spectral-flux onset envelope ->
adaptive-threshold onsets; autocorrelation tempo with octave correction; dynamic-programming beat tracking;
downbeats (bar phase with the most low end and least snare); per-frame RMS and bass, lowmid, mid and high energy (0..1);
32-bin log spectrum per frame; and a 120 Hz waveform envelope. It writes `analysis.json` **and** `analysis.js`
(`window.__ANALYSIS__ = …`), so templates opened straight from disk can load it via a script tag.
Check the printed tempo. If it doubled or halved (e.g. 180 instead of 90), re-run with `--bpm` or tighten `--min-bpm/--max-bpm`.

## Preview stills (always do this before the full render)

```bash
node scripts/analyze.mjs examples/assets/demo-120bpm.mp3 --out examples/analysis.json   # once
node scripts/render.mjs --page templates/lyric-hits.html --spec examples/lyric-hits-demo.json --still 2.02 --out out/check.png
```

With `"analysis": "analysis.json"` in the spec, `render.mjs` can render stills or silent video directly.
Pick still times just after a beat (e.g. `beats[i] + 0.03`) and between beats, then Read the PNGs.

## Workflow

1. Get the audio path. Run `analyze.mjs` and note the tempo and beat count (`beats[]` and `downbeats[]` are in the JSON).
2. Choose a template and write a spec (copy the closest one in `examples/`). For lyric hits, count words against
   beats: duration × tempo / 60 beats are available.
3. Render 2-3 stills on and between beats and look at them. Fix text size, colours and word count.
4. `node scripts/beat-render.mjs --spec my.json --out out/final.mp4` and check the printed tempo.
5. For vertical: `--width 1080 --height 1920`. For an overlay: `--alpha` (pulse, bars and lyric-hits go transparent).

## Formats

- `.mp4` H.264 + AAC (default) · `--alpha` -> `.mov` ProRes 4444 + PCM audio · `.webm` VP9 + Opus · `.gif` (no audio)
- Verify alpha: `ffprobe -v error -show_entries stream=pix_fmt -of csv out/x.mov` shows `yuva444p10le`.

## Editor tips

- Drop the alpha `.mov` above your footage in Premiere, Resolve or Final Cut. Its audio is the same track, so mute
  one copy or use it to line the music up by eye.
- If your edit's music starts later, trim the audio first (`ffmpeg -ss 12 -t 20 -i song.mp3 clip.mp3`) and render from the clip.
- The demo track `examples/assets/demo-120bpm.mp3` is synthesised by `scripts/make-demo-track.mjs` (royalty-free).
  Only use music you have the rights to.
