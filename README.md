# Starwake

An isometric pixel-art space shooter. Fly endless scenes over a futuristic planet — neon megacities, woods and fallow land — and through deep space, jumping from one planet to the next.

This is the scaffold: a placeholder night sky and isometric plate that prove the page, canvas, palette and frame loop. The first playable step is a flight proof-of-concept.

Open `dist/index.html` directly in a desktop browser. It is one self-contained file: the game draws its pixel art in code and plays offline, with networking off. Build it once with `pnpm install` and `pnpm run build`.

| Action | Keys |
| --- | --- |
| Fly | Arrows or W A S D |
| Fire | Space |

## Working on the game

The sources are strict TypeScript modules under `src/`, built with [Vite](https://vite.dev). No game engine: the renderer is hand-built on Canvas 2D at 480 × 270, scaled up by whole pixels.

- Node 22 or newer and [pnpm](https://pnpm.io) (pinned in `package.json`; `corepack enable` picks it up). Run `pnpm install` once, then `pnpm exec playwright install chromium` for the checks.
- `pnpm run dev` starts a local dev server.
- `pnpm run build` writes the playable game to `dist/index.html`, with every script and the stylesheet inlined (`vite-plugin-singlefile`) so it opens from a file. `dist/` is not committed.
- `pnpm run ok` runs everything a change must pass: build, type check (`strict`, `noUncheckedIndexedAccess`), lint with fixes (typescript-eslint strict type-checked plus the house formatting: Allman braces, double quotes, semicolons, trailing commas, sorted single-line imports) and `pnpm run test`. `pnpm run qa` is the same without fixing lint and is what CI runs. `test` runs `tools/check-boot.mjs`, which opens the built game offline and fails on page errors or a blank canvas. `AGENTS.md` sums up the rules for changes.

Where things live:

- `src/canvas.ts` sets up the drawing surface and whole-pixel scaling, `src/clock.ts` holds the scene clock, `src/input.ts` maps keys to actions, and `src/palette.ts` holds every colour under a role name. Drawing code asks for a role, never a literal colour.
- `src/main.ts` draws each frame and runs the fixed-step simulation. It exposes only `window.starwake`, for the checks in `tools/`.

## License

Starwake is licensed under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2). Each release becomes available under Apache 2.0 two years after it is published.
