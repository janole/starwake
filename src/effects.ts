// The switches of the scenery experiments, so each can be judged on and off in the same spot.
// Visual only: the simulation reads none of them.

/** The experiments: the sunken canal, its water shader with reflections, bloom, the smog clouds, and the clouds' porthole and x-ray for air things under them. */
export const effects = { canal: true, water: true, bloom: true, clouds: true, porthole: true, xray: true };

/** The name of one experiment's switch. */
export type Effect = keyof typeof effects;

/** Every switch, in the order of the number keys that flip them. */
export const effectNames = Object.keys(effects) as Effect[];

// `?off=canal,bloom` in the page's address starts with those switched off.
for (const name of new URLSearchParams(location.search).get("off")?.split(",") ?? [])
{
    if (effectNames.includes(name as Effect)) {effects[name as Effect] = false;}
}
