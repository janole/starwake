import { aimTrackOn } from "./aim.ts";
import { isMuted, toggleMute, unlock } from "./audio.ts";
import type { Phase } from "./game.ts";
import { canLeaveGameOver, currentPhase, pause, quitToTitle, runState, togglePause } from "./game.ts";
import { browseGuide } from "./guide.ts";
import { drawRocketIcon, fieldBox, hudCanvas, portraitCaptionHeight } from "./hud.ts";
import { introPlaying } from "./intro.ts";
import { portraitViewWidth } from "./iso.ts";
import type { WatchBar } from "./legend.ts";
import { isExploring, setGameMode } from "./mode.ts";
import { nameLength } from "./name.ts";
import { color } from "./palette.ts";
import { drawText, glyphHeight, textWidth } from "./pixelfont.ts";
import type { ScoreboardState } from "./scoreboard.ts";
import { changePicked, confirmName, deletePicked, fillPicked, movePicked, pickedName, publicNotice, scoreboardState, skipName } from "./scoreboard.ts";
import { preferStrafe, strafeOn, toggleStrafe } from "./strafe.ts";
import { hasTitleBoard, titleBoardOpen } from "./title-board.ts";
import { nextSpeed, watchedRun } from "./watch.ts";

// CSS pixels, independent of the game's render scale.
const radius = 36;
const deadZone = 5;
// Kept clear of the screen edges for system gestures, beyond any safe-area inset.
const edgeMargin = 16;
// A viewport this much shorter than before has a phone's keyboard open over it, and one within the
// second of these of its old height has it closed again.
const keyboardOpen = 100;
const keyboardClosed = 60;
// After typing, the layout holds on this long (ms) while the keyboard slides away.
const keyboardLeaves = 600;

// A button named `label`, showing it or `face` (an arrow drawn larger).
function button(parent: HTMLElement, label: string, face = label): HTMLButtonElement
{
    const key = document.createElement("button");
    key.className = label.toLowerCase().replaceAll(" ", "-");
    key.setAttribute("aria-label", label);
    parent.append(key);
    paint(key, face);
    return key;
}

function paint(key: HTMLButtonElement, label: string): void
{
    const art = document.createElement("canvas");
    const icon = label === "Pause" || label === "Rockets";
    const size = label.length === 1 ? 4 : 2;
    art.width = icon ? 19 : textWidth(label, size);
    art.height = icon ? 13 : glyphHeight * size;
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
    // Send is the one filled button: it puts the name on a public board.
    else {drawText(context, label.toUpperCase(), 0, 0, size, color(label === "Send" ? "hudOutline" : "hudNotice"), false);}
    key.replaceChildren(art);
}

// The name being typed on its nine places, the next one lit, as on game over.
function paintName(art: HTMLCanvasElement, name: string): void
{
    const size = 3;
    art.width = textWidth("_".repeat(nameLength), size);
    art.height = glyphHeight * size;
    const context = art.getContext("2d");
    if (!context) {throw new Error("Starwake needs a 2D canvas for its touch controls.");}
    drawText(context, name, 0, 0, size, color("hudText"), false);
    for (let i = name.length; i < nameLength; i++) {drawText(context, "_", i * (textWidth("_", size) + size), 0, size, color(i === name.length ? "hudNotice" : "hudDim"), false);}
}

// The watched run's name and time over its buttons, readable whatever size its picture has.
function paintWatched(art: HTMLCanvasElement, bar: WatchBar): void
{
    const text = bar.who + "  " + bar.time;
    art.width = textWidth(text, 2) + 4;
    art.height = glyphHeight * 2 + 4;
    const context = art.getContext("2d");
    if (context) {drawText(context, text, 2, 2, 2, color("hudText"));}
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
    /** Opens the top 10 to pick a run. */
    board: () => void;
    back: () => void;
    title: () => void;
    /** Whose run is being watched, how far it is and how fast, or null. */
    watchBar: () => WatchBar | null;
    syncPause: () => void;
    /** Lays the game out again, once the phone's keyboard has gone. */
    refit: () => void;
    /** Where the title's Log and GitHub buttons lead. */
    links: { log: string; github: string };
}

