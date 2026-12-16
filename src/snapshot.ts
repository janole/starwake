import { restoreBugs, saveBugs } from "./bugs.ts";
import type { SceneClock } from "./clock.ts";
import { clock, setClock } from "./clock.ts";
import { restoreCrates, saveCrates } from "./crates.ts";
import { effects } from "./effects.ts";
import type { SavedEnemies } from "./enemies.ts";
import { restoreEnemies, saveEnemies } from "./enemies.ts";
import { setEnemyToughness } from "./enemy-parts.ts";
import { restoreEnemyShots, saveEnemyShots } from "./enemy-shots.ts";
import type { SavedExplosions } from "./explosions.ts";
import { restoreExplosions, saveExplosions } from "./explosions.ts";
import type { Velocity, View } from "./flight.ts";
import type { SavedRun } from "./game.ts";
import { restoreRun, saveRun } from "./game.ts";
import { hudCanvas, restorePopups, savePopups } from "./hud.ts";
import type { WorldPoint } from "./iso.ts";
import { camera, frameHeight, frameWidth, margin, setCamera, stopShake } from "./iso.ts";
import type { RenderScale } from "./renderer.ts";
import { canvas, fitState, frameRest, renderScaleState, setFit, setRenderScale } from "./renderer.ts";
import type { SavedRockets } from "./rockets.ts";
import { restoreRockets, saveRockets } from "./rockets.ts";
import type { Ship } from "./ship.ts";
import type { SavedShots } from "./shots.ts";
import { restoreShots, saveShots } from "./shots.ts";
import type { SavedStage } from "./stage.ts";
import { restoreStage, saveStage, stageToughness } from "./stage.ts";
import { restoreTurrets, saveTurrets } from "./turrets.ts";

// Snapshots for the docs: a moment of play saved as a 2× screenshot (the frame and HUD at exactly
// 1280 × 720, scaled up by whole pixels) and as a scene, plain JSON that puts every play module
// back as it was, so the capture script can render the same moment again after the look changes.
// The seeded streams aren't saved: a restored scene looks the same but plays on differently.

/** Output pixels per frame pixel. */
const scale = 2;

/** The parts of a scene that live in the frame loop rather than in a module. */
export interface Flight {
    ship: Ship;
    velocity: Velocity;
    view: View;
    /** Steps of white hit flash left on the ship. */
    flashing: number;
}

/** A moment of play as plain data: everything that shows in the frame. */
export interface Scene extends Flight {
    version: 1;
    /** The render scale the screenshot used: the frame's own, or twice it. */
    res: Extract<RenderScale, "1" | "2">;
    clock: SceneClock;
    camera: WorldPoint;
    explore: boolean;
    /** The switches it was drawn with; one added since is missing. */
    effects: Partial<typeof effects>;
    run: SavedRun;
    enemies: SavedEnemies;
    enemyShots: ReturnType<typeof saveEnemyShots>;
    /** The destroyed rooftop turrets; a scene from before turrets has none. */
    turrets?: ReturnType<typeof saveTurrets>;
    /** The dead venom bugs; a scene from before bugs has none. */
    bugs?: ReturnType<typeof saveBugs>;
    shots: SavedShots;
    /** Rockets in flight and the rack; a scene from before rockets has a fresh rack. */
    rockets?: SavedRockets;
    /** Rocket crates waiting in the air; a scene from before crates has none. */
    crates?: ReturnType<typeof saveCrates>;
    explosions: SavedExplosions;
    /** The stage and its waves; a scene from before stages has none. */
    stage?: SavedStage;
    popups: ReturnType<typeof savePopups>;
}

// The screenshots use the player's render scale, but never more than 2×.
function snapshotScale(): Scene["res"]
{
    return renderScaleState().mode === "1" ? "1" : "2";
}

/** Saves the moment the game is at, with the frame loop's own parts and the switches it was drawn with. */
export function saveScene(flight: Flight, explore: boolean, switches: typeof effects): Scene
{
    return structuredClone({
        version: 1,
        res: snapshotScale(),
        clock: { ...clock },
        camera: { ...camera },
        explore,
        effects: switches,
        ...flight,
        run: saveRun(),
        enemies: saveEnemies(),
        enemyShots: saveEnemyShots(),
        turrets: saveTurrets(),
        bugs: saveBugs(),
        shots: saveShots(),
        rockets: saveRockets(),
        crates: saveCrates(),
        explosions: saveExplosions(),
        stage: saveStage(),
        popups: savePopups(),
    } as const);
}

/**
 * Puts every play module back as a saved scene had it, and the ship, velocity and view into
 * `flight`; the caller restores the hit flash, the switches and the mode, which the frame loop owns.
 */
export function restoreScene(scene: Scene, flight: Flight): void
{
    setClock(scene.clock);
    setCamera(scene.camera);
    Object.assign(flight.ship, scene.ship);
    Object.assign(flight.velocity, scene.velocity);
    Object.assign(flight.view, scene.view);
    setRenderScale(scene.res);
    restoreRun(scene.run);
    restoreEnemies(scene.enemies);
    restoreEnemyShots(scene.enemyShots);
    restoreTurrets(scene.turrets);
    restoreBugs(scene.bugs);
    restoreShots(scene.shots);
    restoreRockets(scene.rockets);
    restoreCrates(scene.crates);
    restoreExplosions(scene.explosions);
    restoreStage(scene.stage);
    setEnemyToughness(stageToughness(scene.stage?.level ?? 1));
    restorePopups(scene.popups);
}

/**
 * Draws a frame with `draw` and returns it as a 1280 × 720 PNG data URL: the scene shifted by the
 * camera snap's leftover, as the page shows it, with the HUD on top, both scaled by whole pixels.
 * A shake is stopped first, since its jitter is random.
 */
export function screenshot(draw: () => void): string
{
    const { mode } = renderScaleState();
    const fit = fitState().mode;
    const glass = effects.glass;
    const res = snapshotScale();
    setRenderScale(res);
    // The plain frame: the glass is the screen's, not the picture's.
    effects.glass = false;
    // Whole pixels fit the 360-texel frame too, so every snapshot is 640 × 360 whatever the window.
    setFit("whole");
    stopShake();
    draw();
    const film = document.createElement("canvas");
    film.width = frameWidth * scale;
    film.height = frameHeight * scale;
    const ink = film.getContext("2d");
    if (!ink) {throw new Error("Starwake needs a 2D canvas for snapshots.");}
    ink.imageSmoothingEnabled = false;
    // The WebGL canvas keeps no drawing buffer, so it is copied in the same task it was drawn in.
    const rest = frameRest();
    ink.drawImage(canvas, Math.round(-(margin + rest.x) * scale), Math.round(-(margin - rest.y) * scale), (frameWidth + 2 * margin) * scale, (frameHeight + 2 * margin) * scale);
    ink.drawImage(hudCanvas, 0, 0, film.width, film.height);
    setRenderScale(mode);
    effects.glass = glass;
    setFit(fit);
    return film.toDataURL("image/png");
}

/** Hands a file to the browser as a download. */
export function download(url: string, name: string): void
{
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
}
