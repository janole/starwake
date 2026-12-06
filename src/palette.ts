// Every colour the scene is drawn in, by role. Drawing code and materials ask for a role, never
// for a literal colour, so later looks (dusk city, deep space) can swap or blend whole keys.

/** The night look the scaffold opens in. */
export const night = {
    sky: "#0b0a12",
    skyLight: "#6a70b0",
    groundLight: "#2a2030",
    moonlight: "#b4c0ff",
    /** Full strength: textured surfaces show their texture untinted. */
    untinted: "#ffffff",
    tower: "#4a5470",
    facade: "#8a93ad",
    facadeLedge: "#9aa3bd",
    windowDark: "#30364a",
    window: "#ffc560",
    windowCool: "#9fe4ff",
    windowWhite: "#fff4d6",
    towerRoof: "#525d7c",
    // Roof marks on the structure kit's roof atlas, and roof clutter.
    roofStain: "#46506c",
    roofRidge: "#626e8e",
    roofVent: "#262b3a",
    roofFan: "#7a86a6",
    roofSolar: "#22325e",
    roofSolarLine: "#8a93ad",
    roofSkylight: "#ffd890",
    roofPipe: "#6a6070",
    neon: "#ff4fa3",
    beacon: "#ff3b3b",
    grass: "#22432a",
    grassDark: "#1a3521",
    grassSpeck: "#2b5233",
    grassSpeckDark: "#183019",
    leaf: "#3a7a42",
    trunk: "#4a3324",
    earth: "#4d3d2b",
    earthDark: "#3f3123",
    earthSpeck: "#5a4834",
    earthSpeckDark: "#3a2d20",
    // Colony core: oily asphalt, sodium-lit streets and an oily canal.
    colonyAsphalt: "#1d1b22",
    colonyAsphaltStain: "#29232f",
    colonyStreet: "#121116",
    colonyStreetLine: "#b07a36",
    colonyCanal: "#16102a",
    colonyCanalSheen: "#4a3272",
    colonyCanalGlint: "#8a5226",
    colonyCanalBank: "#5a5460",
    colonyBridgeDeck: "#2a2630",
    /** Light the canal mirrors back: lamps, lit windows, signs and the reactor. */
    colonyReflectLamp: "#ffa040",
    colonyReflectWindow: "#c8742a",
    colonyReflectSign: "#ff4fa3",
    colonyReflectCore: "#ff8a2a",
    // Colony buildings: wall panels and sodium windows, and the tints multiplied onto them.
    colonyPanel: "#6e5c68",
    colonyPanelSeam: "#56475a",
    colonyWindow: "#ffa040",
    colonyWindowHot: "#ffd08a",
    colonyWindowDark: "#2a2030",
    colonyWallMauve: "#f4c4cc",
    colonyWallRust: "#ffb080",
    colonyWallAsh: "#d8c8c0",
    colonyWallSoot: "#b09088",
    colonyRoofGear: "#5c5662",
    colonyTank: "#7a5440",
    colonyDish: "#b8b4c0",
    colonyStack: "#4a3c40",
    colonySignDark: "#4a1238",
    // Street lamps and the pools of light painted under them.
    colonyLamp: "#ffa040",
    colonyLampPole: "#3a3640",
    colonyLampPool: "#3a271a",
    colonyLampGlow: "#6e4520",
    // The elevated rail line and its train.
    colonyRailDeck: "#6a6470",
    colonyRailPier: "#5a5460",
    colonyRail: "#9a8a78",
    colonyRailTie: "#2a2630",
    colonyTrain: "#ffd9a0",
    // The landmark: an arcology round a glowing reactor core.
    colonyArcology: "#d8bcc8",
    colonyArcologyDark: "#3a3440",
    colonyCore: "#ff8a2a",
    colonyCoreHot: "#ffe0a0",
    colonyCoreFrame: "#2a2228",
    // Refinery: rust dust, dirt roads, rail sidings and oil stains.
    refineryDust: "#563826",
    refineryDustDark: "#472e1f",
    refineryRust: "#73452a",
    refineryRoad: "#33251c",
    refineryRail: "#8f8070",
    refineryTie: "#241a14",
    refineryOil: "#1e1612",
    refineryTint: "#ffb68a",
    // Mining: dark rock, slag, haul roads, terraced pits and acid.
    miningRock: "#25232a",
    miningRockDark: "#1b1a20",
    miningSlag: "#3a3238",
    miningRoad: "#3c3834",
    miningPitFloor: "#141217",
    miningPitRing: "#38323c",
    miningAcid: "#8aff5a",
    miningAcidDeep: "#0f6a2a",
    miningTint: "#9c8c74",
    // Military outpost: concrete slabs, hazard stripes and pad markings.
    outpostConcrete: "#3a4048",
    outpostSeam: "#2c3138",
    outpostRoad: "#24282e",
    outpostHazard: "#d8a820",
    outpostHazardDark: "#16161a",
    outpostPadMark: "#d4d8e0",
    outpostTint: "#c4d4ee",
    hull: "#e2e8f2",
    hullDark: "#525b78",
    canopy: "#3fb6d9",
    canopyGlow: "#0d4a60",
    wingTrim: "#ff7a3d",
    engineHot: "#fff1a8",
    engine: "#ffcf6a",
    heatDull: "#4a0e06",
    heatRed: "#c42a12",
    heatOrange: "#ff7a1e",
    heatWhite: "#fff2c4",
    shotPlayer: "#eaffff",
    shotPlayerTail: "#5cd8ff",
    muzzleFlash: "#f4ffff",
    droneHull: "#3b3450",
    droneHullDark: "#221d30",
    droneTrim: "#d4307a",
    droneTrimGlow: "#5a0d34",
    droneEye: "#ff2a48",
    shotEnemy: "#9a4dff",
    shotEnemyPulse: "#d6b0ff",
    shotEnemyCore: "#fff4fd",
    /** The dark rim round the ship, so it reads over every ground. */
    airOutline: "#0b0a12",
    /** Multiplied onto whatever stands under an air thing: white leaves it unchanged. */
    airShadow: "#5a5470",
    /** The x-ray outline of an air thing seen through smog. */
    airXray: "#7fe6ff",
    airXrayEnemy: "#b030ff",
    // Smog banks over everything: the light each picks up from below, its shaded side (multiplied
    // in twice), and its shadow on the ground (multiplied onto the surface's colour).
    cloudMoon: "#6c6a84",
    cloudColony: "#9a6248",
    cloudRefinery: "#9a7c46",
    cloudMining: "#5a8a5a",
    cloudOutpost: "#76829a",
    cloudShade: "#6a6280",
    cloudShadow: "#6e6688",
    hitFlash: "#ffffff",
    explosionFlash: "#fffbe8",
    explosionWhite: "#fff8e0",
    explosionHot: "#ffd84a",
    explosionWarm: "#ff7a1e",
    explosionCool: "#8a1c12",
    spark: "#fff6c0",
    scorch: "#8c7a84",
    hudText: "#eaffff",
    hudOutline: "#0b0a12",
    hudShield: "#4ff0ff",
    hudShieldEmpty: "#2a2f40",
    hudPopup: "#ffd84a",
    hudTitle: "#ff4fa3",
    hudNotice: "#ffd84a",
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
