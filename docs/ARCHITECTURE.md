# Architecture

A bird's-eye map of Starwake's code. Each module explains itself in its header
comment; this page only says where things are and what holds them together.

## Bird's eye

Starwake is a Three.js scene drawn as pixel art: rendered at 640 texels across and
360 to 400 down, growing with the window from 16:9 to 16:10, with
banded toon light through a pixelated pass with edge outlines, then scaled up
by whole pixels, and stretched the rest of the way to fill the window with a
sharp-bilinear pass (`?fit=whole` keeps whole pixels and 640 × 360 only), seen through an
optional CRT glass (`?off=glass` turns it off). On a touch screen, portrait
uses 360 columns in portrait with even rows covering the visible
viewport. Flight and radar share the area between the HUD and controls.
The guide frames each subject between its stats and typed captions in both orientations.
A fixed 60 Hz simulation moves the ship, the enemies and
their shots; each drawn frame blends between the last two steps. The world is
a pure function of tile coordinates, so it never ends and stores nothing:
ground chunks are built from it around the camera and thrown away behind it.
Everything, from art and sound to music, is made in code, and the build is
one self-contained `dist/index.html`.

## Module map

All modules live in `src/`.

**Boot and frame**

- `main.ts` - the frame loop, the fixed-step simulation, hits and respawns, and `window.starwake`.
- `input.ts` - maps keys to actions, held or pressed once; while a name is entered, letter and digit keys only type.
- `intro.ts` - what plays before the title, once per visit: when the tube warms up, the fake self-test's lines, the story typed over the planet and the shadow after it, and the first key or tap skipping it (`?intro=0|1` leaves it out or forces it).
- `touch.ts` - touch controls on a touch screen (`?touch=1|0` forces them): menus (including entering a name, by arrow buttons or the phone's own keyboard), visible viewport layout, a floating left-half stick, per-contact presses and rocket slides.
- `mode.ts` - whether runs are play or explore, kept across reloads.
- `strafe.ts` - whether holding fire locks the heading (kept across reloads), and how fast the nose turns while firing.
- `aim.ts` - the `?aim=track` trial of new flight and aim rules on the stages, off by default; its runs are neither recorded nor scored on the board.
- `nose.ts` - by that trial's rules, turns the nose towards the best enemy ahead while fire is held, aiming where a bolt will meet it.
- `effects.ts` - the scenery experiment switches (keys 1-8, 0, `-`, `=`, Shift+L and Shift+G for the CRT glass, `?off=` / `?on=`).
- `clock.ts` - the one scene clock every animation reads.
- `random.ts` - seeded number streams, started afresh with every run, so runs replay exactly.
- `recording.ts` - the format of a recorded stage run (the inputs of every step, frame changes and a checksum a second), and writing and reading it.
- `exact.ts` - sine, cosine and the like for the simulation, the same to the last digit in every browser.
- `checksum.ts` - one number for the simulation's whole state, to compare a replay with its run.
- `playback.ts` - feeds a recording to the simulation in the player's place and finds the first checksum that differs.
- `self-check.ts` - the page's short check of itself on the real GPU, started through `window.starwake`: it takes over the frame loop, flies every stage and its boss, loses the run and reports problems and frame times.
- `watch.ts` - the run being watched from the top 10: whose it is, how far it is and how fast it plays.

**Render**

- `renderer.ts` - the one place that talks to WebGL: lights, the pixel, bloom and post passes, the scaled stage.
- `fill.ts` - the fill pass: stretches the frame past whole pixels, sharp-bilinear, with the HUD composited in, and draws the optional CRT glass over both, its picture opening out of a line as the page opens.
- `iso.ts` - the only world-to-scene mapping, the frame's live dimensions and playable bounds, and the isometric camera with its texel snap and shake.
- `palette.ts` - every colour, by role.
- `toon.ts` - banded toon materials.
- `kit.ts` - the structure kit: shared geometries and one atlas-skinned material, instanced per chunk.
- `kit-atlas.ts` - paints the kit's wall and roof skins and their glow in code.
- `props.ts` - turns a chunk's structure descriptions into kit instances.
- `ground.ts` - builds and disposes the 16 × 16-tile ground chunks round the camera.
- `canal.ts` - the colony canal's water and its reflections.
- `atmosphere.ts` - the scene smoke, haze and silhouettes share, drawn over the pixel pass's frame.
- `smoke.ts` - smoke, steam and acid fumes, and damaged vessels' smoke trails, as puffs the vertex shader moves on the scene clock.
- `haze.ts` - the thin ground haze, from a wrap-around map of how deep it lies on each tile.
- `silhouette.ts` - the outlines of air things hidden behind a reactor or a launch tower.
- `clouds.ts` - the smog layer, with the porthole and x-ray that keep air things visible.
- `tilt.ts` - the tilt-shift post pass focused on the ship.
- `boss-shadow.ts` - the shadow of something huge that slides over the ground in the intro.
- `air-shadows.ts` - blob shadows under the ship and the air enemies.
- `traffic.ts` - draws the mine's haul trucks where `routes.ts` puts them.
- `creatures.ts` - builds and draws the woods' creatures where `wander.ts` puts them.

**World** (pure functions of tile coordinates)

- `world.ts` - the zone layout: settlement islands, wasteland and woods, lots, streets, water, pits.
- `structures.ts` - what stands on a tile, handing each zone to its module.
- `solids.ts` - what is solid at the ship's height, read off the structures: pushing out, stopping shots, steering round.
- `colony.ts` - colony cores: blocks, factories, the canal's quays, the rail line and the arcology.
- `refinery.ts` - refineries: tank farms, halls, process units, pipe racks and flare stacks.
- `mining.ts` - mines: slag heaps, ore plants, stockpiles, winding towers, cranes and acid.
- `outpost.ts` - outposts: the walled compound, bunkers, hangars, pads and the launch tower.
- `woods.ts` - the alien forest, grove by grove.
- `wasteland.ts` - rocky country, wrecks and ruins, and the pipelines and marker posts.
- `corridors.ts` - roads, rail lines and pipelines between neighbouring settlements.
- `routes.ts` - where the haul trucks are, as a function of the scene clock.
- `wander.ts` - the creatures' loops through the trees, and where each one is on the scene clock.
- `ground-paint.ts` - paints each tile's ground texture in its zone's roles.
- `wasteland-paint.ts` - paints the wasteland's ground and the corridors' lines.

**Play**

- `flight.ts` - screen-relative steering, drag and banking, sliding along solids, the camera's look-ahead and threat lean, and keeping the ship in an auto-scrolling view.
- `scroll.ts` - auto-scroll: a course of legs with eased turns and speeds, as a scroll velocity.
- `title-tour.ts` - behind the title, the hidden ship flying the stage courses in a loop, with a fade at each cut, until a run is there to play.
- `title-run.ts` - picks and loads the run played behind the title: the best on the top 10 recorded in the screen's format.
- `stage.ts` - the stage as data: each stage number's start tile and course (a refinery, a mine and an outpost for stages 2 to 4, stage 1's after), the waves, the boss rotation with its warning, the clear bonus, and the loop with the modifiers that make each stage number's waves harder.
- `bosses.ts` - the boss interface a stage's end boss fills (enter, what's left, health, phases, optional own-body hooks), and the gunship pair.
- `carrier.ts` - stage 2's boss: a carrier whose two launch bays send drone waves out on flight paths and must be shot out before its core opens.
- `serpent.ts` - stage 3's boss: an armoured serpent swinging round an S-shaped circuit, shot apart from its tail (only the last piece takes hits), its turrets firing when they face the ship, its head diving at the ship once alone.
- `crawler.ts` - stage 4's boss: a siege crawler on the ground keeping station in the view, its three deck turrets and mortar firing until the turrets are shot off, then its reactor opening to hits; it leaves a burning wreck.
- `whale.ts` - stage 5's boss: a hive whale that swims across the top of the view and turns at the edges, its two pods open to hits only while they bloom spores, its heart only while its rib cage spreads.
- `ship.ts` - builds the ship from solid shapes and poses it each frame.
- `shots.ts` - the player's twin bolts and the wing heat.
- `rockets.ts` - the homing rocket pairs on Z and their limited rack.
- `crates.ts` - rocket crates killed enemies drop, which restock the rack when flown through.
- `enemies.ts` - the drones and their flocking, the seeded spawner and stage groups (some flying scripted paths), and spawning, hits and drawing for every air enemy.
- `paths.ts` - the scripted flight paths stage waves fly (S-curve, swoop, loop, dive), in view pixels at an even speed.
- `targets.ts` - which enemy the rockets and the tracking nose go for: the nearest in view, bigger prizes counting nearer, and the cone ahead.
- `enemy-parts.ts` - what the enemy kinds share: the hit report, toughness, flashing part meshes, screen measures.
- `gunships.ts` - gunships: slow heavy brass catamarans that circle at range, keep apart from each other and near the view, and fire three-way spreads.
- `painted.ts` - what the big air craft share: shapes baked into one vertex-coloured part, shapes coloured face by face from the kit's primitives and convex hulls, unlit glow parts, and the one-texel dark contour round them.
- `turrets.ts` - rooftop turrets on colony roofs, placed by the world's hash, hit by what shows on screen.
- `bugs.ts` - venom bugs creeping on the woods' creature loops, rearing up to spit at the ship; hit like turrets.
- `enemy-shots.ts` - the orbs drones, gunships, turrets, the carrier, the serpent, the crawler and the hive whale fire, and the bugs' venom.
- `explosions.ts` - sparks, explosions, debris, scorch marks and rocket trails.
- `game.ts` - the run's state: screens (the field guide among them), score, run length, lives, shield, high score and the threat level.
- `hud.ts` - the 2D heads-up display, with the rocket rack, the boss bar and a soft red edge glow for gunships and bosses off screen, and the field guide's letterbox, titles and typed narration.
- `pixelfont.ts` - the 5 × 7 bitmap font made in code that the HUD and the legend share.
- `legend.ts` - the title's and pause's two lines, drawn into the HUD so they bend with the CRT glass: the guide, log and GitHub links on top (hovered and clicked through the glass) and the controls as an arcade panel at the bottom (key caps, ENTER lit with "PRESS ENTER"); while a run is watched, its player, time, speed and keys.
- `caption.ts` - sentences typed one at a time at a readable pace, for the guide's narration and the intro's story.
- `guide.ts` - the field guide's entries (subject, class, habitat tile, stats read from each module, narration), browsing and the fade between entries.
- `studio.ts` - stages a guide entry's subject in its habitat through its own module, with nothing armed, and holds the camera on it.
- `scores.ts` - the shared high score's requests (run token, board, sending a score and then the run's recording, loading one to watch), only in a build with `VITE_SCORES_URL` set.
- `scoreboard.ts` - the shared board on game over: loads it during the lockout, takes a name when the score qualifies, sends it (once more on a failure) and lays out the top 10, ignoring answers for a screen already left.
- `title-board.ts` - the shared top 10 on the title, loaded when the page opens and after each run, taking turns with the title lines until a key or touch; opened, it marks the runs this version can play and lets one be picked to watch.
- `name.ts` - entering a name of up to 9 characters (type, delete, change, move, the last one remembered), apart from keys or buttons.
- `snapshot.ts` - saves a moment of play as a 2× screenshot and a scene file, and puts a scene back.

