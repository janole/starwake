import { bugStats } from "./bugs.ts";
import { carrierStats } from "./carrier.ts";
import { crawlerStats } from "./crawler.ts";
import { droneStats } from "./enemies.ts";
import { topSpeed } from "./flight.ts";
import { fullShield, startLives } from "./game.ts";
import { gunshipStats } from "./gunships.ts";
import { rocketStats, startRockets } from "./rockets.ts";
import { serpentStats } from "./serpent.ts";
import { turretStats } from "./turrets.ts";
import type { CreatureKind } from "./wander.ts";
import { gaits } from "./wander.ts";
import { whaleStats } from "./whale.ts";
import type { Zone } from "./world.ts";

// The FIELD GUIDE: a nature documentary about what lives and flies on the planet, one subject at a
// time. This module holds the entries (what each subject is, where it lives, its numbers read from
// its own module and the narrator's lines) and where the viewer is: which entry, how long it has
// played, and the fade to black between entries. `studio.ts` stages the subject itself, and the
// HUD draws the letterbox, the lower-third title, the typed caption and the dim stat line.

/** What a subject is to the ship. */
export type GuideClass = "hostile" | "boss" | "harmless" | "craft" | "ordnance";

/** The subjects the studio knows how to stage, one per entry. */
export type Subject = "drone" | "gunship" | "turret" | "bug" | "gunshipPair" | "carrier" | "serpent" | "crawler" | "whale" | CreatureKind | "truck" | "ship" | "rocket";

/** One entry: the subject, its name, class and habitat (a zone and a fixed tile in it), a stat line and the narration. */
export interface GuideEntry {
    subject: Subject;
    name: string;
    group: GuideClass;
    habitat: string;
    zone: Zone;
    tile: { x: number; y: number };
    stats: string;
    /** The narrator's sentences, typed one at a time. */
    notes: readonly string[];
}

const round = Math.round;
const herd = (kind: CreatureKind, word: string): string => `${word} OF ${String(gaits[kind].size[0])}-${String(gaits[kind].size[1])}`;

