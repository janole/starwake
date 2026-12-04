# Starwake

An isometric pixel-art space shooter. Fly endless scenes over a futuristic planet — neon megacities, woods and fallow land — and through deep space, jumping from one planet to the next.

This is the flight proof-of-concept: a sprite-stacked ship flies in every direction over an endless isometric landscape of placeholder cities, woods and fallow land, with a camera that follows it and looks ahead. There is no shooting or enemies yet.

Open `dist/index.html` directly in a desktop browser. It is one self-contained file: the game draws its pixel art in code and plays offline, with networking off. Build it once with `pnpm install` and `pnpm run build`.

| Action | Keys |
| --- | --- |
| Fly (up is towards the top of the screen; diagonals combine) | Arrows or W A S D |
| Fire | Space |

## Working on the game

The sources are strict TypeScript modules under `src/`, built with [Vite](https://vite.dev). Three.js is the renderer, but there is no game engine: the game loop, world, flight and checks are the game's own, and there are no other runtime dependencies. The scene is real 3D drawn as pixel art: rendered at an internal resolution of 640 × 360, scaled up by whole pixels, with a smooth camera. The current build still draws with the earlier hand-built Canvas 2D renderer at 480 × 270 while it moves over; the module list below describes that renderer.

- Node 22 or newer and [pnpm](https://pnpm.io) (pinned in `package.json`; `corepack enable` picks it up). Run `pnpm install` once, then `pnpm exec playwright install chromium` for the checks. The pixel baseline runs in Docker (see below), so `pnpm run ok` needs Docker running.
- `pnpm run dev` starts a local dev server.
- `pnpm run build` writes the playable game to `dist/index.html`, with every script and the stylesheet inlined (`vite-plugin-singlefile`) so it opens from a file. `dist/` is not committed.
- `pnpm run ok` runs everything a change must pass: build, type check (`strict`, `noUncheckedIndexedAccess`), lint with fixes (typescript-eslint strict type-checked plus the house formatting: Allman braces, double quotes, semicolons, trailing commas, sorted single-line imports) and `pnpm run test`. `pnpm run qa` is the same without fixing lint and is what CI runs. `test` runs three checks against the built game, opened offline from the file:
  - `tools/check-boot.mjs` fails on page errors or a blank canvas.
  - `tools/baseline/compare.mjs` is the pixel baseline. It is captured and compared only in the pinned Playwright Docker image (`mcr.microsoft.com/playwright` at the version in `package.json`, `linux/amd64`), because WebGL in headless Chromium renders in software and x86 and ARM round differently. It freezes the frame loop, poses the clock and ship through `window.starwake` and captures each scene in `tools/baseline/scenes.mjs` (one per biome, the ship at 8 headings and banked left and right, and the ship half hidden behind towers). Each capture must match its committed reference in `baseline/reference/` with 0 differing pixels (a pixel differs when a channel is off by more than 1, because x86 and ARM Chromium round the ship's translucent shadow 1 apart); fresh captures land in `baseline/current/` and diff images, differing pixels in magenta, in `baseline/diff/`. After a deliberate change to the look, run `pnpm run baseline:update`, check the new references by eye and commit them.
  - `tools/check-flight.mjs` steers the ship headlessly for 20 s in each of the 8 directions, one 60 Hz step and one drawn frame at a time. It fails on page errors, a NaN position, more than 32 cached ground chunks, or a 95th-percentile frame (step plus drawing) over 8 ms.

  `AGENTS.md` sums up the rules for changes.

Where things live:

- `src/canvas.ts` sets up the drawing surface and whole-pixel scaling, `src/clock.ts` holds the scene clock, `src/input.ts` maps keys to actions, and `src/palette.ts` holds every colour under a role name. Drawing code and materials ask for a role, never a literal colour.
- `src/iso.ts` is the only module that turns world positions (tile units, plus height in pixels) into screen pixels: classic 2:1 isometric, 32 × 16 px tiles, rounded to whole pixels after the camera offset. It also holds the camera.
- `src/world.ts` is the world as a pure function of tile coordinates (a seeded hash and value noise), so it never ends and stores nothing: it picks each tile's biome (city, woods or fallow) from low-frequency noise and says which tower or tree stands on it. `src/ground.ts` paints the flat ground into cached 16 × 16-tile chunk canvases around the camera, paints one chunk ahead per frame and drops the far ones.
- `src/props.ts` draws towers and trees as separate sprites after the ground, back to front by iso depth (`x + y`), so something flying can pass behind them. Each look is painted once into one sprite atlas canvas; many small canvases would be re-uploaded to the GPU on every draw.
- `src/ship.ts` draws the ship by sprite stacking: nine 16 × 16 slices written as character maps, each rotated to the heading, squashed to half height and stacked a pixel apart. Every one of 32 headings, banked left, level and right, with two engine-glow frames, is painted once at startup into one atlas, as is the belly's shadow; frames draw the nearest cached heading, so turning never shimmers. Open the built game with `?debug=ship` (`dist/index.html?debug=ship`, drawn by `src/ship-debug.ts`) to see every heading in a ring, the banked looks and a slowly turning ship. The ship is drawn among the towers and trees at its iso depth, so it passes behind tall things.
- `src/flight.ts` flies the ship: screen-relative thrust with a top speed and drag, so it drifts a little before stopping, the same speed on diagonals, and a nose that swings round to the direction of travel, banking while it turns. The camera is a scroll position plus a follow offset that eases towards a point ahead of the ship. The scroll velocity is zero for free flight; an auto-scroll only has to set it. The camera is snapped so the ship and the ground both sit on whole pixels, which keeps the ship from wobbling against the ground.
- `src/main.ts` draws each frame and runs the fixed-step simulation at 60 Hz. It exposes only `window.starwake`, for the checks in `tools/`: it poses the clock, camera and ship, steps the simulation with a given steering and draws single frames.

## License

Starwake is licensed under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2). Each release becomes available under Apache 2.0 two years after it is published.