**Sound**

- `audio.ts` - every sound effect, synthesized with Web Audio.
- `music.ts` - the soundtrack: note data, a look-ahead scheduler and three stems that follow the threat.

## Frame loop and data flow

```mermaid
flowchart TD
    raf["requestAnimationFrame"] --> keys["handleKeys: input, mode, effects"]
    keys --> acc["accumulate elapsed time"]
    acc -->|"once per 1/60 s"| tick["tick: clock, game, flight, shots, stage,<br/>enemies, enemy-shots, explosions, hits"]
    tick --> solids["solids: what the ship and drones slide<br/>around and what stops shots"]
    solids --> world
    tick --> acc
    acc -->|"blend = leftover / step"| draw["draw"]
    draw --> ground["ground: build or drop chunks"]
    ground --> world["world → structures → zone modules"]
    world --> props["props + kit: instanced meshes"]
    draw --> pose["pose ship, enemies, shots, explosions;<br/>animate water, kit, traffic, creatures, smoke, haze, clouds"]
    draw --> render["renderer: pixel pass → smoke, haze and silhouettes → clouds → bloom → tilt-shift"]
    draw --> after["music scheduler, hud"]
```

A paused game skips the ticks and keeps drawing. A kill or a hit freezes a few
ticks (hit-stop). The simulation never reads what the render side draws: the
scenery experiments, smoke, haze, clouds, traffic, creatures and reflections are
visual only.

