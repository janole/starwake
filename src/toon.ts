import type { Texture } from "three";
import { DataTexture, MeshToonMaterial, NearestFilter } from "three";

import type { Role } from "./palette.ts";
import { color } from "./palette.ts";

// Banded light for the pixel look: four flat steps instead of a smooth falloff.
const steps = new DataTexture(new Uint8Array([95, 95, 95, 255, 150, 150, 150, 255, 205, 205, 205, 255, 255, 255, 255, 255]), 4, 1);
steps.minFilter = NearestFilter;
steps.magFilter = NearestFilter;
steps.needsUpdate = true;

/** What a toon material looks like, by palette role. */
export interface ToonLook {
    color: Role;
    emissive?: Role;
    emissiveIntensity?: number;
    map?: Texture;
    emissiveMap?: Texture;
}

/** A banded toon material in palette colours. */
export function toon(look: ToonLook): MeshToonMaterial
{
    return new MeshToonMaterial({
        color: color(look.color),
        gradientMap: steps,
        emissive: look.emissive ? color(look.emissive) : 0,
        emissiveIntensity: look.emissiveIntensity ?? 1,
        map: look.map ?? null,
        emissiveMap: look.emissiveMap ?? null,
    });
}
