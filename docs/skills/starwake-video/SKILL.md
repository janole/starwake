---
name: starwake-video
disable-model-invocation: true
description: Recreate or retime Starwake’s 52-second gameplay video for X and the README hero with forest and city flyovers, five boss fights, crossfades and stereo game audio, and lay the stats ticker over it for posting.
---

# Render the Starwake gameplay video

Run from the Starwake repository root. Follow [project setup](../../../CONTRIBUTING.md#setup)
including the full Playwright Chromium install. Put FFmpeg with libx264 and AAC, and
ffprobe, on PATH. Allow about 3 GB of temporary space. Run it only on a machine with
a GPU: without one it would draw on the CPU and take every core.

```sh
pnpm run media:video
```

The command builds the current checkout and prints the verified MP4 path under
`docs/media/exports/`. Each run gets a timestamp. To choose another destination,
pass a new filename, for example `pnpm run media:video ./docs/media/exports/demo.mp4`.
Keep the MP4s out of Git. Return the file path to the requester and leave uploading to them
unless they ask you to publish.

## Review the cut

Watch the export with sound. Check that the ship stays visible between hits, the
creatures cross the flight path and the music plays through each cut. The HUD should
show a single boss name after each 0.4-second dissolve. Check the last explosion,
stage-clear text and fade to black.

| Time | What to look for |
| --- | --- |
| 0:00 | Drone fire above the grazers |
| 0:05 | Four drifters crossing the canopy |
| 0:09 | Low pass over the refinery |
| 0:14 | Colony lights and reactor, gunships and rockets |
| 0:22 | Gunship Pair approaching together |
| 0:27 | Iron Serpent losing tail segments |
| 0:32 | Cinder Keep turrets and mortar fire |
| 0:37 | Hive Whale pods opening |
| 0:43 | Carrier under fire, then Stage Clear at about 0:50 |

The command checks the boss names, final clear, frame count, 1280 × 720 H.264 at
60 fps and 48 kHz stereo AAC. It decodes the MP4 to catch freezes, black sections
and audio gaps. A failed check exits before copying the file. The temporary capture
is removed on exit.

## Update the README hero

The README opens with `docs/media/hero.avif`, this video as a silent, looping animated
AVIF. GitHub shows images from repository files but plays no committed video, so the
hero is an image. After the export passes review, convert it:

```sh
pnpm run media:hero
```

It takes the newest export in `docs/media/exports/`, or the `.mp4` path you pass, and
overwrites `docs/media/hero.avif`: 1280 × 720 at 30 fps, AV1 at CRF 40, about 9 MB
for the 52 seconds. It needs FFmpeg with libsvtav1 and fails above 12 MB; then raise
`crf` in [hero.mjs](hero.mjs). Commit the new `hero.avif` and update the README's
alt text if the cut's story changed.

## Add the stats ticker

For a post about how the game was made, lay an endless news ticker of the project's numbers
over a reviewed export:

```sh
pnpm run media:ticker
```

It takes the newest export in `docs/media/exports/`, or the `.mp4` path you pass, and writes
`Starwake-X-Ticker-<timestamp>.mp4` beside it, or the second path you pass. It needs only
FFmpeg with libx264 and ffprobe, no build or browser, and takes well under a minute. The audio is
copied unchanged. `media:hero` skips ticker files when it looks for the newest export.

- **Look.** A translucent band along the bottom, with no border. The text uses the game's own
  5 × 7 font from [pixelfont.ts](../../../src/pixelfont.ts), at a whole-pixel scale (5 at
  720p), separated by the pink lives ship. The numbers, and words marked with `{braces}`, are gold
  for 0.8 s and white for 0.4 s, and never blink off.
- **Pass.** The text scrolls once: it enters at the right edge and leaves on the left at least
  a second before the end, so the band is empty at both ends and X's loop restarts cleanly.
  The speed is the slowest whole number of pixels per frame that clears in time, at least 3
  at 60 fps, so the letters never shimmer; more text scrolls faster.
- **Numbers.** They come from the captain's log export in
  [totals.json](../../log/data/totals.json): days, plans, work items, merged PRs, sessions,
  agent hours, and input, output and cached tokens. Input counts fresh input and cache
  writes. Refresh the log export first to update them.
- **Text.** Edit `items` in [ticker.mjs](ticker.mjs) for the wording: it opens with the name and
  "the intergalactic space shooter", and `{braces}` mark what blinks; the constants at the
  top set the slowest speed, colours, band opacity and blink timing. A character the game font lacks
  stops the run with an error.

Watch the result on a phone before posting: the text should be readable at full width, and
the band should be empty in the first and last seconds.

## Adjust the recipe

- Edit `shots` in [tour.mjs](tour.mjs). Each `start` skips that many simulation
  frames before the cut. Durations use four-beat bars at the game's 104 BPM.
  Cuts round cumulative time to the nearest frame after the six-frame music lead.
- For flyovers, `pose` gives tile x, tile y, heading in radians and scene time in
  seconds. `flight(t)` gives speed, screen slope and whether to fire. Each wave
  gives a frame, screen offsets from the ship in game pixels and an optional enemy
  kind. Rocket times and wave frames include pre-roll.
- For bosses, `stage` selects the encounter. If a game update changes the fight,
  compare `target` and `fight` with the [combat checks](../../../tools/check-combat.mjs).
  Adjust the lead-in or steering so the final Carrier defeat stays on screen.
- [render.mjs](render.mjs) advances offline audio one tick per frame, then grades,
  mixes, encodes and checks the result. The browser stays offline during capture.
  To reproduce a previous look, use that game's commit and its lockfile. Noise,
  shake and GPU rendering can vary between runs.

Run the full command again after a change and check the affected scenes. No saved
video, external music, private files or running dev server are needed.
