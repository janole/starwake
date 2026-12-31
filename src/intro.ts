import { unlock } from "./audio.ts";
import type { CaptionPace } from "./caption.ts";
import { captionAt, captionTyped } from "./caption.ts";
import type { HudLine, HudPart } from "./hud.ts";
import { isPortrait } from "./iso.ts";
import type { Role } from "./palette.ts";
import { wrapText } from "./pixelfont.ts";
import { startRockets } from "./rockets.ts";

// What plays between the page opening and its title: the tube warms up, a bright line opening out
// into the dimmed picture, a short fake self-test runs down the screen, all in the green of an old
// monochrome tube, and the picture settles into its colours. Then three lines of story type
// themselves over the planet passing below, and the shadow of something huge slides across it.
// It plays once per visit (a reload in the same tab goes straight to the title), never with motion
// reduced, and the first key or tap ends it and does nothing else. `?intro=0` in the page's address
// leaves it out and `?intro=1` plays it regardless. It runs on the frame loop's time, not the
// simulation's, and nothing the simulation reads comes from here.

/** How far the tube's picture has opened, as shares of its width and height, how bright the beam drawing it is, and how far it is a green monochrome (0 to 1). */
export interface Tube {
    width: number;
    height: number;
    beam: number;
    green: number;
}

const storageKey = "starwake.intro";

// When each part starts, in seconds: the beam draws a line across the dark tube, the line opens
// into the picture, the test's lines come one by one, and the picture brightens for the story.
const lineAt = 0.1;
const openAt = 0.28;
const testAt = 0.55;
const lineEvery = 0.2;
// A line's result follows its name by this much.
const resultAfter = 0.1;
const settleAt = 1.8;
const settledAt = 2.15;
// The line is this share of the picture's height, and the picture behind the test this dark.
const lineHeight = 0.004;
const testVeil = 0.8;

// The story's lines stay as the next is typed. The shadow enters once the last is, the lines go as
// it arrives, and the title comes when it has left. The picture behind the lines is this dark.
const story = ["THE MACHINES OUTLIVED THEIR MAKERS.", "THE WOODS GREW BACK WRONG.", "YOU ARE THE LAST ONE STILL FLYING."] as const;
const storyPace: CaptionPace = { start: 2.4, hold: 0.55, gap: 0 };
const shadowAt = captionTyped(story, storyPace) + 0.3;
const storyUntil = shadowAt + 0.9;
const veilLift = 0.5;
const shadowSeconds = 3.2;
const endAt = shadowAt + shadowSeconds;
const storyVeil = 0.35;
// Frame pixels between the lines, and between the rows of a line that wraps to this width in portrait.
const storyGap = 20;
const storyRowGap = 8;
const portraitStoryWidth = 280;

const testColumns = 20;
const tests: readonly { name: string; result: string; role: Role }[] = [
    { name: "SHIELD", result: "OK", role: "phosphorHot" },
    { name: "ROCKETS", result: String(startRockets), role: "phosphorHot" },
    { name: "GUNS", result: "OK", role: "phosphorHot" },
    { name: "AIR QUALITY", result: "FAIL", role: "phosphorHot" },
];

const openTube: Tube = { width: 1, height: 1, beam: 0, green: 0 };

let playing = wanted();
let time = 0;
// The press that ended the intro still has its click to come.
let clickLeft = false;

function wanted(): boolean
{
    const asked = new URLSearchParams(location.search).get("intro");
    if (asked === "0" || asked === "1") {return asked === "1";}
    return !matchMedia("(prefers-reduced-motion: reduce)").matches && firstOpening();
}

// Whether the page opens for the first time in this tab; without storage every time counts as the first.
function firstOpening(): boolean
{
    try
    {
        if (sessionStorage.getItem(storageKey)) {return false;}
        sessionStorage.setItem(storageKey, "1");
    }
    catch
    {
        // Plays on each load.
    }
    return true;
}

/** Whether the intro is playing, in place of the title. */
export function introPlaying(): boolean
{
    return playing;
}

/** Ends the intro; the title is there at once. */
export function endIntro(): void
{
    playing = false;
}

