# AGENTS.md

## Quality Gate

`CONTRIBUTING.md` covers setup, the scripts table and the PR flow for
everyone; the rules below are the agent-facing summary.

Before finishing any code, package metadata or behavior-affecting
change, run:

```bash
pnpm run ok  # => build + typecheck + lint:fix + test
```

`pnpm run qa` is the same without `--fix`. `test` runs in Node with no
browser: `tools/check-world.mjs` checks the zone layout and every structure
on a large square of tiles (heights, spires, chunk borders, determinism).

**No headless browser locally.** The checks against the built game
(`boot:check`, `flight:check`, `combat:check`, `guide:check`, `scores:check`,
`replay:check`) open it in a headless browser, which has no GPU: it draws on
the CPU, takes every core for minutes and makes the machine unusable. They
refuse to start anywhere but on GitHub's runners, a change to a check included:
try that in its PR's CI run. Don't work around that, and don't start a headless
browser of your own, with Playwright or otherwise. CI runs all six on every pull
request, in a `browser` job beside the fast `qa` job; read its result there. A
new kept run for `replay:check` comes from the "Record replay" workflow (see
`CONTRIBUTING.md`).

For a look, open the built `dist/index.html` in a real browser, on the real
GPU, and take a screenshot; the checks don't judge pixels. There the page can
also check itself in about half a minute: `starwake.selfCheck.start()`, then
`starwake.selfCheck.status()` until its `state` isn't `"running"` (see
`CONTRIBUTING.md`). It adds to CI and doesn't replace it. Close the page when
done, as a page left open goes on drawing. Only the documentation media scripts
(`media`, `media:video`) start a browser of their own, on the GPU and for media
only.

The **pixel baseline** (`baseline:compare`, `baseline:update`) is parked
until after a real release: nothing is released yet and the look changes with
nearly every change. Don't run or update it for now; we may bring it back
then to freeze the look.

For documentation-only changes, do not run the full gate by default.

## Project Overview

Starwake is one browser game in a single root package, not a workspace:

- `src/` - strict TypeScript modules (see `docs/ARCHITECTURE.md` for the
  module map).
- `index.html`, `style.css` - the source page; it only runs through Vite.
- `tools/` - Node scripts for the checks, run against the built game.

## Ground Rules

- **Keep the double-click launch.** `pnpm run build` must produce one
  self-contained `dist/index.html` that opens from a file with networking off.
  The game never needs the network; only the hosted build (`VITE_SCORES_URL`,
  set in `.github/workflows/pages.yml` alone) talks to the scores service.
- Keep the **640-texel-wide internal resolution**, 360 to 400 texels tall
  with the window's aspect (16:9 to 16:10; wider windows get side bars,
  taller ones thin bars top and bottom), scaled up by whole pixels and
  stretched the rest of the way to fill the window sharp-bilinear (every
  texel an even block, only its edges blended; `?fit=whole` keeps whole
  pixels and the 640 × 360 frame only), with a smooth camera, code-made art (no model or image files, system fonts, no
  network dependencies) and the keyboard controls.
- **Three.js as the renderer, no game engine.** The game loop, world, flight
  and checks are ours. No other runtime dependencies without the operator's
  say.
- Isometric pixel art in 3D: world positions stay in world units (tiles, plus
  height in the old game pixels). One module maps world to scene and owns the
  camera and its whole-texel snap; nothing else does that mapping.
- Modules share nothing through globals; `window.starwake` exists only for
  the checks, in `tools/` and the page's own.

## Working Agreement

- Every change lands through a pull request against `main`. Branch from a
  fresh `origin/main`, ideally in a worktree of its own. Hand-made branches
  use the house prefixes (`feat/…`, `fix/…`, `refactor/…`, `chore/…`,
  `docs/…`); an agent workspace keeps the `agent/…` branch it was created
  with. One branch per change: never open a second one for the same work.
- Write the PR body from `.github/PULL_REQUEST_TEMPLATE.md`; `gh pr create
  --body-file` skips the template, so load it deliberately. Open PRs as
  ready, not drafts.
- Agents do the whole loop themselves with plain `gh`, under the owner's
  login: `gh pr create`, then `gh pr merge <n> --squash`. No review or
  approval step, no bot account, and no generic PR skill (such as
  `open-pr`) whose rules would override these.
- Merge with squash once `pnpm run ok` has passed locally **and the PR's CI
  is green** (`gh pr checks <n> --watch`). A red CI is fixed in the PR, never
  merged over. Only documentation-only PRs may merge without waiting. The
  squash commit on `main` takes the PR title as its subject and the PR
  body as its message, so name what the change covers in the title and keep
  the body accurate up to the merge. GitHub deletes the head branch on merge.
- If the branch falls behind `main`, merge `main` into it. Never rebase a
  pushed branch, never force-push, never push to `main` directly.
- Keep mechanical reformatting in its own PR, apart from hand-written changes.
- Check each change in the built game in a browser, not just with the gate.
- Run `pnpm run ok` before every PR. The browser checks run in CI only
  (see Quality Gate).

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

Each doc has one audience and one job. Put a fact in exactly one place:

- `README.md` - the front door for players and visitors: hero clip, pitch,
  Play link, controls table, short feature list, how to run it, links. Keep
  it to about one screen of prose plus the controls table. Never describe
  modules in it.
- `CONTRIBUTING.md` - setup, scripts, the quality gate, browser checks and
  the PR flow.
- `docs/ARCHITECTURE.md` - one line per `src/` module, the frame loop and
  the invariants.
- `docs/WORLD.md` - the planet for curious players: zones, settlement and
  structure kinds, the zone map and screenshots.
- The code - rationale and per-module detail live in the module's header
  comment and the one-line JSDoc on its exports, not in a doc.

Per change, update only what it touches (create the file if it doesn't exist
yet):

- A new or changed control: one row in the README controls table, key to a
  short action of a few words.
- A new or changed command or check: `CONTRIBUTING.md`.
- A module added, removed or given a new job: its one line in
  `docs/ARCHITECTURE.md`.
- A new zone or structure kind: `docs/WORLD.md`, plus a new screenshot when
  the look changed a lot.

Rewrite instead of appending. When a section grows past its budget, tighten
it rather than adding another paragraph.

`docs/media/` holds documentation screenshots and clips. It is not game art:
it is allowed despite the no-image-files rule above, and `src/` never
imports from it, so it never reaches `dist/index.html`.

Keep committed docs self-contained. A reader should not need private plans,
local notes, or another repository to understand the rationale.
