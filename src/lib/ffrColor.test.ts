import { describe, expect, it } from 'vitest'

import { ffrColor } from '@/lib/ffrColor'

const hex = (rgb: [number, number, number]) => rgb.map((v) => Math.round(v * 255))

describe('ffrColor', () => {
  it('is the scale\'s own colour at its three marks: emerald at 1.0, amber at 0.5, red at 0.0', () => {
    // Tailwind emerald-500, amber-400 and red-500 in sRGB.
    const [r1, g1, b1] = hex(ffrColor(1))
    expect([r1, g1, b1].map((v, i) => Math.abs(v - [0, 188, 125][i])).every((d) => d <= 2)).toBe(true)
    const [r2, g2, b2] = hex(ffrColor(0.5))
    expect([r2, g2, b2].map((v, i) => Math.abs(v - [255, 185, 0][i])).every((d) => d <= 2)).toBe(true)
    const [r3, g3, b3] = hex(ffrColor(0))
    expect([r3, g3, b3].map((v, i) => Math.abs(v - [251, 44, 54][i])).every((d) => d <= 2)).toBe(true)
  })

  it('goes from green through yellow to red as the FFR falls', () => {
    const [r8, g8] = ffrColor(0.8)
    const [r6, g6] = ffrColor(0.6)
    const [r3, g3] = ffrColor(0.3)
    expect(r8).toBeLessThan(r6)
    expect(r6).toBeGreaterThan(0.8)
    expect(g3).toBeLessThan(g6)
    expect(g8).toBeGreaterThan(g3)
    expect(r3).toBeGreaterThan(0.9)
  })

  it('stays within 0 to 1, also for an FFR outside 0 to 1', () => {
    for (const ffr of [-1, 0, 0.25, 0.75, 1, 2]) for (const v of ffrColor(ffr)) expect(v >= 0 && v <= 1).toBe(true)
  })
})

describe('ffrColor against the browser', () => {
  it('is the colour the browser draws on the gradient bar, at the pointer of an FFR of 0.78', () => {
    // Read from a screenshot of the bar at that height (the bar mixes its stops in Oklab).
    const [r, g, b] = hex(ffrColor(0.78))
    expect(Math.abs(r - 154)).toBeLessThanOrEqual(3)
    expect(Math.abs(g - 191)).toBeLessThanOrEqual(3)
    expect(Math.abs(b - 87)).toBeLessThanOrEqual(3)
  })
})
