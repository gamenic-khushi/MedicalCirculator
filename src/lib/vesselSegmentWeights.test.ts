import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { segmentCutPlanes } from '@/components/model-viewer/segmentPaint'
import { vesselSegmentWeights } from '@/lib/vesselSegmentWeights'

// A straight vessel along y from 0 to 10, radius 1, with the measured stretch between y = 3 and y = 7.
const centres = [3, 4, 5, 6, 7].map((y) => new THREE.Vector3(0, y, 0))
const radii = centres.map(() => 1)
const weightAt = (x: number, y: number, z: number) => vesselSegmentWeights([x, y, z], centres, radii)[0]

describe('vesselSegmentWeights', () => {
  it('gives the wall of the vessel, all the way round, the whole weight', () => {
    expect(weightAt(1, 5, 0)).toBe(1)
    expect(weightAt(-1, 5, 0)).toBe(1)
    expect(weightAt(0, 5, 1)).toBe(1)
    expect(weightAt(0, 5, -1)).toBe(1)
    expect(weightAt(0.7, 3.8, 0.7)).toBe(1)
  })

  it('does not cut at ① or ②: that is the cut planes\' job, so a wall just past the end keeps its weight', () => {
    expect(weightAt(1, 2.8, 0)).toBe(1)
    expect(weightAt(1, 7.2, 0)).toBe(1)
    // Far past the end there is no vessel stretch to speak of.
    expect(weightAt(1, 1, 0)).toBe(0)
    expect(weightAt(0, 9, 0)).toBe(0)
  })

  it('leaves a vessel that only runs by alone, and fades out toward a branch leaving the wall', () => {
    // The wall of a second vessel more than three radii off the centre line, parallel to it.
    expect(weightAt(3.5, 5, 0)).toBe(0)
    expect(weightAt(0, 5, 3.5)).toBe(0)
    // Just past the wall: part way.
    const edge = weightAt(1.35, 5, 0)
    expect(edge).toBeGreaterThan(0)
    expect(edge).toBeLessThan(1)
    expect(weightAt(1.2, 5, 0)).toBe(1)
    expect(weightAt(1.5, 5, 0)).toBe(0)
  })

  it('follows a bend: the weight goes round the corner with the centre line', () => {
    const bent = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 2, 0), new THREE.Vector3(2, 4, 0), new THREE.Vector3(4, 4, 0)]
    const r = bent.map(() => 0.1)
    const at = (x: number, y: number) => vesselSegmentWeights([x, y, 0], bent, r)[0]
    expect(at(0.1, 1)).toBe(1)
    expect(at(1.07, 3.07)).toBe(1)
    expect(at(3, 4.1)).toBe(1)
    // Where a straight line from the first to the last point would have run.
    expect(at(2, 1)).toBe(0)
  })

  it('uses the vessel\'s own width at each station, narrower where the vessel narrows', () => {
    const narrowing = [0.5, 0.5, 1]
    const line = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 2, 0)]
    expect(vesselSegmentWeights([0.55, 1, 0], line, narrowing)[0]).toBe(1)
    expect(vesselSegmentWeights([0.9, 0.5, 0], line, narrowing)[0]).toBe(0)
    expect(vesselSegmentWeights([1, 1.7, 0], line, narrowing)[0]).toBe(1)
  })

  it('works for many vertices at once and for no centre line at all', () => {
    const many = vesselSegmentWeights([1, 5, 0, 5, 5, 0, 0, 9, 0], centres, radii)
    expect(Array.from(many)).toEqual([1, 0, 0])
    expect(Array.from(vesselSegmentWeights([1, 5, 0], [], []))).toEqual([0])
    expect(Array.from(vesselSegmentWeights([1, 5, 0], [centres[0]], [1]))).toEqual([0])
  })
})

describe('segmentCutPlanes', () => {
  it('cuts through ① and through ②, at right angles to the line from ① to ②', () => {
    const planes = segmentCutPlanes(new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 4, 5))!
    expect(planes.origin.toArray()).toEqual([1, 1, 1])
    expect(planes.length).toBeCloseTo(5, 10)
    expect(planes.normal.length()).toBeCloseTo(1, 10)
    // ② is exactly one length along the normal from ①: on the second plane.
    const second = planes.origin.clone().addScaledVector(planes.normal, planes.length)
    expect(second.toArray().map((v) => +v.toFixed(9))).toEqual([1, 4, 5])
  })

  it('has none when ① and ② are the same point', () => {
    const p = new THREE.Vector3(2, 2, 2)
    expect(segmentCutPlanes(p, p.clone())).toBeNull()
  })
})
