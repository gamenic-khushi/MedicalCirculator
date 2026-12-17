import { describe, expect, it } from 'vitest'

import { ffrColor } from '@/lib/ffrColor'
import { isVesselPixel } from '@/lib/vesselPixel'

const rgb255 = (rgb: [number, number, number]) => rgb.map((v) => Math.round(v * 255)) as [number, number, number]

describe('isVesselPixel', () => {
  it('takes the light grey of the model, lit or shaded', () => {
    expect(isVesselPixel(200, 202, 205)).toBe(true)
    expect(isVesselPixel(120, 122, 125)).toBe(true)
  })

  it('takes the measured stretch in every colour of the FFR scale, in light and in shade', () => {
    for (const ffr of [0, 0.2, 0.4, 0.6, 0.78, 0.9, 1]) {
      const [r, g, b] = rgb255(ffrColor(ffr))
      expect(isVesselPixel(r, g, b), `FFR ${ffr}`).toBe(true)
      expect(isVesselPixel(Math.round(r * 0.6), Math.round(g * 0.6), Math.round(b * 0.6)), `FFR ${ffr}, shaded`).toBe(true)
    }
  })

  it('leaves the dark background, the floor and its blue grid alone', () => {
    expect(isVesselPixel(5, 8, 20)).toBe(false)
    expect(isVesselPixel(16, 22, 48)).toBe(false)
    expect(isVesselPixel(70, 90, 160)).toBe(false)
    expect(isVesselPixel(120, 150, 220)).toBe(false)
  })

  it('leaves a see-through pixel alone', () => {
    expect(isVesselPixel(200, 202, 205, 0)).toBe(false)
  })
})
