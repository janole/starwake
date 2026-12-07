# Contributing

## Documentation media

`pnpm run media` builds the game and captures the README media into `docs/media/`:

- `hero.avif` - an 8 s silent loop at 1280 × 720, stepped frame by frame, so it comes out the
  same on every machine.
- `gameplay.mp4` - about 50 s with sound, recorded in real time. Git ignores it; it is uploaded
  to GitHub by hand.

Add `hero` or `gameplay` to capture one part. It opens a visible Chromium (keep its window in
front while it records) and needs `ffmpeg` with `libx264` and `libsvtav1`. Like the browser
checks, it is run by hand and is not part of `pnpm run ok`.
