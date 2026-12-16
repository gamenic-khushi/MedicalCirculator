// The colour of the FFR scale (the gradient bar on the result card) at a given FFR value: emerald at
// 1.0, amber at 0.5, red at 0.0, mixed the way the browser mixes the bar's gradient (in Oklab).
// The vessel between ① and ② takes this colour, so that it matches the triangle on the bar (Aki
// 12/16). These are Tailwind's emerald-500, amber-400 and red-500 as OKLCH (lightness, chroma, hue).
const EMERALD: [number, number, number] = [0.696, 0.17, 162.48]
const AMBER: [number, number, number] = [0.828, 0.189, 84.429]
const RED: [number, number, number] = [0.637, 0.237, 25.331]

function oklchToOklab([lightness, chroma, hue]: [number, number, number]): [number, number, number] {
  const radians = (hue * Math.PI) / 180
  return [lightness, chroma * Math.cos(radians), chroma * Math.sin(radians)]
}

// Oklab to sRGB, each 0 to 1 (a colour outside the screen's range is cut off at its edge, as a
// browser draws it).
function oklabToSrgb([lightness, a, b]: [number, number, number]): [number, number, number] {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
  const encode = (value: number) => {
    const clamped = Math.min(1, Math.max(0, value))
    return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055
  }
  return [encode(linear[0]), encode(linear[1]), encode(linear[2])]
}

const mix = (from: [number, number, number], to: [number, number, number], t: number): [number, number, number] => [
  from[0] + (to[0] - from[0]) * t,
  from[1] + (to[1] - from[1]) * t,
  from[2] + (to[2] - from[2]) * t,
]

/** The scale's colour at this FFR (clamped to 0 to 1), as sRGB, each channel 0 to 1. */
export function ffrColor(ffr: number): [number, number, number] {
  const value = Math.min(1, Math.max(0, ffr))
  const [emerald, amber, red] = [EMERALD, AMBER, RED].map(oklchToOklab) as [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ]
  return oklabToSrgb(value >= 0.5 ? mix(amber, emerald, (value - 0.5) * 2) : mix(red, amber, value * 2))
}
