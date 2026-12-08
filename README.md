# Starwake

**[Play it in your browser](https://janole.github.io/starwake/)**: it needs a desktop browser with WebGL and a keyboard. The page is rebuilt from `main` on every push.

An isometric pixel-art space shooter. Fly endless scenes over a dystopian industrial planet — colony cores, refineries, mines and outposts in a sea of wasteland and woods — and through deep space, jumping from one planet to the next.

This is the flight proof-of-concept: a ship flies in every direction over an endless isometric industrial planet: settlement islands of four kinds (colony cores, refineries, mines and military outposts, each with its own painted ground) in a sea of wasteland and woods. Colony cores are built: low hab blocks and factories under sodium street lamps, a sunken oily canal with quay walls, bridges and reflections, an elevated rail line and an arcology round a glowing reactor in the middle. Refineries have tank farms, pipe racks and flare stacks; mines have terraced open pits, glowing acid channels and pools, slag heaps, ore plants and conveyors under winding towers and gantry cranes. Military outposts are walled compounds: a perimeter wall with red lights along its crest, gates where the avenues cross it and guard towers whose searchlights sweep the ground outside, and behind it blockhouse bunkers with AA guns, arched hangars, landing pads, radar dishes, fuel tanks and a launch tower with a rocket; power pylons carry cables across the bare ground outside. The woods between settlements are a sick, alien forest: stands of faceted crowns and drooping spike trees, dead stands of bleached trunks and fallen logs, tall trees, clearings, and now and then giant mushrooms or crystals glowing a dim teal. The wasteland is bare dust with drifts and cracked mud flats, gathering here and there into rocky country of buttes, basalt columns and outcrops, with the odd crater, crashed craft, derelict crawler, toppled tank or ruined shell. Roads, rail lines and pipelines on piers cross wasteland and woods from one settlement to the next, with dim amber marker lamps every few tiles. Sparse banks of smog drift high over everything, lit by the zones under them, and part round anything flying through them. The view has a tilt-shift miniature look: sharp round the ship, softly blurred towards the top and bottom. A camera follows the ship and looks ahead. It fires twin bolts from its wing tips, and drones arrive in small groups from ahead and chase it. Three bolts bring a drone down in a flash of fire and tumbling debris. Drones fire back with slow violet orbs, and ramming one costs a shield point too: the ship has 3, blinks invulnerable for a moment after each hit, and at none left it explodes and respawns 2 s later in the middle of the view with full shield, keeping the score. The score, the shield pips, the ships left and a "+100" over each kill show in a pixel-font HUD. The game opens on a title over the slowly drifting world; a run has 3 ships, losing the last one ends it in game over, and the best score is kept as the high score. The title also offers an explore mode: the same flight with no enemies, no danger and no score, to look at the scenery. Every sound effect is synthesized in code with the Web Audio API, and so is the soundtrack: a synthwave loop whose layers come in as the fight heats up.

To play offline, open `dist/index.html` directly in a desktop browser with WebGL. It is one self-contained file: the game builds its scene, textures and sounds in code and plays offline, with networking off. Build it once with `pnpm install` and `pnpm run build`.

| Action | Keys |
| --- | --- |
| Fly, in screen controls (the default): up is towards the top of the screen; diagonals follow the isometric grid | Arrows or W A S D |
| Fly, in rotate-and-thrust controls: up thrusts along the nose, down backs off, left and right turn the ship | Arrows or W A S D |
| Switch the controls between screen and rotate and thrust (on the title or in a run; the title shows the mode, and it is kept across reloads) | C |
| Fire (hold for auto-fire; in screen controls the nose holds its heading while you fire, so the ship strafes) | Space |
| Switch between play and explore on the title (explore: no enemies, nothing hits the ship, no score, just flying over the scenery; the title shows the mode, it is kept across reloads, and `?mode=explore` in the address starts in it) | X |
| Start from the title, resume, leave game over | Enter |
| Pause and resume (a hidden tab pauses too) | P |
| Pause; pressed again while paused, back to the title (a run's score still counts for the high score) | Escape |
| Mute and unmute (kept across reloads) | M |
| Save a snapshot while paused: a 2× screenshot and the scene file to re-render it | K |
| Switch a scenery experiment on or off: the sunken canal, its water shader, bloom, the smog clouds, their porthole, their x-ray, tilt-shift, tilt-shift by depth (off: by screen height), the mine's driving trucks | 1, 2, 3, 4, 5, 6, 7, 8, 0 |
| Cycle the render resolution after the pixel pass: 640 × 360, twice that, the display's own | 9 |

## Working on the game

The sources are strict TypeScript modules under `src/`, built with [Vite](https://vite.dev). Three.js is the renderer, but there is no game engine: the game loop, world, flight and checks are the game's own, and there are no other runtime dependencies. The scene is real 3D drawn as pixel art: rendered at an internal resolution of 640 × 360 with banded toon light and edge outlines, scaled up by whole pixels, with a smooth camera.

Setup, scripts, checks and the pull request flow are in [CONTRIBUTING.md](CONTRIBUTING.md).
The module map, frame loop and invariants are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
The planet's zones and settlement kinds, with a zone map and screenshots, are in [docs/WORLD.md](docs/WORLD.md).

## License

Starwake is licensed under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2). Each release becomes available under Apache 2.0 two years after it is published.

Third-party software: [three.js](https://github.com/mrdoob/three.js) is bundled into the built page under the [MIT License](https://github.com/mrdoob/three.js/blob/dev/LICENSE); its copyright and licence notice ship at the top of `dist/index.html`.
