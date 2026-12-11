// The switches of the scenery experiments, so each can be judged on and off in the same spot.
// Visual only: the simulation reads none of them.

/** The experiments: the sunken canal, its water shader with reflections, bloom, the smog clouds, the clouds' porthole for air things under them, the x-ray that shows air things through smog and through whatever stands over them, the tilt-shift pass with its driver (depth, or screen height when off), life (the mine's haul trucks driving and the woods' creatures), smoke and steam, the haze in low places, the warning lights' slow pulse, and the CRT glass over the picture. */
export const effects = { canal: true, water: true, bloom: true, clouds: true, porthole: true, xray: true, tilt: true, tiltDepth: true, life: true, smoke: true, haze: true, lights: true, glass: true };

/** The name of one experiment's switch. */
export type Effect = keyof typeof effects;

/** Every switch, in the order of the number keys that flip them. */
export const effectNames = Object.keys(effects) as Effect[];

// `?off=canal,bloom` in the page's address starts with those switched off, `?on=` with those on.
const query = new URLSearchParams(location.search);
for (const [key, on] of [["off", false], ["on", true]] as const)
{
    for (const name of query.get(key)?.split(",") ?? [])
    {
        if (effectNames.includes(name as Effect)) {effects[name as Effect] = on;}
    }
}