const whole = (pixels: number) => String(Math.round(pixels));

function landscapeFailure(width: number, height: number): string
{
    if (width < 480) {return "width " + whole(width) + " < 480";}
    return height < 220 ? "height " + whole(height) + " < 220" : "";
}

function portraitFailure(width: number, height: number, allowed: boolean, rows: number): string
{
    if (!allowed) {return "portrait off";}
    if (width < 350) {return "width " + whole(width) + " < 350";}
    if (height < 540) {return "height " + whole(height) + " < 540";}
    if (height > width * 2.4) {return "taller than 2.4:1";}
    return rows < 250 ? whole(rows) + " rows above controls < 250" : "";
}

function displayMode(): string
{
    const standalone = matchMedia("(display-mode: standalone)").matches || "standalone" in navigator && navigator.standalone === true;
    return standalone ? "standalone" : "browser";
}

// Safari's page zoom narrows the layout viewport against the screen without a visual scale.
function pageZoom(): number
{
    if (!matchMedia("(pointer: coarse)").matches) {return 1;}
    const side = innerWidth < innerHeight ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
    return side / innerWidth;
}

// A touch primary pointer turns the controls on; `?touch=1|0` forces them either way for testing.
function touchWanted(): boolean
{
    const asked = new URLSearchParams(location.search).get("touch");
    if (asked === "1" || asked === "0") {return asked === "1";}
    return matchMedia("(pointer: coarse)").matches;
}

