import { unlock } from "./audio.ts";
import { canLeaveGameOver, currentPhase, pause, quitToTitle, runState, togglePause } from "./game.ts";
import { drawRocketIcon } from "./hud.ts";
import { isExploring, setGameMode } from "./mode.ts";
import { color } from "./palette.ts";
import { drawText, glyphHeight, textWidth } from "./pixelfont.ts";

// CSS pixels, independent of the game's render scale.
const radius = 36;
const deadZone = 5;

function button(parent: HTMLElement, label: string): HTMLButtonElement
{
    const key = document.createElement("button");
    key.className = label.toLowerCase();
    key.setAttribute("aria-label", label);
    const art = document.createElement("canvas");
    const icon = label === "Pause" || label === "Rockets";
    art.width = icon ? 19 : textWidth(label, 2);
    art.height = icon ? 13 : glyphHeight * 2;
    const context = art.getContext("2d");
    if (!context) {throw new Error("Starwake needs a 2D canvas for its touch controls.");}
    if (label === "Rockets")
    {
        drawRocketIcon(context, 1, 1);
        drawRocketIcon(context, 11, 1);
    }
    else if (label === "Pause")
    {
        context.fillStyle = color("hudShield");
        context.fillRect(4, 1, 4, 11);
        context.fillRect(11, 1, 4, 11);
    }
    else {drawText(context, label.toUpperCase(), 0, 0, 2, color("hudNotice"), false);}
    key.append(art);
    parent.append(key);
    return key;
}

/** Installs the trial controls over the game and its margins only on opt-in links. */
export function touchControls(start: () => void)
{
    if (new URLSearchParams(location.search).get("touch") !== "1") {return null;}
    const surface = document.createElement("div");
    surface.className = "touch";
    surface.style.setProperty("--ink", color("hudOutline"));
    surface.style.setProperty("--gold", color("hudNotice"));
    surface.style.setProperty("--cyan", color("hudShield"));
    surface.style.setProperty("--radius", radius + "px");
    document.querySelector("main")?.append(surface);
    const menu = document.createElement("div");
    menu.className = "menu";
    surface.append(menu);
    const play = button(menu, "Play");
    const resume = button(menu, "Resume");
    const retry = button(menu, "Retry");
    const stop = button(surface, "Pause");
    const rockets = button(surface, "Rockets");
    const ring = document.createElement("div");
    ring.className = "stick";
    surface.append(ring);

    let stick: number | null = null;
    let rocket: number | null = null;
    let x = 0;
    let y = 0;
    let dx = 0;
    let dy = 0;
    let firePressed = false;
    let rocketPressed = false;

    function releaseStick(): void
    {
        stick = null;
        dx = dy = 0;
        ring.hidden = true;
    }

    function clear(): void
    {
        releaseStick();
        rocket = null;
        firePressed = rocketPressed = false;
    }

    let shown: string | undefined;
    function show(): void
    {
        const phase = currentPhase();
        const state = phase + (isExploring() ? "-explore" : "") + (canLeaveGameOver() ? "-retry" : "");
        if (state === shown) {return;}
        shown = state;
        if (phase !== "playing") {clear();}
        play.hidden = phase !== "title";
        resume.hidden = phase !== "paused";
        retry.hidden = phase !== "paused" && !canLeaveGameOver();
        stop.hidden = phase !== "playing";
        rockets.hidden = stop.hidden || isExploring();
    }

    // Menu clicks finish on release, so the starting finger never owns the stick.
    play.onclick = () =>
    {
        if (currentPhase() !== "title") {return;}
        unlock();
        setGameMode("play");
        start();
    };
    resume.onclick = () =>
    {
        if (currentPhase() === "paused") {togglePause();}
    };
    retry.onclick = () =>
    {
        if (quitToTitle() || canLeaveGameOver()) {start();}
    };
    // A second finger can pause even when the browser only clicks for the primary one.
    stop.onpointerdown = pause;
    stop.onclick = event =>
    {
        if (event.detail === 0) {pause();}
    };

    function centre(cx: number, cy: number): void
    {
        x = cx;
        y = cy;
        ring.style.transform = "translate(" + (x - radius) + "px," + (y - radius) + "px)";
    }

    surface.onpointerdown = event =>
    {
        if (event.button !== 0 || currentPhase() !== "playing" || runState() !== "playing") {return;}
        if (event.target === rockets && rocket === null)
        {
            rocket = event.pointerId;
            rocketPressed = true;
        }
        else if (event.target === surface && stick === null)
        {
            stick = event.pointerId;
            centre(event.clientX, event.clientY);
            ring.hidden = false;
            firePressed = true;
        }
        else {return;}
        surface.setPointerCapture(event.pointerId);
    };
    surface.onpointermove = event =>
    {
        if (event.pointerId !== stick) {return;}
        const sx = event.clientX - x;
        const sy = event.clientY - y;
        const distance = Math.hypot(sx, sy);
        if (distance <= deadZone)
        {
            dx = dy = 0;
            return;
        }
        const thrust = Math.min(1, (distance - deadZone) / (radius - deadZone));
        dx = thrust * sx / distance;
        dy = thrust * sy / distance;
        // Slide the centre so reversing never requires retracing a long swipe.
        if (distance > radius) {centre(event.clientX - dx * radius, event.clientY - dy * radius);}
    };

    function end(event: PointerEvent): void
    {
        // Keep a completed tap until the next live step, even across hit-stop.
        if (event.pointerId === stick)
        {
            releaseStick();
            if (event.type !== "pointerup") {firePressed = false;}
        }
        if (event.pointerId === rocket)
        {
            rocket = null;
            if (event.type !== "pointerup") {rocketPressed = false;}
        }
    }
    surface.onpointerup = end;
    surface.onpointercancel = end;
    surface.onlostpointercapture = end;

    function sample()
    {
        const fire = !isExploring() && (stick !== null || firePressed);
        const launch = !isExploring() && rocketPressed;
        firePressed = rocketPressed = false;
        return { dx, dy, fire, launch };
    }

    return { show, clear, sample };
}
