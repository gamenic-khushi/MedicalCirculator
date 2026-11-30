import { captureNameOf } from '@/lib/defaultCaptureName'
import type { Annotation, CameraState } from '@/types/viewerState'

// ③ 病変調整 as it stood when 保存 was clicked (Aki 11/30: the cross-section must come back exactly
// as it was saved): whether the scissors was on, rotate or move, how far the depth slider had taken
// the model, and how far along the steps the work was. The camera (which holds the aligned view,
// the zoom and the depth) is in `cameraState` of the saved view.
export interface SavedSliceState {
  active: boolean
  pan: boolean
  // The depth slider, 0 to 100.
  depth: number
  depthTouched: boolean
  rangeUpdated: boolean
}

// What the view looked like when 保存 was clicked, kept with the saved row so 編集
// can continue from there: ① ② (with their anchors on the 3D model), the camera, the
// blood pressure, ③ and the values of 計測値 as they were shown (a value corrected by hand
// included).
export interface SavedViewState {
  annotations: Annotation[]
  cameraState: CameraState | null
  bloodPressure: string
  // Absent in a row saved before 2026/11/30: it is opened as before, without ③.
  slice?: SavedSliceState
  lesion?: Record<string, string>
}

function parseSlice(value: unknown): SavedSliceState | undefined {
  if (!value || typeof value !== 'object') return undefined
  const slice = value as Partial<SavedSliceState>
  if (typeof slice.active !== 'boolean') return undefined
  const depth = Number(slice.depth)
  return {
    active: slice.active,
    pan: slice.pan === true,
    depth: Number.isFinite(depth) ? Math.min(Math.max(depth, 0), 100) : 0,
    depthTouched: slice.depthTouched === true,
    rangeUpdated: slice.rangeUpdated === true,
  }
}

function parseLesion(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object') return undefined
  const entries = Object.entries(value as Record<string, unknown>).filter(
    ([, v]) => typeof v === 'string',
  ) as [string, string][]
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

export function parseViewState(raw: string | undefined): SavedViewState | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<SavedViewState>
    const annotations = value.annotations
    if (
      Array.isArray(annotations) &&
      annotations.length === 2 &&
      annotations.every((annotation) => Array.isArray(annotation.worldPoint))
    ) {
      return {
        annotations,
        cameraState: value.cameraState ?? null,
        bloodPressure: String(value.bloodPressure ?? ''),
        slice: parseSlice(value.slice),
        lesion: parseLesion(value.lesion),
      }
    }
  } catch {
    // Not readable: the row is edited without its ① ②.
  }
  return null
}

// A saved row keeps its values with their units ("100 mmHg"), while the live editing
// state holds bare numbers with the unit shown separately.
export function stripUnit(value: string | undefined): string {
  if (!value || value === '—') return ''
  return value.split(' ')[0]
}

/**
 * The navigation state that opens the analysis page to edit a saved row (編集), the same
 * way as when a new one is made (Aki 11/25): with its ① ②, camera, blood pressure, ③ and values
 * when the row kept them, otherwise with its blood pressure and ① ② to be chosen again.
 */
export function editStateForRow(
  row: { fileName?: string; $createdAt?: string; pa?: string; viewState?: string },
  dataRecordId: string | undefined,
) {
  const saved = parseViewState(row.viewState)
  const capturedName = captureNameOf({ fileName: row.fileName, createdAt: row.$createdAt })
  return saved
    ? {
        dataRecordId,
        bloodPressure: saved.bloodPressure,
        annotations: saved.annotations,
        cameraState: saved.cameraState,
        slice: saved.slice,
        lesion: saved.lesion,
        restoreFfr: true,
        capturedName,
      }
    : {
        dataRecordId,
        bloodPressure: stripUnit(row.pa),
        pointsNotSaved: true,
        capturedName,
      }
}
