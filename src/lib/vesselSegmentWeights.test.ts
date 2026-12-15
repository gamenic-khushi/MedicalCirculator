import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { vesselSegmentWeights } from '@/lib/vesselSegmentWeights'

// A straight vessel along y from 0 to 10, radius 1, with the measured stretch between y = 3 and y = 7.
const centres = [3, 4, 5, 6, 7].map((y) => new THREE.Vector3(0, y, 0))
const radii = centres.map(() => 1)
const weightAt = (x: number, y: number, z: number) => vesselSegmentWeights([x, y, z], centres, radii)[0]

describe('vesselSegmentWeights', () => {
  it('colours the wall of the vessel between ① and ②, all the way round', () => {
    expect(weightAt(1, 5, 0)).toBe(1)
    expect(weightAt(-1, 5, 0)).toBe(1)
    expect(weightAt(0, 5, 1)).toBe(1)
    expect(weightAt(0, 5, -1)).toBe(1)
    expect(weightAt(0.7, 3.4, 0.7)).toBe(1)
  })

  it('stops square across the vessel at the cuts through ① and ②', () => {
    expect(weightAt(1, 2.9, 0)).toBe(0)
    expect(weightAt(1, 7.1, 0)).toBe(0)
    expect(weightAt(0, 1, 0)).toBe(0)
    expect(weightAt(1, 3.1, 0)).toBe(1)
    expect(weightAt(1, 6.9, 0)).toBe(1)
  })

  it('leaves a vessel that only runs by alone', () => {
    // The wall of a second vessel two radii off the centre line, parallel to it.
    expect(weightAt(3.5, 5, 0)).toBe(0)
    expect(weightAt(0, 5, 3.5)).toBe(0)
  })

  it('follows a bend: the colour goes round the corner with the centre line', () => {
    const bent = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 2, 0), new THREE.Vector3(2, 4, 0), new THREE.Vector3(4, 4, 0)]
    const r = bent.map(() => 0.5)
    const at = (x: number, y: number) => vesselSegmentWeights([x, y, 0], bent, r)[0]
    expect(at(0.5, 1)).toBe(1)
    expect(at(1.2, 3.2)).toBe(1)
    expect(at(3, 4.5)).toBe(1)
    // Where a straight line from the first to the last point would have run.
    expect(at(2, 1)).toBe(0)
  })

  it('uses the vessel\'s own width at each station, narrower where the vessel narrows', () => {
    const narrowing = [0.5, 0.5, 1].map((radius) => radius)
    const line = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 2, 0)]
    expect(vesselSegmentWeights([0.6, 0.5, 0], line, narrowing)[0]).toBe(1)
    expect(vesselSegmentWeights([0.9, 0.5, 0], line, narrowing)[0]).toBe(0)
    expect(vesselSegmentWeights([1.3, 2, 0], line, narrowing)[0]).toBe(1)
  })

  it('works for many vertices at once and for no centre line at all', () => {
    const many = vesselSegmentWeights([1, 5, 0, 5, 5, 0, 0, 9, 0], centres, radii)
    expect(Array.from(many)).toEqual([1, 0, 0])
    expect(Array.from(vesselSegmentWeights([1, 5, 0], [], []))).toEqual([0])
    expect(Array.from(vesselSegmentWeights([1, 5, 0], [centres[0]], [1]))).toEqual([0])
  })
})
