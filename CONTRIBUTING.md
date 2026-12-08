# Contributing

## Documentation media

`pnpm run media` builds the game and captures the README media into `docs/media/`:

- `hero.avif` - an 8 s silent loop at 1280 × 720, stepped frame by frame, so it comes out the
  same on every machine.
- `gameplay.mp4` - about 50 s with sound, recorded in real time. Git ignores it; it is uploaded
  to GitHub by hand.
- `<name>.png` - one screenshot per scene file in `docs/media/scenes/<name>.json`, rendered
  again from the scene, so it can be redone after the look changes.

To add a screenshot, pause the game on a good moment and press K: the browser downloads a 2×
screenshot and a scene file with the same name. Move the scene file into `docs/media/scenes/`
under a name of your choice and run `pnpm run media scenes`.

Add `hero`, `gameplay` or `scenes` to capture one part. It opens a visible Chromium (keep its window in
front while it records) and needs `ffmpeg` with `libx264` and `libsvtav1`. Like the browser
checks, it is run by hand and is not part of `pnpm run ok`.

`pnpm run media:map` paints `docs/media/zone-map.png`, the zone map in `docs/WORLD.md`, straight
from `src/world.ts` in Node, with no browser. Run it again when the zone layout changes.
