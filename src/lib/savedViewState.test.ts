import { describe, expect, it } from 'vitest'

import { editStateForRow, parseViewState } from '@/lib/savedViewState'

const POINTS = [
  { id: 'a', x: 40, y: 50, worldPoint: [1, 2, 3] },
  { id: 'b', x: 60, y: 50, worldPoint: [4, 5, 6] },
]

describe('the view state kept with a saved row', () => {
  it('keeps ③ and the values of 計測値 along with ① ②, the camera and the pressure', () => {
    const raw = JSON.stringify({
      annotations: POINTS,
      cameraState: { position: [1, 2, 3], target: [0, 0, 0] },
      bloodPressure: '100',
      slice: { active: true, pan: false, depth: 40, depthTouched: true, rangeUpdated: true },
      lesion: { lesionProximalDiameter: '4.93', stenosisLength: '2.50', lesionPosition: '中間' },
    })
    const saved = parseViewState(raw)!
    expect(saved.annotations).toHaveLength(2)
    expect(saved.cameraState?.position).toEqual([1, 2, 3])
    expect(saved.slice).toEqual({ active: true, pan: false, depth: 40, depthTouched: true, rangeUpdated: true })
    expect(saved.lesion).toEqual({ lesionProximalDiameter: '4.93', stenosisLength: '2.50', lesionPosition: '中間' })
  })

  it('reads a row saved before ③ was kept: ① ② and the pressure, no ③ and no values', () => {
    const saved = parseViewState(
      JSON.stringify({ annotations: POINTS, cameraState: { position: [1, 2, 3], target: [0, 0, 0] }, bloodPressure: '90' }),
    )!
    expect(saved.bloodPressure).toBe('90')
    expect(saved.slice).toBeUndefined()
    expect(saved.lesion).toBeUndefined()
  })

  it('ignores a ③ or values that cannot be read, and keeps the depth between 0 and 100', () => {
    const base = { annotations: POINTS, cameraState: null, bloodPressure: '100' }
    expect(parseViewState(JSON.stringify({ ...base, slice: 'x', lesion: 5 }))!.slice).toBeUndefined()
    expect(parseViewState(JSON.stringify({ ...base, slice: { depth: 10 } }))!.slice).toBeUndefined()
    expect(parseViewState(JSON.stringify({ ...base, lesion: { a: 1, b: 2 } }))!.lesion).toBeUndefined()
    const clamped = parseViewState(JSON.stringify({ ...base, slice: { active: true, depth: 400 } }))!.slice!
    expect(clamped.depth).toBe(100)
    expect(parseViewState(JSON.stringify({ ...base, slice: { active: true, depth: -5 } }))!.slice!.depth).toBe(0)
    expect(parseViewState(JSON.stringify({ ...base, slice: { active: false, depth: 'x' } }))!.slice!.depth).toBe(0)
  })

  it('needs both points anchored on the model, as before', () => {
    expect(parseViewState(JSON.stringify({ annotations: [POINTS[0]], bloodPressure: '1' }))).toBeNull()
    expect(parseViewState('not json')).toBeNull()
    expect(parseViewState(undefined)).toBeNull()
  })

  it('hands ③ and the values to the page that opens the row', () => {
    const viewState = JSON.stringify({
      annotations: POINTS,
      cameraState: null,
      bloodPressure: '100',
      slice: { active: true, pan: true, depth: 25, depthTouched: false, rangeUpdated: false },
      lesion: { stenosisRate: '68' },
    })
    const state = editStateForRow({ viewState, pa: '100 mmHg' }, 'folder-1') as Record<string, unknown>
    expect(state.restoreFfr).toBe(true)
    expect(state.slice).toMatchObject({ active: true, pan: true, depth: 25 })
    expect(state.lesion).toEqual({ stenosisRate: '68' })
    // A row without a readable view state is opened to choose ① ② again.
    const old = editStateForRow({ pa: '100 mmHg' }, 'folder-1') as Record<string, unknown>
    expect(old.pointsNotSaved).toBe(true)
    expect(old.slice).toBeUndefined()
  })
})
