// Fixed points the baseline captures. Each scene sets the scene clock and the ship directly (the
// camera centres on the ship), so no capture depends on how long the page has run. Positions are
// in tile units; the world is a pure function of them, so the same spot always draws the same.

// One clock time for every scene, so the hover bob is the same in each.
const time = 0;
const level = { altitude: 48, angle: -Math.PI / 2, bank: 0 };

// Spots well inside one biome each.
export const biomes = {
    fallow: { x: 0, y: 0 },
    woods: { x: 21, y: 24 },
    city: { x: 33, y: -36 },
};

// Eight headings, starting with the nose to screen-right, over fallow.
const headings = Array.from({ length: 8 }, (_, i) => i * Math.PI / 4);

export function scenes() {
    const list = [];
    for (const [name, spot] of Object.entries(biomes)) {
        list.push({ name: `biome-${name}`, time, ship: { ...level, ...spot } });
    }
    headings.forEach((angle, i) => {
        list.push({ name: `heading-${i * 45}`, time, ship: { ...level, ...biomes.fallow, angle } });
    });
    for (const [name, bank] of [["left", -1], ["right", 1]]) {
        list.push({ name: `bank-${name}`, time, ship: { ...level, ...biomes.fallow, angle: -Math.PI / 4, bank } });
    }
    // A 96 px spire stands on tile (26, -37), above the air layer; the ship hovers just behind it.
    list.push({ name: "behind-tower", time, ship: { ...level, x: 25.85, y: -37.85 } });
    return list;
}
