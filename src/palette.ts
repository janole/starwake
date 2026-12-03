// Every colour the scene is drawn in, by role. Drawing code asks for a role, never for a
// literal colour, so later looks (dusk city, deep space) can swap or blend whole keys.

/** The night look the scaffold opens in. */
export const night = {
    skyTop: "#0b0a12",
    skyLow: "#1b1730",
    horizonGlow: "#3a2346",
    star: "#c9d6ff",
    plaza: "#1c1f2b",
    plazaSeam: "#2a2f40",
    street: "#14161f",
    streetLine: "#3a3f52",
    tower: "#3d4660",
    towerShadow: "#252a3c",
    towerRoof: "#525d7c",
    window: "#ffd27a",
    neon: "#ff4fa3",
    neonCyan: "#4ff0ff",
    grass: "#22432a",
    grassDark: "#1a3521",
    grassSeam: "#2b5233",
    leaf: "#3a7a42",
    leafShadow: "#215230",
    trunk: "#4a3324",
    earth: "#4d3d2b",
    earthDark: "#3f3123",
    earthSeam: "#5a4834",
    rock: "#7a7064",
    rockShadow: "#2e251b",
    hull: "#b8c2d8",
    hullShadow: "#5d6680",
    canopy: "#3fb6d9",
    canopyGlint: "#c8f6ff",
    wingTrim: "#ff7a3d",
    engine: "#ff9e3d",
    engineHot: "#fff1a8",
    shipShadow: "rgba(5, 4, 12, 0.55)",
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
