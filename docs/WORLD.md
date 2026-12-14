# The world

Starwake flies over an endless industrial planet at night. Nothing about it is stored: every
tile is worked out from its coordinates, so the planet never ends, and the same spot always looks
the same. This page explains how it is laid out and how to tell its places apart.

## Zones

![Zone map: settlement islands of four kinds in a sea of woods and wasteland](media/zone-map.png)

*Some fifteen cells round the start, seen from the game's angle. Painted from the world code
with `pnpm run media:map`.*

| | Zone |
| --- | --- |
| 🟧 | Colony core |
| 🟨 | Refinery |
| 🟦 | Mine (dark spots: open pits) |
| 🟥 | Military outpost |
| 🟩 | Woods |
| 🟫 | Wasteland |
| 🟪 | Water: a colony's canal or a mine's acid |
| ⬛ | Roads, rail lines and pipelines between settlements |
| ⬜ | The arcology of a colony core, the launch tower of an outpost; the ring is where every run starts |

The planet is cut into square cells of 128 × 128 tiles, and each cell holds at most one
**settlement**: an island about 75 tiles across with a ragged edge, set near the cell's middle.
About one cell in ten is empty. Cells come in blocks of 2 × 2, and each block holds one
settlement of each kind, so two neighbours are never the same kind.

Between the islands lies **in-between land**. A slow noise field splits it into **woods** and
**wasteland**. Near a settlement's edge the ground picks up its junk: scrap, rubble and the odd
wreck. **Roads, rail lines and pipelines** join most pairs of neighbouring settlements, running
along the tile grid from one settlement's avenue to the other's.

Inside a settlement, everything stands on **lots** of 3 × 3 tiles between one-tile streets, with
a wider avenue every fourth street. A few landmarks rise above the height the ship flies at; all
else stays below it. Those that do are solid: the ship and the drones slide around them without
damage, and spires (reactors, masts, flare stacks, launch towers) stop shots too. Sparse banks of **smog** drift high over every zone, lit from below by
whatever lies under them. Below it, stacks, flares, vents and acid pools give off smoke and steam
that the wind carries the same way, and a thin **haze** in the zone's light colour lies in low
places: thickest over water, in pits and among the trees. Warning lights on masts, towers and
landing pads fade slowly in and out.

## The four settlement kinds

| | Colony core | Refinery | Mine | Military outpost |
| --- | --- | --- | --- | --- |
| Ground | dark asphalt | rust-brown dirt | blue-black slate | navy concrete lots |
| Light | amber windows and sodium lamps | sulphur-yellow lamps | pale lamps, green acid glow | red warning lights, searchlights |
| Landmark | an arcology round a glowing reactor | flare stacks | winding towers and gantry cranes | a launch tower with a rocket |
| Water | a sunken oily canal | none | acid channels and pools | none |

### Colony core

![A colony core at night: lit hab blocks round the glowing arcology](media/colony.png)

The city. Low hab blocks, slabs and factory halls with lit windows stand under sodium street
lamps, taller and denser towards the heart, with radio masts and the odd open square between
them. A sunken canal of oily water winds through, with quay walls, bridges where the avenues
cross it and the lights mirrored in it. An elevated rail line runs above the streets. In the
middle stands the colony's landmark: an arcology round a glowing reactor.

### Refinery

![A refinery: tank farms, pipe racks and process columns](media/refinery.png)

Tank farms, processing halls, process units of columns in lattice frames, and container yards.
Pipe racks run over some streets, tank cars stand on rail sidings down the avenues, and
sulphur-yellow lamps line the kerbs. Now and then a flare stack rises high over everything.

### Mine

![A mine: terraced open pits, acid pools and haul trucks](media/mine.png)

Terraced open pits cut into dark ground, and acid channels and pools glow green under flat
plates. Between them stand slag heaps, ore plants and stockpiles under stackers, with ore
conveyors over the streets. Winding towers and gantry cranes are the tall things, open enough to
fly under; only their legs and stays are in the way, and shots pass those. Haul trucks drive loops round the blocks, down the pit ramps to load, and back up to tip.

### Military outpost

![A military outpost: bunkers, hangars and landing pads round the launch tower](media/outpost.png)

A walled compound. The perimeter wall carries red lights along its crest, opens in a gate
wherever an avenue crosses it, and has a guard tower at each corner, whose searchlight sweeps
the ground outside. Inside stand stepped bunkers (some with an AA gun on the roof), arched
hangars, landing pads, command blocks, radar dishes, fuel tanks and AA batteries. The middle lot
holds the launch tower with its rocket. Outside the wall lies mostly bare concrete, with power
pylons carrying cables along the avenues.

*The screenshots are scenes saved in play and rendered again by `pnpm run media scenes`, so they
can be redone when the look changes.*

## In-between land

**Woods** are a sick, alien forest, laid out in groves: stands of faceted crowns and drooping
spike trees, tall clumps, dead stands of bleached trunks and fallen logs, clearings, and now and
then a grove of giant mushrooms or a few crystals glowing a dim teal. They thin out towards their
edge and near a settlement. Harmless creatures wander deep inside: herds of **grazers** on stilt
legs that stop to feed in the clearings, **beetles** scuttling in single file behind a large leader,
and **drifters**, slow rays that swim through the air just over the canopy. Not all of them:
orange-and-black **venom bugs** creep among them, and when one stops and rears up with its sac
glowing, it is about to spit a glob of venom at your ship.

**Wasteland** is bare dust with drifts and cracked mud flats. Here and there it gathers into
rocky country of mesas, basalt columns and outcrops; elsewhere lie the odd crater, rubble heap,
crashed craft, derelict crawler or ruined shell. Amber marker lamps stand along the lines that
cross it.

## Scenery experiments

Some parts of the look can be switched off and on again in play, to judge each one in the same
spot. A popup over the ship says which switch flipped. `?off=bloom,clouds` in the page's address
starts with those switched off, and `?on=` with those on.

| Key | Switch | What it shows |
| --- | --- | --- |
| 1 | `canal` | The colony canal sunk below the streets, behind quay walls (off: flat). |
| 2 | `water` | The canal's water shader with its reflections. |
| 3 | `bloom` | The glow round lamps, windows and fire. |
| 4 | `clouds` | The smog banks high over everything. |
| 5 | `porthole` | The wake the ship, drones and orbs cut through the smog. |
| 6 | `xray` | Outlines of anything in the air seen through the smog, or hidden behind a reactor or a launch tower. |
| 7 | `tilt` | The tilt-shift miniature look: sharp round the ship, blurred above and below. |
| 8 | `tiltDepth` | Tilt-shift by depth, so towers in the sharp band stay sharp (off: by screen height). |
| 0 | `life` | The mine's haul trucks driving and the woods' creatures (off: only parked trucks). |
| - | `smoke` | Smoke from stacks and flares, steam from vents, fumes over the acid. |
| = | `haze` | The thin haze over low ground. |
| Shift+L | `lights` | The slow fade of the warning lights (off: they stay lit). |
