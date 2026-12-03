/** The game's actions; keys map onto these so movement code never reads raw key names. */
export type Action = "up" | "down" | "left" | "right" | "fire";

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
};

const held = new Set<Action>();

/** Whether an action's key is held right now. */
export function isHeld(action: Action): boolean
{
    return held.has(action);
}

/** Forgets every held key, e.g. when the tab loses focus. */
export function clearInput(): void
{
    held.clear();
}

function onKey(event: KeyboardEvent, down: boolean): void
{
    const action = bindings[event.code];
    if (!action) {return;}
    event.preventDefault();
    if (down) {held.add(action);}
    else {held.delete(action);}
}

window.addEventListener("keydown", event => { onKey(event, true); });
window.addEventListener("keyup", event => { onKey(event, false); });
window.addEventListener("blur", clearInput);
