/** The game's actions; keys map onto these so movement code never reads raw key names. */
export type Action = "up" | "down" | "left" | "right" | "fire" | "rocket" | "confirm" | "pause" | "back" | "mute" | "mode" | "guide" | "strafe" | "effect1" | "effect2" | "effect3" | "effect4" | "effect5" | "effect6" | "effect7" | "effect8" | "effect9" | "effect10" | "effect11" | "effect12" | "effect13" | "renderScale" | "snapshot";

const bindings: Record<string, Action> = {
    ArrowUp: "up",
    KeyW: "up",
    ArrowDown: "down",
    KeyS: "down",
    ArrowLeft: "left",
    KeyA: "left",
    ArrowRight: "right",
    KeyD: "right",
    Space: "fire",
    // Z fires rockets; a QWERTZ keyboard has its Z where QWERTY has Y, so both positions do.
    KeyZ: "rocket",
    KeyY: "rocket",
    Enter: "confirm",
    NumpadEnter: "confirm",
    KeyP: "pause",
    Escape: "back",
    KeyM: "mute",
    KeyX: "mode",
    KeyB: "guide",
    KeyC: "strafe",
    Digit1: "effect1",
    Digit2: "effect2",
    Digit3: "effect3",
    Digit4: "effect4",
    Digit5: "effect5",
    Digit6: "effect6",
    Digit7: "effect7",
    Digit8: "effect8",
    Digit9: "renderScale",
    Digit0: "effect9",
    Minus: "effect10",
    Equal: "effect11",
    KeyK: "snapshot",
};
// With Shift held these keys mean something else: L and G alone open the log and GitHub.
const shiftBindings: Record<string, Action> = {
    KeyL: "effect12",
    KeyG: "effect13",
};

const held = new Set<Action>();
// Presses not yet taken; key repeat doesn't add to them, so holding a key presses it once.
const pressed = new Set<Action>();

/** Whether an action's key is held right now. */
export function isHeld(action: Action): boolean
{
    return held.has(action);
}

/** Whether an action's key went down since the last time this asked; asking takes the press. */
export function takePress(action: Action): boolean
{
    return pressed.delete(action);
}

/** Forgets every held key and untaken press, e.g. when the tab loses focus. */
export function clearInput(): void
{
    held.clear();
    pressed.clear();
}

function onKey(event: KeyboardEvent, down: boolean): void
{
    // A key let go after Shift releases whichever action it pressed.
    const shifted = shiftBindings[event.code];
    if (!down && shifted) {held.delete(shifted);}
    const action = (event.shiftKey ? shifted : undefined) ?? bindings[event.code];
    if (!action) {return;}
    // A tab-focused button or link owns its native activation. Tapped buttons give focus back to flight.
    if ((event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement) && (action === "confirm" || action === "fire"))
    {
        if (event.repeat) {event.preventDefault();}
        if (!down) {held.delete(action);}
        return;
    }
    event.preventDefault();
    if (down)
    {
        if (event.repeat) {return;}
        pressed.add(action);
        held.add(action);
    }
    else {held.delete(action);}
}

window.addEventListener("keydown", event => { onKey(event, true); });
window.addEventListener("keyup", event => { onKey(event, false); });
window.addEventListener("blur", clearInput);
