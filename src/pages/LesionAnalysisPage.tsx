import { Query, type Models } from 'appwrite'
import { AnimatePresence, motion } from 'motion/react'
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type PointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { GripHorizontal, Info, Pencil, X } from 'lucide-react'

import { GuidanceBubble } from '@/components/common/GuidanceBubble'
import { LoadingOverlay } from '@/components/common/LoadingOverlay'
import { TabbedBlock } from '@/components/common/SideLabel'
import { Toast } from '@/components/common/Toast'
import { AnatomyGuideThumbnail } from '@/components/model-viewer/AnatomyGuideThumbnail'
import { BloodPressureCard } from '@/components/model-viewer/BloodPressureCard'
import { FfrResultOverlay } from '@/components/model-viewer/FfrResultOverlay'
import {
  ModelCanvas,
  type ModelCanvasHandle,
  type ViewerTool,
} from '@/components/model-viewer/ModelCanvas'
import { ModelInfoCard } from '@/components/model-viewer/ModelInfoCard'
import { PressurePointsPanel } from '@/components/model-viewer/PressurePointsPanel'
import { SavedSnapshotsPanel } from '@/components/model-viewer/SavedSnapshotsPanel'
import type { SelectedLesionFormData } from '@/components/model-viewer/selectedLesion'
import { TwoPointMarkers } from '@/components/model-viewer/TwoPointMarkers'
import {
  isDepthOutsideSection,
  VesselShapeDiagram,
  VesselShapePlaceholder,
} from '@/components/model-viewer/VesselShapeDiagram'
import { fade, reveal } from '@/lib/motion'
import { fetchFolderModelFile } from '@/lib/fetchFolderModel'
import { MIN_MODEL_SIZE_UNITS } from '@/lib/modelUnits'
import { SLICE_DEPTH_LIMIT, type PlaneOutline } from '@/lib/slicePlane'
import { SPACE_COLOR } from '@/components/model-viewer/ViewerEnvironment'
import { LesionViewerControls, type GuideStep, type WorkStep } from '@/components/model-viewer/LesionViewerControls'
import { useFfrCardPlacement } from '@/hooks/useFfrCardPlacement'
import { useGuidanceDismissed } from '@/hooks/useGuidanceDismissed'
import { useHighlightOnChange } from '@/hooks/useHighlightOnChange'
import { useLanguage } from '@/hooks/useLanguage'
import { useModel3D } from '@/hooks/useModel3D'
import { useToast } from '@/hooks/useToast'
import { toEnglish } from '@/lib/translations'
import {
  computeFfrCubic,
  describeFfrRangeError,
  ffrRangeFor,
  ffrStenosisLength,
  ffrStenosisLengthAdjustment,
  findOutOfRangeFfrInputs,
  type FfrCubicInputKey,
  type FfrCubicInputs,
} from '@/lib/ffrCubicModel'
import { captureViewAsShown } from '@/lib/captureViewAsShown'
import { ffrColor } from '@/lib/ffrColor'
import { computeFfrLabelPosition } from '@/lib/ffrLabelPosition'
import { captureNameOf, defaultCaptureName } from '@/lib/defaultCaptureName'
import { editStateForRow, stripUnit, type SavedSliceState, type SavedViewState } from '@/lib/savedViewState'
import { formatSnapshotDate } from '@/lib/formatSnapshotDate'
import { showReportLoading, writeReport, type ReportCapture } from '@/lib/captureReport'
import { getFramePicture, loadWithoutPictures } from '@/lib/frameImages'
import { snapshotRows } from '@/lib/snapshotColumns'
import { generateId } from '@/lib/id'
import {
  DELETE_FAILED,
  LOAD_FAILED,
  BLOOD_PRESSURE_HINT,
  LOADING_REPORT,
  MODEL_LOOKS_LIKE_METRES,
  POINTS_NOT_SAVED,
  SAVE_FAILED,
  VESSEL_WIDTH_MEASURE_FAILED,
  ZOOM_IN_FOR_ACCURACY,
} from '@/lib/messages'
import { createAnnotatedSnapshot } from '@/lib/snapshotCrop'
import { resolveProximalTiebreak } from '@/lib/typesafeProximity'
import {
  measureTwoPointLesion,
  type LesionProfileSample,
  type LesionShape,
  type PercentPoint,
} from '@/lib/twoPointLesionMeasurement'
import { databaseService } from '@/services/appwrite/database'
import type { LearningContentFrame } from '@/types/learningContentFrame'
import type { DataRecord } from '@/types/dataRecord'
import { createModel3DFile } from '@/types/model'
import type { Annotation, CameraState, FfrResult, SavedSnapshot } from '@/types/viewerState'

type LearningContentFrameRow = Models.Row & Omit<LearningContentFrame, 'id'>

const MODEL_COLOR = '#d8dce3'
const PROXIMITY_PATH_STEPS = 10
const PROXIMITY_SAMPLE_COUNT = 3
// Below this confidence, treat Jev's tiebreak as not worth acting on — the
// width-fallback order it would override already stands.
const PROXIMITY_TIEBREAK_MIN_CONFIDENCE = 0.5

// Order-independent so the same two points always produce the same key
// whichever order they're currently arranged in.
function pointPairKey(id1: string, id2: string): string {
  return [id1, id2].sort().join('|')
}

function toSavedSnapshot(row: LearningContentFrameRow): SavedSnapshot {
  return {
    id: row.$id,
    // A list brings the rows without their pictures; each is fetched as it comes into view.
    image: row.image ?? '',
    fileName: captureNameOf({ fileName: row.fileName, createdAt: row.$createdAt }),
    date: formatSnapshotDate(row.$createdAt ? new Date(row.$createdAt) : new Date()),
    upstreamSize: row.upstreamSize,
    downstreamSize: row.downstreamSize,
    pd: row.pd,
    pa: row.pa,
    stenosisRate: row.stenosisRate ?? '—',
    mla: row.mla ?? '—',
    lumenVolume: row.lumenVolume ?? '—',
    bifurcationAngle: row.bifurcationAngle ?? '—',
    mld: row.mld ?? '—',
    segmentLength: row.segmentLength ?? '—',
    lesionPosition: row.lesionPosition ?? '—',
  }
}

// Saved captures store numbers with their unit baked in (e.g. "58.86 mm"),
// while the live editing state holds bare numbers with the unit shown
// separately — strip it back off when reloading a capture for viewing.
// Most uploaded models are authored in mm, where a fixed 1-2 decimal places
// reads fine. Some source files (e.g. CAD-derived test models) are authored
// in meters instead, where the same measurement is ~1000x smaller — a fixed
// .toFixed(1) rounds it to "0.0", which reads as broken and, worse, makes
// Number(value) === 0 further downstream (e.g. the reference-diameter check
// before highlighting the measured segment), silently skipping real
// behavior. Scale the decimal count to the value's own magnitude instead.

// The lesion's reference vessel must cover at least this many screen pixels
// for the view to count as zoomed in enough.
const MIN_VESSEL_SCREEN_PX = 30

// Keeps a slidable line inside the view, away from the very edges.
function clampLineX(value: number): number {
  return Math.min(Math.max(value, 3), 97)
}

function clampLineY(value: number): number {
  return Math.min(Math.max(value, 8), 92)
}

// Where the scissors brings ① and ② (percent of the view's width), either side
// of the fixed cutting plane.
// Where the depth slider stands until an empty spot of the view has been found.
const DEPTH_SPOT_FALLBACK = { x: 50, y: 25 }

const PROXIMAL_LINE_START_X = 30
const DISTAL_LINE_START_X = 70

function formatMeasurement(value: number): string {
  const abs = Math.abs(value)
  if (abs === 0) return '0'
  if (abs < 0.01) return value.toFixed(6)
  if (abs < 1) return value.toFixed(4)
  if (abs < 100) return value.toFixed(2)
  return value.toFixed(1)
}

function buildParamsFromFrame(frame: LearningContentFrame): Record<ParamKey, string> {
  return {
    upstreamSize: stripUnit(frame.upstreamSize),
    downstreamSize: stripUnit(frame.downstreamSize),
    pa: stripUnit(frame.pa),
    pd: stripUnit(frame.pd),
    parameter: stripUnit(frame.parameter),
    mld: stripUnit(frame.mld),
    mla: stripUnit(frame.mla),
    stenosisRate: stripUnit(frame.stenosisRate),
    avgDiameter: stripUnit(frame.avgDiameter),
    lumenVolume: stripUnit(frame.lumenVolume),
    calcificationVolume: frame.calcificationVolume === '—' ? '' : (frame.calcificationVolume ?? ''),
    bifurcationAngle: stripUnit(frame.bifurcationAngle),
    segmentLength: stripUnit(frame.segmentLength),
    lesionPosition: frame.lesionPosition === '—' ? '' : (frame.lesionPosition ?? ''),
  }
}

function buildSelectedLesionFromFrame(frame: LearningContentFrame): SelectedLesionFormData {
  return {
    lesionProximalDiameter: stripUnit(frame.upstreamSize),
    minVesselDiameter: stripUnit(frame.mld),
    lesionDistalDiameter: stripUnit(frame.downstreamSize),
    minCrossSectionArea: stripUnit(frame.mla),
    stenosisRate: stripUnit(frame.stenosisRate),
    stenosisLength: stripUnit(frame.segmentLength),
    lesionPosition: frame.lesionPosition === '—' ? '' : (frame.lesionPosition ?? ''),
  }
}

type ParamKey = keyof Omit<
  LearningContentFrame,
  'id' | 'dataRecordId' | 'image' | 'fileName' | 'createdAt' | 'viewState'
>

const EMPTY_PARAMS: Record<ParamKey, string> = {
  upstreamSize: '',
  downstreamSize: '',
  pa: '',
  pd: '',
  parameter: '',
  mld: '',
  mla: '',
  stenosisRate: '',
  avgDiameter: '',
  lumenVolume: '',
  calcificationVolume: '',
  bifurcationAngle: '',
  segmentLength: '',
  lesionPosition: '',
}

const EMPTY_SELECTED_LESION: SelectedLesionFormData = {
  lesionProximalDiameter: '',
  minVesselDiameter: '',
  lesionDistalDiameter: '',
  minCrossSectionArea: '',
  stenosisRate: '',
  stenosisLength: '',
  lesionPosition: '',
}

// The small 病変位置 box fits a short word.
const POSITION_SHORT_EN: Record<string, string> = { 近位: 'Prox.', 中間: 'Mid', 遠位: 'Dist.' }

const SELECTED_LESION_FIELDS: {
  key: keyof SelectedLesionFormData
  label: string
  unit: string
  readOnly?: boolean
}[] = [
  // In pairs, in two columns (from the xl width on): 近位径 | 遠位径, 最小血管径 |
  // 最小断面積, 病変位置 on its own, 狭窄率 | 狭窄長.
  { key: 'lesionProximalDiameter', label: '病変近位径', unit: 'mm' },
  { key: 'lesionDistalDiameter', label: '病変遠位径', unit: 'mm' },
  { key: 'minVesselDiameter', label: '最小血管径', unit: 'mm', readOnly: true },
  { key: 'minCrossSectionArea', label: '最小断面積', unit: 'mm²', readOnly: true },
  { key: 'lesionPosition', label: '病変位置', unit: '', readOnly: true },
  { key: 'stenosisRate', label: '狭窄率', unit: '%', readOnly: true },
  { key: 'stenosisLength', label: '狭窄長', unit: 'mm', readOnly: true },
]

// Rounded inward (min up, max down) so the shortened display never claims a
// value is in range when the exact check would reject it.
function formatRangeBound(value: number, bound: 'min' | 'max'): string {
  const scaled = value * 1e4
  const rounded = (bound === 'min' ? Math.ceil(scaled - 1e-9) : Math.floor(scaled + 1e-9)) / 1e4
  return String(rounded)
}

const FFR_INPUT_KEY_BY_FIELD: Partial<Record<keyof SelectedLesionFormData, FfrCubicInputKey>> = {
  lesionProximalDiameter: 'dp',
  lesionDistalDiameter: 'dd',
  minCrossSectionArea: 'a',
  stenosisLength: 'l',
}

function LesionSnapshotPanel({
  proximalDiameter,
  minDiameter,
  distalDiameter,
  stenosisLength,
  shape,
  cutFraction,
  crossSection,
  crossSectionArea,
  depth,
  depthCut,
  isMeasuring,
  awaitingConfirm,
}: {
  proximalDiameter: number
  minDiameter: number
  distalDiameter: number
  stenosisLength: number
  shape: LesionShape | null
  cutFraction: number | null
  crossSection: PlaneOutline | null
  crossSectionArea: number | null
  depth: number | null
  depthCut: LesionProfileSample[][] | null
  isMeasuring: boolean
  awaitingConfirm: boolean
}) {
  const hasShape = proximalDiameter > 0 && minDiameter > 0 && distalDiameter > 0
  return (
    <div className="flex-1">
      <p className="text-base font-semibold text-gray-900">3D狭窄形状プレビュー</p>
      {/* Every state is the same size (the empty one is the same pictures, blank), so
          nothing around it moves when the measurement arrives; a new shape draws in
          from ① to ②. The diagram itself redraws immediately as values change. */}
      {isMeasuring ? (
        <div className="mt-3">
          <VesselShapePlaceholder message="計測中..." />
        </div>
      ) : hasShape ? (
        <motion.div key="shape" {...reveal} className="mt-3">
          <VesselShapeDiagram
            proximalDiameter={proximalDiameter}
            minDiameter={minDiameter}
            distalDiameter={distalDiameter}
            stenosisLength={stenosisLength}
            shape={shape}
            cutFraction={cutFraction}
            crossSection={crossSection}
            crossSectionArea={crossSectionArea}
            depth={depth}
            depthCut={depthCut}
          />
        </motion.div>
      ) : (
        <div className="mt-3">
          <VesselShapePlaceholder
            message={
              awaitingConfirm
                ? '調整が済んだら、「④ 計測」をクリックしてください'
                : '2点の病変位置をクリックして指定してください'
            }
          />
        </div>
      )}
    </div>
  )
}