/** Installs the touch controls over the game and its margins when the player is on a touch screen. */
export function touchControls(actions: MenuActions)
{
    if (!touchWanted()) {return null;}
    preferStrafe();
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
    if (controls) {controls.prepend("Touch anywhere on the left to steer, hold Fire and slide onto Rockets. ");}
    const hint = document.createElement("div");
    hint.className = "rotate";
    hint.setAttribute("role", "status");
    const advice = document.createElement("p");
    const unzoom = button(hint, "Reset zoom");
    unzoom.className = "unzoom";
    // What the layout saw, so a screenshot of an unexpected hint explains it.
    const why = document.createElement("small");
    const insets = document.createElement("div");
    insets.className = "insets";
    hint.prepend(advice);
    hint.append(why, insets);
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
    const top10 = button(menu, "Top 10");
    // A watched run: whose it is, then pause, speed and Back.
    const watched = document.createElement("canvas");
    watched.className = "watched";
    menu.append(watched);
    const hold = button(menu, "Pause replay", "Pause");
    const speed = button(menu, "Speed");
    const back = button(menu, "Back");
    const prev = button(menu, "Previous");
    const next = button(menu, "Next");
    const replay = button(menu, "Replay");
    const mute = button(menu, "Mute");
    const strafe = button(menu, "Strafe");
    const log = button(menu, "Log");
    const github = button(menu, "GitHub");
    // Picking a name: the cursor's two moves round the two changes, as on the screen's carets.
    const left = button(menu, "Previous place", "←");
    const up = button(menu, "Next letter", "↑");
    const down = button(menu, "Previous letter", "↓");
    const right = button(menu, "Next place", "→");
    const erase = button(menu, "Delete", "DEL");
    const send = button(menu, "Send");
    const skip = button(menu, "Skip");
    const picker = [left, up, down, right, erase, send, skip];
    for (const key of picker) {key.classList.add("pick");}
    // The name's text field lies unseen over the name on game over, so a tap there opens the phone's
    // keyboard. Focused, its form covers the game with the name and Send at the top of the screen,
    // clear of any keyboard.
    const entry = document.createElement("form");
    entry.className = "entry";
    entry.hidden = true;
    const field = document.createElement("input");
    Object.assign(field, { type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: false, enterKeyHint: "send" });
    field.setAttribute("autocorrect", "off");
    field.setAttribute("aria-label", "Your name, up to 9 letters and digits");
    const typedName = document.createElement("canvas");
    entry.append(field, typedName);
    const submit = button(entry, "Send");
    const notice = document.createElement("canvas");
    notice.className = "notice";
    notice.width = textWidth(publicNotice, 1);
    notice.height = glyphHeight;
    const noticeContext = notice.getContext("2d");
    if (noticeContext) {drawText(noticeContext, publicNotice, 0, 0, 1, color("hudText"), false);}
    entry.append(notice);
    surface.append(entry);
    const stop = button(surface, "Pause");
    const fireButton = button(surface, "Fire");
    const rockets = button(surface, "Rockets");
    const ring = document.createElement("div");
    ring.className = "stick";
    surface.append(ring);

    // A Pause press can reveal Resume under the same finger before the browser sends its click.
    // Game over's menu changes under the finger (picking, sending, the board), so a press right
    // after a change is dropped: a double tap on Send can't land on Title or Retry.
    let menuPress: EventTarget | null = null;
    let menuChanged = 0;
    menu.onpointerdown = event => { menuPress = performance.now() - menuChanged < 400 ? null : event.target; };
    menu.onpointercancel = () => { menuPress = null; };

    // Held, the letter buttons keep stepping; the click at release only steps if they didn't.
    let repeat: ReturnType<typeof setTimeout> | undefined;
    let repeated = false;
    function stopRepeat(): void
    {
        clearTimeout(repeat);
        repeat = undefined;
    }
    function holdRepeats(key: HTMLButtonElement, delta: number): () => void
    {
        const tick = (): void =>
        {
            if (menuPress !== key) {return;}
            repeated = true;
            changePicked(delta);
            repeat = setTimeout(tick, 90);
        };
        key.addEventListener("pointerdown", () =>
        {
            stopRepeat();
            repeated = false;
            // The menu takes the press after this, so the tick checks it.
            repeat = setTimeout(tick, 350);
        });
        for (const type of ["pointerup", "pointercancel", "pointerleave"]) {key.addEventListener(type, stopRepeat);}
        return () =>
        {
            if (!repeated) {changePicked(delta);}
            repeated = false;
        };
    }

    let firing: number | null = null;
    let rollArmed = false;
    let stick: number | null = null;
    let rocket: number | null = null;
    let x = 0;
    let y = 0;
    // The ring's untransformed centre, from which centre() offsets it.
    let ox = 0;
    let oy = 0;
    let dx = 0;
    let dy = 0;
    let firePressed = false;
    let pendingRocket: number | null = null;

    function moveKnob(): void
    {
        ring.style.setProperty("--dx", dx * radius + "px");
        ring.style.setProperty("--dy", dy * radius + "px");
    }

    function releaseStick(): void
    {
        stick = null;
        dx = dy = 0;
        moveKnob();
        ring.style.transform = "";
    }

    function clear(): void
    {
        releaseStick();
        stopRepeat();
        menuPress = null;
        rocket = null;
        firing = pendingRocket = null;
        fireButton.classList.remove("held");
        firePressed = false;
    }

    // The viewport as it was before the keyboard, which the layout keeps while a name is typed.
    let settled = { width: 0, height: 0 };
    let holdUntil = 0;
    let keyboardSeen = false;
    const isNaming = (): boolean => entry.classList.contains("typing");

    // The height to lay out for: the keyboard covers the game, it doesn't squeeze it.
    function heldHeight(width: number, height: number): number
    {
        if (!isNaming() && performance.now() >= holdUntil)
        {
            settled = { width, height };
            return height;
        }
        // Turned round while typing, the page's own height is the best guess.
        const full = Math.max(height, width === settled.width ? settled.height : document.documentElement.clientHeight);
        if (full - height > keyboardOpen) {keyboardSeen = true;}
        // Android can close its keyboard and leave the field focused.
        else if (keyboardSeen && full - height < keyboardClosed) {field.blur();}
        return full;
    }

    let lastPortraitSize = "";
    const fit = (fill: boolean) =>
    {
        const viewport = window.visualViewport;
        const width = viewport?.width || innerWidth;
        const height = heldHeight(width, viewport?.height || innerHeight);
        main.style.left = (viewport?.offsetLeft ?? 0) + "px";
        main.style.top = (viewport?.offsetTop ?? 0) + "px";
        main.style.width = width + "px";
        main.style.height = height + "px";
        return layout(width, height, fill);
    };

    const layout = (width: number, height: number, allowPortrait: boolean) =>
    {
        const styles = getComputedStyle(surface);
        const top = parseFloat(styles.paddingTop);
        const base = parseFloat(styles.paddingBottom);
        const pixels = portraitViewWidth / width;
        const reserve = Math.max(180, base + 140);
        const failed = width > height ? landscapeFailure(width, height) :
            portraitFailure(width, height, allowPortrait, (height - reserve - top) * pixels);
        const scale = window.visualViewport?.scale ?? 1;
        const zoomed = scale > 1.01;
        const portrait = !zoomed && width <= height && !failed;
        hint.hidden = !zoomed && !failed;
        const size = portrait ? [width, height, top, base].join() : "";
        const changed = size !== lastPortraitSize;
        if (hint.hidden) {lastPortraitSize = size;}
        surface.classList.toggle("portrait", portrait);
        // Only a pinch-zoomed page may pinch, so the player can zoom back out on the hint.
        surface.classList.toggle("zoomed", zoomed);
        unzoom.hidden = !zoomed;
        if (!hint.hidden) {advise(width, height, scale, zoomed ? "pinch zoom" : failed);}
        const guiding = currentPhase() === "guide" && hint.hidden;
        let strip = 0;
        let controls = reserve * pixels;
        if (guiding)
        {
            // Measure after showing the guide buttons so the caption clears both rows and the safe area.
            show();
            const space = main.getBoundingClientRect().bottom - menu.getBoundingClientRect().top + 8;
            if (portrait) {controls = space * pixels + portraitCaptionHeight;}
            else {strip = space;}
        }
        main.style.paddingBottom = strip + "px";
        return { width, height: height - strip, portrait, changed, safeTop: top * pixels, controls };
    };

    function advise(width: number, height: number, scale: number, cause: string): void
    {
        const page = cause === "pinch zoom" ? 1 : pageZoom();
        advice.textContent = cause === "pinch zoom" ? "Zoomed in. Pinch out or tap Reset zoom" :
            page > 1.05 ? "Page zoom is " + String(Math.round(page * 100)) + "%. Set it to 100% in Safari’s page menu to play" :
                width <= height ? "Rotate to landscape to play" : "Enlarge the window to play";
        const inset = getComputedStyle(insets);
        const safe = [inset.paddingTop, inset.paddingRight, inset.paddingBottom, inset.paddingLeft].map(side => String(parseFloat(side)));
        why.textContent = [displayMode(), whole(width) + " × " + whole(height) + " at " + scale.toFixed(2) + "×", "safe " + safe.join(" "), cause].join(" · ");
    }

    // Briefly forbidding scaling makes Safari return to 1:1; the original tag then restores pinch zoom for accessibility.
    unzoom.onclick = () =>
    {
        const meta = document.querySelector<HTMLMetaElement>("meta[name=viewport]");
        if (!meta) {return;}
        const original = meta.content;
        meta.content = original + ", maximum-scale=1";
        setTimeout(() => { meta.content = original; }, 300);
    };
    // Safari pinches through gesture events. Let them through only to recover from zoom.
    surface.addEventListener("gesturestart", event =>
    {
        if (!surface.classList.contains("zoomed")) {event.preventDefault();}
    });
    for (const type of ["contextmenu", "selectstart"])
    {
        main.addEventListener(type, event => { event.preventDefault(); });
    }

    function showFlight(visible: boolean): void
    {
        stop.hidden = !visible;
        rockets.hidden = stop.hidden || isExploring();
        fireButton.hidden = rockets.hidden;
        ring.hidden = stop.hidden;
    }

    // Lays the unseen text field over the name as the HUD drew it, a thumb high at least.
    function placeField(): void
    {
        const picking = currentPhase() === "over" && scoreboardState() === "picking";
        const box = fieldBox();
        if (!picking && isNaming()) {field.blur();}
        entry.hidden = !isNaming() && (!picking || !box || !hint.hidden);
        send.disabled = submit.disabled = pickedName() === "";
        if (entry.hidden || isNaming() || !box) {return;}
        const stage = hudCanvas.getBoundingClientRect();
        const origin = surface.getBoundingClientRect();
        const height = Math.max(48, box.height * stage.height);
        field.style.left = stage.left - origin.left + box.x * stage.width - 8 + "px";
        field.style.top = stage.top - origin.top + (box.y + box.height / 2) * stage.height - height / 2 + "px";
        field.style.width = box.width * stage.width + 16 + "px";
        field.style.height = height + "px";
    }

    // Picking puts its own buttons in place of Retry, Title and Mute; while sending, only Title leaves.
    function showPicker(board: ScoreboardState): void
    {
        const picking = board === "picking";
        if (picking) {title.hidden = mute.hidden = true;}
        if (picking || board === "sending") {retry.hidden = true;}
        for (const key of picker) {key.hidden = !picking;}
        menu.classList.toggle("picking", picking);
    }

    // The open top 10 and a watched run have menus of their own.
    function showWatch(bar: WatchBar | null, choosing: boolean): void
    {
        const over = currentPhase() === "over";
        watched.hidden = !bar;
        hold.hidden = speed.hidden = !bar || over;
        menu.classList.toggle("watching", bar !== null);
        if (!bar && !choosing) {return;}
        for (const key of [play, explore, guide, top10, log, github, resume, retry, title, mute, strafe]) {key.hidden = true;}
        back.hidden = false;
        if (!bar) {return;}
        hold.setAttribute("aria-label", bar.paused ? "Resume replay" : "Pause replay");
        paint(hold, bar.paused ? "▶" : "Pause");
        paint(speed, "Speed " + bar.speed);
        speed.setAttribute("aria-label", "Speed " + bar.speed);
    }

    function midFlight(phase: Phase): boolean
    {
        return phase === "playing" || (phase === "over" && !canLeaveGameOver());
    }

    let shown = "";
    let shownTime = "";
    function show(): void
    {
        placeField();
        const phase = currentPhase();
        const bar = actions.watchBar();
        const choosing = phase === "title" && titleBoardOpen();
        if (bar && bar.time !== shownTime) {paintWatched(watched, bar);}
        shownTime = bar?.time ?? "";
        const state = [introPlaying(), bar?.speed, choosing, hasTitleBoard(), phase, hint.hidden, canLeaveGameOver(), scoreboardState(), isExploring(), isMuted(), strafeOn(), aimTrackOn()].join();
        if (shown === state) {return;}
        shown = state;
        if (phase !== "playing") {clear();}
        if (phase === "over") {menuChanged = performance.now();}
        showMenu(phase, bar, choosing);
        showFlight(hint.hidden && phase === "playing" && !bar);
        if (menu.hidden) {return;}
        toggle(mute, "Mute", isMuted());
        toggle(strafe, "Strafe", strafeOn());
        play.classList.toggle("selected", !isExploring());
        explore.classList.toggle("selected", isExploring());
    }

    function showMenu(phase: Phase, bar: WatchBar | null, choosing: boolean): void
    {
        menu.hidden = !hint.hidden || introPlaying() || !bar && midFlight(phase);
        play.hidden = explore.hidden = guide.hidden = log.hidden = github.hidden = phase !== "title";
        top10.hidden = phase !== "title" || !hasTitleBoard();
        resume.hidden = phase !== "paused";
        retry.hidden = title.hidden = phase !== "paused" && !canLeaveGameOver();
        mute.hidden = false;
        showPicker(phase === "over" ? scoreboardState() : "off");
        back.hidden = prev.hidden = next.hidden = replay.hidden = phase !== "guide";
        // By the trial's rules nothing strafes: explore, which keeps the usual ones, has no Fire button here.
        strafe.hidden = aimTrackOn() || phase !== "title" && (phase !== "paused" || isExploring());
        showWatch(bar, choosing);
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
    activate(log, () => { window.open(actions.links.log, "_blank", "noopener"); });
    activate(github, () => { window.open(actions.links.github, "_blank", "noopener"); });
    activate(top10, actions.board);
    activate(hold, togglePause);
    activate(speed, nextSpeed);
    activate(back, actions.back);
    activate(prev, () => { browseGuide(-1); });
    activate(next, () => { browseGuide(1); });
    activate(replay, actions.replay);
    activate(mute, toggleMute);
    activate(strafe, toggleStrafe);
    activate(title, actions.title);
    activate(left, () => { movePicked(-1); });
    activate(up, holdRepeats(up, 1));
    activate(down, holdRepeats(down, -1));
    activate(right, () => { movePicked(1); });
    activate(erase, deletePicked);
    activate(send, confirmName);
    activate(skip, skipName);
    activate(resume, togglePause);
    activate(retry, () =>
    {
        if (quitToTitle() || canLeaveGameOver()) {actions.start();}
    });
    field.onfocus = () =>
    {
        keyboardSeen = false;
        field.value = pickedName();
        field.setSelectionRange(field.value.length, field.value.length);
        paintName(typedName, field.value);
        field.removeAttribute("style");
        entry.classList.add("typing");
    };
    field.onblur = () =>
    {
        if (!isNaming()) {return;}
        entry.classList.remove("typing");
        holdUntil = performance.now() + keyboardLeaves;
        setTimeout(actions.refit, keyboardLeaves + 20);
        show();
    };
    field.oninput = () =>
    {
        fillPicked(field.value);
        const name = pickedName();
        // Small letters may stay in the unseen field: rewriting it upsets a keyboard's suggestions.
        if (field.value.toUpperCase() !== name) {field.value = name;}
        paintName(typedName, name);
        placeField();
    };
    field.onkeydown = event =>
    {
        if (event.key === "Escape") {field.blur();}
        // The name is typed at its end.
        else if (event.key.startsWith("Arrow") || event.key === "Home") {event.preventDefault();}
    };
    // A press beside the field keeps the keyboard until its click: on Send it sends, elsewhere it closes.
    // The tap that opens it moves the field away before its click, so only a press begun outside closes it.
    let pressedOutside = false;
    entry.onmousedown = event =>
    {
        pressedOutside = event.target === entry;
        if (event.target !== field) {event.preventDefault();}
    };
    entry.onclick = event =>
    {
        if (pressedOutside && event.target === entry) {field.blur();}
    };
    entry.onsubmit = event =>
    {
        event.preventDefault();
        if (!pickedName()) {return;}
        confirmName();
        field.blur();
        unlock();
        show();
    };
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
    fireButton.onclick = event =>
    {
        if (event.detail === 0 && currentPhase() === "playing" && runState() === "playing") {firePressed = true;}
    };
    rockets.onclick = event =>
    {
        if (event.detail === 0 && currentPhase() === "playing" && runState() === "playing") {pendingRocket = event.pointerId;}
    };

    function centre(cx: number, cy: number): void
    {
        x = cx;
        y = cy;
        ring.style.transform = "translate(" + (x - ox) + "px," + (y - oy) + "px)";
    }

    // The resting ring, or the left half of the surface clear of the edges that system gestures use.
    function startsStick(event: PointerEvent): boolean
    {
        if (event.target === ring) {return true;}
        if (event.target !== surface) {return false;}
        const box = surface.getBoundingClientRect();
        const inset = getComputedStyle(insets);
        const margin = (side: string) => Math.max(edgeMargin, parseFloat(side) || 0);
        return event.clientX >= box.left + margin(inset.paddingLeft) && event.clientX < box.left + box.width / 2 &&
            event.clientY >= box.top + margin(inset.paddingTop) && event.clientY <= box.bottom - margin(inset.paddingBottom);
    }

    // A touch on the resting ring steers from its centre; anywhere else in the zone becomes the centre.
    function grabStick(event: PointerEvent): void
    {
        stick = event.pointerId;
        const box = ring.getBoundingClientRect();
        ox = box.left + box.width / 2;
        oy = box.top + box.height / 2;
        if (event.target === ring) {centre(ox, oy);}
        else {centre(event.clientX, event.clientY);}
        steer(event);
    }

    function steer(event: PointerEvent): void
    {
        const sx = event.clientX - x;
        const sy = event.clientY - y;
        const distance = Math.hypot(sx, sy);
        const thrust = distance <= deadZone ? 0 : Math.min(1, (distance - deadZone) / (radius - deadZone));
        dx = thrust ? thrust * sx / distance : 0;
        dy = thrust ? thrust * sy / distance : 0;
        // Slide the centre so reversing never requires retracing a long swipe.
        if (distance > radius) {centre(event.clientX - dx * radius, event.clientY - dy * radius);}
        moveKnob();
    }

    surface.onpointerdown = event =>
    {
        if (event.button !== 0 || watchedRun() || currentPhase() !== "playing" || runState() !== "playing") {return;}
        if (event.target === rockets && rocket === null)
        {
            rocket = pendingRocket = event.pointerId;
        }
        else if (stick === null && startsStick(event))
        {
            grabStick(event);
        }
        else if (firing === null && event.target === fireButton)
        {
            firing = event.pointerId;
            firePressed = true;
            rollArmed = true;
            fireButton.classList.add("held");
        }
        else {return;}
        event.preventDefault();
        surface.setPointerCapture(event.pointerId);
    };
    surface.onpointermove = event =>
    {
        if (event.pointerId === stick) {steer(event);}
        else if (event.pointerId === firing)
        {
            // Capture keeps Fire held across the gap. Only crossing back onto Fire rearms the roll.
            const target = document.elementFromPoint(event.clientX, event.clientY);
            if (target === fireButton) {rollArmed = true;}
            if (target === rockets && rollArmed)
            {
                pendingRocket = event.pointerId;
                rollArmed = false;
            }
        }
    };

    function end(event: PointerEvent): void
    {
        // Keep a completed tap until the next live step, even across hit-stop.
        if (event.pointerId !== stick && event.pointerId !== firing && event.pointerId !== rocket) {return;}
        if (event.pointerId === stick) {releaseStick();}
        if (event.pointerId === firing)
        {
            firing = null;
            fireButton.classList.remove("held");
            if (event.type !== "pointerup") {firePressed = false;}
        }
        if (event.pointerId === rocket) {rocket = null;}
        if (event.pointerId === pendingRocket && event.type !== "pointerup") {pendingRocket = null;}
    }
    surface.onpointerup = end;
    surface.onpointercancel = end;
    surface.onlostpointercapture = end;

    function sample()
    {
        const fire = !isExploring() && (firing !== null || firePressed);
        const launch = !isExploring() && pendingRocket !== null;
        firePressed = false;
        pendingRocket = null;
        return { dx, dy, fire, launch };
    }

    function hints()
    {
        return {
            flight: "TOUCH LEFT TO STEER",
            rockets: "HOLD FIRE AND SLIDE TO ROCKETS",
            resume: isExploring() ? "TOUCH LEFT TO STEER" : aimTrackOn() ? "HOLD FIRE TO AIM" : "RELEASE FIRE TO TURN",
        };
    }

    return { show, clear, sample, fit, hints, blocked: () => !hint.hidden };
}
