// Sine, cosine and the like for the simulation. A browser may round the last digit of its own
// `Math.sin` differently from the next one's, and a run drifts apart from the smallest difference.
// These use only what every browser computes exactly alike (+ - * /, square roots, rounding), so a
// recorded run plays the same everywhere. They are correct to about the last digit; the method and
// constants are those of FreeBSD's msun (fdlibm, "Copyright (C) 1993 by Sun Microsystems, Inc. All
// rights reserved. Developed at SunPro, a Sun Microsystems, Inc. business. Permission to use, copy,
// modify, and distribute this software is freely granted, provided that this notice is preserved.").

const halfPi = Math.PI / 2;
// Pi / 2 in two parts, the first short enough that a multiple of it is exact.
const halfPiHigh = 1.5707963267341256;
const halfPiLow = 6.077100506506192e-11;
// What pi / 2 and pi as doubles leave off.
const halfPiRest = 6.123233995736766e-17;
const piRest = 1.2246467991473532e-16;
// Ln 2 the same way.
const ln2High = 0.6931471803691238;
const ln2Low = 1.9082149292705877e-10;

// The sine of an angle within pi / 4 of 0.
function sinNear(x: number): number
{
    const z = x * x;
    return x + x * z * (-0.16666666666666632 + z * (0.00833333333332249 + z * (-0.0001984126982985795 + z * (0.0000027557313707070068 + z * (-2.5050760253406863e-8 + z * 1.58969099521155e-10)))));
}

// The cosine of an angle within pi / 4 of 0.
function cosNear(x: number): number
{
    const z = x * x;
    const half = z / 2;
    const w = 1 - half;
    return w + (1 - w - half + z * z * (0.0416666666666666 + z * (-0.001388888888887411 + z * (0.00002480158728947673 + z * (-2.7557314351390663e-7 + z * (2.087572321298175e-9 + z * -1.1359647557788195e-11))))));
}

// The sine of `x` plus `quarters` quarter turns.
function turned(x: number, quarters: number): number
{
    const n = Math.round(x / halfPi);
    const rest = x - n * halfPiHigh - n * halfPiLow;
    const quarter = n + quarters & 3;
    const value = quarter & 1 ? cosNear(rest) : sinNear(rest);
    return quarter & 2 ? -value : value;
}

/** The sine of an angle. */
export function sin(x: number): number
{
    return turned(x, 0);
}

/** The cosine of an angle. */
export function cos(x: number): number
{
    return turned(x, 1);
}

/** The tangent of an angle. */
export function tan(x: number): number
{
    return sin(x) / cos(x);
}

// `x` minus its arc tangent, for an `x` within 7 / 16 of 0.
function atanShort(x: number): number
{
    const z = x * x;
    const w = z * z;
    const odd = z * (0.3333333333333293 + w * (0.14285714272503466 + w * (0.09090887133436507 + w * (0.06661073137387531 + w * (0.049768779946159324 + w * 0.016285820115365782)))));
    const even = w * (-0.19999999999876483 + w * (-0.11111110405462356 + w * (-0.0769187620504483 + w * (-0.058335701337905735 + w * -0.036531572744216916))));
    return x * (odd + even);
}

// The arc tangent of an `x` from 0 up: near 0 as it is, else from the closest of four known angles.
function atan(x: number): number
{
    if (x < 0.4375) {return x - atanShort(x);}
    if (x < 0.6875) {return atanFrom(0.4636476090008061, 2.2698777452961687e-17, (2 * x - 1) / (2 + x));}
    if (x < 1.1875) {return atanFrom(0.7853981633974483, 3.061616997868383e-17, (x - 1) / (x + 1));}
    if (x < 2.4375) {return atanFrom(0.982793723247329, 1.3903311031230998e-17, (x - 1.5) / (1 + 1.5 * x));}
    return atanFrom(halfPi, halfPiRest, -1 / x);
}

// A known angle (and what its double leaves off) plus the arc tangent of `near`, close to 0.
function atanFrom(angle: number, rest: number, near: number): number
{
    return angle - (atanShort(near) - rest - near);
}

/** The angle of the direction (x, y), from -pi to pi; takes `y` first, as `Math.atan2` does. */
export function atan2(y: number, x: number): number
{
    if (x === 0 && y !== 0) {return Math.sign(y) * halfPi;}
    const flat = y === 0 ? 0 : atan(Math.abs(y / x));
    // Tells -0 from 0, as Math.atan2 does.
    const angle = x < 0 || Object.is(x, -0) ? Math.PI - (flat - piRest) : flat;
    return y < 0 || Object.is(y, -0) ? -angle : angle;
}

/** E to the power of `x`. */
export function exp(x: number): number
{
    if (x > 709.782712893384) {return Infinity;}
    if (x < -745.1332191019411) {return 0;}
    const n = Math.round(x / Math.LN2);
    const high = x - n * ln2High;
    const low = n * ln2Low;
    const r = high - low;
    const z = r * r;
    const c = r - z * (0.16666666666666602 + z * (-0.0027777777777015593 + z * (0.00006613756321437934 + z * (-0.0000016533902205465252 + z * 4.1381367970572385e-8))));
    let value = 1 - (low - r * c / (2 - c) - high);
    for (let i = n; i > 0; i--) {value *= 2;}
    for (let i = n; i < 0; i++) {value /= 2;}
    return value;
}

/** How long the vector (x, y) is. */
export function hypot(x: number, y: number): number
{
    return Math.sqrt(x * x + y * y);
}
