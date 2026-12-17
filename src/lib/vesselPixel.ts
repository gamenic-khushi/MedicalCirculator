// Whether a pixel of the 3D view is the vessel: the light grey of the model, or the colour of the
// measured stretch once the FFR is calculated (green, yellow or red, never blue). The background,
// the floor and its grid are dark or blue. Used to find an empty place for the depth slider (Aki
// 11/26, 12/16: it must not sit on the vessel, also not on the coloured stretch).
export function isVesselPixel(r: number, g: number, b: number, a = 255): boolean {
  if (a <= 100) return false
  const high = Math.max(r, g, b)
  const spread = high - Math.min(r, g, b)
  const grey = (r + g + b) / 3 > 105 && spread < 30
  const painted = high > 70 && spread > 45 && b < Math.max(r, g) * 0.75
  return grey || painted
}