// A 選択病変 value, glowing when a measurement (or another field) changes it.
function GlowingInput({
  delayMs,
  ...props
}: ComponentProps<'input'> & { value: string; delayMs: number }) {
  const ref = useHighlightOnChange<HTMLInputElement>(props.value, delayMs)
  return <input ref={ref} {...props} />
}

// Opening a saved capture from the list is a navigation to this same route, so the
// page starts afresh for each navigation (its state is read from the location once).
export function LesionAnalysisPage() {
  const { key } = useLocation()
  return <LesionAnalysisPageContent key={key} />
}

function LesionAnalysisPageContent() {
  const navigate = useNavigate()
  const { model, setModel } = useModel3D()
  const [savedSnapshots, setSavedSnapshots] = useState<SavedSnapshot[]>([])
  const location = useLocation()
  const navigationState = location.state as {
    bloodPressure?: string
    annotations?: Annotation[] | null
    cameraState?: CameraState | null
    dataRecordId?: string
    viewFrame?: LearningContentFrame
    // Set when a saved row is reopened with 編集: FFR is calculated again once the
    // lesion has been measured, so the view is as it was when 保存 was clicked.
    restoreFfr?: boolean
    // The name of the saved row that 編集 opened, shown at the top left.
    capturedName?: string
    // The row opened with 編集 has no saved ① ②: they are chosen again.
    pointsNotSaved?: boolean
    // ③ and the values of 計測値 as they were when 保存 was clicked (rows saved from 2026/11/30 on).
    slice?: SavedSliceState
    lesion?: Record<string, string>
  } | null
  const dataRecordId = navigationState?.dataRecordId
  // The folder's saved rows are on their way (shown as such, not as an empty list).
  const [isLoadingSaved, setIsLoadingSaved] = useState(Boolean(dataRecordId))
  // The PDF is being put together (its pictures are being fetched).
  const [isPreparingReport, setIsPreparingReport] = useState(false)
  const viewFrame = navigationState?.viewFrame ?? null
  // A saved frame (保存済みキャプチャ) is shown on its own, the same whether or
  // not a model from an earlier analysis is still in memory: not renamable, and
  // no model info.
  const validModel = !viewFrame && model && model.file instanceof File ? model : null
  const initialBloodPressure = navigationState?.bloodPressure
  const initialAnnotations =
    navigationState?.annotations && navigationState.annotations.length === 2
      ? navigationState.annotations
      : null

  const [activeTool, setActiveTool] = useState<ViewerTool>('rotate')
  // Rotate vs move for the left mouse button while the slice tool is on
  // (activeTool is 'slice' then, so it can't carry that choice itself).
  // The blood flow effect on the vessel: off until the user switches it on (Aki 12/16).
  const [flowOn, setFlowOn] = useState(false)
  const [slicePan, setSlicePan] = useState(false)
  // Whether the scissors has put the model in place with ① and ② on the cross.
  // From then on the model can no longer be turned or moved, only zoomed and
  // slid away from the viewer by up to 6 mm (depth, 0 to 100, 0 where it was put).
  const [sliceAligned, setSliceAligned] = useState(false)
  const [depth, setDepth] = useState(0)
  // The cutting line (the vertical blue line) stands at the narrowest cut of the
  // lesion and cannot be moved; the model is held under it. Percent of the
  // view's width, 50 being the middle until that is known, and where along the
  // lesion's centre line it cuts (0 at ① to 1 at ②, null outside it), drawn in
  // the shape block as well.
  const [cutX, setCutX] = useState(50)
  // The horizontal line can be slid up and down; the vessel under its crossing
  // with the cutting line is the one that is cut. Percent of the view's height.
  const [lineY, setLineY] = useState(50)
  // Where the cutting plane shows on the screen. It is fixed to the model, so
  // the depth slider and the zoom move it across the view; null until known.
  const [cutScreenX, setCutScreenX] = useState<number | null>(null)
  const lineX = cutScreenX ?? cutX
  const [cutFraction, setCutFraction] = useState<number | null>(null)
  // The narrowest cut of the lesion between ① and ②, in the model's own space.
  // The cutting line is kept there, and cannot be moved off it.
  const [narrowestWorld, setNarrowestWorld] = useState<[number, number, number] | null>(null)
  const [isSavingHistory, setIsSavingHistory] = useState(false)
  const [sliceCrossSectionArea, setSliceCrossSectionArea] = useState<number | null>(null)
  // The shape of that cut, drawn under the diagram in the shape block.
  const [sliceOutline, setSliceOutline] = useState<PlaneOutline | null>(null)
  // The lesion cut lengthwise at the depth slider's depth, drawn in the shape block.
  const [sliceLengthwise, setSliceLengthwise] = useState<LesionProfileSample[][] | null>(null)
  // The vessel's diameter where each slidable line (through ① and ②) cuts it.
  const [lineDiameters, setLineDiameters] = useState<{ proximal: number | null; distal: number | null }>({
    proximal: null,
    distal: null,
  })
  const [cameraState, setCameraState] = useState<CameraState | null>(
    navigationState?.cameraState ?? null,
  )
  const [isAnnotating, setIsAnnotating] = useState(false)
  // The hint after 計測 (Aki 11/26): enter the blood pressure and calculate the FFR. Closed for the
  // measurement it was closed on; a new measurement shows it again.
  const [closedHintFor, setClosedHintFor] = useState<string | null>(null)
  // Where the depth slider stands in the 3D view (percent of its width and height).
  const [depthSpot, setDepthSpot] = useState<{ x: number; y: number } | null>(null)
  // The slider can be dragged by its grip (Aki 12/16); where the user has put it, it stays (until ③
  // is left), and the automatic spot is no longer looked for.
  const depthBoxRef = useRef<HTMLDivElement>(null)
  const depthDragRef = useRef<{ dx: number; dy: number } | null>(null)
  const depthMovedRef = useRef(false)
  const [depthDragging, setDepthDragging] = useState(false)
  // How far along the steps of the work the user is, for the control that glows next:
  // the depth slider has been used (4 done), ④ 計測 was clicked once the vessel was aligned
  // (5 done).
  const [depthTouched, setDepthTouched] = useState(false)
  // The depth at which the notice about the depth slider was closed: it comes back when
  // the slider is moved and the section is still outside the vessel.
  const [depthNoticeClosedAt, setDepthNoticeClosedAt] = useState<number | null>(null)
  // 測定範囲を更新 was just clicked: the slider glows until it is moved (Aki, 11/19).
  const [depthPrompted, setDepthPrompted] = useState(false)
  const [rangeUpdated, setRangeUpdated] = useState(false)
  const [isDraggingPoint, setIsDraggingPoint] = useState(false)
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  // The horizontal line stands where ① and ② are (they are always on it), so it
  // follows the model when the camera moves; the set height is only where it is
  // asked to be.
  const rowY = annotations.length === 2 ? (annotations[0].y + annotations[1].y) / 2 : lineY
  // Key of the point pair the user last corrected with the manual swap
  // button, so a Jev tiebreak already in flight for that exact pair doesn't
  // land afterward and silently flip the order back — the swap button is
  // the user overriding Jev, not the other way around. A genuinely new pair
  // of points always gets a new generateId()-based key, so this never needs
  // to be reset for a fresh placement.
  const manualSwapPairRef = useRef<string | null>(null)
  const [measurement, setMeasurement] = useState<FfrResult | null>(null)
  const [bloodPressure, setBloodPressure] = useState(
    initialBloodPressure ?? (viewFrame ? stripUnit(viewFrame.pa) : ''),
  )
  const [params, setParams] = useState<Record<ParamKey, string>>(
    viewFrame ? buildParamsFromFrame(viewFrame) : EMPTY_PARAMS,
  )
  const [selectedLesion, setSelectedLesion] = useState<SelectedLesionFormData>(
    viewFrame ? buildSelectedLesionFromFrame(viewFrame) : EMPTY_SELECTED_LESION,
  )
  const [snapshotImage, setSnapshotImage] = useState<string | null>(viewFrame?.image ?? null)
  const [isMeasuring, setIsMeasuring] = useState(Boolean(initialAnnotations))
  // The model's own outline between ① and ② from the last measurement, drawn in
  // the stenosis diagram; null when it could not be taken from the 3D model.
  const [lesionShape, setLesionShape] = useState<LesionShape | null>(null)
  const [isCalculatingFfr, setIsCalculatingFfr] = useState(false)
  // A saved row is being reopened with 編集 (its model may have to be fetched).
  const [isOpeningSaved, setIsOpeningSaved] = useState(false)
  const [pendingFfrRestore, setPendingFfrRestore] = useState(Boolean(navigationState?.restoreFfr))
  // ③ and the values are to come back first (see the effect below); the FFR is calculated after them.
  const [pendingSliceRestore, setPendingSliceRestore] = useState(
    Boolean(initialAnnotations && (navigationState?.slice || navigationState?.lesion)),
  )
  const sliceRestoreStageRef = useRef<'values' | 'aligning' | 'applying'>('values')
  const { toast, showToast, dismissToast } = useToast()
  const { language } = useLanguage()
  // A row without saved ① ② was opened with 編集: say so, once, and where to go on.
  useEffect(() => {
    if (navigationState?.pointsNotSaved) {
      showToast(POINTS_NOT_SAVED, 'info', { durationMs: 7000 })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [isEditingTitle, setIsEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState(validModel?.studyName ?? '')
  const [isInfoOpen, setIsInfoOpen] = useState(false)
  const { isDismissed: isLesionHintDismissed, dismiss: dismissLesionHint } =
    useGuidanceDismissed('lesion-selection-hint')
  // The depth slider is put in an empty spot near the middle of the view (Aki 11/26), found again each
  // time ③ is on, when the points are measured again, when the FFR result comes (it colours the
  // vessel, Aki 12/16) and when the view is zoomed or resized: after the model has settled, and not
  // while the slider itself is being used.
  const hasFfrResult = measurement !== null
  useEffect(() => {
    if (activeTool !== 'slice') {
      setDepthSpot(null)
      depthMovedRef.current = false
      return
    }
    const place = () => {
      if (depthMovedRef.current) return
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      // Also off the hints that lie on the view (tagged data-slider-avoid).
      const view = document.querySelector('canvas')?.getBoundingClientRect()
      const avoid = view
        ? [...document.querySelectorAll('[data-slider-avoid]')].map((element) => {
            const r = element.getBoundingClientRect()
            return { x: r.left - view.left, y: r.top - view.top, width: r.width, height: r.height }
          })
        : []
      const spot = canvasRef.current?.findFreeSpot({ width: 5.5 * rem, height: 16.5 * rem }, avoid)
      if (spot) setDepthSpot(spot)
    }
    const timer = window.setTimeout(place, 500)
    window.addEventListener('resize', place)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('resize', place)
    }
  }, [activeTool, rangeUpdated, sliceAligned, cameraState, hasFfrResult])
  // The vessel between ① and ② is the colour of the FFR scale at the FFR, the colour the triangle
  // on the bar points at (Aki 12/16), and follows the value when it changes.
  const shownFfr = measurement?.ffrValue
  useEffect(() => {
    if (typeof shownFfr === 'number' && Number.isFinite(shownFfr)) {
      canvasRef.current?.setSegmentColor(ffrColor(shownFfr))
    }
  }, [shownFfr])
  // The blood flow (Aki 11/25, 11/26; removed 12/15; back 12/16 as a switch, off to begin with):
  // light-blue streamlines run along the whole vessel the two points are on, only after the FFR has
  // been measured and only while the switch is on. Not on a saved capture, which is a picture.
  useEffect(() => {
    const ffr = measurement?.ffrValue
    const on =
      flowOn &&
      !viewFrame &&
      annotations.length === 2 &&
      selectedLesion.stenosisRate !== '' &&
      typeof ffr === 'number' &&
      Number.isFinite(ffr)
    canvasRef.current?.setFlow(on ? { ffr } : null)
  }, [flowOn, annotations, selectedLesion.stenosisRate, measurement, viewFrame])
  // The hint over ③ goes for good once ③ has been used; the one inside ③ once it is closed.
  const { isDismissed: isSliceHintDismissed, dismiss: dismissSliceHint } =
    useGuidanceDismissed('slice-mode-hint')
  const { isDismissed: isAdjustHintDismissed, dismiss: dismissAdjustHint } =
    useGuidanceDismissed('adjust-mode-hint')
  useEffect(() => {
    if (activeTool === 'slice' && !isSliceHintDismissed) dismissSliceHint()
  }, [activeTool, isSliceHintDismissed, dismissSliceHint])

  const canvasRef = useRef<ModelCanvasHandle>(null)
  const canvasAreaRef = useRef<HTMLDivElement>(null)
  // The FFR card is placed from where ① and ② are now, so it follows the lesion
  // when the view turns or zooms, and never sits on either point.
  const ffrPlacement = useFfrCardPlacement(
    canvasAreaRef,
    measurement && annotations.length === 2
      ? { x: (annotations[0].x + annotations[1].x) / 2, y: (annotations[0].y + annotations[1].y) / 2 }
      : null,
    annotations,
  )
  const [isFullscreen, setIsFullscreen] = useState(false)

  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange)
  }, [])

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen()
    } else {
      void canvasAreaRef.current?.requestFullscreen()
    }
  }

  // Once the user has actually started (or already has) a lesion selection,
  // they've found the button — showing the hint again on a future upload
  // would just be nagging, so this dismissal is permanent, not per-session.
  useEffect(() => {
    if ((isAnnotating || annotations.length > 0) && !isLesionHintDismissed) {
      dismissLesionHint()
    }
  }, [isAnnotating, annotations.length, isLesionHintDismissed, dismissLesionHint])

  useEffect(() => {
    if (!dataRecordId) return
    // Every row saved in this folder (not just the first page of 25), without the
    // pictures, which are what makes a row heavy.
    loadWithoutPictures((columns) =>
      databaseService.listAll<LearningContentFrameRow>('learning_content_frames', [
        Query.equal('dataRecordId', dataRecordId),
        ...columns,
      ]),
    )
      .then(({ rows }) => setSavedSnapshots(rows.map(toSavedSnapshot)))
      .catch((error) => {
        console.error(error)
        showToast(LOAD_FAILED, 'error')
      })
      .finally(() => setIsLoadingSaved(false))
  }, [dataRecordId])

  useEffect(() => {
    if (!initialAnnotations) return
    const startingAnnotations = initialAnnotations

    if (startingAnnotations.some((annotation) => !annotation.worldPoint)) {
      setAnnotations(startingAnnotations)
      measureLesion(startingAnnotations[0], startingAnnotations[1])
      return
    }
    const expectedTarget = cameraState?.target ?? null

    const POLL_INTERVAL_MS = 100
    const MAX_ATTEMPTS_BEFORE_GIVING_UP = 100
    const TARGET_EPSILON = 0.01
    let attempt = 0
    let timeoutId: ReturnType<typeof setTimeout>

    function cameraSettled() {
      if (!expectedTarget) return true
      const currentTarget = canvasRef.current?.getCameraState()?.target
      if (!currentTarget) return false
      return expectedTarget.every(
        (value, index) => Math.abs(value - currentTarget[index]) < TARGET_EPSILON,
      )
    }

    function projectAll() {
      return startingAnnotations.map((annotation) => {
        const projected = annotation.worldPoint
          ? canvasRef.current?.projectWorldPoint(annotation.worldPoint)
          : null
        return projected ? { ...annotation, x: projected.x, y: projected.y } : null
      })
    }

    // The model is on the screen once a ray through a point's spot hits it: measuring
    // before that (a model just fetched for a 編集 from the folder's list) finds no vessel.
    function modelReady(points: ({ x: number; y: number } | null)[]) {
      return points.every(
        (point) => point !== null && canvasRef.current?.getWorldPoint(point.x, point.y) != null,
      )
    }

    function tryProject() {
      const projected = projectAll()
      if (projected.every((point) => point !== null) && cameraSettled() && modelReady(projected)) {
        const updated = projected as Annotation[]
        setAnnotations(updated)
        measureLesion(updated[0], updated[1])
        return
      }
      attempt += 1
      if (attempt < MAX_ATTEMPTS_BEFORE_GIVING_UP) {
        timeoutId = setTimeout(tryProject, POLL_INTERVAL_MS)
      } else if (projected.every((point) => point !== null)) {
        const updated = projected as Annotation[]
        setAnnotations(updated)
        measureLesion(updated[0], updated[1])
      } else {
        setAnnotations(startingAnnotations)
        measureLesion(startingAnnotations[0], startingAnnotations[1])
      }
    }
    timeoutId = setTimeout(tryProject, POLL_INTERVAL_MS)
    return () => clearTimeout(timeoutId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // After 編集, once the lesion is measured again, the FFR is calculated as it was.
  useEffect(() => {
    if (!pendingFfrRestore || pendingSliceRestore || isMeasuring || measurement) return
    if (selectedLesion.stenosisRate === '' || bloodPressure.trim() === '') return
    setPendingFfrRestore(false)
    handleCalculateFfr()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingFfrRestore, pendingSliceRestore, isMeasuring, measurement, selectedLesion.stenosisRate])

  // After 編集, the cross-section comes back exactly as it was saved (Aki 11/30), once the lesion
  // has been measured again: first the values of 計測値 as they were shown (a value corrected by hand
  // included), then ③ with its aligned view, zoom and depth. The saved camera is put back as it was
  // (the scissors' own move to the aligned view is stopped), so the cutting plane, the depth and
  // the cross-section are the saved ones. Rows saved before have neither and open as they did.
  useEffect(() => {
    if (!pendingSliceRestore || sliceRestoreStageRef.current === 'applying') return
    if (sliceRestoreStageRef.current === 'values') {
      if (isMeasuring || selectedLesion.stenosisRate === '') return
      if (navigationState?.lesion) {
        applySelectedLesion({ ...selectedLesion, ...navigationState.lesion } as SelectedLesionFormData, true)
      }
      if (navigationState?.slice?.active) {
        sliceRestoreStageRef.current = 'aligning'
        handleToolChange('slice')
        if (navigationState.slice.pan) setSlicePan(true)
        return
      }
      setPendingSliceRestore(false)
      return
    }
    // ③ is on and the scissors has started to align the view: once that move has ended, the depth
    // and the zoom are put back as the user had them.
    if (activeTool !== 'slice' || !sliceAligned) return
    sliceRestoreStageRef.current = 'applying'
    const slice = navigationState?.slice
    const camera = navigationState?.cameraState
    const finish = () => {
      if (slice) {
        setDepth(slice.depth)
        setDepthTouched(slice.depthTouched)
        setRangeUpdated(slice.rangeUpdated)
      }
      setPendingSliceRestore(false)
    }
    if (slice && camera && canvasRef.current) {
      void canvasRef.current.restoreSliceView(camera, slice.depth / 100).then(finish, finish)
    } else {
      finish()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSliceRestore, isMeasuring, selectedLesion.stenosisRate, activeTool, sliceAligned])

  // Never hold the FFR back for ever: if the saved view cannot be put back, go on without it.
  useEffect(() => {
    if (!pendingSliceRestore) return
    const timer = window.setTimeout(() => setPendingSliceRestore(false), 30_000)
    return () => window.clearTimeout(timer)
  }, [pendingSliceRestore])

  // Re-projects any annotation that has a 3D anchor point back onto the
  // screen from the camera's current position — called both continuously
  // while the camera moves (so points stay pinned to the mesh instead of
  // visibly drifting during a rotate/pan) and on container resize.
  function syncAnnotationPositions() {
    setAnnotations((prev) =>
      prev.map((annotation) => {
        if (!annotation.worldPoint) return annotation
        const projected = canvasRef.current?.projectWorldPoint(annotation.worldPoint)
        if (!projected) return annotation
        return { ...annotation, x: projected.x, y: projected.y }
      }),
    )
  }

  useEffect(() => {
    const container = canvasAreaRef.current
    if (!container) return
    const observer = new ResizeObserver(syncAnnotationPositions)
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  // The points as of the last render, for the line measurement a frame later.
  const annotationsRef = useRef(annotations)
  const lineFrameRef = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (lineFrameRef.current !== null) cancelAnimationFrame(lineFrameRef.current)
    },
    [],
  )
  const lineMeasuredKeyRef = useRef('')
  // Where ① and ② were when the colour on the vessel was last painted.
  const paintedEndsRef = useRef('')
  const draggingLineRef = useRef<'proximal' | 'distal' | null>(null)
  const draggingRowRef = useRef(false)
  // Whether ① and ② were actually moved by the horizontal line being dragged.
  const rowMovedPointsRef = useRef(false)
  const activeToolRef = useRef(activeTool)
  // Whether the last check found the view zoomed in enough, so the hint only
  // shows when that changes to "not enough", not on every camera move.
  const zoomOkRef = useRef(true)
  const zoomCheckTimerRef = useRef<number | null>(null)

  const selectedLesionRef = useRef(selectedLesion)
  useEffect(() => {
    selectedLesionRef.current = selectedLesion
  }, [selectedLesion])

  useEffect(() => {
    activeToolRef.current = activeTool
    if (zoomCheckTimerRef.current !== null) {
      window.clearTimeout(zoomCheckTimerRef.current)
      zoomCheckTimerRef.current = null
    }
    if (activeTool === 'slice') {
      // After the scissors' automatic move has finished, tell the user if the
      // view is too far out.
      zoomOkRef.current = true
      zoomCheckTimerRef.current = window.setTimeout(() => checkZoom(), 800)
    }
    // checkZoom only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTool])

  // Each line goes through its point, so re-measure whenever a point moves on
  // screen: placed, dragged, slid, swapped, or the model moved.
  useEffect(() => {
    annotationsRef.current = annotations
    if (activeTool === 'slice') scheduleLineMeasure()
    // scheduleLineMeasure only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTool, annotations])

  // While slicing with two points chosen (whether they were there when the
  // scissors was clicked or placed afterwards), the model is moved so ① and ②
  // sit where the vertical lines cross the horizontal one, and held there. The
  // hold ends when the scissors is turned off or the points are cleared.
  useEffect(() => {
    if (activeTool !== 'slice') return
    if (annotations.length !== 2) {
      if (sliceAligned) {
        canvasRef.current?.setDepth(0)
        setDepth(0)
        setCutX(50)
        setLineY(50)
        setNarrowestWorld(null)
        setSliceAligned(false)
      }
      return
    }
    if (sliceAligned) return
    alignSliceView(annotations[0], annotations[1])
    // alignSliceView only reads refs and sets state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTool, annotations, sliceAligned])

  // The colour on the vessel runs from ① to ② (Aki 12/16), so when a point is slid along the vessel
  // (the lines in ③, or the horizontal line) the colour is painted again between the points as they
  // are now, once they have stopped moving.
  const resultShown = measurement !== null
  useEffect(() => {
    if (!resultShown || annotations.length !== 2) return
    const key = annotations.map((point) => point.worldPoint?.join(',') ?? '').join('|')
    if (key === paintedEndsRef.current) return
    const timer = window.setTimeout(paintMeasuredStretch, 200)
    return () => window.clearTimeout(timer)
    // paintMeasuredStretch reads what the dependencies below hold.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultShown, annotations])

  if (!validModel && !viewFrame) {
    return <Navigate to="/data/3d-analysis" state={{ dataRecordId }} replace />
  }

  // Measures the vessel where each line sits, at ① and ② (at most once per
  // frame, since the camera can change many times a frame while the model is
  // moved). Projects the points afresh, as the camera may have moved since.
  function measureLines() {
    const canvas = canvasRef.current
    const [proximal, distal] = annotationsRef.current
    if (!canvas || !proximal || !distal) return
    // The two diameters are the ends of the same centre-line measurement that
    // 測定範囲を更新 makes, so the lines show exactly the numbers the list will get.
    // They do not depend on the view, so they are only measured again when a
    // point has really moved on the vessel, not each time the model is turned.
    const key = [proximal, distal].map((point) => point.worldPoint?.join(',') ?? '').join('|')
    if (key === lineMeasuredKeyRef.current) return
    lineMeasuredKeyRef.current = key
    const sweep =
      proximal.worldPoint && distal.worldPoint
        ? canvas.measureLesionSweep(proximal.worldPoint, distal.worldPoint)
        : null
    setLineDiameters({
      proximal: sweep?.proximalDiameter ?? null,
      distal: sweep?.distalDiameter ?? null,
    })
    setNarrowestWorld(sweep?.narrowestWorld ?? null)
  }

  function scheduleLineMeasure() {
    if (lineFrameRef.current !== null) return
    lineFrameRef.current = requestAnimationFrame(() => {
      lineFrameRef.current = null
      if (activeToolRef.current === 'slice') measureLines()
    })
  }

  // The reference vessel (average of the lesion's proximal and distal
  // diameters) should cover at least this many screen pixels, or the view is
  // too far out for the picking and the diameter lines to be accurate.
  function checkZoom() {
    const proximal = Number(selectedLesionRef.current.lesionProximalDiameter)
    const distal = Number(selectedLesionRef.current.lesionDistalDiameter)
    if (!(proximal > 0) || !(distal > 0)) return
    const pixelsPerUnit = canvasRef.current?.getPixelsPerUnit()
    if (!pixelsPerUnit) return
    const enough = ((proximal + distal) / 2) * pixelsPerUnit >= MIN_VESSEL_SCREEN_PX
    if (!enough && zoomOkRef.current) {
      showToast(ZOOM_IN_FOR_ACCURACY, 'info', { durationMs: 4000 })
    }
    zoomOkRef.current = enough
  }

  function handleCameraChange(state: CameraState) {
    setCameraState(state)
    if (activeToolRef.current === 'slice') checkZoom()
  }

  // A coronary tree is tens of millimetres across. Anything under 1 unit is
  // almost certainly a model exported in metres, which makes every measured
  // value 1000 times too small and so outside the trained ranges.
  function handleModelSize(maxDimension: number) {
    if (maxDimension < MIN_MODEL_SIZE_UNITS) {
      showToast(MODEL_LOOKS_LIKE_METRES, 'error', { persistent: true })
    }
  }

  function handleLinePointerDown(which: 'proximal' | 'distal', event: PointerEvent<HTMLDivElement>) {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    draggingLineRef.current = which
  }

  // Sliding a line moves its point (① or ②) along the vessel to where the line
  // now is, so the two never part, and always onto the horizontal line, so the
  // point stays at the crossing; where the vessel is not on that line at that
  // place, the point stays put. The diameter fields are not written here: the line's own cut
  // is a different measurement from the one along the vessel that 測定範囲を更新
  // makes, and writing it made the values jump when that button was clicked.
  // On release the lesion is measured again, exactly as that button does.
  function handleLinePointerMove(event: PointerEvent<HTMLDivElement>) {
    const which = draggingLineRef.current
    const bounds = canvasAreaRef.current?.getBoundingClientRect()
    const canvas = canvasRef.current
    const point = annotations[which === 'proximal' ? 0 : 1]
    if (!which || !bounds || !canvas || !point) return
    const x = clampLineX(((event.clientX - bounds.left) / bounds.width) * 100)
    // Only on the point's own row (the horizontal line it was put on), and on
    // the surface nearest the point's own, so it keeps to its own vessel.
    const result = canvas.measureDiameterAtScreenX(x, point.y, {
      onlyThatRow: true,
      near: point.worldPoint,
    })
    const onScreen = result && canvas.projectWorldPoint(result.point)
    if (!result || !onScreen) return
    setAnnotations((prev) =>
      prev.map((annotation) =>
        annotation.id === point.id
          ? { ...annotation, x: onScreen.x, y: point.y, worldPoint: result.point }
          : annotation,
      ),
    )
  }

  function handleLinePointerUp(event: PointerEvent<HTMLDivElement>) {
    const wasDragging = draggingLineRef.current !== null
    draggingLineRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (!wasDragging) return
    // A slide can carry ① past ②. Put the nearer one first again, then measure
    // the lesion again between the points as they are now, so the fields (and
    // the lines' labels) match what 測定範囲を更新 would give.
    const ordered = keepNearerFirst(annotations)
    if (ordered[0] !== annotations[0]) setAnnotations(ordered)
    if (selectedLesion.stenosisRate !== '') measureLesion(ordered[0], ordered[1])
  }

  // The horizontal line slides up and down; the cut is taken under wherever it
  // crosses the cutting line.
  function handleRowLinePointerDown(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    draggingRowRef.current = true
  }

  // ① and ② always stay at the crossings of their vertical lines and the
  // horizontal line, so they are put on the vessel at the new height, each on
  // its own vertical line; where the vessel does not reach that height at either
  // of them, the line stays where it was.
  function handleRowLinePointerMove(event: PointerEvent<HTMLDivElement>) {
    const bounds = canvasAreaRef.current?.getBoundingClientRect()
    const canvas = canvasRef.current
    if (!draggingRowRef.current || !bounds) return
    const y = clampLineY(((event.clientY - bounds.top) / bounds.height) * 100)
    if (annotations.length !== 2 || !canvas) {
      setLineY(y)
      return
    }
    const moved = annotations.map((point) => {
      if (!point.worldPoint) return null
      const result = canvas.measureDiameterAtScreenX(point.x, y, { onlyThatRow: true, near: point.worldPoint })
      const onScreen = result && canvas.projectWorldPoint(result.point)
      return result && onScreen ? { ...point, x: onScreen.x, y: onScreen.y, worldPoint: result.point } : null
    })
    if (moved.some((point) => point === null)) return
    setAnnotations(moved as Annotation[])
    rowMovedPointsRef.current = true
    setLineY(y)
  }

  function handleRowLinePointerUp(event: PointerEvent<HTMLDivElement>) {
    const movedPoints = rowMovedPointsRef.current
    rowMovedPointsRef.current = false
    draggingRowRef.current = false
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    // The points moved along the vessel, so measure the lesion between them
    // again, as the vertical lines do.
    if (movedPoints && annotations.length === 2 && selectedLesion.stenosisRate !== '') {
      measureLesion(annotations[0], annotations[1])
    }
  }

  // Moves the model so ① and ② land on the lines' starting positions with the
  // vessel between them running left to right, so the cross is on the lesion
  // between them (the lines follow the points from then on), then locks it.
  function alignSliceView(first: Annotation, second: Annotation) {
    if (!first.worldPoint || !second.worldPoint) return
    const aligned = canvasRef.current?.alignViewToVessel(
      first.worldPoint,
      second.worldPoint,
      PROXIMAL_LINE_START_X,
      DISTAL_LINE_START_X,
    )
    if (!aligned) return
    setDepth(0)
    setCutX(50)
    setLineY(50)
    setSliceAligned(true)
  }

  // Up takes the model away from the viewer, by 6 mm at most; the bottom is where
  // the scissors put it.
  function handleDepthChange(value: number) {
    setDepth(value)
    setDepthTouched(true)
    setDepthPrompted(false)
    canvasRef.current?.setDepth(-value / 100)
  }

  // Leaves ③ (the slice mode), keeping the drag mode in use. The model goes back from any
  // depth it was slid to, and is released.
  function leaveSlice() {
    canvasRef.current?.setDepth(0)
    setDepth(0)
    setCutX(50)
    setLineY(50)
    setCutFraction(null)
    setNarrowestWorld(null)
    setSliceAligned(false)
    setDepthTouched(false)
    setDepthPrompted(false)
    setRangeUpdated(false)
    setLineDiameters({ proximal: null, distal: null })
    lineMeasuredKeyRef.current = ''
    const back: ViewerTool = slicePan ? 'pan' : 'rotate'
    setActiveTool(back)
    canvasRef.current?.setTool(back)
  }

  // Back to a step (Aki 11/25: each step can be gone back to): ③ is left, the measured
  // values go, and the points after the first `keep` are taken away, so the next point is
  // chosen again. The view (turn, position, zoom) stays where it is.
  function backToPoints(keep: number) {
    if (activeTool === 'slice') leaveSlice()
    setRangeUpdated(false)
    setDepthTouched(false)
    setDepthNoticeClosedAt(null)
    setAnnotations((prev) => prev.slice(0, keep))
    setMeasurement(null)
    setParams(EMPTY_PARAMS)
    setSelectedLesion(EMPTY_SELECTED_LESION)
    setLesionShape(null)
    setSnapshotImage(null)
    canvasRef.current?.clearSelection()
    paintedEndsRef.current = ''
    setIsAnnotating(true)
  }

  // A click on a step of the bar (Aki 11/25): ① and ② choose the start and the end of the
  // lesion, ③ lays the vessel along the lines to adjust it, ④ measures.
  function handleStep(step: WorkStep) {
    if (step === 1) {
      if (annotations.length === 0) setIsAnnotating((value) => !value)
      else backToPoints(0)
      return
    }
    if (step === 2) {
      if (annotations.length === 1) setIsAnnotating(true)
      else if (annotations.length === 2) backToPoints(1)
      return
    }
    if (step === 3) {
      if (annotations.length !== 2) return
      if (activeTool !== 'slice') handleToolChange('slice')
      else setRangeUpdated(false)
      return
    }
    if (annotations.length !== 2) return
    if (sliceAligned) setRangeUpdated(true)
    // Aki, 11/19: the slider glows every time this is clicked; the hint only when the
    // 奥行き line is outside (it is shown again even if it was closed before).
    setDepthPrompted(true)
    setDepthNoticeClosedAt(null)
    handleUpdateSelectedLesion()
  }

  function handleToolChange(tool: ViewerTool) {
    if (activeTool === 'slice') {
      if (tool === 'slice') {
        leaveSlice()
        return
      }
      // The model is held where the scissors put it; the rotate / move choice
      // only matters again once it is released.
      if (sliceAligned) return
      // Without that hold, the rotate / move button keeps working while
      // slicing: the model is what moves under the fixed crosshair, so the
      // user can choose between turning it and sliding it.
      setSlicePan(tool === 'pan')
      canvasRef.current?.setTool(tool)
      return
    }
    if (tool === 'slice') {
      // Slice mode keeps whichever of rotate / move was already active. The
      // effect above moves and locks the model once two points are chosen.
      setSlicePan(activeTool === 'pan')
      setActiveTool('slice')
      return
    }
    setActiveTool(tool)
    canvasRef.current?.setTool(tool)
  }

  // 回転 / 移動 under ① (Aki 11/25): stop choosing a point, and turn or move the model by
  // dragging; ① / ② go back to choosing.
  function handleViewTool(tool: 'rotate' | 'pan') {
    setIsAnnotating(false)
    handleToolChange(tool)
  }

  async function handleDeleteSnapshot(id: string) {
    const target = savedSnapshots.find((snapshot) => snapshot.id === id)
    if (target && !target.isDraft) {
      try {
        await databaseService.remove('learning_content_frames', id)
      } catch (error) {
        console.error(error)
        showToast(DELETE_FAILED, 'error')
        return
      }
    }
    setSavedSnapshots((prev) => prev.filter((snapshot) => snapshot.id !== id))
  }

  // 編集 on a row of the list: the 3D model comes back as it was when 保存 was
  // clicked (① ②, camera, blood pressure) to continue from there. A row saved
  // without that state (an older row, or a database without the viewState column) is
  // edited the same way as a new one (Aki 11/25): the folder's model is loaded with the
  // blood pressure of the row, and ① ② are chosen again. Only a folder that has no stored
  // model leaves the row to be opened as a saved capture (保存済みキャプチャ).
  async function handleOpenSnapshot(snapshot: SavedSnapshot) {
    setIsOpeningSaved(true)
    try {
      const row = await databaseService.get<LearningContentFrameRow>(
        'learning_content_frames',
        snapshot.id,
      )
      if (dataRecordId) {
        // The model already on this page is the folder's; from a saved capture the
        // folder's stored file is loaded again.
        let ready = Boolean(validModel)
        if (!ready) {
          const record = await databaseService.get<Models.Row & Omit<DataRecord, 'id'>>(
            'data_records',
            dataRecordId,
          )
          if (record.modelFileId) {
            const file = await fetchFolderModelFile({
              file: record.file,
              modelFileId: record.modelFileId,
            })
            setModel(createModel3DFile(file, { folder: '２D心弁解析', studyName: record.category }))
            ready = true
          }
        }
        if (ready) {
          navigate(location.pathname, { state: editStateForRow(row, dataRecordId) })
          return
        }
      }
      const { $id, $createdAt, ...rest } = row
      navigate(location.pathname, {
        state: { dataRecordId, viewFrame: { id: $id, createdAt: $createdAt, ...rest } },
      })
    } catch (error) {
      console.error(error)
      showToast(LOAD_FAILED, 'error')
    } finally {
      setIsOpeningSaved(false)
    }
  }

  // Colours the vessel between ① and ② as they are now, and notes where, so that it is only done
  // again when a point has moved (see the effect below).
  function paintMeasuredStretch() {
    const [first, second] = annotations
    const referenceDiameter = Number(params.avgDiameter)
    if (!first || !second || !(referenceDiameter > 0)) return
    paintedEndsRef.current = [first, second].map((point) => point.worldPoint?.join(',') ?? '').join('|')
    canvasRef.current?.highlightSegment(
      first.x,
      first.y,
      second.x,
      second.y,
      referenceDiameter,
      first.worldPoint && second.worldPoint ? [first.worldPoint, second.worldPoint] : undefined,
    )
  }

  function handleBloodPressureChange(value: string) {
    setBloodPressure(value)
    setMeasurement(null)
  }

  function captureSnapshotAfterRender(point: { x: number; y: number }): Promise<void> {
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const snapshot = canvasRef.current?.capture()
          if (!snapshot) {
            resolve()
            return
          }
          createAnnotatedSnapshot(snapshot, point)
            .then(setSnapshotImage)
            .catch(() => setSnapshotImage(snapshot))
            .finally(resolve)
        })
      })
    })
  }

  // Raycasting a single pixel is noisy — it can snap onto a thin nearby
  // structure instead of the intended vessel wall, reading a fraction of the
  // real width a few pixels away (confirmed by sweeping measureVesselWidth
  // along a branch: 0.032 at one pixel row, 0.008 one row down). Average
  // several samples near the point instead of trusting a single one.
  function averageVesselWidth(canvas: ModelCanvasHandle, points: PercentPoint[]): number | null {
    const widths = points
      .map((point) => canvas.measureVesselWidth(point.x, point.y))
      .filter((width): width is number => width != null)
    if (widths.length === 0) return null
    return widths.reduce((sum, width) => sum + width, 0) / widths.length
  }

  // ① must always be the near-heart side and ② the far side. Screen position
  // (e.g. whichever point is higher on screen) isn't a reliable stand-in for
  // that — it flips as soon as the vessel curves or the camera rotates.
  //
  // Local vessel width at the two points is a weak signal too: the two
  // boundary points of a lesion are usually placed on healthy vessel of
  // near-identical caliber either side of the narrowing, so there's often no
  // real width difference between them to compare, and comparing anyway just
  // amplifies raycasting noise into a wrong answer. The reliable signal is
  // topology: the path along the model from the heart is shorter to the true
  // proximal point, whatever the camera (canvas.nearerToHeart). When the
  // paths can't tell the points apart (e.g. on two branches equally far out),
  // fall back to a walk on screen: walking away from the true proximal point
  // (continuing past it, away from the other point) runs into the wider trunk;
  // walking away from the true distal point runs off the end of a branch.
  // canvas.determineProximalPoint does that walk. It covers a fixed share of
  // the view, so zoomed in it sees only a few millimetres of vessel, which is
  // why it is no longer the first choice. Only fall back to the width
  // comparison (which at least sometimes helps when the walk itself is
  // inconclusive, e.g. both points sit deep inside one long uniform segment)
  // if the walk can't decide.
  //
  // When even that's inconclusive, order synchronously with the width
  // fallback (so placement never blocks on a network call) and kick off a
  // Jev tiebreak in the background — if it comes back with a confident,
  // different answer, correct the order in place once it lands.
  function orderByHeartProximity(points: Annotation[]): Annotation[] {
    if (points.length !== 2) return points
    const canvas = canvasRef.current
    if (!canvas) return points
    const [first, second] = points
    // The user has already told us which of these two is proximal via the
    // swap button — respect that even if they then drag a point and this
    // re-runs, rather than letting a fresh geometric read quietly flip it
    // back. Only an actual new pair of points (new generateId()s) escapes
    // this lock.
    if (manualSwapPairRef.current === pointPairKey(first.id, second.id)) return points

    const byPath = orderByHeartPath(points)
    if (byPath) return byPath

    const result = canvas.determineProximalPoint(first.x, first.y, second.x, second.y)
    // Ask for the AI tiebreak whenever both points resolved on the mesh at
    // all — not only when the geometric walk itself came back undecided.
    // Near a bifurcation, a branch can start out locally wider than the
    // trunk right at its own root before tapering further out, so the walk
    // can return a confident-looking width gap that's actually backwards;
    // this gives every placement a background second opinion that can
    // correct a wrongly-confident geometric guess, not just break literal
    // ties.
    if (result) requestProximityTiebreak(first.id, second.id, result.reach1, result.reach2)
    if (result?.decision === 'first') return points
    if (result?.decision === 'second') return [second, first]

    const path = Array.from({ length: PROXIMITY_PATH_STEPS + 1 }, (_, step) => {
      const t = step / PROXIMITY_PATH_STEPS
      return { x: first.x + (second.x - first.x) * t, y: first.y + (second.y - first.y) * t }
    })
    const firstWidth = averageVesselWidth(canvas, path.slice(0, PROXIMITY_SAMPLE_COUNT))
    const secondWidth = averageVesselWidth(canvas, path.slice(-PROXIMITY_SAMPLE_COUNT))
    return firstWidth == null || secondWidth == null || firstWidth >= secondWidth
      ? points
      : [second, first]
  }

  // ① and ② by their paths from the heart along the model; null when the paths
  // can't tell them apart or a point has no 3D position.
  function orderByHeartPath(points: Annotation[]): Annotation[] | null {
    const [first, second] = points
    if (points.length !== 2 || !first.worldPoint || !second.worldPoint) return null
    const nearer = canvasRef.current?.nearerToHeart(first.worldPoint, second.worldPoint)
    if (!nearer) return null
    return nearer === 'first' ? points : [second, first]
  }

  // After a point moves, ① must still be the one nearer the heart. Only the
  // path from the heart reorders here: it is the same for the same points,
  // whereas re-running the screen walk after drags made ① and ② trade places
  // on their own.
  function keepNearerFirst(points: Annotation[]): Annotation[] {
    if (points.length !== 2) return points
    return orderByHeartPath(points) ?? points
  }

  // Fire-and-forget: asks Jev to break the tie using the same walk data the
  // geometric check itself measured, then swaps ①/② in place if it disagrees
  // with the width fallback above and is reasonably confident. Only applies
  // if the same two points are still the current pair when the answer comes
  // back — a since-superseded placement is left alone. Also backs off if the
  // user has since manually swapped this exact pair with the swap button —
  // otherwise a slow-arriving answer could silently flip the order right
  // back after the user just fixed it.
  function requestProximityTiebreak(
    firstId: string,
    secondId: string,
    reach1: { maxWidth: number; stepsCompleted: number },
    reach2: { maxWidth: number; stepsCompleted: number },
  ) {
    resolveProximalTiebreak(reach1, reach2).then((result) => {
      if (!result || result.confidence < PROXIMITY_TIEBREAK_MIN_CONFIDENCE) return
      if (manualSwapPairRef.current === pointPairKey(firstId, secondId)) return
      setAnnotations((prev) => {
        if (prev.length !== 2) return prev
        const ids = new Set(prev.map((a) => a.id))
        if (!ids.has(firstId) || !ids.has(secondId)) return prev
        const byId = new Map(prev.map((a) => [a.id, a]))
        const first = byId.get(firstId)!
        const second = byId.get(secondId)!
        return result.decision === 'first' ? [first, second] : [second, first]
      })
    })
  }

  // A marker only follows the vessel while zooming or rotating if it has a 3D
  // anchor. If the ray found nothing when it was placed, try again shortly
  // (same screen spot, camera unchanged) and keep the result on the marker.
  function retryWorldPoint(id: string, x: number, y: number, attemptsLeft = 3) {
    setTimeout(() => {
      const found = canvasRef.current?.getWorldPoint(x, y)
      if (found) {
        setAnnotations((prev) =>
          prev.map((annotation) =>
            annotation.id === id && !annotation.worldPoint
              ? { ...annotation, worldPoint: found }
              : annotation,
          ),
        )
      } else if (attemptsLeft > 1) {
        retryWorldPoint(id, x, y, attemptsLeft - 1)
      }
    }, 150)
  }

  function handleViewerClick(event: MouseEvent<HTMLDivElement>) {
    if (!isAnnotating) return
    if (annotations.length >= 2) return
    if ((event.target as HTMLElement).closest('button')) return
    const bounds = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - bounds.left) / bounds.width) * 100
    const y = ((event.clientY - bounds.top) / bounds.height) * 100
    const worldPoint = canvasRef.current?.getWorldPoint(x, y) ?? undefined
    const placedId = generateId()
    const next = [...annotations, { id: placedId, x, y, worldPoint }]
    if (!worldPoint) retryWorldPoint(placedId, x, y)
    if (next.length === 2) {
      // Don't measure yet — let the user drag either point to fine-tune the
      // selected area first; 測定範囲を更新 below the viewer runs the
      // actual measurement once they're happy with the placement.
      setAnnotations(orderByHeartProximity(next))
      setIsAnnotating(false)
    } else {
      setAnnotations(next)
    }
  }

  // Just move the point — determining which side is proximal walks the
  // mesh and is too slow to re-run on every mousemove tick of a drag (worse
  // now that the walk uses real width measurements instead of a cheap
  // proxy). Re-ordering here caused a stale, still-in-flight computation
  // from an earlier cursor position to clobber the result for wherever the
  // drag actually ended up. handleDragEnd re-derives the order once, after
  // the drag settles.
  function handleDragAnnotation(id: string, x: number, y: number) {
    setAnnotations((prev) => prev.map((annotation) => (annotation.id === id ? { ...annotation, x, y } : annotation)))
  }

  function handleDragEnd(id: string, x: number, y: number) {
    const worldPoint = canvasRef.current?.getWorldPoint(x, y) ?? undefined
    const moved = annotations.map((annotation) =>
      annotation.id === id ? { ...annotation, x, y, worldPoint } : annotation,
    )
    // The order was decided when the pair was placed. Re-deciding it by the
    // screen walk after every drag made ① and ② trade places on their own
    // after a few operations, so from the first drag on that order is locked
    // (a late Jev answer can't change it either). Only the path from the
    // heart, which is the same for the same points, still keeps ① nearer.
    if (moved.length === 2) manualSwapPairRef.current = pointPairKey(moved[0].id, moved[1].id)
    const ordered = keepNearerFirst(moved)
    setAnnotations(ordered)
    // Once the lesion has been measured, dragging a point re-measures it so
    // the fields always match where the points are, without a reset.
    if (ordered.length === 2 && selectedLesion.stenosisRate !== '') {
      measureLesion(ordered[0], ordered[1])
    }
  }

  function measureLesion(
    proximal: PercentPoint,
    distal: PercentPoint,
    afterMeasure?: (lesion: SelectedLesionFormData) => void,
  ) {
    if (!canvasRef.current) return
    setIsMeasuring(true)
    setTimeout(() => {
      // A point whose 3D position wasn't captured when it was placed (the
      // click missed the mesh for a moment, or the ray hit something else)
      // would silently skip the accurate 3D sweep and fall back to the
      // screen-width method, which fails on thin vessels. Look it up again now.
      const looked: Record<string, [number, number, number]> = {}
      const withWorldPoint = (point: PercentPoint): PercentPoint => {
        if (point.worldPoint) return point
        const found = canvasRef.current?.getWorldPoint(point.x, point.y) ?? undefined
        if (found && 'id' in point && typeof point.id === 'string') looked[point.id] = found
        return { ...point, worldPoint: found }
      }
      const result = measureTwoPointLesion(
        canvasRef.current!,
        withWorldPoint(proximal),
        withWorldPoint(distal),
      )
      // Keep any position found here on the markers too, so they track the
      // vessel from now on instead of staying fixed on screen when zooming.
      if (Object.keys(looked).length > 0) {
        setAnnotations((prev) =>
          prev.map((annotation) =>
            looked[annotation.id] && !annotation.worldPoint
              ? { ...annotation, worldPoint: looked[annotation.id] }
              : annotation,
          ),
        )
      }

      if (!result) {
        setIsMeasuring(false)
        showToast(VESSEL_WIDTH_MEASURE_FAILED, 'error')
        return
      }

      const { proximalWidth, distalWidth, narrowestWidth, segmentLength, stenosisLength, lesionPosition } = result
      setLesionShape(result.shape ?? null)
      // The cutting line stands at the narrowest cut; without the 3D measurement
      // only where it shows on the screen is known.
      setNarrowestWorld(result.narrowestWorld ?? null)
      if (!result.narrowestWorld) setCutX(clampLineX(result.narrowestPoint.x))
      const referenceDiameter = (proximalWidth + distalWidth) / 2
      const rawStenosisRate =
        referenceDiameter > 0 ? (1 - narrowestWidth / referenceDiameter) * 100 : 0
      const stenosisRate = Math.min(Math.max(rawStenosisRate, 0), 99)
      const mldValue = referenceDiameter * (1 - stenosisRate / 100)
      // Prefer the true area of the narrowest cut when it was measured in 3D;
      // otherwise assume a circular lumen from the diameter.
      const mlaValue = result.narrowestArea ?? Math.PI * (mldValue / 2) ** 2
      const lumenVolumeValue = segmentLength
        ? Math.PI * (referenceDiameter / 2) ** 2 * segmentLength
        : null
      const bifurcationAngleDeg = canvasRef.current?.measureBifurcationAngle(
        result.narrowestPoint.x,
        result.narrowestPoint.y,
      )

      setParams((prev) => ({
        ...prev,
        upstreamSize: formatMeasurement(proximalWidth),
        downstreamSize: formatMeasurement(distalWidth),
        mld: formatMeasurement(mldValue),
        mla: formatMeasurement(mlaValue),
        stenosisRate: String(Math.round(stenosisRate)),
        avgDiameter: formatMeasurement(referenceDiameter),
        lumenVolume: lumenVolumeValue !== null ? formatMeasurement(lumenVolumeValue) : '',
        bifurcationAngle: bifurcationAngleDeg ? bifurcationAngleDeg.toFixed(0) : '',
      }))

      const measuredLesion: SelectedLesionFormData = {
        lesionProximalDiameter: formatMeasurement(proximalWidth),
        minVesselDiameter: formatMeasurement(mldValue),
        lesionDistalDiameter: formatMeasurement(distalWidth),
        minCrossSectionArea: formatMeasurement(mlaValue),
        stenosisRate: String(Math.round(stenosisRate)),
        // Not the distance between ① and ②, but the length of the stretch where
        // the area stays within 1.5 times the minimum. It can be corrected by hand.
        stenosisLength: stenosisLength ? formatMeasurement(stenosisLength) : '',
        lesionPosition,
      }
      setSelectedLesion(measuredLesion)

      setIsMeasuring(false)
      afterMeasure?.(measuredLesion)
    }, 0)
  }

  function handleCalculateFfr() {
    const target =
      annotations.length === 2
        ? { x: (annotations[0].x + annotations[1].x) / 2, y: (annotations[0].y + annotations[1].y) / 2 }
        : null
    const bounds = canvasAreaRef.current?.getBoundingClientRect()
    if (!target || !bounds || !bloodPressure.trim() || !selectedLesion.stenosisRate) return

    const ffrInputs: FfrCubicInputs = {
      dp: Number(selectedLesion.lesionProximalDiameter),
      dd: Number(selectedLesion.lesionDistalDiameter),
      a: Number(selectedLesion.minCrossSectionArea),
      l: Number(selectedLesion.stenosisLength),
      p: Number(bloodPressure),
    }
    const outOfRange = findOutOfRangeFfrInputs(ffrInputs)
    if (outOfRange.length > 0) {
      showToast(describeFfrRangeError(outOfRange, ffrInputs), 'error', { persistent: true })
      return
    }
    dismissToast()
    const lengthAdjustment = ffrStenosisLengthAdjustment(ffrInputs.l)
    if (lengthAdjustment) showToast(lengthAdjustment.message, 'info', { durationMs: 7000 })

    const stenosisRate = Math.min(Math.max(Number(selectedLesion.stenosisRate) || 0, 0), 99)
    const ffrValue = computeFfrCubic(ffrInputs)
    const pa = bloodPressure.trim()
    const pdValue = (Number(pa) * ffrValue).toFixed(1)

    setParams((prev) => ({
      ...prev,
      pa,
      pd: pdValue,
      parameter: Math.abs(Number(pa) - Number(pdValue)).toFixed(1),
    }))

    if (!measurement) {
      paintMeasuredStretch()
      setIsCalculatingFfr(true)
      captureSnapshotAfterRender({ x: target.x, y: target.y }).finally(() =>
        setIsCalculatingFfr(false),
      )
    }

    const { labelX, labelY } = computeFfrLabelPosition(target.x, target.y, bounds, annotations)

    setMeasurement({
      originX: target.x,
      originY: target.y,
      labelX,
      labelY,
      stenosisRate: Math.round(stenosisRate),
      ffrValue,
    })
  }

  // `silent` is for live edits: a half-typed number is often out of range for
  // a moment, and the red range hint already says so without a toast per key.
  function applySelectedLesion(data: SelectedLesionFormData, silent = false) {
    const stenosisRate = Math.min(Math.max(Number(data.stenosisRate) || 0, 0), 99)

    setSelectedLesion(data)
    setParams((prev) => ({
      ...prev,
      stenosisRate: String(Math.round(stenosisRate)),
      // The temporary list (保存) reads these, so an edited diameter must
      // reach them too, not only the lesion panel and the FFR result.
      upstreamSize: data.lesionProximalDiameter || prev.upstreamSize,
      downstreamSize: data.lesionDistalDiameter || prev.downstreamSize,
      mld: data.minVesselDiameter || prev.mld,
      mla: data.minCrossSectionArea || prev.mla,
    }))

    if (!measurement) return

    const ffrInputs: FfrCubicInputs = {
      dp: Number(data.lesionProximalDiameter),
      dd: Number(data.lesionDistalDiameter),
      a: Number(data.minCrossSectionArea),
      l: Number(data.stenosisLength),
      p: Number(params.pa),
    }
    const outOfRange = findOutOfRangeFfrInputs(ffrInputs)
    if (outOfRange.length > 0) {
      if (!silent) {
        showToast(describeFfrRangeError(outOfRange, ffrInputs), 'error', { persistent: true })
      }
      return
    }

    const ffrValue = computeFfrCubic(ffrInputs)
    setMeasurement({ ...measurement, stenosisRate: Math.round(stenosisRate), ffrValue })
    setParams((prev) => ({
      ...prev,
      pd: (Number(prev.pa) * ffrValue).toFixed(1),
    }))
  }

  // Editing 狭窄率 directly already flows into FFR correctly (handleCalculateFfr
  // reads it fresh). But editing one of the three diameters instead left 狭窄率
  // — and therefore FFR — pinned to whatever the original auto-measurement
  // computed, silently ignoring the correction. Recompute it the same way
  // measureLesion does whenever a diameter changes, so a manually corrected
  // width actually changes what FFRを計算 uses.
  function handleSelectedLesionFieldChange(key: keyof SelectedLesionFormData, value: string) {
    const next = { ...selectedLesion, [key]: value }
    const isDiameterField =
      key === 'lesionProximalDiameter' ||
      key === 'lesionDistalDiameter' ||
      key === 'minVesselDiameter'

    if (isDiameterField) {
      const proximal = Number(next.lesionProximalDiameter)
      const distal = Number(next.lesionDistalDiameter)
      const minVessel = Number(next.minVesselDiameter)
      const referenceDiameter = (proximal + distal) / 2
      if (proximal > 0 && distal > 0 && minVessel >= 0 && referenceDiameter > 0) {
        const stenosisRate = Math.min(Math.max((1 - minVessel / referenceDiameter) * 100, 0), 99)
        next.stenosisRate = String(Math.round(stenosisRate))
        // Only the narrowest diameter defines the area; changing a reference
        // diameter must not replace the measured area with a circle estimate.
        if (key === 'minVesselDiameter') {
          next.minCrossSectionArea = formatMeasurement(Math.PI * (minVessel / 2) ** 2)
        }
      }
    }

    // Pushes the edit everywhere that shows it: the params behind the saved
    // values and, once FFR has been calculated, the FFR result and Pd too.
    applySelectedLesion(next, true)
  }

  // Always re-measures from the two points, so clicking this also restores
  // the auto-measured values after an accidental manual edit. If FFR was
  // already calculated, it's refreshed from the restored values.
  function handleUpdateSelectedLesion() {
    if (annotations.length === 2) {
      // Measuring commits to this ①/② order; a slow background guess must not
      // swap them afterwards.
      manualSwapPairRef.current = pointPairKey(annotations[0].id, annotations[1].id)
      measureLesion(annotations[0], annotations[1], measurement ? applySelectedLesion : undefined)
      return
    }
    applySelectedLesion(selectedLesion)
    showToast('選択病変を更新しました')
  }

  // 保存: stores the result in the folder (the database), so the list shows it
  // again whenever the folder is opened with its "+".
  async function handleSave() {
    if (await saveToFolder()) showToast('保存しました')
  }

  function handleStartEditingTitle() {
    setTitleDraft(validModel?.studyName ?? '')
    setIsEditingTitle(true)
  }

  async function commitTitle() {
    setIsEditingTitle(false)
    const trimmed = titleDraft.trim()
    if (!validModel || !trimmed || trimmed === validModel.studyName) return

    setModel({ ...validModel, studyName: trimmed })
    if (dataRecordId) {
      try {
        await databaseService.update('data_records', dataRecordId, { category: trimmed })
      } catch (error) {
        console.error(error)
        showToast('タイトルの保存に失敗しました', 'error')
      }
    }
  }

  // The view as shown (captureViewAsShown), without the blood flow effect: it is only on the
  // screen, never in a saved picture or the PDF.
  async function captureShownWithoutFlow(view: HTMLElement) {
    const resume = canvasRef.current?.pauseFlow()
    try {
      return await captureViewAsShown(view)
    } finally {
      resume?.()
    }
  }

  // The values and the picture of what is on screen now (or of the saved capture that is
  // open), the picture as 保存 takes it.
  async function currentCapture(): Promise<ReportCapture> {
    const plain = () => snapshotImage ?? canvasRef.current?.capture() ?? null
    const image =
      viewFrame || !canvasAreaRef.current
        ? plain()
        : await captureShownWithoutFlow(canvasAreaRef.current).catch((error) => {
            console.error(error)
            return plain()
          })
    const withUnit = (value: string, unit: string) =>
      value && value !== '—' ? `${value} ${unit}` : '—'
    const reportPd = viewFrame ? params.pd : livePd
    const ffrDisplay = measurement
      ? measurement.ffrValue.toFixed(2)
      : canCalculate && lesionFfrOutOfRange.length === 0
        ? computeFfrCubic(lesionFfrInputs).toFixed(2)
        : '—'
    const fileName = validModel ? validModel.file.name : captureNameOf(viewFrame ?? {}) || '—'
    return {
      heading: fileName,
      image,
      // The same order as the 解析結果一覧.
      rows: [
        ['ファイル名', fileName],
        ['病変近位径', withUnit(selectedLesion.lesionProximalDiameter, 'mm')],
        ['病変遠位径', withUnit(selectedLesion.lesionDistalDiameter, 'mm')],
        ['Pd', withUnit(reportPd, 'mmHg')],
        ['Pa', withUnit(livePa, 'mmHg')],
        ['FFR', ffrDisplay],
        ['狭窄率', withUnit(selectedLesion.stenosisRate, '%')],
        ['最小血管径', withUnit(selectedLesion.minVesselDiameter, 'mm')],
        ['最小断面積', withUnit(selectedLesion.minCrossSectionArea, 'mm²')],
        ['狭窄長', withUnit(selectedLesion.stenosisLength, 'mm')],
        ['病変位置', selectedLesion.lesionPosition || '—'],
        ['血管内腔体積', withUnit(params.lumenVolume, 'mm³')],
        ['分岐角度', withUnit(params.bifurcationAngle, '°')],
      ],
    }
  }

  // PDFダウンロード: every capture saved in the folder, all at once in one report (newest
  // first, as the 解析結果一覧 shows them), each with its picture and values. A folder with
  // nothing saved yet gives the report of what is on screen instead.
  async function handleDownloadPdf() {
    if (!validModel && !viewFrame) return
    // Opened first, while the click still counts, or the browser blocks the window.
    const reportWindow = window.open('', '_blank')
    if (!reportWindow) return
    const title = '3D医療モデル分析レポート'
    showReportLoading(reportWindow, title, LOADING_REPORT)
    setIsPreparingReport(true)
    try {
      let captures: ReportCapture[]
      if (savedSnapshots.length > 0) {
        const newestFirst = [...savedSnapshots].reverse()
        // The list brings the rows without their pictures: they are fetched here.
        const pictures = await Promise.all(
          newestFirst.map((snapshot) =>
            snapshot.image
              ? Promise.resolve(snapshot.image)
              : getFramePicture(snapshot.id).catch((error) => {
                  console.error(error)
                  return ''
                }),
          ),
        )
        captures = newestFirst.map((snapshot, index) => ({
          heading: snapshot.fileName || snapshot.date,
          note: snapshot.fileName ? snapshot.date : undefined,
          image: pictures[index] || null,
          rows: snapshotRows(snapshot),
        }))
      } else {
        captures = [await currentCapture()]
      }
      const folderName = validModel?.studyName
      writeReport(reportWindow, {
        title,
        subtitle: [folderName, `${captures.length}件`, formatSnapshotDate(new Date())]
          .filter(Boolean)
          .join('　'),
        captures,
      })
    } catch (error) {
      console.error(error)
      reportWindow.close()
      showToast(LOAD_FAILED, 'error')
    } finally {
      setIsPreparingReport(false)
    }
  }

  // Saves what is on screen right now — the lesion fields and the blood
  // pressure — and works out FFR/Pd from them at save time, instead of
  // depending on the FFR result overlay (which disappears whenever the blood
  // pressure is retyped or the view is reset, and used to leave this button
  // greyed out for no visible reason).
  async function saveToFolder(): Promise<boolean> {
    if (isSavingHistory || !hasMeasurement) return false
    if (bloodPressure.trim() === '') return false
    const ffrInputs: FfrCubicInputs = {
      dp: Number(selectedLesion.lesionProximalDiameter),
      dd: Number(selectedLesion.lesionDistalDiameter),
      a: Number(selectedLesion.minCrossSectionArea),
      l: Number(selectedLesion.stenosisLength),
      p: Number(bloodPressure),
    }
    const outOfRange = findOutOfRangeFfrInputs(ffrInputs)
    if (outOfRange.length > 0) {
      showToast(describeFfrRangeError(outOfRange, ffrInputs), 'error', { persistent: true })
      return false
    }

    const pa = bloodPressure.trim()
    const ffrValue = computeFfrCubic(ffrInputs)
    const pd = (Number(pa) * ffrValue).toFixed(1)
    const parameter = Math.abs(Number(pa) - Number(pd)).toFixed(1)
    const averageDiameter = (ffrInputs.dp + ffrInputs.dd) / 2

    setIsSavingHistory(true)
    try {
      // The view as shown, ① ② and the lines included, as 保存 takes it (the
      // client wants the saved data to look like the measurement). The plain
      // close-up if that can't be drawn, rather than no image.
      const plain = () => snapshotImage ?? canvasRef.current?.capture() ?? ''
      const image = canvasAreaRef.current
        ? await captureShownWithoutFlow(canvasAreaRef.current).catch((error) => {
            console.error(error)
            return plain()
          })
        : plain()
      const payload = {
        ...(dataRecordId ? { dataRecordId } : {}),
        image,
        // The name starts as when it was saved; it can be changed in the folder's list.
        fileName: defaultCaptureName(new Date()),
        upstreamSize: `${selectedLesion.lesionProximalDiameter} mm`,
        downstreamSize: `${selectedLesion.lesionDistalDiameter} mm`,
        pa: `${pa} mmHg`,
        pd: `${pd} mmHg`,
        parameter: `${parameter} mmHg`,
        mld: selectedLesion.minVesselDiameter ? `${selectedLesion.minVesselDiameter} mm` : '—',
        mla: `${selectedLesion.minCrossSectionArea} mm²`,
        stenosisRate: `${selectedLesion.stenosisRate} %`,
        avgDiameter: `${formatMeasurement(averageDiameter)} mm`,
        lumenVolume: params.lumenVolume ? `${params.lumenVolume} mm³` : '—',
        calcificationVolume: params.calcificationVolume || '—',
        bifurcationAngle: params.bifurcationAngle ? `${params.bifurcationAngle} °` : '—',
        segmentLength: `${selectedLesion.stenosisLength} mm`,
        lesionPosition: selectedLesion.lesionPosition || '—',
      }
      const viewState: SavedViewState = {
        annotations: annotations.map(({ id, x, y, worldPoint }) => ({ id, x, y, worldPoint })),
        // The camera as it is now, not the last one reported (it can lag a hair behind): the
        // aligned view with its zoom and depth is put back from this.
        cameraState: canvasRef.current?.getCameraState() ?? cameraState ?? null,
        bloodPressure: pa,
        // ③ as it stands and the values as shown, so 編集 shows the same cross-section (Aki 11/30).
        slice: { active: activeTool === 'slice', pan: slicePan, depth, depthTouched, rangeUpdated },
        lesion: { ...selectedLesion },
      }
      let row: LearningContentFrameRow
      try {
        row = await databaseService.create<LearningContentFrameRow>('learning_content_frames', {
          ...payload,
          viewState: JSON.stringify(viewState),
        })
      } catch (error) {
        // A database without the viewState column refuses the row (400): save it
        // without, so 保存 still works; 編集 then opens it as a saved capture.
        if ((error as { code?: number }).code !== 400) throw error
        console.error(error)
        try {
          row = await databaseService.create<LearningContentFrameRow>(
            'learning_content_frames',
            payload,
          )
        } catch (secondError) {
          // Nor a fileName column: the list then shows the time it was saved as the name.
          if ((secondError as { code?: number }).code !== 400) throw secondError
          console.error(secondError)
          row = await databaseService.create<LearningContentFrameRow>(
            'learning_content_frames',
            Object.fromEntries(Object.entries(payload).filter(([key]) => key !== 'fileName')) as typeof payload,
          )
        }
      }
      setSavedSnapshots((prev) => [...prev, toSavedSnapshot(row)])
      return true
    } catch (error) {
      console.error(error)
      showToast(SAVE_FAILED, 'error')
      return false
    } finally {
      setIsSavingHistory(false)
    }
  }

  const hasMeasurement = selectedLesion.stenosisRate !== ''
  // Which measurement the hint is about: the points and the area found between them.
  const measuredKey = `${annotations.map((a) => a.id).join('+')}|${selectedLesion.minCrossSectionArea}`
  // The hint under ④ (Aki 11/26): the lesion is measured, the FFR is not calculated yet.
  const showMeasureHint =
    !viewFrame && hasMeasurement && !measurement && !pendingFfrRestore && !pendingSliceRestore && closedHintFor !== measuredKey
  // The step bar: the step the user is on, and how many are behind them.
  const currentStep: WorkStep = annotations.length === 0 ? 1 : annotations.length === 1 ? 2 : rangeUpdated ? 4 : 3
  const doneUpTo = annotations.length === 0 ? 0 : annotations.length === 1 ? 1 : rangeUpdated ? 3 : 2
  // 1 ① → 2 ② → 3 ③ 病変調整 → 4 スライダー → 5 ④ 計測. The step comes from where
  // the work stands, so a user who skips ahead is not held back, and the glow is off for a
  // saved capture and once the work is done.
  const guideStep: GuideStep | null = viewFrame
    ? null
    : annotations.length < 2
      ? annotations.length === 0
        ? 1
        : 2
      : rangeUpdated
        ? null
        : sliceAligned
          ? depthTouched
            ? 5
            : 4
          : hasMeasurement
            ? null
            : 3
  // The lengthwise section is outside what the cross-section picture shows: the depth
  // slider is asked to be adjusted (a notice, and the slider glows). Only while the
  // preview shows that picture, i.e. once the lesion is measured.
  const previewShowsSection =
    !isMeasuring &&
    Number(selectedLesion.lesionProximalDiameter) > 0 &&
    Number(selectedLesion.minVesselDiameter) > 0 &&
    Number(selectedLesion.lesionDistalDiameter) > 0
  const depthOutside =
    activeTool === 'slice' &&
    !viewFrame &&
    previewShowsSection &&
    isDepthOutsideSection(sliceOutline, (depth / 100) * SLICE_DEPTH_LIMIT)
  const depthGlow = guideStep === 4 || depthOutside || depthPrompted
  const canCalculate = hasMeasurement && bloodPressure.trim() !== ''
  const lesionFfrInputs: FfrCubicInputs = {
    dp: Number(selectedLesion.lesionProximalDiameter),
    dd: Number(selectedLesion.lesionDistalDiameter),
    a: Number(selectedLesion.minCrossSectionArea),
    l: Number(selectedLesion.stenosisLength),
    p: Number(bloodPressure),
  }
  const lesionFfrOutOfRange = canCalculate ? findOutOfRangeFfrInputs(lesionFfrInputs) : []
  // The Pa/Pd cards follow the lesion fields and blood pressure as soon as the
  // lesion is measured, instead of waiting for 「FFRを計算」.
  const livePa = bloodPressure.trim()
  const livePd =
    canCalculate && lesionFfrOutOfRange.length === 0
      ? (Number(livePa) * computeFfrCubic(lesionFfrInputs)).toFixed(1)
      : ''
  const disabledReason = !hasMeasurement
    ? '先に2点を選択してください'
    : bloodPressure.trim() === ''
      ? '先に血圧の値を入力してください'
      : undefined

  return (
    // Little room above the title: the space at the very top was unnecessary (Aki, 11/24).
    <div className="pb-6 pl-6 pr-4 pt-2 sm:pr-6 lg:pb-8 lg:pt-2" data-testid="lesion-page">
      <div className="flex items-center gap-2">
          {validModel && isEditingTitle ? (
            <input
              autoFocus
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={commitTitle}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitTitle()
                if (event.key === 'Escape') {
                  setTitleDraft(validModel.studyName)
                  setIsEditingTitle(false)
                }
              }}
              className="rounded border border-indigo-300 px-2 text-2xl font-bold leading-tight text-gray-900 outline-none focus:border-indigo-400"
            />
          ) : (
            // The name sits in a dashed box with a pencil, so it is clear it can be
            // edited right here by clicking it.
            <h1
              onClick={validModel ? handleStartEditingTitle : undefined}
              title={validModel ? 'クリックして編集' : undefined}
              className={`flex items-center gap-2 text-2xl font-bold leading-tight text-gray-900 ${
                validModel
                  ? 'cursor-pointer rounded border border-dashed border-gray-300 px-2 transition hover:border-indigo-400 hover:bg-white'
                  : ''
              }`}
            >
              {validModel?.studyName ?? ((viewFrame && captureNameOf(viewFrame)) || '保存済みキャプチャ')}
              {validModel && <Pencil aria-hidden className="h-4 w-4 shrink-0 text-gray-400" />}
            </h1>
          )}
          {/* The saved row that 編集 opened. */}
          {validModel && navigationState?.capturedName && (
            <span
              title="編集中の保存データのファイル名"
              className="rounded-full border border-indigo-100 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700"
            >
              {navigationState.capturedName}
            </span>
          )}
          {validModel && (
            <button
              type="button"
              onClick={() => setIsInfoOpen(true)}
              title="モデル情報"
              className="flex h-7 w-7 items-center justify-center rounded-full border border-gray-100 bg-white text-gray-500 shadow-sm transition hover:bg-gray-50"
            >
              <Info className="h-4 w-4" />
            </button>
          )}
      </div>

      {/* The 3D viewer takes 2/3 of the width and the values 1/3 (Aki, 2026/11/17). */}
      <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-x-6">
        {/* 3Dビュアー */}
        <TabbedBlock label="3Dビュアー" className="lg:col-span-2">
          <div className="flex min-w-0 flex-1 flex-col">
          <div
            ref={canvasAreaRef}
            onClick={handleViewerClick}
            // A saved image keeps the plain light background it was taken on; the
            // canvas draws space, and this only shows until it does.
            style={
              viewFrame
                ? {
                    backgroundColor: '#737373',
                    backgroundImage:
                      'radial-gradient(52.31% 138.94% at 50% 50%, #F3F4F6 0%, #E5E7EB 50%, #D1D5DC 100%)',
                  }
                : { backgroundColor: SPACE_COLOR }
            }
            className={`relative overflow-hidden ${
              // On a wide screen the viewer fills its block, which is as tall as the
              // right-hand one (640 px at least), so there is no empty band under it.
              isFullscreen
                ? 'h-screen w-screen'
                : 'h-[360px] sm:h-[420px] lg:h-auto lg:min-h-[640px] lg:flex-1'
            } ${isAnnotating ? 'cursor-crosshair' : ''}`}
          >
            {viewFrame ? (
              <>
                <img
                  src={viewFrame.image}
                  alt="保存されたキャプチャ"
                  className="h-full w-full object-contain"
                />
                <PressurePointsPanel pa={params.pa} pd={params.pd} />
                <AnatomyGuideThumbnail />
              </>
            ) : (
              <>
                {/* Out of the layout (absolute): a canvas in the flow keeps the pixel height it had
                    in the biggest window, so the viewer never became smaller again when the
                    window did (Aki 11/27). The viewer is as tall as the right column instead. */}
                <div className="absolute inset-0">
                <ModelCanvas
                  ref={canvasRef}
                  url={validModel!.objectUrl}
                  extension={validModel!.extension}
                  color={MODEL_COLOR}
                  controlsEnabled={!isAnnotating && !isDraggingPoint}
                  initialCamera={cameraState}
                  onCameraChange={handleCameraChange}
                  onCameraMove={syncAnnotationPositions}
                  sliceMode={activeTool === 'slice'}
                  sliceCutX={cutX}
                  sliceLockPoint={narrowestWorld}
                  sliceLineY={lineY}
                  onSliceLineXChange={setCutScreenX}
                  onSliceCutChange={setCutFraction}
                  viewLocked={activeTool === 'slice' && sliceAligned}
                  onSliceAreaChange={setSliceCrossSectionArea}
                  onSliceOutlineChange={setSliceOutline}
                  onSliceLengthwiseChange={setSliceLengthwise}
                  onModelSize={handleModelSize}
                />
                </div>

                {/* Under everything else, so the markers and controls stay visible
                    where the result card reaches them on a narrow view. */}
                {measurement && <FfrResultOverlay {...measurement} {...ffrPlacement} />}

                <TwoPointMarkers
                  points={annotations}
                  // While slicing the points stay on the crossings of the lines
                  // and move only with them, never by being dragged off.
                  draggable={
                    annotations.length === 2 &&
                    activeTool !== 'slice' &&
                    (selectedLesion.stenosisRate === '' || !measurement)
                  }
                  onDragPoint={handleDragAnnotation}
                  onDragEnd={handleDragEnd}
                  onDraggingChange={setIsDraggingPoint}
                />

                <LesionViewerControls
                  activeTool={activeTool}
                  isPanning={activeTool === 'pan' || (activeTool === 'slice' && slicePan)}
                  // 回転 / 移動 show while ① or ② is still to be chosen (Aki 11/25); not
                  // together with the hint over ①, which they would sit under.
                  showViewTools={
                    !viewFrame &&
                    annotations.length < 2 &&
                    !(annotations.length === 0 && !isAnnotating && !isLesionHintDismissed)
                  }
                  isAnnotating={isAnnotating}
                  pointCount={annotations.length}
                  currentStep={currentStep}
                  doneUpTo={doneUpTo}
                  readOnly={Boolean(viewFrame)}
                  guideStep={guideStep}
                  onStep={handleStep}
                  onViewTool={handleViewTool}
                  onZoomIn={() => canvasRef.current?.zoomIn()}
                  onZoomOut={() => canvasRef.current?.zoomOut()}
                  onToggleFullscreen={toggleFullscreen}
                  pointerHint={
                    <AnimatePresence>
                      {annotations.length === 0 && !isAnnotating && !isLesionHintDismissed && (
                        <GuidanceBubble
                          anchor="bottom-left"
                          className="left-0 top-full mt-2"
                          message="ここをクリックして、①②の2点で病変部位を選択してください"
                          onDismiss={dismissLesionHint}
                        />
                      )}
                    </AnimatePresence>
                  }
                  measureHint={
                    <AnimatePresence>
                      {showMeasureHint && (
                        <GuidanceBubble
                          anchor="bottom-left"
                          className="left-1/2 top-full mt-2 -translate-x-1/2"
                          message={BLOOD_PRESSURE_HINT}
                          onDismiss={() => setClosedHintFor(measuredKey)}
                        />
                      )}
                    </AnimatePresence>
                  }
                  adjustHint={
                    <AnimatePresence>
                      {annotations.length === 2 && activeTool !== 'slice' && !isSliceHintDismissed && !showMeasureHint && (
                        <GuidanceBubble
                          anchor="bottom-left"
                          className="left-1/2 top-full mt-2 -translate-x-1/2"
                          message="「③ 病変調整」から病変位置の詳細を調整できます"
                          onDismiss={dismissSliceHint}
                        />
                      )}
                      {activeTool === 'slice' && !rangeUpdated && !isAdjustHintDismissed && (
                        <GuidanceBubble
                          anchor="bottom-left"
                          className="left-1/2 top-full mt-2 -translate-x-1/2"
                          message="線と奥行きスライダーを調整して、「④ 計測」をクリックしてください"
                          onDismiss={dismissAdjustHint}
                        />
                      )}
                    </AnimatePresence>
                  }
                />

                {/* The depth slider (Aki 11/26): in an empty spot near the middle of the view, clearly
                    visible, found again each time ③ is on or the view changes (it glides there). */}
                <div
                  ref={depthBoxRef}
                  data-ffr-keep-clear
                  className={`absolute z-10 -translate-x-1/2 -translate-y-1/2 ${
                    depthDragging ? '' : 'transition-[left,top] duration-300'
                  }`}
                  style={{ left: `${(depthSpot ?? DEPTH_SPOT_FALLBACK).x}%`, top: `${(depthSpot ?? DEPTH_SPOT_FALLBACK).y}%` }}
                >
                  <AnimatePresence>
            {activeTool === 'slice' && (
              // Moves the model away from the viewer (up, 6 mm at most) once the
              // scissors has locked it in place; the bottom is where it was put.
              <motion.div
                key="depth-slider"
                {...fade}
                title="モデルの奥行きを調整（上：奥へ（最大6 mm）、下：元の位置。ダブルクリックで元の位置）"
                data-guided={depthGlow ? 'true' : undefined}
                className={`relative flex flex-col items-center gap-1.5 rounded-full border border-gray-100 bg-white px-2 py-3 shadow-md ${
                  depthGlow ? 'guide-glow' : ''
                }`}
              >
                {/* The grip: drag it to put the slider somewhere else in the view. */}
                <div
                  data-depth-grip
                  title="ドラッグして移動"
                  aria-label="ドラッグして移動"
                  className={`-mt-1.5 flex w-full touch-none justify-center rounded-full py-0.5 text-gray-400 hover:text-gray-600 ${
                    depthDragging ? 'cursor-grabbing' : 'cursor-grab'
                  }`}
                  onPointerDown={(event) => {
                    const box = depthBoxRef.current?.getBoundingClientRect()
                    if (!box) return
                    event.currentTarget.setPointerCapture(event.pointerId)
                    depthDragRef.current = {
                      dx: event.clientX - (box.left + box.width / 2),
                      dy: event.clientY - (box.top + box.height / 2),
                    }
                    setDepthDragging(true)
                  }}
                  onPointerMove={(event) => {
                    const drag = depthDragRef.current
                    const element = depthBoxRef.current
                    const view = element?.offsetParent?.getBoundingClientRect()
                    if (!drag || !element || !view || view.width === 0 || view.height === 0) return
                    const halfWidth = element.offsetWidth / 2
                    const halfHeight = element.offsetHeight / 2
                    const x = Math.min(Math.max(event.clientX - drag.dx - view.left, halfWidth), view.width - halfWidth)
                    const y = Math.min(Math.max(event.clientY - drag.dy - view.top, halfHeight), view.height - halfHeight)
                    depthMovedRef.current = true
                    setDepthSpot({ x: (x / view.width) * 100, y: (y / view.height) * 100 })
                  }}
                  onPointerUp={() => {
                    depthDragRef.current = null
                    setDepthDragging(false)
                  }}
                  onPointerCancel={() => {
                    depthDragRef.current = null
                    setDepthDragging(false)
                  }}
                >
                  <GripHorizontal className="h-4 w-4" />
                </div>
                <AnimatePresence>
                  {depthOutside && depthNoticeClosedAt !== depth && (
                    <GuidanceBubble
                      anchor="right"
                      className="right-full top-1/2 mr-3 -translate-y-1/2"
                      message="スライダーで奥行きを調整してください"
                      onDismiss={() => setDepthNoticeClosedAt(depth)}
                    />
                  )}
                </AnimatePresence>
                <span className="text-xs font-medium text-gray-500">奥</span>
                <div className="relative h-40 w-6">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={depth}
                    aria-label="奥行き"
                    onChange={(event) => handleDepthChange(Number(event.target.value))}
                    onDoubleClick={() => handleDepthChange(0)}
                    className="absolute left-1/2 top-1/2 h-6 w-40 -translate-x-1/2 -translate-y-1/2 -rotate-90 cursor-pointer accent-indigo-600"
                  />
                </div>
                <span className="text-xs font-medium text-gray-500">手前</span>
              </motion.div>
            )}
          </AnimatePresence>
                </div>

                {/* Shown with the FFR result, not before: no empty boxes. */}
                {measurement && <PressurePointsPanel pa={livePa} pd={livePd} />}
                <AnatomyGuideThumbnail raised={!!measurement} />
                {/* The blood flow switch, in the bottom-left corner below the anatomy guide; off to
                    begin with (Aki 12/16). With the FFR result, like the pressures. */}
                {measurement && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={flowOn}
                    aria-label="血流"
                    data-ffr-keep-clear
                    onClick={() => setFlowOn((on) => !on)}
                    className="absolute bottom-4 left-4 flex items-center gap-2 rounded-full border border-gray-100 bg-white py-1 pl-3 pr-1.5 text-[0.6875rem] font-medium text-gray-600 shadow-sm transition hover:bg-gray-50"
                  >
                    血流
                    <span
                      className={`rounded-full px-2 py-0.5 text-[0.625rem] font-semibold ${
                        flowOn ? 'bg-sky-500 text-white' : 'bg-gray-200 text-gray-500'
                      }`}
                    >
                      {flowOn ? 'ON' : 'OFF'}
                    </span>
                  </button>
                )}
                <AnimatePresence>
                {activeTool === 'slice' && (
                  // Fixed to the 3D view; the model is what moves. The vertical
                  // line is the cutting plane seen edge-on (X is across it, Y up
                  // the line, Z the line of sight) and can be slid left and
                  // right; the horizontal line is the X axis the vessel is laid
                  // along, and stays put.
                  <motion.div key="slice-lines" {...fade} className="pointer-events-none absolute inset-0">
                    <div
                      className="pointer-events-auto absolute left-0 right-0 h-3 -translate-y-1/2 cursor-ns-resize touch-none"
                      style={{ top: `${rowY}%` }}
                      title="水平線の位置（上下にドラッグ）"
                      onPointerDown={handleRowLinePointerDown}
                      onPointerMove={handleRowLinePointerMove}
                      onPointerUp={handleRowLinePointerUp}
                      onPointerCancel={handleRowLinePointerUp}
                    >
                      <div className="absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-slate-300/50" />
                    </div>
                    <div
                      className="absolute bottom-0 top-0 w-3 -translate-x-1/2"
                      style={{ left: `${lineX}%` }}
                      title="切断面の位置（最小断面積の位置に固定されています）"
                    >
                      <div className="absolute bottom-0 left-1/2 top-0 w-px -translate-x-1/2 bg-indigo-400/90" />
                    </div>
                    <div
                      className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-indigo-600 bg-white/60"
                      style={{ left: `${lineX}%`, top: `${rowY}%` }}
                    />
                    <span className="absolute right-2 mt-1 text-[0.625rem] font-semibold text-slate-300" style={{ top: `${rowY}%` }}>X</span>
                    <span className="absolute top-1 ml-1.5 text-[0.625rem] font-semibold text-slate-300" style={{ left: `${lineX}%` }}>Y</span>
                    <span className="absolute ml-3 mt-1 text-[0.625rem] font-semibold text-slate-300" style={{ left: `${lineX}%`, top: `${rowY}%` }}>Z</span>
                    <span className="absolute bottom-16 ml-1.5 text-[0.625rem] font-medium text-indigo-300" style={{ left: `${lineX}%` }}>切断面</span>
                    {(['proximal', 'distal'] as const).map((which, index) => {
                      // Each line goes through its own point, ① or ②, whose
                      // marker is its only label: one ① and one ② on screen.
                      const point = annotations.length === 2 ? annotations[index] : null
                      if (!point) return null
                      const isProximal = which === 'proximal'
                      // Once the lesion is measured, the label shows the field's
                      // own value, so they can never disagree; until then it is
                      // the vessel's diameter where the line cuts it.
                      const measuredValue = Number(
                        isProximal
                          ? selectedLesion.lesionProximalDiameter
                          : selectedLesion.lesionDistalDiameter,
                      )
                      const diameter =
                        selectedLesion.stenosisRate !== '' && measuredValue > 0
                          ? measuredValue
                          : lineDiameters[which]
                      return (
                        <div
                          key={which}
                          className="pointer-events-auto absolute bottom-0 top-0 w-3 -translate-x-1/2 cursor-ew-resize touch-none"
                          style={{ left: `${point.x}%` }}
                          title={isProximal ? '病変近位径の位置（左右にドラッグ）' : '病変遠位径の位置（左右にドラッグ）'}
                          onPointerDown={(event) => handleLinePointerDown(which, event)}
                          onPointerMove={handleLinePointerMove}
                          onPointerUp={handleLinePointerUp}
                          onPointerCancel={handleLinePointerUp}
                        >
                          <div className="absolute bottom-0 left-1/2 top-0 w-px -translate-x-1/2 bg-slate-300/70" />
                          <span className="pointer-events-none absolute left-1/2 top-[4.5rem] ml-1 whitespace-nowrap rounded bg-white/90 px-1.5 py-0.5 text-[0.625rem] text-gray-700 shadow-sm">
                            {isProximal ? '近位径' : '遠位径'}{' '}
                            {diameter != null ? `${formatMeasurement(diameter)} mm` : '—'}
                          </span>
                        </div>
                      )
                    })}
                    {sliceCrossSectionArea == null && (
                      <p
                        data-slider-avoid
                        className="absolute mt-4 -translate-x-1/2 whitespace-nowrap rounded-full bg-white/90 px-3 py-1 text-xs text-gray-600 shadow-sm"
                        style={{ left: `${lineX}%`, top: `${rowY}%` }}
                      >
                        測定補助線の位置を調整してください
                      </p>
                    )}
                  </motion.div>
                )}
                </AnimatePresence>
                <AnimatePresence>
                {activeTool === 'slice' && sliceCrossSectionArea != null && (
                  <motion.div
                    key="slice-area"
                    {...fade}
                    className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-full border border-gray-100 bg-white px-4 py-1.5 shadow-sm"
                  >
                    <span className="text-xs text-gray-500">
                      断面積 <span className="font-semibold text-gray-900">{formatMeasurement(sliceCrossSectionArea)}</span> mm²
                    </span>
                  </motion.div>
                )}
                </AnimatePresence>
              </>
            )}
          </div>

          </div>
        </TabbedBlock>

        {/* The right column (Aki 11/27): 計測値・形状, and 測定 (the blood pressure and FFRを計算)
            under it, so the viewer and this column end at the same line. */}
        <div className="flex min-w-0 flex-col gap-4">
        {/* 計測値・形状 */}
        <TabbedBlock label="計測値・形状" className="flex-1">
          <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:flex-row lg:flex-col">
          {/* @container: the values go in pairs (two columns) when the block itself is wide enough
              (about 288 px), not by the width of the window: in English the names are longer and
              at the large font size everything is bigger, so the pairs would not fit. */}
          <div className="@container flex-1 lg:flex-none">
            <p className="text-base font-semibold text-gray-900">計測値</p>
            <div className="mt-3 grid grid-cols-1 gap-x-2 gap-y-2.5 @[18rem]:grid-cols-2 @[18rem]:gap-x-3">
              {SELECTED_LESION_FIELDS.map(({ key, label, unit, readOnly }, index) => {
                const ffrKey = FFR_INPUT_KEY_BY_FIELD[key]
                const range = ffrKey ? ffrRangeFor(ffrKey, Number(bloodPressure) || 100) : null
                const numericValue = Number(selectedLesion[key])
                // A stenosis length under 1 mm (over 8 mm) is raised to 1 mm (lowered to 8 mm) for the FFR calculation only.
                const rangeValue = key === 'stenosisLength' ? ffrStenosisLength(numericValue) : numericValue
                const lengthAdjustment =
                  key === 'stenosisLength' && selectedLesion[key] !== ''
                    ? ffrStenosisLengthAdjustment(numericValue)
                    : null
                const isOutOfRange =
                  !!range &&
                  selectedLesion[key] !== '' &&
                  (!Number.isFinite(rangeValue) || rangeValue < range[0] || rangeValue > range[1])
                return (
                  <div key={key} data-lesion-field={key}
                    className={`flex flex-col text-xs ${key === 'lesionPosition' ? '@[18rem]:col-span-2' : ''}`}
                  >
                    {/* The name and its value side by side with no gap; the hints go on a line below. The
                        sizes follow the width of the block (not of the window), like the two columns do:
                        compact in two narrow columns, roomier when there is room, so a column never runs
                        into the next one when the window is resized (Aki 11/26). */}
                    <div className="flex items-center gap-2 @[18rem]:gap-1 @[24rem]:gap-2">
                      <span className="w-[4.75rem] shrink-0 text-gray-500 @[18rem]:w-[3.75rem] @[24rem]:w-[4.75rem]">{label}</span>
                      <div className="flex items-center gap-1">
                        <GlowingInput
                          // After a measurement, top to bottom, one after another.
                          delayMs={index * 50}
                          type="text"
                          // 病変位置 is a word (近位 / 中間 / 遠位) the measurement fills in: shown in English with the 言語 setting.
                          value={
                            key === 'lesionPosition' && language === 'en'
                              ? (POSITION_SHORT_EN[selectedLesion[key]] ?? toEnglish(selectedLesion[key]) ?? selectedLesion[key])
                              : selectedLesion[key]
                          }
                          readOnly={readOnly}
                          title={readOnly ? '自動計算される値です（直接編集はできません）' : undefined}
                          onChange={
                            readOnly
                              ? undefined
                              : (event) => handleSelectedLesionFieldChange(key, event.target.value)
                          }
                          className={`w-16 rounded border px-1.5 py-1 text-right outline-none @[18rem]:w-11 @[18rem]:px-1 @[24rem]:w-16 @[24rem]:px-1.5 ${
                            isOutOfRange
                              ? 'border-red-300 text-red-500'
                              : readOnly
                                ? `cursor-default border-gray-100 bg-gray-50 ${
                                    key === 'stenosisRate' ? 'text-blue-600' : 'text-gray-400'
                                  }`
                                : 'border-gray-200 text-gray-900 focus:border-indigo-400'
                          }`}
                        />
                        <span className="min-w-6 shrink-0 text-gray-400">{unit}</span>
                      </div>
                    </div>
                    {(range || (key === 'stenosisLength' && lengthAdjustment)) && (
                      <div className="mt-0.5 flex flex-col">
                        {range && (
                          <span
                            title="FFRの推定式の学習範囲です。範囲外の値ではFFRを計算できません"
                            className={`text-[0.6875rem] ${isOutOfRange ? 'text-red-500' : 'text-gray-400'}`}
                          >
                            {`学習範囲 ${formatRangeBound(range[0], 'min')}〜${formatRangeBound(range[1], 'max')}`}
                          </span>
                        )}
                        {key === 'stenosisLength' && lengthAdjustment && (
                          <span title={lengthAdjustment.message} className="text-[0.6875rem] text-amber-600">
                            {`FFRの計算には ${lengthAdjustment.used} mm を使用`}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          <LesionSnapshotPanel
            proximalDiameter={Number(selectedLesion.lesionProximalDiameter) || 0}
            minDiameter={Number(selectedLesion.minVesselDiameter) || 0}
            distalDiameter={Number(selectedLesion.lesionDistalDiameter) || 0}
            stenosisLength={Number(selectedLesion.stenosisLength) || 0}
            shape={lesionShape}
            cutFraction={activeTool === 'slice' ? cutFraction : null}
            crossSection={activeTool === 'slice' ? sliceOutline : null}
            crossSectionArea={activeTool === 'slice' ? sliceCrossSectionArea : null}
            depth={activeTool === 'slice' ? (depth / 100) * SLICE_DEPTH_LIMIT : null}
            depthCut={activeTool === 'slice' ? sliceLengthwise : null}
            isMeasuring={isMeasuring}
            awaitingConfirm={annotations.length === 2 && selectedLesion.stenosisRate === ''}
          />
          </div>
        </TabbedBlock>

        {/* 測定: the name, the value and the button on one line while the block has room for all
            three, and the button on a line under them when it has not (a wrapping row, so it
            holds in any language and font size: the box of the value never gets squeezed to
            nothing by a long name or button text). The card takes nearly all of the spare room
            (grow 100 against 1), so the button keeps its own width while it is beside it, and
            fills the line when it is alone on one. */}
        <TabbedBlock label="測定">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-3 p-4">
            <div className="min-w-[13.5rem] grow-[100] basis-0">
              <BloodPressureCard compact value={bloodPressure} onChange={handleBloodPressureChange} />
            </div>
            {!viewFrame && (
              <button
                type="button"
                onClick={handleCalculateFfr}
                disabled={!canCalculate}
                title={disabledReason}
                className="grow whitespace-nowrap rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-2 text-sm font-medium text-white transition hover:from-blue-700 hover:to-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                FFRを計算
              </button>
            )}
          </div>
        </TabbedBlock>
        </div>
      </div>

      {/* 保存 at the right end, under the right column (Aki 11/27). */}
      {!viewFrame && (
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={handleSave}
            disabled={!measurement || isSavingHistory}
            title={
              measurement
                ? 'この計測結果をこのフォルダに保存します（解析結果一覧に追加され、フォルダを「+」で開き直しても表示されます）'
                : '先にFFRを計算してください'
            }
            className="rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-8 py-2 text-sm font-medium text-white transition hover:from-blue-700 hover:to-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            保存
          </button>
        </div>
      )}

      <div className="mt-4">
        <SavedSnapshotsPanel
          savedSnapshots={savedSnapshots}
          isLoading={isLoadingSaved}
          onDelete={handleDeleteSnapshot}
          onEdit={handleOpenSnapshot}
          onDownloadPdf={handleDownloadPdf}
        />
      </div>

      {/* Into <body>, outside the page, like the app's other dialogs. */}
      {isInfoOpen &&
        validModel &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
            onClick={() => setIsInfoOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(event) => event.stopPropagation()}
              className="relative w-full max-w-xs overflow-hidden rounded-2xl bg-white shadow-xl [&>div]:border-t-0"
            >
              <button
                type="button"
                onClick={() => setIsInfoOpen(false)}
                className="absolute -right-3 -top-3 flex h-7 w-7 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-400 shadow-sm transition hover:text-gray-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
              <ModelInfoCard model={validModel} />
            </div>
          </div>,
          document.body,
        )}

      <AnimatePresence>
        {isOpeningSaved && <LoadingOverlay message="保存した状態を読み込んでいます..." />}
      </AnimatePresence>

      <AnimatePresence>{isPreparingReport && <LoadingOverlay message={LOADING_REPORT} />}</AnimatePresence>
      <AnimatePresence>{isMeasuring && <LoadingOverlay message="病変を計測しています..." />}</AnimatePresence>

      <AnimatePresence>{isCalculatingFfr && <LoadingOverlay message="FFRを計算しています..." />}</AnimatePresence>

      <AnimatePresence>
        {toast && (
          <Toast
            message={toast.message}
            variant={toast.variant}
            onDismiss={toast.persistent ? dismissToast : undefined}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
