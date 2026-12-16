import type * as THREE from 'three'

// How far from the centre line a point of the wall may be, in radii of the vessel there. The radius
// comes from the cut's outline up and down, so a vessel that is a little oval, or a wall that is a
// little rough, still falls inside; a vessel that only passes by does not. Up to WALL_FULL radii the
// wall is fully coloured, and the colour fades out by WALL_NONE (a branch leaving the stretch, say).
const WALL_FULL = 1.2
const WALL_NONE = 1.5

const smoothstep = (x: number, from: number, to: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

/**
 * How much of the wall around the measured centre line each vertex of the model is, 0 to 1 (Aki
 * 12/15: the colour goes on the vessel, not on a rough area around ① and ②). `world` holds the
 * vertices' world positions (x, y, z one after another); `centres` and `radii` are the centre line
 * of the measurement from ① to ② and the vessel's radius at each of its stations. A vertex on the
 * wall gets 1, fading out to the side where the wall ends (a branch leaving the vessel). Where the
 * stretch begins and ends is not decided here: that is the two cut planes through ① and ②, which
 * the material applies to each pixel (see segmentPaint.ts); so a vertex a little beyond a cut still
 * gets its weight, and the cut trims it.
 */
export function vesselSegmentWeights(
  world: ArrayLike<number>,
  centres: THREE.Vector3[],
  radii: number[],
): Float32Array {
  const count = Math.floor(world.length / 3)
  const weights = new Float32Array(count)
  const stations = Math.min(centres.length, radii.length)
  if (stations < 2) return weights

  const segments = stations - 1
  const ax = new Float64Array(segments)
  const ay = new Float64Array(segments)
  const az = new Float64Array(segments)
  const dx = new Float64Array(segments)
  const dy = new Float64Array(segments)
  const dz = new Float64Array(segments)
  const lengthSq = new Float64Array(segments)
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  let widest = 0
  for (let i = 0; i < segments; i++) {
    const a = centres[i]
    const b = centres[i + 1]
    ax[i] = a.x
    ay[i] = a.y
    az[i] = a.z
    dx[i] = b.x - a.x
    dy[i] = b.y - a.y
    dz[i] = b.z - a.z
    lengthSq[i] = dx[i] * dx[i] + dy[i] * dy[i] + dz[i] * dz[i]
  }
  for (let i = 0; i < stations; i++) {
    const c = centres[i]
    if (c.x < low[0]) low[0] = c.x
    if (c.y < low[1]) low[1] = c.y
    if (c.z < low[2]) low[2] = c.z
    if (c.x > high[0]) high[0] = c.x
    if (c.y > high[1]) high[1] = c.y
    if (c.z > high[2]) high[2] = c.z
    widest = Math.max(widest, radii[i])
  }
  // Vertices outside the box around the centre line (and a wall's reach) are skipped at once.
  const reach = widest * WALL_NONE
  const [minX, minY, minZ] = low.map((v) => v - reach)
  const [maxX, maxY, maxZ] = high.map((v) => v + reach)

  for (let v = 0; v < count; v++) {
    const px = world[v * 3]
    const py = world[v * 3 + 1]
    const pz = world[v * 3 + 2]
    if (px < minX || px > maxX || py < minY || py > maxY || pz < minZ || pz > maxZ) continue

    let bestDistance = Infinity
    let bestSegment = -1
    let bestT = 0
    for (let i = 0; i < segments; i++) {
      if (lengthSq[i] === 0) continue
      const raw = ((px - ax[i]) * dx[i] + (py - ay[i]) * dy[i] + (pz - az[i]) * dz[i]) / lengthSq[i]
      const t = raw < 0 ? 0 : raw > 1 ? 1 : raw
      const ex = ax[i] + dx[i] * t - px
      const ey = ay[i] + dy[i] * t - py
      const ez = az[i] + dz[i] * t - pz
      const distance = ex * ex + ey * ey + ez * ez
      if (distance < bestDistance) {
        bestDistance = distance
        bestSegment = i
        bestT = t
      }
    }
    if (bestSegment < 0) continue
    const radius = radii[bestSegment] + (radii[bestSegment + 1] - radii[bestSegment]) * bestT
    weights[v] = 1 - smoothstep(Math.sqrt(bestDistance) / radius, WALL_FULL, WALL_NONE)
  }
  return weights
}
