<h1 align="center">Starwake</h1>

<p align="center">
  <img src="docs/media/hero.avif" width="100%" alt="The ship flies over forest and city, then fights all five bosses">
</p>
<!-- Gameplay video: once the MP4 with sound is uploaded as a GitHub attachment, add under the hero:
<p align="center"><a href="ATTACHMENT-URL">▶ Watch gameplay with sound</a></p> -->

<p align="center">
  <a href="https://github.com/janole/starwake/actions/workflows/pages.yml"><img src="https://github.com/janole/starwake/actions/workflows/pages.yml/badge.svg" alt="Pages"></a>
  <a href="https://github.com/janole/starwake/actions/workflows/ci.yml"><img src="https://github.com/janole/starwake/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-FSL--1.1--ALv2-blue" alt="License: FSL-1.1-ALv2"></a>
</p>

<p align="center"><b>An isometric pixel-art shooter over an endless industrial planet, in one HTML file.</b></p>

<h3 align="center"><a href="https://janole.github.io/starwake/">▶ Play in your browser</a></h3>

<p align="center">A browser with WebGL: a keyboard on desktop, touch on a phone or tablet.<br>
Or build <code>dist/index.html</code> and open it offline.</p>

<p align="center"><a href="https://janole.github.io/starwake/log/">📓 Read the captain's log</a>: how the game was made, day by day</p>

## About

Fly over a dystopian planet that never ends: colony cores, refineries, mines and
military outposts in a sea of wasteland and sick, alien woods, joined by roads,
rails and pipelines. Drones, gunships, rooftop turrets and the woods' venom bugs come at you; shoot them down before they wear through your shield. Everything you see and hear, from the art to the
sound effects and the synthwave soundtrack, is made in code, with no image or
audio files, and the whole game ships as one self-contained page.

## Controls

| Key | Action |
| --- | --- |
| Arrows / W A S D | Fly |
| Touch screen | Touch left to steer, hold Fire and slide to Rockets |
| Space | Fire (hold for auto-fire) |
| Z | Homing rocket pair (limited ammo) |
| Enter | Start, resume, leave game over |
| A–Z, 0–9, Backspace, arrows, Enter, Escape | After game over: enter a name, send it, skip |
| P | Pause |
| Escape | Pause; again to go back to the title |
| M | Mute |
| X | On the title: switch between play and explore |
| B | On the title: open the field guide |
| T | On the title of the hosted game: open the top 10 and watch a run marked ▶ (arrows choose, Enter plays; then P pauses, left and right change the speed, Escape leaves) |
| F | Fullscreen |
| L | On the title or pause: open the captain's log |
| G | On the title or pause: open the GitHub repository |
| Shift+G | CRT glass look on or off |

<details>
<summary>More keys and modes</summary>

- **Flying:** up flies towards the top of the screen and diagonals follow the
  grid; the nose turns with the flight. In play mode, holding fire turns it
  towards the best enemy ahead instead, so you dodge while the ship aims. Let
  go and fly towards another enemy to pick that one. Hot guns aim worse: when
  the heat bar shows under the ship, let go until it's gone.
- **Auto-scroll:** in play mode the view flies the stage's course by itself,
  turning now and then, and takes the ship along: let go and it keeps its
  place on the screen.
- **Explore mode:** no enemies, no danger, no score; just the scenery, flown
  freely without auto-scroll.
  `?mode=explore` in the address starts in it.
- **Field guide:** a nature documentary of the planet's creatures, enemies
  and craft, each live in its habitat. Left and right browse, Enter replays,
  Escape goes back to the title.
- **K** while paused saves a snapshot: a 2× screenshot and the scene file to
  re-render it.
- **1–8, 0, -, =, Shift+L** switch scenery experiments on and off (see
  [docs/WORLD.md](docs/WORLD.md#scenery-experiments)); **9** cycles the render
  resolution (one pixel per texel, twice that, the display's own).

Play/explore and mute are kept across reloads. A hidden tab
pauses too.

</details>

## Features

- Endless isometric planet, the same at every spot: four settlement kinds, each
  with its own ground, lights and landmark
- Pixel art from a real 3D scene: banded toon light, outlines, bloom, drifting
  smog and a tilt-shift miniature look
- A stage over wasteland, woods and a colony that starts gentle and climbs,
  ending on a boss (a gunship pair, a drone carrier, an iron serpent, a siege
  crawler on the ground, a hive whale); each clear loops it tougher, with harder waves
- Twin bolts and homing rockets against drones, gunships, rooftop turrets and venom
  bugs, with rocket crates to grab from the wrecks; three shield points, three ships
  per run and a kept high score
- Synthesized sound effects and a soundtrack whose layers rise as the fight
  heats up
- One file that never needs the network: it plays offline. Only the hosted game
  talks to a shared top 10, which stores your name, score, kills, run
  length, the time, a random player id and, for a run in the top 10, its
  recording for others to watch (the best one plays behind the title), no account

<p align="center">
  <img src="docs/media/colony.png" width="32%" alt="A colony core">
  <img src="docs/media/refinery.png" width="32%" alt="A refinery">
  <img src="docs/media/outpost.png" width="32%" alt="A military outpost">
</p>

## Run it locally

```sh
corepack enable
pnpm install
pnpm run dev     # dev server with hot reload
pnpm run build   # writes the single-file dist/index.html
```

Setup, scripts, checks and the pull request flow are in
[CONTRIBUTING.md](CONTRIBUTING.md).

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): the module map, frame loop and
  invariants
- [docs/WORLD.md](docs/WORLD.md): the planet's zones and settlement kinds, with a
  zone map and screenshots

## How it was made

Starwake is written by AI coding agents in [BotBandit](https://botbandit.dev), a
software factory. I write the plans: what a feature should do and look like,
split into small work items. Each item goes to an agent session in its own git
worktree, which builds it, runs the checks, opens a pull request and usually
merges it too. I play the result, judge the look and feel, and answer the
questions the agents leave for me when a decision is mine to make.

The checks are the safety net that makes this work: strict TypeScript, lint,
unit tests, and headless browser runs that boot the game, fly the ship and
fight drones (see [CONTRIBUTING.md](CONTRIBUTING.md)).

The whole process is public in the
[captain's log](https://janole.github.io/starwake/log/): every plan and work
item as written, the questions I answered, the pull requests, and which agent
and model did each piece of work at what cost in tokens. It also ships with the
build as `dist/log/index.html`.

## License

Starwake is licensed under the [Functional Source License, Version 1.1, ALv2
Future License](LICENSE) (FSL-1.1-ALv2). Each release becomes available under
Apache 2.0 two years after it is published.

[three.js](https://github.com/mrdoob/three.js) is bundled into the built page
under the [MIT License](https://github.com/mrdoob/three.js/blob/dev/LICENSE); its
copyright and licence notice ship at the top of `dist/index.html`.