/** Advances the intro by `dt` seconds. */
export function advanceIntro(dt: number): void
{
    if (!playing) {return;}
    time += dt;
    if (time >= endAt) {endIntro();}
}

// How far `time` is from one moment to another, 0 to 1, starting and ending gently.
function ease(from: number, to: number): number
{
    const t = Math.max(0, Math.min(1, (time - from) / (to - from)));
    return t * t * (3 - 2 * t);
}

/** The tube for the glass to draw: all open once the self-test runs, and in colour as the picture settles. */
export function introTube(): Tube
{
    if (!playing) {return openTube;}
    const green = 1 - ease(settleAt, settledAt);
    if (time >= testAt) {return { ...openTube, green };}
    const height = lineHeight + (1 - lineHeight) * ease(openAt, testAt);
    // The beam's light spreads over what it draws, so opening up never flashes the whole screen.
    const beam = time < lineAt ? 0 : Math.min(1, 0.03 / height) * (1 - ease(openAt, testAt));
    return { width: ease(lineAt, openAt), height, beam, green };
}

/** How dark the picture is, 0 to 1: it brightens to a dim view behind the self-test, to a clearer one behind the story, then to the title's. */
export function introCurtain(): number
{
    return 1 - (1 - testVeil) * ease(openAt, testAt) - (testVeil - storyVeil) * ease(settleAt, settledAt) - storyVeil * ease(storyUntil, storyUntil + veilLift);
}

/** How much of its way across the view the shadow has gone, 0 to 1, or null while there is none. */
export function introShadow(): number | null
{
    return playing && time >= shadowAt ? (time - shadowAt) / shadowSeconds : null;
}

/** The self-test's or the story's lines as far as they have run; those to come hold their place as blanks. */
export function introLines(): HudLine[]
{
    if (time >= settledAt) {return time < storyUntil ? storyLines() : [];}
    if (time < testAt || time >= settleAt) {return [];}
    const heading: HudLine = { text: "SELF-TEST".padEnd(testColumns), size: 2, role: "phosphorHot" };
    return [heading, ...tests.map((test, i) => testLine(test, time - testAt - (i + 1) * lineEvery))];
}

function storyLines(): HudLine[]
{
    const caption = captionAt(story, storyPace, time);
    if (!caption) {return [];}
    return story.flatMap((sentence, i) =>
    {
        let left = i < caption.index ? sentence.length : i === caption.index ? caption.typed : 0;
        const rows = isPortrait() ? wrapText(sentence, portraitStoryWidth, 2) : [sentence];
        return rows.map((row, k): HudLine =>
        {
            const text = row.slice(0, left).padEnd(row.length);
            left = Math.max(0, left - row.length - 1);
            return { text, size: 2, role: "hudText", gap: k === 0 ? storyGap : storyRowGap };
        });
    });
}

function testLine({ name, result, role }: typeof tests[number], age: number): HudLine
{
    const dots = " " + ".".repeat(testColumns - name.length - result.length - 2) + " ";
    const blank = (text: string, shown: boolean): string => shown ? text : " ".repeat(text.length);
    const parts: HudPart[] = [
        { text: blank(name, age >= 0), role: "phosphor" },
        { text: blank(dots, age >= 0), role: "phosphorDim" },
        { text: blank(result, age >= resultAfter), role },
    ];
    return { text: parts.map(part => part.text).join(""), size: 2, role: "phosphor", parts };
}

// Capture comes first, so nothing else sees the key or tap; the sound it would have unlocked is unlocked here.
function skip(event: Event): void
{
    endIntro();
    event.stopImmediatePropagation();
    unlock();
}

window.addEventListener("keydown", event =>
{
    if (playing) {skip(event);}
}, { capture: true });
window.addEventListener("pointerdown", event =>
{
    // The only button under the intro is the touch layout's Reset zoom, which keeps its tap.
    clickLeft = playing && !(event.target instanceof HTMLButtonElement);
    if (clickLeft) {skip(event);}
}, { capture: true });
window.addEventListener("click", event =>
{
    // A click from the keyboard has no press before it.
    if (!clickLeft || event.detail === 0) {return;}
    clickLeft = false;
    event.preventDefault();
    skip(event);
}, { capture: true });