## Invariants

- **One mapping.** Only `iso.ts` turns world positions (tiles, plus height in
  game pixels) into scene coordinates. It owns the camera and its whole-texel
  snap; others only say where the camera should look.
- **Colours by role.** Drawing code and materials ask `palette.ts` for a role,
  never a literal colour.
- **A pure world.** `world.ts`, `structures.ts` and the zone modules depend on
  tile coordinates alone, so the same tile always gives the same thing and
  chunks can come and go.
- **Height budget.** The ship, air enemies and all shots fly at `airAltitude`
  (48 px); towers stay at or below `heightCap` (40 px), with rare spires up to
  `tallest` (110 px) and the smog over them. What a mine's cranes and winding
  towers carry overhead starts at `overheadClear` (60 px): the ship flies under.
- **Solid means drawn.** Whatever stands in the air layer, ropes and lights
  aside, is solid, and `solids.ts` derives it from the drawn parts. Ship and
  drones slide around it unharmed; spires stop shots, a mine's struts don't.
- **Flat draw calls.** Chunks own instance data only; shared geometries and
  materials are made once, and every moving kind is one instanced mesh with a
  fixed cap.
- **No globals.** Modules share nothing through globals; `window.starwake`
  exists only for the checks, in `tools/` and `self-check.ts`.