/** Every entry, in the order the guide shows them. */
export const guideEntries: readonly GuideEntry[] = [
    {
        subject: "drone", name: "DRONE", group: "hostile", habitat: "THE REFINERY SKIES", zone: "refinery", tile: { x: -48, y: 48 },
        stats: `HP ${String(droneStats.hp)} · ${String(droneStats.points)} PTS · SPEED ${String(round(droneStats.speed))} · FIRES ORBS`,
        notes: [
            "Here, over the refineries, a drone patrols the warm air.",
            "It never flies alone. Where one drone is seen, three more are close behind.",
            "Its single eye finds a ship at once, and it turns to give chase.",
        ],
    },
    {
        subject: "gunship", name: "GUNSHIP", group: "hostile", habitat: "THE OUTPOST SKIES", zone: "outpost", tile: { x: 42, y: -42 },
        stats: `HP ${String(gunshipStats.hp)} · ${String(gunshipStats.points)} PTS · SPEED ${String(round(gunshipStats.speed))} · FIRES SPREADS`,
        notes: [
            "The gunship is slow, heavy and patient.",
            "It circles its quarry at a distance, and never closes in.",
            "Its brass plating shrugs off a dozen hits before it falls.",
        ],
    },
    {
        subject: "turret", name: "ROOFTOP TURRET", group: "hostile", habitat: "THE COLONY ROOFTOPS", zone: "colony", tile: { x: 160, y: 70 },
        stats: `HP ${String(turretStats.hp)} · ${String(turretStats.points)} PTS · FIRES SLOW ORBS`,
        notes: [
            "On the colony roofs, the turret waits on its pale pad.",
            "Its barrel follows anything that crosses the sky above.",
            "Watch the violet ring. When it glows, a shot is a moment away.",
        ],
    },
    {
        subject: "bug", name: "VENOM BUG", group: "hostile", habitat: "THE ACID WOODS", zone: "woods", tile: { x: 66, y: -114 },
        stats: `HP ${String(bugStats.hp)} · ${String(bugStats.points)} PTS · SPITS VENOM`,
        notes: [
            "Here, in the acid woods, the venom bug waits.",
            "It creeps through the gaps between the trees, unseen from above.",
            "When it rears up and its sac begins to glow, it is about to spit.",
        ],
    },
    {
        subject: "gunshipPair", name: "GUNSHIP PAIR", group: "boss", habitat: "THE WASTELAND", zone: "wasteland", tile: { x: 0, y: 0 },
        stats: `HP 2 X ${String(gunshipStats.bossHp)} · ${String(gunshipStats.points)} PTS EACH · FIRES SPREADS`,
        notes: [
            "At the end of the first stage, two great gunships hunt together.",
            "They circle the same way, one following the other.",
            "Unlike their smaller kin, they never leave.",
        ],
    },
    {
        subject: "carrier", name: "CARRIER", group: "boss", habitat: "HIGH OVER THE COLONY", zone: "colony", tile: { x: 160, y: 70 },
        stats: `BAYS 2 X ${String(carrierStats.bayHp)} HP · CORE ${String(carrierStats.coreHp)} HP · ${String(carrierStats.bayPoints)} / ${String(carrierStats.corePoints)} PTS`,
        notes: [
            "The carrier is the largest thing in the sky.",
            "Its two launch bays take turns. A crimson glow means drones are about to leave.",
            "Only when both bays fall silent does the cage round its core open.",
        ],
    },
    {
        subject: "serpent", name: "IRON SERPENT", group: "boss", habitat: "HIGH OVER THE WASTELAND", zone: "wasteland", tile: { x: 24, y: 96 },
        stats: `SCALES ${String(serpentStats.pieceHp)} HP · HEAD ${String(serpentStats.headHp)} HP · ${String(serpentStats.piecePoints)} / ${String(serpentStats.headPoints)} PTS`,
        notes: [
            "Over the empty wasteland, the iron serpent winds its endless loop.",
            "Only its tail is soft. Each scale it sheds bares the next, and the chain runs faster.",
            "When the head is all that is left, it rises, waits, and dives alone.",
        ],
    },
    {
        subject: "crawler", name: "CINDER KEEP", group: "boss", habitat: "THE ASH FLATS", zone: "wasteland", tile: { x: 4, y: -80 },
        stats: `GUNS 3 X ${String(crawlerStats.gunHp)} HP · REACTOR ${String(crawlerStats.reactorHp)} HP · ${String(crawlerStats.gunPoints)} / ${String(crawlerStats.reactorPoints)} PTS`,
        notes: [
            "Across the ash flats, the cinder keep grinds on, slow and patient, on its four treads.",
            "Three guns stand guard on its deck. Each holds a lock on the shutters at its heart.",
            "Only when the last gun falls do they slide apart, on the violet crystal of its furnace.",
        ],
    },
    {
        subject: "whale", name: "HIVE WHALE", group: "boss", habitat: "HIGH OVER THE MINES", zone: "mining", tile: { x: -56, y: -80 },
        stats: `PODS 2 X ${String(whaleStats.podHp)} HP · HEART ${String(whaleStats.coreHp)} HP · ${String(whaleStats.podPoints)} / ${String(whaleStats.corePoints)} PTS`,
        notes: [
            "High above the mines, the hive whale swims its slow lengths of the sky.",
            "On its back, two blister pods take turns. A crimson seam means one is about to open.",
            "At each turn its ribs spread wide, and for a moment the heart lies bare.",
        ],
    },
    {
        subject: "grazer", name: "GRAZER", group: "harmless", habitat: "THE DEEP WOODS", zone: "woods", tile: { x: -12, y: -132 },
        stats: herd("grazer", "HERDS"),
        notes: [
            "A herd of grazers moves slowly through the trees on long stilt legs.",
            "They walk together, stop together, and lower their heads to feed.",
        ],
    },
    {
        subject: "beetle", name: "BEETLE", group: "harmless", habitat: "THE WOODLAND FLOOR", zone: "woods", tile: { x: 132, y: -132 },
        stats: herd("beetle", "FILES"),
        notes: [
            "Beetles travel in single file, each close behind the last.",
            "They hurry from rest to rest, as if late for somewhere.",
        ],
    },
    {
        subject: "drifter", name: "DRIFTER", group: "harmless", habitat: "OVER THE CANOPY", zone: "woods", tile: { x: 60, y: -132 },
        stats: herd("drifter", "SHOALS"),
        notes: [
            "Above the canopy, the drifters swim through the air.",
            "They trail glowing spores, and they never stop to rest.",
        ],
    },
    {
        subject: "truck", name: "HAUL TRUCK", group: "craft", habitat: "THE MINES", zone: "mining", tile: { x: -56, y: -80 },
        stats: "HAULS ORE · HARMLESS",
        notes: [
            "In the mines, the haul trucks keep their endless rounds.",
            "Each one keeps to its own lane, and none ever waits for another.",
        ],
    },
    {
        subject: "ship", name: "THE SHIP", group: "craft", habitat: "WHEREVER IT PLEASES", zone: "wasteland", tile: { x: 4, y: 4 },
        stats: `SHIELD ${String(fullShield)} · ${String(startLives)} SHIPS · SPEED ${String(topSpeed)} · ${String(startRockets)} ROCKETS`,
        notes: [
            "And this is the ship. Light, quick and alone.",
            "Its twin guns heat the wings as they fire.",
            "Under them, a rack of homing rockets waits for the right moment.",
        ],
    },
    {
        subject: "rocket", name: "HOMING ROCKET", group: "ordnance", habitat: "THE AIR LAYER", zone: "wasteland", tile: { x: -4, y: 6 },
        stats: `${String(rocketStats.damage)} HP A HIT · SPEED ${String(round(rocketStats.speed))} · IN PAIRS`,
        notes: [
            "Rockets leave the wings in pairs, each locked onto its own prey.",
            "They boost straight for a moment, then turn hard onto the target.",
        ],
    },
];

