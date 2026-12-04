# AGENTS.md

## Quality Gate

Before finishing any code, package metadata, baseline or behavior-affecting
change, run:

```bash
pnpm run ok  # => build + typecheck + lint:fix + test
```

`pnpm run qa` is the same without `--fix`; CI runs it. `test` runs the offline
boot check, the pixel baseline and the headless flight check against the built
`dist/index.html`. It needs Chromium once: `pnpm exec playwright install chromium`.

The pixel baseline is captured and compared only in the pinned Playwright
Docker image (`mcr.microsoft.com/playwright`, the version in `package.json`,
`linux/amd64`): WebGL renders in software there, and other platforms round
differently. So `pnpm run ok` needs Docker running. After a deliberate change
to the look, run `pnpm run baseline:update`, check the new references by eye
and commit them.

For documentation-only changes, do not run the full gate by default.

## Project Overview

Starwake is one browser game in a single root package, not a workspace:

- `src/` - strict TypeScript modules (see `README.md` for where things live).
- `index.html`, `style.css` - the source page; it only runs through Vite.
- `tools/` - Node scripts for the checks, run against the built game.

## Ground Rules

- **Keep the double-click launch.** `pnpm run build` must produce one
  self-contained `dist/index.html` that opens from a file with networking off.
- Keep the **640 × 360 internal resolution**, scaled up by whole pixels with
  a smooth camera, code-made art (no model or image files, system fonts, no
  network dependencies) and the keyboard controls.
- **Three.js as the renderer, no game engine.** The game loop, world, flight
  and checks are ours. No other runtime dependencies without the operator's
  say.
- Isometric pixel art in 3D: world positions stay in world units (tiles, plus
  height in the old game pixels). One module maps world to scene and owns the
  camera and its whole-texel snap; nothing else does that mapping.
- Modules share nothing through globals; `window.starwake` exists only for
  the checks in `tools/`.

## Working Agreement

- Work on `main`, pulled fast-forward from `origin/main`. Push `main`; no
  branches, no PRs, never force-push.
- One commit per piece of work, naming what it covers. Keep mechanical
  reformatting in its own commit, apart from hand-written changes.
- Check each change in the built game in a browser, not just with the gate.
- Prefer additive linear commits; no rebases/amends unless explicitly requested.

## Architecture Guardrails

- Keep modules small and explicit. No speculative abstractions — unless the
  user explicitly asks for one (e.g. "extract this into a primitive", "make
  this reusable"). User intent overrides this default.
- Drawing code and materials ask the palette for a role, never a literal
  colour.

## Style

- TypeScript strict mode is authoritative.
- Follow the existing ESLint/style rules: Allman braces, sorted single-line
  imports, separate type imports, 4-space indent, double quotes, semicolons
  and trailing commas on multiline.
- Keep the explicit `.ts` import paths; Vite and `allowImportingTsExtensions`
  rely on them.
- Prefer explicit, small functions over speculative abstractions.
- Add a one-liner JSDoc comment (`/** ... */`) to every exported function, type,
  and class — skip only when the name alone is unambiguous (e.g. `isRecord`).
- Keep comments concise and focused on non-obvious intent. Use the
  `clean-comments` skill to prune comments that merely restate the code — it
  keeps intent and TODOs, tightens overstated comments to a concise line,
  treats JSDoc on exports as tooling surface, and flags comments that
  contradict the code as defects to investigate.
- Do not leave dead code (unused functions, unreachable branches). If a helper
  isn't called, remove it.
- Do not rewrite existing code for style. Only touch code that is directly
  required by the task.
- Do **not** remove TODO comments unless they are implemented or fixed.
- Do **not** remove unrelated uncommented code.

## Documentation

- Keep committed docs self-contained. A reader should not need private plans,
  local notes, or another repository to understand the rationale.
- When controls, commands or checks change, update `README.md`.
