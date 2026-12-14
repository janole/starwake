---
name: starwake-video
disable-model-invocation: true
description: Recreate or retime Starwake’s 52-second gameplay video for X and the README with forest and city flyovers, five boss fights, crossfades and stereo game audio.
---

# Render the Starwake gameplay video

Run from the Starwake repository root. Follow [project setup](../../../CONTRIBUTING.md#setup)
including the full Playwright Chromium install. Put FFmpeg with libx264 and AAC, and
ffprobe, on PATH. Allow about 3 GB of temporary space. Use a GPU when available and
run the capture on its own, away from other browser checks.

```sh
pnpm run media:video
```

The command builds the current checkout and prints the verified MP4 path under
`docs/media/exports/`. Each run gets a timestamp. To choose another destination,
pass a new filename, for example `pnpm run media:video ./docs/media/exports/demo.mp4`.
Keep videos out of Git. Return the file path to the requester and leave uploading to them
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

## Make the README video

GitHub plays a video inline in the README only when it is an attachment of 10 MB
or less (free plans). After the export passes review, shrink it:

```sh
pnpm run media:readme
```

It takes the newest export in `docs/media/exports/`, or the path you pass first, and
writes `<name>-readme.mp4` beside it, or to a second path you pass. It encodes
1280 × 720 at 30 fps in two passes with 96 kb/s AAC, sized to about 9.4 MB, and fails
if the result reaches 10 MB. Keep it out of Git too.

To publish, the operator drags the file into a comment box on any GitHub issue or
pull request in the repository, copies the `https://github.com/user-attachments/assets/…`
URL GitHub inserts, and discards the comment. In `README.md`, put that URL on a line
of its own under the hero image, in place of the gameplay-video comment there.
GitHub renders it as a player with sound. To refresh the video, upload the new file
the same way and swap the URL.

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
