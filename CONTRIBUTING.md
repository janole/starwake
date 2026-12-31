# Contributing

Contributions are welcome: bug reports, ideas and pull requests. This file takes you from a fresh
clone to a change merged on `main`.

## Setup

You need Node 22 or newer and [pnpm](https://pnpm.io). The pnpm version is pinned in
`package.json`, and Corepack picks it up:

```bash
git clone https://github.com/janole/starwake.git
cd starwake
corepack enable
pnpm install
pnpm run ok
```

A green `pnpm run ok` means your setup works. The browser checks run only in CI
(see [Checks](#checks)). Only the [documentation media](#documentation-media) need a browser from
Playwright: `pnpm exec playwright install chromium`.

`pnpm run dev` starts a dev server with hot reload. `pnpm run build` writes the whole game to one
self-contained `dist/index.html` that opens from a file with networking off. `dist/` isn't
committed: every push to `main` builds it and publishes it to GitHub Pages. Only that hosted build
sets `VITE_SCORES_URL` (in `.github/workflows/pages.yml`) and talks to the shared top 10; a local
build makes no request.

## Scripts

| Script | What it does |
| --- | --- |
| `dev` | Dev server with hot reload. |
| `build` | Builds the single-file game into `dist/index.html`, then the captain's log into `dist/log/` (`log:build`). |
| `preview` | Serves the built `dist/` locally. |
| `ok` | The quality gate: build, type check, lint with fixes, then `test`. Run it before every PR. |
| `qa` | Same as `ok`, but lint doesn't fix anything. |
| `test` | In Node with no browser: `tools/check-world.mjs` (the zone layout and every structure on a large square of tiles), `tools/stage-courses.mjs --check` (every stage's course over its planned zones, at least 85 % of its planned seconds, its boss hold over open land and no two stages on the same course), `tools/log/check-privacy.mjs` (the captain's log privacy check against its fixtures and planted leaks) and `tools/log/check-site.mjs` (the log site built from the fixtures: links, anchors, every item within two clicks, the feed, a markdown twin per page, the `llms.txt` links). |
| `typecheck`, `lint`, `lint:fix` | One step of the gate on its own. |
| `boot:check` | The built page loads without errors, on its title, at the right size and control mode, and grows the frame to 640 × 400 in a 16:10 window. The page's self-check refuses to run without a GPU. Checks that a plain link turns touch on (strafe on, portrait) in a touch context and off on a desktop, then the touch menus (without Strafe in the `?aim=track` trial), the stick floating anywhere on the left, rolling from Fire to Rockets, cancellation, portrait guide, framing and stick clearance, toolbar resize, rotation and retry, blocked pinch and double-tap zoom, long-press menus, zoom recovery by pinch and after reload, and a passing size change. Checks that the intro plays once per visit in about twelve seconds, that a key, click or tap only skips it, and that reduced motion and `?intro=0` leave it out. |
| `flight:check` | Flies all 8 directions through every zone and holds the draw-call, triangle, geometry and entity budgets, then flies the stage's auto-scroll course, by the `?aim=track` trial's rules too (a ship left alone keeps its place on screen, and the nose tracks enemies no faster than its rate). `-- --tall` flies it in a 16:10 window, with the 640 × 400 frame. |
| `combat:check` | Fights, deaths, game over, score, sound and soundtrack, every enemy kind going down, homing rockets and their rack, rocket crates (dropped, taken, capped, expiring), explore mode staying calm, bolts leaving along the nose while strafing with `?aim=track` and the nose there turning onto enemies ahead only, stage 1 played to its clear and loop (its first 30 s: drones only from the top, no enemy fire before the diving pair; drones never closer than 14 px), stage 2's carrier boss fought to its clear (bays hurt apart, core shut while a bay stands), stage 3's iron serpent fought to its clear (only its last piece hurt, turrets never firing together, the lone head diving), stage 4's siege crawler fought to its clear (reactor shut while a turret stands, a wreck left), and stage 5's hive whale fought to its clear (pods hurt only while open, heart held at half while a pod lives). Replays the stage transition and all five boss clears in portrait on a touch screen. |
| `guide:check` | Opens the field guide and steps through every entry in landscape and in portrait on a touch screen. Checks each habitat tile in its zone, the subject in view, stats and narration clear of controls, nothing firing or scoring, the flight check's budgets held, and back to the title with nothing left behind. |
| `scores:check` | Builds the game with `VITE_SCORES_URL` set into a temporary folder and answers the scores service's requests inside the page: the title loads the board without a player id and shows its top 10 in turn (Enter or Play there starts a run; an empty board or a dead service leaves the title as it is); a run started with Enter gets a run token and, at game over, sends its score, kills and whole seconds; past the lockout a name of 1 to 9 characters is entered on the keyboard and confirmed (a refused one goes back to picking, an empty one stays) or skipped with Escape, typed letters and digits do nothing else, Escape while sending leaves for the title, a board that answers late changes nothing and a failed send is tried once more; on touch the menu picks and sends a name, the text field for the phone's keyboard takes one and keeps the layout while the viewport shrinks, and Title leaves while sending; a score in the top 10 is followed by the run's recording, which plays to the same game over on a second device (paused, sped up, resized, and with a tap on touch) and leaves the viewer's own things alone, while an older run is passed over, a changed one stops and a broken or missing one never starts; the title plays the best run of its format over and over, and a run started over it replays exactly; explore runs, hook-driven and restored runs and a run quit from pause send nothing; a dead service changes nothing; the normal build makes no request. |
| `replay:check` | Replays the kept run (`tools/replay-run.bin`) in Chromium, Firefox and WebKit with every checksum equal. Then records a run to game over in landscape and in portrait on a touch screen, after a title flight, the field guide and another run, with the frame changing shape on the way, and replays it. Checks every checksum of the simulation's state, a changed recording caught, one from another version refused, and the player's settings, high score and title left alone, with the `?aim=track` trial on meanwhile. A run lost in that trial leaves no recording and no high score. Prints the recordings' sizes. |
| `replay:update` | Runs `replay:check`, then flies some more runs and keeps the longest as the new `tools/replay-run.bin`. Runs only in the "Record replay" workflow (see [Checks](#checks)). Needed after a change that makes runs play on differently, once `simulationVersion` in `src/recording.ts` is raised. |
| `test:browser` | All six browser checks in a row, as CI's `browser` job runs them. |
| `courses` | In Node, no browser: walks stage 1's course second by second and reports the zone under it, how long each lasts and whether it passes (its settlement at least 25 s in a row, the boss hold over open land, no spire within a tile of the line). `-- --stage n --zones woods,refinery` reports stage n's; `-- --start x,y --legs up:30,upRight:12,…` reports any course; `-- --find woods,refinery` searches start tiles and leg turns for that zone sequence and prints the best courses as `src/stage.ts` data; `-- --check` is the check in `test`. Options are listed in `tools/stage-courses.mjs`. |
| `media`, `media:map` | Documentation media, see below. |
| `media:video [output.mp4]` | Build and verify the [five-boss gameplay video for X](docs/skills/starwake-video/SKILL.md). |
| `media:hero [input.mp4]` | Turn that video into the README's silent [`hero.avif`](docs/skills/starwake-video/SKILL.md#update-the-readme-hero). |
| `media:ticker [input.mp4] [output.mp4]` | Lay the [stats ticker](docs/skills/starwake-video/SKILL.md#add-the-stats-ticker) over that video for posting. |
| `log:export` | Exports the captain's log data (every plan in full, its work items with their sections, notes, questions and answers, PRs, per-item token use, and a daily `boba subscriptions` snapshot in `quota.json` from which each day, plan and item gets its share of the weekly plan quota) into `docs/log/data/` and its images into `docs/log/assets/`, rewriting local links and paths on the way. Needs the maintainer's local planning notes and usage records, so it only runs on their machine. Its output is committed only after a local review, and tests use `docs/log/fixtures/`. A privacy finding blocks the export and names the source line to fix; `-- --check` runs only the privacy check on `docs/log/`. |
| `log:build` | Builds the captain's log as static pages into `dist/log/`: a landing page, every work item on a timeline or plan by plan (`work.html`), the day-by-day log, one page per plan and an Atom feed (`feed.xml`). Every page also gets a markdown twin (`index.md`, `work.md`, `log.md`, `plans/<slug>.md`) for agents, and `dist/llms.txt` (how Starwake is built, with a link to every twin) and `dist/llms-full.txt` (all of it in one file) sit beside the game. Reads `docs/log/data/` when an export is there and `docs/log/fixtures/` otherwise; a fixture build says so in a banner. |
| `log:entry` | The captain's entries in `docs/log/entries/<date>.md`: with no argument it lists the days of work and which have an entry, `brief <date>` prints a day's fact sheet for whoever writes it, and `check` holds every entry to the rules (opens with the day's stardate, 80–150 words of plain prose, links only plans and items, passes the privacy check). |

Each check's header comment in `tools/` lists exactly what it fails on.

## Checks

`pnpm run ok` runs no browser, so it's quick and safe to run on every change.

The browser checks open the built game in a headless browser without a GPU, which draws on the CPU
and takes every core for minutes. So they run only in CI, on every pull request, and refuse to start
anywhere else:

- `boot:check`: startup, the page, the build, touch controls and zoom recovery.
- `flight:check`: what stands in the world and what is drawn each frame (draw-call, triangle and
  geometry budgets).
- `combat:check`: enemies, shots, damage and sound.
- `guide:check`: the field guide, and how each enemy, creature or craft is built and posed.
- `scores:check`: the shared high score's requests, answered inside the page.
- `replay:check`: recording and replaying a run, and what a run starts from or reads.

CI only sees software WebGL. For the real GPU, the page checks itself: open the built
`dist/index.html` in a normal browser, run `starwake.selfCheck.start()` in the console on the title,
and ask `starwake.selfCheck.status()` until `state` is `"passed"` or `"failed"` (`stop()` ends it
early). In well under a minute, and never more than 50 s, it draws the title, flies and fights a
stretch and the boss of every stage and loses the run. It fails on page errors, broken shaders, a
blank frame, a ship, guns or boss that do nothing, or a median frame over 16.7 ms, and `status()`
gives the frame times and the `problems`. It leaves
your scores and settings alone and draws nothing after its result: reload to play, and run one at a
time, since other work on the GPU slows the frames.

The checks, the page's own check and the media scripts open the game without its intro
(`?intro=0`); `?intro=1` plays it on every load, reduced motion or not.

CI runs two jobs side by side: `qa` (build, typecheck, lint, Node tests) and `browser`
(`test:browser`, all six checks). If you work on a check itself, try it in
your pull request's CI run. For a change to the look, open the built `dist/index.html` in a real
browser and look at it: the checks don't judge pixels. The pixel baseline
(`baseline:compare`, `baseline:update`) is parked until after the first release, so don't run or
update it.

After a change that makes runs play on differently, raise `simulationVersion` in `src/recording.ts`,
push the branch and record a new kept run on GitHub, then commit it:

```bash
gh workflow run record-replay.yml --ref <branch>
gh run list --workflow record-replay.yml   # find the run's id
gh run watch <run-id>
rm tools/replay-run.bin   # the download does not overwrite it
gh run download <run-id> --name replay-run --dir tools
```

## Code style

- TypeScript in strict mode, ESLint with the house formatting: Allman braces, 4-space indent,
  double quotes, semicolons, trailing commas on multiline, sorted single-line imports and separate
  type imports. `pnpm run ok` fixes most of it for you.
- Keep the explicit `.ts` import paths.
- Small, explicit modules and functions, no speculative abstractions. Don't restyle code your
  change doesn't need.
- A one-line JSDoc on every export. Comments explain intent the code can't show.
- Three.js is the only runtime dependency, with no game engine. Art, sound and music are made in
  code: no image, model or font files in the game. The game never needs the network: only
  `src/scores.ts` makes requests, and only in the hosted build.
- Colours come from the palette by role, never as literals. Only `src/iso.ts` maps world positions
  to the scene.

`docs/ARCHITECTURE.md` has the module map and the invariants.

## Pull requests

1. Branch from a fresh `origin/main`, with a prefix: `feat/…`, `fix/…`, `refactor/…`, `chore/…` or
   `docs/…`. One branch per change.
2. Make the change, check it in the built game and run `pnpm run ok`.
3. Update the docs it touches: a control gets a row in the README's controls table, a command or
   check goes here, a new module gets its line in `docs/ARCHITECTURE.md`, and a new zone or
   structure kind goes in `docs/WORLD.md`.
4. Open a pull request against `main` and fill in the template. Name what the change covers in the
   title.
5. Merge once CI is green; a red CI is fixed in the pull request, not merged over. Only
   documentation-only changes may skip the wait. Pull requests are squash-merged, so the title and body become the commit on `main`. If your
   branch falls behind, merge `main` into it rather than rebasing.

Keep pure reformatting in a pull request of its own.

## Documentation media

`pnpm run media` builds the game and captures the README media into `docs/media/`:

- `gameplay.mp4` - about 50 s with sound, recorded in real time. Git ignores it; it is uploaded
  to GitHub by hand.
- `<name>.png` - one screenshot per scene file in `docs/media/scenes/<name>.json`, rendered
  again from the scene, so it can be redone after the look changes.

The README's `hero.avif` is the [five-boss video](docs/skills/starwake-video/SKILL.md) as a
silent animated AVIF: `pnpm run media:video`, then `pnpm run media:hero`.

To add a screenshot, pause the game on a good moment and press K: the browser downloads a 2×
screenshot and a scene file with the same name. Move the scene file into `docs/media/scenes/`
under a name of your choice and run `pnpm run media scenes`.

Add `gameplay` or `scenes` to capture one part. It opens a visible Chromium (keep its
window in front while it records) and needs `ffmpeg` with `libx264`. It is
run by hand and is not part of `pnpm run ok`.

`pnpm run media:map` paints `docs/media/zone-map.png`, the zone map in `docs/WORLD.md`, straight
from `src/world.ts` in Node, with no browser. Run it again when the zone layout changes.

## License

Starwake is under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE)
(FSL-1.1-ALv2). You can read, run, change and share the code for any purpose except building a
competing product. It isn't OSI open source yet: each release becomes available under Apache 2.0
two years after it is published.