- **Deterministic simulation.** No `Math.random` in the simulation; runs and
  checks replay from fixed seeds. Every run starts from the same clean state
  (`beginRun` in `main.ts`), and what a step reads from outside the simulation
  (input, frame, firing turn rate) is part of its recording. A change that makes
  a run play on differently raises `simulationVersion` in `recording.ts`. Browsers
  round `Math.sin` and its kind differently, so the simulation takes them from
  `exact.ts`; a lint rule keeps the built-in ones to modules that only draw,
  sound or read the controls.
- **Single-file build.** `pnpm run build` produces one `dist/index.html` that
  opens from a file with networking off: no asset files, and the game never
  needs the network. Only the hosted build, with `VITE_SCORES_URL` set,
  talks to the scores service, through `scores.ts`.

## Checks

All but the first draw in a headless browser, started by `tools/launch-browser.mjs` on GitHub's runners only. On the real GPU, the page checks itself (`src/self-check.ts`).

- `tools/check-world.mjs` (in `pnpm run test`, no browser) - zone kinds, structure sizes, chunk borders, the spire share, solids and sliding past them, truck and creature paths and determinism over a large square of tiles.
- `tools/check-boot.mjs` - the page loads without errors to a non-blank frame of the right size, on its title, the touch trial handles menus, simultaneous contacts and interruptions, and the intro plays once and is only skipped by a key or tap.
- `tools/check-flight.mjs` - flies all 8 directions through every zone and holds the draw-call, triangle, geometry, texture and entity budgets.
- `tools/check-combat.mjs` - fights, deaths, game over, score, audio voices and soundtrack stems, each enemy kind going down, explore mode staying calm, and the stage transition and five boss fights in landscape and portrait.
- `tools/check-guide.mjs` - the field guide in both orientations: every entry in its zone with its subject in view, framed, firing nothing, within the flight budgets, and back to the title clean.
- `tools/check-replay.mjs` - a kept run replays with every checksum equal in Chromium, Firefox and WebKit, and a run recorded to game over after other runs, in landscape and in portrait, replays with every checksum equal, and leaves the title and the player's settings as they were.
