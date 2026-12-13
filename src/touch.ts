import { isMuted, toggleMute, unlock } from "./audio.ts";
import { canLeaveGameOver, currentPhase, pause, quitToTitle, runState, togglePause } from "./game.ts";
import { browseGuide } from "./guide.ts";
import { drawRocketIcon } from "./hud.ts";
import { isExploring, setGameMode } from "./mode.ts";
import { color } from "./palette.ts";
import { drawText, glyphHeight, textWidth } from "./pixelfont.ts";
import { strafeOn, toggleStrafe } from "./strafe.ts";

// CSS pixels, independent of the game's render scale.
const radius = 36;
const deadZone = 5;

function button(parent: HTMLElement, label: string): HTMLButtonElement
{
    const key = document.createElement("button");
    key.className = label.toLowerCase();
    key.setAttribute("aria-label", label);
    parent.append(key);
    paint(key, label);
    return key;
}

function paint(key: HTMLButtonElement, label: string): void
{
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
    key.replaceChildren(art);
}

function toggle(key: HTMLButtonElement, label: string, on: boolean): void
{
    if (key.ariaPressed === String(on)) {return;}
    key.ariaPressed = String(on);
    paint(key, label + (on ? " ON" : " OFF"));
}

interface MenuActions {
    start: () => void;
    guide: () => void;
    replay: () => void;
    back: () => void;
    title: () => void;
    syncPause: () => void;
}

/** Installs the trial controls over the game and its margins only on opt-in links. */
export function touchControls(actions: MenuActions)
{
    if (new URLSearchParams(location.search).get("touch") !== "1") {return null;}
    const surface = document.createElement("div");
    surface.className = "touch";
    surface.style.setProperty("--ink", color("hudOutline"));
    surface.style.setProperty("--gold", color("hudNotice"));
    surface.style.setProperty("--cyan", color("hudShield"));
    surface.style.setProperty("--radius", radius + "px");
    const main = document.querySelector("main");
    if (!main) {throw new Error("Missing game surface.");}
    main.classList.add("trial");
    main.append(surface);
    const controls = document.querySelector("#controls");
    if (controls) {controls.prepend("Drag to fly, hold to fire in Play and tap Rockets with another finger. ");}
    const hint = document.createElement("div");
    hint.className = "rotate";
    hint.setAttribute("role", "status");
    surface.append(hint);
    const menu = document.createElement("div");
    menu.className = "menu";
    surface.append(menu);
    const play = button(menu, "Play");
    const resume = button(menu, "Resume");
    const retry = button(menu, "Retry");
    const title = button(menu, "Title");
    const explore = button(menu, "Explore");
    const guide = button(menu, "Guide");
    const back = button(menu, "Back");
    const prev = button(menu, "Previous");
    const next = button(menu, "Next");
    const replay = button(menu, "Replay");
    const mute = button(menu, "Mute");
    const strafe = button(menu, "Strafe");
    const stop = button(surface, "Pause");
    const rockets = button(surface, "Rockets");
    const ring = document.createElement("div");
    ring.className = "stick";
    surface.append(ring);

    // A Pause press can reveal Resume under the same finger before the browser sends its click.
    let menuPress: EventTarget | null = null;
    menu.onpointerdown = event => { menuPress = event.target; };
    menu.onpointercancel = () => { menuPress = null; };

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
        menuPress = null;
        rocket = null;
        firePressed = rocketPressed = false;
    }

    const fit = () =>
    {
        const viewport = window.visualViewport;
        const width = viewport?.width || innerWidth;
        const height = viewport?.height || innerHeight;
        main.style.left = (viewport?.offsetLeft ?? 0) + "px";
        main.style.top = (viewport?.offsetTop ?? 0) + "px";
        main.style.width = width + "px";
        main.style.height = height + "px";
        hint.hidden = width > height && width >= 480 && height >= 220;
        if (!hint.hidden)
        {
            hint.textContent = width <= height ? "Rotate to landscape to play" : "Enlarge the window to play";
        }
        // Keep the entire narration above the guide buttons, including on short phones.
        const strip = currentPhase() === "guide" && hint.hidden ? 56 + parseFloat(getComputedStyle(menu).bottom) : 0;
        main.style.paddingBottom = strip + "px";
        return { width, height: height - strip };
    };

    let shown = "";
    function show(): void
    {
        const phase = currentPhase();
        const state = [phase, hint.hidden, canLeaveGameOver(), isExploring(), isMuted(), strafeOn()].join();
        if (shown === state) {return;}
        shown = state;
        if (phase !== "playing") {clear();}
        menu.hidden = !hint.hidden || phase === "playing" || (phase === "over" && !canLeaveGameOver());
        play.hidden = explore.hidden = guide.hidden = phase !== "title";
        resume.hidden = phase !== "paused";
        retry.hidden = title.hidden = phase !== "paused" && !canLeaveGameOver();
        back.hidden = prev.hidden = next.hidden = replay.hidden = phase !== "guide";
        strafe.hidden = phase !== "title" && (phase !== "paused" || isExploring());
        stop.hidden = !hint.hidden || phase !== "playing";
        rockets.hidden = stop.hidden || isExploring();
        if (!menu.hidden)
        {
            toggle(mute, "Mute", isMuted());
            toggle(strafe, "Strafe", strafeOn());
            play.classList.toggle("selected", !isExploring());
            explore.classList.toggle("selected", isExploring());
        }
    }

    // Menu clicks finish on release, so the starting finger never owns the stick.
    function activate(key: HTMLButtonElement, action: () => void): void
    {
        key.onclick = event =>
        {
            if (menu.hidden || key.hidden || document.hidden) {return;}
            if (event.detail)
            {
                if (menuPress !== key) {return;}
                key.blur();
            }
            menuPress = null;
            action();
            actions.syncPause();
            unlock();
            show();
        };
    }
    activate(play, () => { setGameMode("play"); actions.start(); });
    activate(explore, () => { setGameMode("explore"); actions.start(); });
    activate(guide, actions.guide);
    activate(back, actions.back);
    activate(prev, () => { browseGuide(-1); });
    activate(next, () => { browseGuide(1); });
    activate(replay, actions.replay);
    activate(mute, toggleMute);
    activate(strafe, toggleStrafe);
    activate(title, actions.title);
    activate(resume, togglePause);
    activate(retry, () =>
    {
        if (quitToTitle() || canLeaveGameOver()) {actions.start();}
    });
    // A second finger can pause even when the browser only clicks for the primary one.
    function pauseRun(): void
    {
        pause();
        actions.syncPause();
        show();
    }
    stop.onpointerdown = pauseRun;
    stop.onclick = event =>
    {
        if (event.detail === 0) {pauseRun();}
    };
    rockets.onclick = event =>
    {
        if (event.detail === 0 && currentPhase() === "playing" && runState() === "playing") {rocketPressed = true;}
    };

    function centre(cx: number, cy: number): void
    {
        x = cx;
        y = cy;
        const viewport = window.visualViewport;
        ring.style.transform = "translate(" + (x - radius - (viewport?.offsetLeft ?? 0)) + "px," + (y - radius - (viewport?.offsetTop ?? 0)) + "px)";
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
        event.preventDefault();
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

    return { show, clear, sample, fit, blocked: () => !hint.hidden };
}