// The fade to black between entries (each way, seconds), and when the narration starts, how fast
// it types (characters a second), how long a finished sentence holds and the pause before the next.
const fadeSeconds = 0.45;
const captionStart = 1.6;
const typeRate = 18;
const captionHold = 3.2;
const captionGap = 0.7;
// The lower-third title shows over this stretch of an entry, fading in and out in a few steps.
const titleFrom = 0.5;
const titleUntil = 5;
const titleFade = 0.6;
const fadeSteps = 4;

let index = 0;
// Seconds the entry has played, and the fade: -1 not fading, else seconds into it, heading for `target`.
let age = 0;
let fading = -1;
let target = 0;

/** Opens the guide on the entry last shown, fading in from black. */
export function openGuide(): GuideEntry
{
    age = 0;
    fading = fadeSeconds;
    target = index;
    return guideEntry();
}

/** The entry showing (or fading out). */
export function guideEntry(): GuideEntry
{
    return guideEntries[index] ?? guideEntries[0] as GuideEntry;
}

/** Which entry is showing, from 0. */
export function guideIndex(): number
{
    return index;
}

/** Seconds the entry has played since it opened or was replayed. */
export function guideAge(): number
{
    return age;
}

/** Starts a fade to the next (1) or previous (-1) entry, unless one is already fading out; a fade in turns back from as dark as it is. */
export function browseGuide(step: 1 | -1): void
{
    if (fading >= 0 && fading < fadeSeconds) {return;}
    target = (index + step + guideEntries.length) % guideEntries.length;
    fading = fading < 0 ? 0 : 2 * fadeSeconds - fading;
}

/** Plays the entry from its start again. */
export function replayGuide(): void
{
    age = 0;
}

/** Runs the guide one step; returns the entry to stage when the fade has gone dark and switched to it. */
export function updateGuide(dt: number): GuideEntry | null
{
    age += dt;
    if (fading < 0) {return null;}
    const dark = fading <= fadeSeconds && fading + dt > fadeSeconds;
    fading += dt;
    if (fading >= 2 * fadeSeconds) {fading = -1;}
    if (!dark || target === index) {return null;}
    index = target;
    age = 0;
    return guideEntry();
}

/** How dark the fade between entries is, 0 to 1, in a few hard steps. */
export function guideCurtain(): number
{
    if (fading < 0) {return 0;}
    const dark = 1 - Math.abs(fading - fadeSeconds) / fadeSeconds;
    return Math.ceil(dark * fadeSteps) / fadeSteps;
}

/** How visible the lower-third title is at an entry's age, 0 to 1, in a few hard steps. */
export function titleShown(at: number): number
{
    const show = Math.min(1, (at - titleFrom) / titleFade, (titleUntil - at) / titleFade);
    return show <= 0 ? 0 : Math.ceil(show * fadeSteps) / fadeSteps;
}

/** The narration at an entry's age: the sentence under way and how many of its characters are typed. Past the last, it holds. */
export function captionAt(entry: GuideEntry, at: number): { text: string; typed: number }
{
    let time = at - captionStart;
    for (const [i, note] of entry.notes.entries())
    {
        if (time < 0) {return { text: "", typed: 0 };}
        const text = note.toUpperCase();
        const typing = note.length / typeRate;
        if (time < typing) {return { text, typed: Math.floor(time * typeRate) };}
        if (i === entry.notes.length - 1 || time < typing + captionHold) {return { text, typed: text.length };}
        time -= typing + captionHold + captionGap;
    }
    return { text: "", typed: 0 };
}
