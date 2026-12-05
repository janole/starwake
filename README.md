# Starwake

An isometric pixel-art space shooter. Fly endless scenes over a futuristic planet — neon megacities, woods and fallow land — and through deep space, jumping from one planet to the next.

This is the flight proof-of-concept: a ship flies in every direction over an endless isometric landscape of placeholder cities, woods and fallow land, with a camera that follows it and looks ahead. It fires twin bolts from its wing tips; there are no enemies yet.

Open `dist/index.html` directly in a desktop browser with WebGL. It is one self-contained file: the game builds its scene and textures in code and plays offline, with networking off. Build it once with `pnpm install` and `pnpm run build`.

| Action | Keys |
| --- | --- |
| Fly (up is towards the top of the screen; diagonals follow the isometric grid) | Arrows or W A S D |
| Fire (hold for auto-fire) | Space |

## Working on the game

The sources are strict TypeScript modules under `src/`, built with [Vite](https://vite.dev). Three.js is the renderer, but there is no game engine: the game loop, world, flight and checks are the game's own, and there are no other runtime dependencies. The scene is real 3D drawn as pixel art: rendered at an internal resolution of 640 × 360 with banded toon light and edge outlines, scaled up by whole pixels, with a smooth camera.

- Node 22 or newer and [pnpm](https://pnpm.io) (pinned in `package.json`; `corepack enable` picks it up). Run `pnpm install` once, then `pnpm exec playwright install chromium` for the checks.
- `pnpm run dev` starts a local dev server.
- `pnpm run build` writes the playable game to `dist/index.html`, with every script and the stylesheet inlined (`vite-plugin-singlefile`) so it opens from a file. `dist/` is not committed.
- `pnpm run ok` runs everything a change must pass: build, type check (`strict`, `noUncheckedIndexedAccess`), lint with fixes (typescript-eslint strict type-checked plus the house formatting: Allman braces, double quotes, semicolons, trailing commas, sorted single-line imports) and `pnpm run test`. `pnpm run qa` is the same without fixing lint and is what CI runs. `test` runs two checks against the built game, opened offline from the file; a third, the pixel baseline, is run by hand:
  - `tools/check-boot.mjs` fails on page errors, a canvas that isn't 642 × 362 (the 640 × 360 frame plus its margin) or a blank frame.
  - `tools/baseline/compare.mjs` (`pnpm run baseline:compare`, not part of `test`) is the pixel baseline. Its references can lag behind the game. It freezes the frame loop, poses the clock and ship through `window.starwake` and captures each scene in `tools/baseline/scenes.mjs` as the 640 × 360 frame (one per biome, the ship at 8 headings and banked left and right, and the ship among towers). Each capture must match its committed reference in `baseline/reference/` with 0 differing pixels (a pixel differs when a channel is off by more than 1). Headless WebGL renders in software, which differs between platforms, so compare on the machine that made the references. Fresh captures land in `baseline/current/` and diff images, differing pixels in magenta, in `baseline/diff/`. After a deliberate change to the look, run `pnpm run baseline:update`, check the new references by eye and commit them.
  - `tools/check-flight.mjs` steers the ship headlessly for 20 s in each of the 8 directions, one 60 Hz step at a time, drawing every 20th step (headless WebGL is software-rendered, so drawing every step would take many minutes; it takes about a minute and a quarter as it is). Frame times mean little there, so it counts what each frame asks of the GPU instead. The guns fire through every leg. It fails on page errors, a NaN position, more than 128 bolts in flight or any still flying 2 s after firing stops, more than 32 built ground chunks, a frame over 900 draw calls or 400 000 triangles, more than 64 geometries, or geometries and textures that outlive their chunks.

  `AGENTS.md` sums up the rules for changes.

Where things live:

- `src/renderer.ts` is the one place that talks to WebGL: Three.js renders the scene at 640 × 360 plus a one-texel margin through a pixelated pass with depth and normal outlines, lit by a moon with shadows and a dim sky fill, and scales the canvas up by whole pixels inside a clipping stage. `src/toon.ts` makes the banded toon materials, `src/clock.ts` holds the scene clock, `src/input.ts` maps keys to actions, and `src/palette.ts` holds every colour under a role name. Drawing code and materials ask for a role, never a literal colour.
- `src/iso.ts` is the only module that maps world positions (tile units, plus height in game pixels) into the scene: tile x is X, tile y is Z, height is Y. It owns the orthographic camera at the 2:1 isometric angle (30° down, 45° round), framed like the old 480 × 270 view. The camera snaps to whole texels along its own axes so the world never shimmers, and the canvas is shifted by what the snap left out, so scrolling moves in screen pixels rather than texel jumps.
- `src/world.ts` is the world as a pure function of tile coordinates (a seeded hash and value noise), so it never ends and stores nothing: it picks each tile's biome (city, woods or fallow) from low-frequency noise and says which tower or tree stands on it. `src/ground.ts` builds the ground in 16 × 16-tile chunks around the camera, one plane with a painted texture each, builds one chunk ahead per frame and disposes the far ones with their GPU objects.
- `src/props.ts` builds a chunk's towers (with a window texture and neon roof rims) and trees as instanced meshes, one per kind of part, so draw calls stay flat however many props a chunk holds. The depth buffer puts the ship behind anything taller in front of it.
- `src/ship.ts` builds the ship from a handful of solid shapes (hull, wings, engines, fins, canopy) and poses it each frame on whole texels, turned to its heading, rolled into a bank and bobbing as it hovers.
- `src/flight.ts` flies the ship: screen-relative thrust with a top speed and drag, so it drifts a little before stopping, diagonals along the isometric grid (2:1 on screen, parallel to the streets) at the same speed, and a nose that swings round to the direction of travel. The ship leans into each turn by how sharp it is, on a spring that overshoots a little before it settles. The camera is a scroll position plus a follow offset that eases towards a point ahead of the ship. The scroll velocity is zero for free flight; an auto-scroll only has to set it.
- `src/shots.ts` is the player's guns: while fire is held, bolts leave the wing tips 10 times a second per side, alternating, along the ship's heading at three times its top speed plus its own velocity, and are gone after 1.2 view widths or once well outside the view. One instanced mesh draws every bolt (a bright head and a darker tail), with a short muzzle flash at the gun that fired. Sustained fire heats the wings like forged iron: after a second of holding fire the tips start to glow, and the heat spreads inwards through dull red, red and orange until the tips are white-hot after about 4 s and the roots glow red; they cool down over 2.5 s once you let go.
- `src/main.ts` draws each frame and runs the fixed-step simulation at 60 Hz. It exposes only `window.starwake`, for the checks in `tools/`: it poses the clock, camera and ship, steps the simulation with a given steering, holds the fire button, draws single frames and reports what the last frame cost the GPU.

## License

Starwake is licensed under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2). Each release becomes available under Apache 2.0 two years after it is published.
