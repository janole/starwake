// Every colour the scene is drawn in, by role. Drawing code asks for a role, never for a
// literal colour, so later looks (dusk city, deep space) can swap or blend whole keys.

/** The night look the scaffold opens in. */
export const night = {
    skyTop: "#0b0a12",
    skyLow: "#1b1730",
    horizonGlow: "#3a2346",
    star: "#c9d6ff",
    groundLit: "#2c3a3a",
    groundShadow: "#1f2a2b",
    gridLine: "#3d5452",
    groundSpeck: "#4a6360",
    neon: "#ff4fa3",
};

/** A colour role every key defines. */
export type Role = keyof typeof night;

let key: Record<Role, string> = night;

/** Returns the current colour for a role. */
export function color(role: Role): string
{
    return key[role];
}

/** Switches the whole scene to another palette key. */
export function setPalette(next: Record<Role, string>): void
{
    key = next;
}
