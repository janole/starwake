// Fixed points the baseline captures. Each scene sets the scene clock and the ship directly (the
// camera centres on the ship), so no capture depends on how long the page has run. Positions are
// in tile units; the world is a pure function of them, so the same spot always draws the same.

// One clock time for every scene, so the hover bob is the same in each.
const time = 0;
const level = { altitude: 48, angle: -Math.PI / 2, bank: 0 };

// Spots well inside one zone each: the four settlement kinds and the in-between land.
export const zones = {
    wasteland: { x: 0, y: 0 },
    woods: { x: 22, y: 22 },
    colony: { x: 176, y: 56 },
    refinery: { x: -58, y: 52 },
    mining: { x: -49, y: -54 },
    outpost: { x: 57, y: -39 },
};

// Eight headings, starting with the nose to screen-right, over wasteland.
const headings = Array.from({ length: 8 }, (_, i) => i * Math.PI / 4);

export function scenes() {
    const list = [];
    for (const [name, spot] of Object.entries(zones)) {
        list.push({ name: `zone-${name}`, time, ship: { ...level, ...spot } });
    }
    headings.forEach((angle, i) => {
        list.push({ name: `heading-${i * 45}`, time, ship: { ...level, ...zones.wasteland, angle } });
    });
    for (const [name, bank] of [["left", -1], ["right", 1]]) {
        list.push({ name: `bank-${name}`, time, ship: { ...level, ...zones.wasteland, angle: -Math.PI / 4, bank } });
    }
    // A colony core's landmark fills tiles (181, 53) to (187, 59); its reactor core rises above the air layer, and the ship hovers just behind it.
    list.push({ name: "behind-tower", time, ship: { ...level, x: 183.7, y: 55.7 } });
    // The sunken canal with its water and reflections at clock 0, a basin and an avenue bridge in view.
    list.push({ name: "canal", time, ship: { ...level, x: 166, y: 60 } });
    // A smog bank over woods, with the ship under its edge, two minutes into the wind.
    list.push({ name: "clouds", time: 120, ship: { ...level, x: 40, y: -6 } });
    return list;
}
