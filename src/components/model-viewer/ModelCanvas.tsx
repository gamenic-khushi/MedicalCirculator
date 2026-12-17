import {
  forwardRef,
  Suspense,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Bounds, OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'

import { nearerToHeart } from '@/lib/heartDistance'
import { fadeInModel, glideZoom } from '@/lib/sceneMotion'
import {
  computeCrossSection,
  lengthwiseCutAtDepth,
  loopArea,
  SLICE_DEPTH_LIMIT,
  type PlaneOutline,
} from '@/lib/slicePlane'
import type { LesionProfileSample } from '@/lib/twoPointLesionMeasurement'
import { centreLineFractionAtPlane, extendVesselSweep, measureVesselSweep } from '@/lib/vesselSweep'
import { vesselSegmentWeights } from '@/lib/vesselSegmentWeights'
import type { CameraState } from '@/types/viewerState'

import { FlowLines, type FlowPath } from './FlowLines'
import { Model3D } from './Model3D'
import { ffrColor } from '@/lib/ffrColor'
import { isVesselPixel } from '@/lib/vesselPixel'
import { createSegmentUniforms, patchMeshMaterials, segmentCutPlanes } from './segmentPaint'
import { SliceCapMeshes } from './SliceCapMeshes'
import { ViewerEnvironment } from './ViewerEnvironment'

export type ViewerTool = 'rotate' | 'pan' | 'slice'

export interface ModelCanvasHandle {
  zoomIn: () => void
  zoomOut: () => void
  setTool: (tool: ViewerTool) => void
  // The view as an image. By default on the plain light background, without the
  // space and the floor (for reports and learning content); `asShown` keeps
  // exactly what the viewer shows.
  capture: (options?: { asShown?: boolean }) => string | null
  measureVesselWidth: (xPercent: number, yPercent: number) => number | null
  measureAdaptiveReferenceWidth: (
    xPercent: number,
    yPercent: number,
    direction: 1 | -1,
  ) => { width: number; y: number } | null
  measureLesionPosition: (xPercent: number, yPercent: number) => string | null
  measureLesionSweep: (
    proximalWorld: [number, number, number],
    distalWorld: [number, number, number],
  ) => {
    proximalDiameter: number
    distalDiameter: number
    minArea: number
    minDiameter: number
    length: number
    narrowestFraction: number
    narrowestPoint: { x: number; y: number } | null
    narrowestWorld: [number, number, number]
    stenosisLength: number
    // The vessel's outline between the two points, as the view's up sees it.
    profile: LesionProfileSample[]
  } | null
  measureDistance3D: (
    x1Percent: number,
    y1Percent: number,
    x2Percent: number,
    y2Percent: number,
  ) => number | null
  determineProximalPoint: (
    x1Percent: number,
    y1Percent: number,
    x2Percent: number,
    y2Percent: number,
  ) => {
    decision: 'first' | 'second' | null
    reach1: { maxWidth: number; stepsCompleted: number; hitDecisiveWidth: boolean }
    reach2: { maxWidth: number; stepsCompleted: number; hitDecisiveWidth: boolean }
  } | null
  // Which of two points on the model lies nearer the heart along its vessels,
  // whatever the camera; null when that can't be told.
  nearerToHeart: (
    first: [number, number, number],
    second: [number, number, number],
  ) => 'first' | 'second' | null
  measureBifurcationAngle: (xPercent: number, yPercent: number) => number | null
  highlightAt: (xPercent: number, yPercent: number, referenceWidth?: number) => boolean
  highlightSegment: (
    x1Percent: number,
    y1Percent: number,
    x2Percent: number,
    y2Percent: number,
    referenceWidth?: number,
    // Where ① and ② are on the model, when known: the stretch of vessel measured between them
    // is then coloured as it is, not roughly from where they are on the screen.
    worldEnds?: [[number, number, number], [number, number, number]],
  ) => boolean
  // The colour of the measured stretch (sRGB, each 0 to 1): the FFR scale's colour at the FFR
  // (Aki 12/16: the vessel matches the triangle on the bar).
  setSegmentColor: (rgb: [number, number, number]) => void
  clearSelection: () => void
  hideHighlight: () => void
  showHighlight: () => void
  getWorldPoint: (xPercent: number, yPercent: number) => [number, number, number] | null
  // Smoothly turns, moves and zooms the view so the vessel from `first` to
  // `second` lies left to right along the screen's horizontal centre line,
  // with `first` at `firstX` and `second` at `secondX` (percent of the width).
  // False when the view could not be moved (nothing to move yet).
  alignViewToVessel: (
    first: [number, number, number],
    second: [number, number, number],
    firstX: number,
    secondX: number,
  ) => boolean
  // Moves the model along the line of sight, `depth` being -1 to 1 of the
  // travel allowed from where it was when the slider was last at 0: positive
  // brings it towards the viewer, negative takes it away. Which vessel lies
  // under the crosshair changes as it passes through the model, and so does
  // the cut when the cutting line is not in the middle of the view.
  setDepth: (depth: number) => void
  // Puts ③ back as it was saved (Aki 11/30): waits for the scissors' move to the aligned view to
  // end (that is where the cutting plane is set up, as the first time), then does what the user
  // did: the depth slider to `depth` (0 to 1 of the travel) and the zoom to the distance of the
  // saved camera. Resolves when that is done.
  restoreSliceView: (saved: CameraState, depth: number) => Promise<boolean>
  // Diameter of the vessel cut by a vertical plane through the screen column
  // at `xPercent`, as the equivalent circle of the cut's area: the vessel
  // nearest `yPercent` in that column, found on its surface at `point`. Null
  // when nothing is there. With `onlyThatRow` the vessel must be right at
  // `yPercent` (not merely near it), and with `near` it is the surface along
  // that line of sight closest to `near`, so the point stays on its own vessel.
  measureDiameterAtScreenX: (
    xPercent: number,
    yPercent: number,
    options?: { onlyThatRow?: boolean; near?: [number, number, number] },
  ) => { diameter: number; area: number; point: [number, number, number] } | null
  // How many screen pixels one model unit covers at the orbit target — grows as
  // the user zooms in. Null before the view is ready.
  getPixelsPerUnit: () => number | null
  projectWorldPoint: (point: [number, number, number]) => { x: number; y: number } | null
  getCameraState: () => CameraState | null
  // Takes the view back to where it was when the model first showed: turn, position,
  // zoom and depth. False when that is not known yet.
  resetView: () => boolean
  // The blood flow effect (Aki 11/25): light-blue bands along the vessel from the world
  // point `a` (①) to `b` (②), as strong and as fast as the FFR allows (null: not calculated
  // yet); null switches it off. It is never in a captured picture.
  setFlow: (flow: { ffr: number | null } | null) => void
  // Where something of this size (in px) fits in the view without covering the model: the middle of
  // the emptiest place near the centre, as a percentage of the view's width and height; null when
  // the view is not drawn yet. Used to put the depth slider where it is clearly visible (Aki 11/26).
  // `avoid`: boxes (pixels from the view's top-left corner) to stay off as well, e.g. a hint.
  findFreeSpot: (
    size: { width: number; height: number },
    avoid?: { x: number; y: number; width: number; height: number }[],
  ) => { x: number; y: number } | null
  // Stops the flow effect and draws the frame without it, for a picture that is about to be
  // taken of the page (the DOM is drawn from the canvas as it is); the function it returns
  // puts the effect back.
  pauseFlow: () => () => void
}

interface ModelCanvasProps {
  url: string
  extension: string
  color: string
  controlsEnabled?: boolean
  initialCamera?: CameraState | null
  onCameraChange?: (state: CameraState) => void
  // Fires continuously while the camera is moving (every OrbitControls
  // 'change' tick), not just once it settles — lets a caller re-project any
  // world-anchored annotation markers every frame so they stay pinned to
  // the mesh instead of visibly drifting during the rotate/pan/zoom itself.
  onCameraMove?: () => void
  // While on, the cutting plane is fixed to the screen, at the column given by
  // `sliceCutX` (the page draws the cutting line there), so moving the model
  // moves the cut.
  sliceMode?: boolean
  // Where the cutting line stands across the view, as a percent of its width
  // (50 is the middle).
  sliceCutX?: number
  // A point of the model the cutting line is kept at, wherever the camera is: the
  // cut is set up through the column this point shows at, so `sliceCutX` is only
  // used until it is known. The page gives the narrowest cut of the lesion here.
  sliceLockPoint?: [number, number, number] | null
  // Where the cutting plane crosses the centre line of the lesion measured
  // last, 0 at ① to 1 at ②, or null when it crosses outside it. Called
  // whenever the plane or that measurement changes.
  onSliceCutChange?: (fraction: number | null) => void
  // Where the cutting plane shows on the screen, in percent of the view's width.
  // The plane stays fixed to the model when the depth slider or the zoom moves
  // the camera, so it no longer stands at `sliceCutX` then; null when unknown.
  onSliceLineXChange?: (x: number | null) => void
  // Where the horizontal line stands, in percent of the view's height from the
  // top (50 is the middle). The vessel under its crossing with the cutting line
  // is the one that is cut and counted.
  sliceLineY?: number
  // Turning, moving and the mouse-wheel / pinch zoom are switched off (the
  // zoom buttons and the depth slider still work) — the model stays where the
  // scissors put it.
  viewLocked?: boolean
  onSliceAreaChange?: (area: number | null) => void
  // The shape of the cut being measured, flattened onto the cutting plane.
  onSliceOutlineChange?: (outline: PlaneOutline | null) => void
  // The lesion cut lengthwise at the depth slider's depth (see lengthwiseCut),
  // or null when the cut is not between ① and ②.
  onSliceLengthwiseChange?: (runs: LesionProfileSample[][] | null) => void
  // Called once, as soon as the model has loaded, with its largest dimension in
  // model units — lets a page tell when a model is not in millimetres.
  onModelSize?: (maxDimension: number) => void
}

interface ThreeState {
  camera: THREE.Camera
  scene: THREE.Scene
  gl: THREE.WebGLRenderer
}

const FALLBACK_HIGHLIGHT_RADIUS = 0.28
// A highlight sized strictly to the vessel's real width becomes imperceptible
// (a handful of pixels) once the camera is framing the whole model — which is
// exactly when a narrow stenosis is most clinically interesting. Enforce a
// floor in screen-space pixels so the highlight is always clearly visible.
const MIN_HIGHLIGHT_RADIUS_PX = 12
// A segment highlight is a chain of overlapping discs, so each disc's own
// radius pads past the first/last sample point — kept smaller than the
// single-point highlight so the fill doesn't bulge past the ①/② markers.
const SEGMENT_MIN_HIGHLIGHT_RADIUS_PX = 6
const HIGHLIGHT_COLOR = new THREE.Color(0x39ff14)
const WHITE = new THREE.Color(1, 1, 1)
const EDGE_SCAN_STEP_PERCENT = 0.4
const EDGE_SCAN_MAX_PERCENT = 25
const BRANCH_SCAN_ANGLE_STEPS = 16
const BRANCH_SCAN_MAX_RADIUS_PERCENT = 20
const BRANCH_MIN_SEPARATION_STEPS = Math.round(BRANCH_SCAN_ANGLE_STEPS / 6)
const SNAP_SEARCH_RADII_PERCENT = [0.5, 1, 2, 3, 5]
const SNAP_SEARCH_ANGLE_STEPS = 8
const POSITION_SCAN_STEP_PERCENT = 1
const POSITION_SCAN_MAX_STEPS = 45
const POSITION_WIDTH_JUMP_RATIO = 1.6
const SEGMENT_HIGHLIGHT_STEPS = 30
// A reference (healthy) width used to be sampled at fixed screen-percentage
// offsets from the lesion — which brackets a different real segment length
// depending on how long the lesion is, and a different real distance
// depending on zoom. Walking outward until width stops changing instead
// finds the actual healthy vessel next to the lesion, regardless of either.
const REFERENCE_PLATEAU_STABLE_STEPS = 3
const REFERENCE_PLATEAU_TOLERANCE_RATIO = 0.08
const ALIGN_DURATION_MS = 500
// Heights (percent of the view, either side of the point being measured) tried
// in turn when looking for the vessel a diameter line cuts.
const LINE_SEARCH_OFFSETS_PERCENT = [0, 2, -2, 4, -4, 6, -6, 8, -8, 10, -10, 12, -12, 15, -15, 18, -18]
const HEART_PROXIMITY_STEP_PERCENT = 1
const HEART_PROXIMITY_MAX_STEPS = 20
const HEART_PROXIMITY_DECISIVE_WIDTH_RATIO = 1.4
// A branch's root can flare wider than its own tip right where it meets the
// trunk, then narrow again a few steps further out — crossing the decisive
// ratio for a single step there used to latch the decision immediately,
// confidently calling the branch "proximal" before the walk ever saw it
// narrow back down. Requiring the ratio to hold for several consecutive
// steps lets the walk see past that local flare before committing.
const HEART_PROXIMITY_DECISIVE_CONFIRM_STEPS = 3
// Below this relative gap between the two sides' widest real measurement,
// treat width as inconclusive rather than trusting a razor-thin difference
// that's as likely to be raycasting noise as a genuine signal.
const HEART_PROXIMITY_WIDTH_TIE_TOLERANCE = 0.1

// Mounts with the model (inside its Suspense), so it fades the model in as soon
// as it has loaded; keyed by the URL, so each new model fades in too.
function ModelFadeIn({ groupRef }: { groupRef: RefObject<THREE.Group | null> }) {
  useEffect(() => {
    const group = groupRef.current
    if (!group) return
    const fade = fadeInModel(group)
    return () => fade.stop()
  }, [groupRef])
  return null
}

function SceneAccessor({ stateRef }: { stateRef: MutableRefObject<ThreeState | null> }) {
  const three = useThree()
  useEffect(() => {
    stateRef.current = { camera: three.camera, scene: three.scene, gl: three.gl }
  })
  return null
}

// Reports the loaded model's size once. The model loads asynchronously (the
// group is empty until then), so it keeps checking each frame until the group
// has geometry.
function ModelSizeReporter({
  groupRef,
  onSize,
}: {
  groupRef: MutableRefObject<THREE.Group | null>
  onSize: (maxDimension: number) => void
}) {
  const reported = useRef(false)
  useFrame(() => {
    if (reported.current) return
    const group = groupRef.current
    if (!group) return
    const box = new THREE.Box3().setFromObject(group)
    if (box.isEmpty()) return
    reported.current = true
    const size = box.getSize(new THREE.Vector3())
    onSize(Math.max(size.x, size.y, size.z))
  })
  return null
}

// Where the view stood once the model was fitted into it (or, for a restored capture,
// where it was restored to): what リセット takes the view back to. It waits a few frames
// after the model has geometry, so the fit has been done.
interface HomeView {
  position: THREE.Vector3
  target: THREE.Vector3
  up: THREE.Vector3
}

function HomeViewRecorder({
  groupRef,
  controlsRef,
  homeRef,
}: {
  groupRef: MutableRefObject<THREE.Group | null>
  controlsRef: MutableRefObject<OrbitControlsImpl | null>
  homeRef: MutableRefObject<HomeView | null>
}) {
  const frames = useRef(0)
  const recorded = useRef(false)
  useFrame(({ camera }) => {
    if (recorded.current) return
    const group = groupRef.current
    const controls = controlsRef.current
    if (!group || !controls || new THREE.Box3().setFromObject(group).isEmpty()) return
    frames.current += 1
    if (frames.current < 4) return
    recorded.current = true
    homeRef.current = {
      position: camera.position.clone(),
      target: controls.target.clone(),
      up: camera.up.clone(),
    }
  })
  return null
}

function CameraTargetRestorer({
  target,
  controlsRef,
}: {
  target: CameraState['target'] | undefined
  controlsRef: MutableRefObject<OrbitControlsImpl | null>
}) {
  useEffect(() => {
    if (!target) return
    controlsRef.current?.target.set(...target)
    controlsRef.current?.update()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

export const ModelCanvas = forwardRef<ModelCanvasHandle, ModelCanvasProps>(function ModelCanvas(
  {
    url,
    extension,
    color,
    controlsEnabled = true,
    initialCamera,
    onCameraChange,
    onCameraMove,
    sliceMode = false,
    sliceCutX = 50,
    sliceLockPoint = null,
    onSliceCutChange,
    onSliceLineXChange,
    sliceLineY = 50,
    viewLocked = false,
    onSliceAreaChange,
    onSliceOutlineChange,
    onSliceLengthwiseChange,
    onModelSize,
  },
  ref,
) {
  const controlsRef = useRef<OrbitControlsImpl>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const threeStateRef = useRef<ThreeState | null>(null)
  const paintedMeshRef = useRef<THREE.Mesh | null>(null)
  const lastHighlightRef = useRef<{ points: THREE.Vector3[]; radius: number } | null>(null)
  // The colour on the measured stretch of vessel: the meshes it is on, each with how much of the wall
  // around the centre line each vertex is (its `segLat`), and the two cut planes at ① and ②, which
  // the meshes' materials colour by (see paintMeasuredStretch).
  const segmentPaintRef = useRef<{ mesh: THREE.Mesh; weights: Float32Array }[] | null>(null)
  const segmentUniformsRef = useRef(createSegmentUniforms(ffrColor(1)))
  const modelGroupRef = useRef<THREE.Group>(null)
  const floorRef = useRef<THREE.Group>(null)
  const [slicePlane, setSlicePlane] = useState<THREE.Plane | null>(null)
  // Where the screen-centre line of sight meets the model; that surface point
  // lies on the cutting plane, so the cut through it is the vessel to measure.
  const [sliceFocusPoint, setSliceFocusPoint] = useState<[number, number, number] | null>(null)
  const sliceFrameRef = useRef<number | null>(null)
  const alignFrameRef = useRef<number | null>(null)
  const homeViewRef = useRef<HomeView | null>(null)
  // How far the depth slider has moved the model away from where it was put.
  const depthOffsetRef = useRef(0)
  const sliceModeRef = useRef(sliceMode)
  const sliceCutXRef = useRef(sliceCutX)
  const sliceLineYRef = useRef(sliceLineY)
  const sliceLockRef = useRef(sliceLockPoint)
  // Whether the cut is between ① and ②, where only a limited depth behind the
  // horizontal line is cut, so a vessel running behind the lesion is left out.
  const [sliceDepthLimit, setSliceDepthLimit] = useState<number | null>(null)
  const slicePlaneRef = useRef<THREE.Plane | null>(null)
  // The cut as it was last set up under the camera: the plane, a point on it
  // that the cutting line is drawn through (the surface point where the cutting
  // line and the horizontal line cross on the screen, if the model is hit
  // there), and the surface point the cut is taken through. Moving the camera
  // along the line of sight (the depth slider, the zoom) keeps all three, so the
  // cut stays on the same place of the model.
  const sliceAnchorRef = useRef<{
    plane: THREE.Plane
    reference: THREE.Vector3
    focus: [number, number, number] | null
  } | null>(null)
  // Set just before the camera is moved by the depth slider or the zoom.
  const holdSliceRef = useRef(false)
  const holdGenerationRef = useRef(0)
  // The zoom buttons' glide in progress (see glideZoom).
  const zoomGlideRef = useRef<ReturnType<typeof glideZoom> | null>(null)
  const pendingSliceModeRef = useRef<'full' | 'focus'>('full')
  // The centre line of the lesion measured last (a station every few percent of
  // a diameter, with the length reached at each), to place the cut along it.
  // The blood flow (see FlowLines): its path, and its group to hide for a capture.
  const [flowPath, setFlowPath] = useState<FlowPath | null>(null)
  const flowGroupRef = useRef<THREE.Group>(null)
  // The vessel's whole centre line (the stretch between ① ② and the vessel on from both ends),
  // worked out once for each measurement.
  const wholeVesselRef = useRef<{ sweep: object; path: Omit<FlowPath, 'ffr'> } | null>(null)
  const lastSweepRef = useRef<{
    centres: THREE.Vector3[]
    profile: LesionProfileSample[]
    // The two surface points it was measured between: ① and ②.
    ends: [THREE.Vector3, THREE.Vector3]
  } | null>(null)

  useEffect(() => {
    sliceModeRef.current = sliceMode
  }, [sliceMode])

  // Dragging the cutting line moves the cut across the model.
  useEffect(() => {
    sliceCutXRef.current = sliceCutX
    if (sliceModeRef.current) scheduleSliceUpdate('full')
    // scheduleSliceUpdate only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sliceCutX])

  // The lock point is where the cutting line belongs: set the cut up again there.
  const sliceLockKey = sliceLockPoint ? sliceLockPoint.join(',') : ''
  useEffect(() => {
    sliceLockRef.current = sliceLockPoint
    if (sliceModeRef.current) scheduleSliceUpdate('full')
    // scheduleSliceUpdate only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sliceLockKey])

  // Moving the horizontal line moves the crossing the cut is taken under.
  useEffect(() => {
    sliceLineYRef.current = sliceLineY
    if (sliceModeRef.current) scheduleSliceUpdate('focus')
    // scheduleSliceUpdate only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sliceLineY])

  function reportCutFraction() {
    const plane = slicePlaneRef.current
    const sweep = lastSweepRef.current
    const fraction =
      plane && sweep
        ? centreLineFractionAtPlane(
            plane,
            sweep.centres,
            sweep.profile.map((sample) => sample.arc),
          )
        : null
    onSliceCutChange?.(fraction)
    setSliceDepthLimit(fraction != null ? SLICE_DEPTH_LIMIT : null)
    reportLengthwiseCut(fraction != null)
  }

  // The lengthwise section the depth slider moves through the lesion: the plane
  // square to the depth direction, as far behind the surface the horizontal line
  // lies on as the model has been slid away (0 to SLICE_DEPTH_LIMIT mm).
  function reportLengthwiseCut(betweenPoints: boolean) {
    if (!onSliceLengthwiseChange) return
    const sweep = lastSweepRef.current
    const anchor = sliceAnchorRef.current
    const camera = threeStateRef.current?.camera
    const modelGroup = modelGroupRef.current
    if (!betweenPoints || !sweep || !anchor?.focus || !camera || !modelGroup) {
      onSliceLengthwiseChange(null)
      return
    }
    const meshes: THREE.Mesh[] = []
    modelGroup.traverse((child) => {
      if (child instanceof THREE.Mesh) meshes.push(child)
    })
    onSliceLengthwiseChange(
      lengthwiseCutAtDepth(
        meshes,
        new THREE.Vector3(...anchor.focus),
        -depthOffsetRef.current,
        new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize(),
        anchor.plane.normal,
        sweep.profile.map((sample, index) => ({ ...sample, centre: sweep.centres[index] })),
      ),
    )
  }

  // The cutting plane is set up under the camera: it holds the screen's up
  // direction and the line of sight through the column the cutting line stands
  // at, so seen from the camera it is exactly that vertical line (through the
  // middle of the view it is also parallel to the line of sight, and its normal
  // is the camera's right direction). It is set up again whenever the camera is
  // turned or moved, or the cutting line is dragged — the model is what moves
  // under it. Moving the camera along the line of sight with the depth slider
  // or the zoom keeps the plane where it is on the model instead (the line
  // drawn on the screen follows), so the cut does not change.
  // 'focus' keeps the plane and only looks again for the vessel under the
  // horizontal line (it was moved).
  function updateSlice(requested: 'full' | 'focus' = 'full') {
    const camera = threeStateRef.current?.camera
    if (!camera) return
    const canvasElement = containerRef.current?.querySelector('canvas')
    if (camera instanceof THREE.PerspectiveCamera && canvasElement && canvasElement.clientHeight > 0) {
      camera.aspect = canvasElement.clientWidth / canvasElement.clientHeight
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld()
    const hold = holdSliceRef.current && requested === 'full'
    holdSliceRef.current = false
    const previous = sliceAnchorRef.current
    const modelGroup = modelGroupRef.current
    const lineY = sliceLineYRef.current

    let anchor = previous
    if (!previous || (!hold && requested === 'full')) {
      const locked = sliceLockRef.current
        ? projectToPercent(new THREE.Vector3(...sliceLockRef.current), camera)?.x
        : undefined
      const cutX = locked != null ? Math.min(Math.max(locked, 0), 100) : sliceCutXRef.current
      let normal = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize()
      if (cutX !== 50) {
        const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize()
        const ray = new THREE.Vector3((cutX / 100) * 2 - 1, 0, 0.5)
          .unproject(camera)
          .sub(camera.position)
          .normalize()
        const tilted = new THREE.Vector3().crossVectors(ray, up)
        if (tilted.lengthSq() > 1e-12) normal = tilted.normalize()
      }
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, camera.position)
      // The point of the plane where the cutting line and horizontal line cross
      // on the screen, at the distance of the orbit target.
      const toTarget = controlsRef.current ? camera.position.distanceTo(controlsRef.current.target) : 1
      const reference = new THREE.Vector3((cutX / 100) * 2 - 1, -((lineY / 100) * 2 - 1), 0.5)
        .unproject(camera)
        .sub(camera.position)
        .normalize()
        .multiplyScalar(toTarget)
        .add(camera.position)
      let focus: [number, number, number] | null = null
      if (modelGroup) {
        modelGroup.updateMatrixWorld(true)
        const hit = hitAt(cutX, lineY, modelGroup)
        if (hit) focus = hit.point.toArray() as [number, number, number]
      }
      // Where the surface is hit, the line is drawn through that very point (it
      // is on the plane), so it keeps to the same place of the vessel when the
      // camera moves along the line of sight; a point further in or out would
      // drift away from it as the perspective changes.
      anchor = { plane, reference: focus ? new THREE.Vector3(...focus) : reference, focus }
    } else if (previous && requested === 'focus') {
      // The plane stays; the vessel is looked for along the horizontal line, at
      // the column where the cutting line shows now, and taken onto the plane.
      let focus: [number, number, number] | null = null
      const shownX = projectToPercent(previous.reference, camera)?.x
      if (modelGroup && shownX != null) {
        modelGroup.updateMatrixWorld(true)
        const hit = hitAt(shownX, lineY, modelGroup)
        if (hit) {
          focus = previous.plane.projectPoint(hit.point, new THREE.Vector3()).toArray() as [number, number, number]
        }
      }
      anchor = { ...previous, focus, reference: focus ? new THREE.Vector3(...focus) : previous.reference }
    }
    if (!anchor) return
    sliceAnchorRef.current = anchor
    slicePlaneRef.current = anchor.plane
    setSlicePlane(anchor.plane)
    setSliceFocusPoint(anchor.focus)
    onSliceLineXChange?.(projectToPercent(anchor.reference, camera)?.x ?? null)
    reportCutFraction()
  }

  // The next set-up of the cut keeps the plane (see updateSlice); lapses after a
  // couple of frames if the camera did not actually move. Only the latest hold
  // lapses: when the camera moves every frame (the zoom glide, dragging the
  // depth slider), an earlier hold's lapse would otherwise land just before the
  // set-up of a later move and let the plane be set up again under the camera.
  function holdSliceThisFrame() {
    holdSliceRef.current = true
    const hold = ++holdGenerationRef.current
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (holdGenerationRef.current === hold) holdSliceRef.current = false
      }),
    )
  }

  function projectToPercent(point: THREE.Vector3, camera: THREE.Camera) {
    const ndc = point.clone().project(camera)
    if (ndc.z > 1) return null
    return { x: (ndc.x * 0.5 + 0.5) * 100, y: (-ndc.y * 0.5 + 0.5) * 100 }
  }

  // At most once per frame, however many camera changes arrive.
  function scheduleSliceUpdate(requested: 'full' | 'focus' = 'full') {
    // A full set-up asked for in the same frame wins over a focus-only one.
    if (requested === 'full' || sliceFrameRef.current === null) pendingSliceModeRef.current = requested
    if (sliceFrameRef.current !== null) return
    sliceFrameRef.current = requestAnimationFrame(() => {
      sliceFrameRef.current = null
      if (sliceModeRef.current) updateSlice(pendingSliceModeRef.current)
    })
  }

  function handleControlsChange() {
    onCameraMove?.()
    if (sliceMode) scheduleSliceUpdate()
  }

  // Leaving slice mode removes the plane, which also restores the un-clipped
  // model rather than leaving a stale cut applied.
  useEffect(() => {
    if (!sliceMode) {
      if (sliceFrameRef.current !== null) {
        cancelAnimationFrame(sliceFrameRef.current)
        sliceFrameRef.current = null
      }
      setSlicePlane(null)
      setSliceFocusPoint(null)
      sliceAnchorRef.current = null
      onSliceLineXChange?.(null)
      return
    }
    updateSlice()
    // updateSlice only reads refs, so it doesn't need to be a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sliceMode])

  function resetMeshColors(mesh: THREE.Mesh) {
    const colorAttr = mesh.geometry.getAttribute('color') as THREE.BufferAttribute | undefined
    if (!colorAttr) return
    ;(colorAttr.array as Float32Array).fill(1)
    colorAttr.needsUpdate = true
  }

  function paintVesselFill(mesh: THREE.Mesh, worldPoints: THREE.Vector3[], worldRadius: number) {
    const positionAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute
    const colorAttr = mesh.geometry.getAttribute('color') as THREE.BufferAttribute | undefined
    if (!positionAttr || !colorAttr || worldPoints.length === 0) return

    const localPoints = worldPoints.map((point) => mesh.worldToLocal(point.clone()))
    const worldScale = mesh.getWorldScale(new THREE.Vector3())
    const avgScale = (worldScale.x + worldScale.y + worldScale.z) / 3 || 1
    const innerRadius = (worldRadius / avgScale) * 0.9
    const outerRadius = (worldRadius / avgScale) * 1.1

    const vertex = new THREE.Vector3()
    const blended = new THREE.Color()
    for (let i = 0; i < positionAttr.count; i += 1) {
      vertex.fromBufferAttribute(positionAttr, i)
      let minDistance = Infinity
      for (const localPoint of localPoints) {
        const distance = vertex.distanceTo(localPoint)
        if (distance < minDistance) minDistance = distance
      }
      const t = 1 - THREE.MathUtils.smoothstep(minDistance, innerRadius, outerRadius)
      blended.copy(WHITE).lerp(HIGHLIGHT_COLOR, t)
      colorAttr.setXYZ(i, blended.r, blended.g, blended.b)
    }
    colorAttr.needsUpdate = true
  }

  // Switches the colour on the measured stretch on or off (the cut planes are in the uniforms).
  function showSegmentPaint(show: boolean) {
    const painted = segmentPaintRef.current
    segmentUniformsRef.current.uSegActive.value = show && painted ? 1 : 0
    // A material that has been replaced since (a new colour) is patched again.
    if (show) for (const { mesh } of painted ?? []) patchMeshMaterials(mesh, segmentUniformsRef.current)
  }

  function clearSegmentPaint() {
    segmentPaintRef.current = null
    showSegmentPaint(false)
  }

  // Colours the vessel itself between ① and ② (Aki 12/15): every vertex of the wall around the
  // centre line that was measured, from the cut at ① to the cut at ②, and nothing else. False when
  // there is no measurement for these two points, so the caller can colour the rough way instead.
  function paintMeasuredStretch(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    worldEnds?: [[number, number, number], [number, number, number]],
  ): boolean {
    const root = modelGroupRef.current
    // The colour is for the two points on the screen now (①② can have been slid along the vessel
    // since the last measurement), so the vessel is measured between exactly those.
    let sweep = lastSweepRef.current
    if (worldEnds) {
      const moved = (point: THREE.Vector3, to: [number, number, number]) => point.distanceTo(new THREE.Vector3(...to)) > 1e-4
      if (!sweep || moved(sweep.ends[0], worldEnds[0]) || moved(sweep.ends[1], worldEnds[1])) {
        runSweep(worldEnds[0], worldEnds[1])
        sweep = lastSweepRef.current
      }
    }
    if (!sweep || !root) return false
    const count = Math.min(sweep.centres.length, sweep.profile.length)
    if (count < 2) return false
    const centres = sweep.centres.slice(0, count)
    const radii = sweep.profile.slice(0, count).map((sample) => Math.max((sample.top + sample.bottom) / 2, 1e-6))
    // A measurement that failed later leaves the one before it: only use the one that belongs to
    // the points on the screen now, i.e. that starts at ① and ends at ②.
    const firstPoint = worldEnds ? new THREE.Vector3(...worldEnds[0]) : getHitResult(x1, y1)?.point
    const lastPoint = worldEnds ? new THREE.Vector3(...worldEnds[1]) : getHitResult(x2, y2)?.point
    if (!firstPoint || !lastPoint) return false
    if (firstPoint.distanceTo(centres[0]) > radii[0] * 3) return false
    if (lastPoint.distanceTo(centres[count - 1]) > radii[count - 1] * 3) return false
    // The colour starts in the plane through ① and ends in the plane through ②: the planes the
    // measurement cut the vessel by, through the two points themselves.
    const planes = segmentCutPlanes(firstPoint, lastPoint)
    if (!planes) return false

    root.updateMatrixWorld(true)
    const painted: { mesh: THREE.Mesh; weights: Float32Array }[] = []
    const meshes: THREE.Mesh[] = []
    root.traverse((child) => {
      if (child instanceof THREE.Mesh && child.geometry.getAttribute('color')) meshes.push(child)
    })
    const vertex = new THREE.Vector3()
    for (const mesh of meshes) {
      const positions = mesh.geometry.getAttribute('position') as THREE.BufferAttribute
      const world = new Float32Array(positions.count * 3)
      for (let i = 0; i < positions.count; i += 1) {
        vertex.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld)
        world[i * 3] = vertex.x
        world[i * 3 + 1] = vertex.y
        world[i * 3 + 2] = vertex.z
      }
      const weights = vesselSegmentWeights(world, centres, radii)
      if (weights.some((weight) => weight > 0)) painted.push({ mesh, weights })
    }
    if (painted.length === 0) return false

    if (paintedMeshRef.current) resetMeshColors(paintedMeshRef.current)
    paintedMeshRef.current = null
    lastHighlightRef.current = null
    clearSegmentPaint()
    const uniforms = segmentUniformsRef.current
    uniforms.uSegOrigin.value.copy(planes.origin)
    uniforms.uSegNormal.value.copy(planes.normal)
    uniforms.uSegLength.value = planes.length
    for (const { mesh, weights } of painted) {
      mesh.geometry.setAttribute('segLat', new THREE.BufferAttribute(weights, 1))
    }
    // Every other mesh of the model is given no weight, so none of it takes the colour.
    for (const mesh of meshes) {
      if (!painted.some((entry) => entry.mesh === mesh)) {
        mesh.geometry.setAttribute('segLat', new THREE.BufferAttribute(new Float32Array(mesh.geometry.getAttribute('position').count), 1))
      }
    }
    segmentPaintRef.current = painted
    showSegmentPaint(true)
    return true
  }

  // Measures the vessel between ① and ② and keeps the result as the latest sweep.
  function runSweep(proximalWorld: [number, number, number], distalWorld: [number, number, number]) {
    const modelGroup = modelGroupRef.current
    if (!modelGroup) return null
    modelGroup.updateMatrixWorld(true)
    const camera = threeStateRef.current?.camera
    camera?.updateMatrixWorld()
    const result = measureVesselSweep(
      modelGroup,
      new THREE.Vector3(...proximalWorld),
      new THREE.Vector3(...distalWorld),
      camera ? new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize() : undefined,
    )
    if (!result) return null
    lastSweepRef.current = {
      centres: result.centres,
      profile: result.profile,
      ends: [new THREE.Vector3(...proximalWorld), new THREE.Vector3(...distalWorld)],
    }
    return result
  }

  function emitCameraChange() {
    const controls = controlsRef.current
    if (!controls || !onCameraChange) return
    onCameraChange({
      position: controls.object.position.toArray() as [number, number, number],
      target: controls.target.toArray() as [number, number, number],
    })
  }

  function cancelAlign() {
    if (alignFrameRef.current !== null) {
      cancelAnimationFrame(alignFrameRef.current)
      alignFrameRef.current = null
    }
  }

  // OrbitControls bakes its "up" axis in once, at construction, so a camera
  // whose up has been turned has to tell it, or the next drag would snap back.
  function syncControlsUp(controls: OrbitControlsImpl) {
    const internal = controls as unknown as { _quat: THREE.Quaternion; _quatInverse: THREE.Quaternion }
    if (!internal._quat || !internal._quatInverse) return
    internal._quat.setFromUnitVectors(controls.object.up, new THREE.Vector3(0, 1, 0))
    internal._quatInverse.copy(internal._quat).invert()
  }

  // Lays the vessel from `first` to `second` left to right along the middle of
  // the view, looking at it from the side nearest the current view (so the
  // model turns as little as possible and never flips upside down), and zooms
  // so `first` lands at `firstX` and `second` at `secondX`. Slightly curved
  // vessels only: the vessel is taken to run straight from one point to the
  // other.
  function alignViewToVessel(
    first: [number, number, number],
    second: [number, number, number],
    firstX: number,
    secondX: number,
  ): boolean {
    const controls = controlsRef.current
    const camera = controls?.object
    if (!controls || !(camera instanceof THREE.PerspectiveCamera) || secondX <= firstX) return false
    const start = new THREE.Vector3(...first)
    const vessel = new THREE.Vector3(...second).sub(start)
    const length = vessel.length()
    if (length < 1e-6) return false
    vessel.divideScalar(length)
    // The view starts afresh from here, so the depth slider's middle is here too.
    depthOffsetRef.current = 0

    // Spin left over from the user's last drag (OrbitControls damping) would
    // keep turning the model after the move lands, taking ① and ② off their
    // starting positions and the vessel off the horizontal. One update without
    // damping applies it now and clears it.
    const damping = controls.enableDamping
    controls.enableDamping = false
    controls.update()
    controls.enableDamping = damping

    const offset = camera.position.clone().sub(controls.target)
    const distance = offset.length() || 1
    // Look at the vessel from the side: remove the part of the current view
    // direction that runs along the vessel.
    const back = offset.clone().addScaledVector(vessel, -offset.dot(vessel))
    if (back.lengthSq() < 1e-8) {
      back.set(0, 0, 1)
      back.addScaledVector(vessel, -back.dot(vessel))
      if (back.lengthSq() < 1e-8) back.set(0, 1, 0).addScaledVector(vessel, -vessel.y)
    }
    back.normalize()

    // Screen-right is the vessel direction, from `first` to `second`, so
    // `first` ends up on the left; look from whichever side keeps the picture
    // the right way up.
    let up = new THREE.Vector3().crossVectors(back, vessel)
    if (up.dot(camera.up) < 0) {
      back.negate()
      up = new THREE.Vector3().crossVectors(back, vessel)
    }
    up.normalize()
    const endQuat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(vessel, up, back))

    // Seen square-on, both points sit at the same depth, so the screen is
    // linear between them: aim at the point that falls in the middle of the
    // view, from the distance at which they span firstX to secondX (never
    // inside the near clipping plane, which would cut the vessel away).
    const span = secondX - firstX
    const target = start.clone().addScaledVector(vessel, (length * (50 - firstX)) / span)
    const widthPerDistance = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * camera.aspect
    const endDistance = Math.max(camera.near * 2, length / ((span / 100) * widthPerDistance))
    const startQuat = camera.quaternion.clone()
    const startTarget = controls.target.clone()

    cancelAlign()
    const startTime = performance.now()
    const step = (now: number) => {
      const raw = Math.min((now - startTime) / ALIGN_DURATION_MS, 1)
      const t = raw * raw * (3 - 2 * raw)
      const quat = startQuat.clone().slerp(endQuat, t)
      const nextTarget = startTarget.clone().lerp(target, t)
      camera.up.set(0, 1, 0).applyQuaternion(quat)
      // Zoom geometrically, so a large zoom doesn't all happen in the first frames.
      const nextDistance = distance * (endDistance / distance) ** t
      camera.position
        .copy(nextTarget)
        .addScaledVector(new THREE.Vector3(0, 0, 1).applyQuaternion(quat), nextDistance)
      controls.target.copy(nextTarget)
      syncControlsUp(controls)
      controls.update()
      onCameraMove?.()
      if (raw < 1) {
        alignFrameRef.current = requestAnimationFrame(step)
      } else {
        alignFrameRef.current = null
        emitCameraChange()
        if (sliceModeRef.current) updateSlice()
      }
    }
    alignFrameRef.current = requestAnimationFrame(step)
    return true
  }

  // Moves camera and orbit target together back along the line of sight, which
  // is the model moving away from the viewer, by up to SLICE_DEPTH_LIMIT mm (the
  // depth the cut reaches behind the horizontal line): `depth` is -1 for the full
  // travel and 0 where the model was put. The cutting plane stays fixed to the
  // model (see updateSlice), so the cut itself does not change.
  function setDepth(depth: number) {
    const controls = controlsRef.current
    if (!controls) return
    const camera = controls.object
    const next = THREE.MathUtils.clamp(depth, -1, 0) * SLICE_DEPTH_LIMIT
    const delta = next - depthOffsetRef.current
    if (delta === 0) return
    const forward = controls.target.clone().sub(camera.position).normalize()
    camera.position.addScaledVector(forward, delta)
    controls.target.addScaledVector(forward, delta)
    depthOffsetRef.current = next
    cancelAlign()
    holdSliceThisFrame()
    controls.update()
    emitCameraChange()
    if (sliceModeRef.current) scheduleSliceUpdate()
  }

  function restoreSliceView(saved: CameraState, depth: number): Promise<boolean> {
    return new Promise((resolve) => {
      let frames = 0
      const step = () => {
        const controls = controlsRef.current
        const camera = controls?.object
        if (!controls || !camera) {
          resolve(false)
          return
        }
        // The move to the aligned view is still going (or about to start): wait for its end.
        if (alignFrameRef.current !== null && frames++ < 600) {
          requestAnimationFrame(step)
          return
        }
        setDepth(-THREE.MathUtils.clamp(depth, 0, 1))
        const wanted = new THREE.Vector3(...saved.position).distanceTo(new THREE.Vector3(...saved.target))
        const distance = camera.position.distanceTo(controls.target)
        if (wanted > 0 && distance > 0 && Math.abs(wanted / distance - 1) > 1e-6) dolly(wanted / distance)
        resolve(true)
      }
      // After the effect that starts the move has run.
      requestAnimationFrame(step)
    })
  }

  function dolly(factor: number) {
    const controls = controlsRef.current
    if (!controls || !controls.enabled) return
    const camera = controls.object
    camera.position.lerp(controls.target, 1 - factor)
    holdSliceThisFrame()
    controls.update()
    emitCameraChange()
  }

  // The zoom buttons glide instead of jumping; a click during a glide adds on
  // what that glide had left, so the view ends where the clicks add up to.
  function zoomBy(factor: number) {
    const left = zoomGlideRef.current?.stop() ?? 1
    zoomGlideRef.current = glideZoom(left * factor, dolly)
  }

  // `root` narrows the ray to one object (the model itself), so overlays such
  // as the slice plane can't be hit instead of the vessel behind them. Where the
  // ray passes through several surfaces, the first is returned, or with `near`
  // the one closest to that point.
  function hitAt(xPct: number, yPct: number, root?: THREE.Object3D, near?: [number, number, number]) {
    const camera = threeStateRef.current?.camera
    const scene = root ?? threeStateRef.current?.scene
    if (!camera || !scene || !(camera instanceof THREE.PerspectiveCamera)) return null

    // The canvas can resize (viewport change, layout shift from an annotation
    // marker appearing, etc.) faster than R3F's own resize handling updates
    // camera.aspect. Raycasting against a stale aspect ratio silently aims
    // the ray at the wrong point in 3D space — it doesn't error, it just
    // misses real geometry near the edges, which looked like intermittent
    // raycasting noise until traced back to this. Keep aspect in sync with
    // the actual rendered canvas size on every raycast, the same way
    // projectWorldPointToScreen already does before projecting a point back.
    const canvasElement = containerRef.current?.querySelector('canvas')
    if (canvasElement && canvasElement.clientHeight > 0) {
      const aspect = canvasElement.clientWidth / canvasElement.clientHeight
      if (camera.aspect !== aspect) {
        camera.aspect = aspect
        camera.updateProjectionMatrix()
      }
    }
    camera.updateMatrixWorld()

    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    ndc.set((xPct / 100) * 2 - 1, -((yPct / 100) * 2 - 1))
    raycaster.setFromCamera(ndc, camera)
    const hits = raycaster.intersectObject(scene, true)
    if (!near || hits.length < 2) return hits[0] ?? null
    const anchor = new THREE.Vector3(...near)
    return hits.reduce((best, candidate) =>
      candidate.point.distanceTo(anchor) < best.point.distanceTo(anchor) ? candidate : best,
    )
  }

  function findNearestHit(xPercent: number, yPercent: number) {
    const direct = hitAt(xPercent, yPercent)
    if (direct) return { hit: direct, x: xPercent, y: yPercent }

    for (const radius of SNAP_SEARCH_RADII_PERCENT) {
      for (let i = 0; i < SNAP_SEARCH_ANGLE_STEPS; i++) {
        const angle = (i / SNAP_SEARCH_ANGLE_STEPS) * Math.PI * 2
        const x = xPercent + Math.cos(angle) * radius
        const y = yPercent + Math.sin(angle) * radius
        const hit = hitAt(x, y)
        if (hit) return { hit, x, y }
      }
    }
    return null
  }

  function getHitResult(xPercent: number, yPercent: number) {
    const found = findNearestHit(xPercent, yPercent)
    if (!found) return null

    const point = found.hit.point.clone()
    const normal = found.hit.face
      ? found.hit.face.normal.clone().transformDirection(found.hit.object.matrixWorld).normalize()
      : new THREE.Vector3(0, 0, 1)

    return { point, normal, object: found.hit.object }
  }

  function projectWorldPointToScreen(point: THREE.Vector3) {
    const camera = threeStateRef.current?.camera
    const canvasElement = containerRef.current?.querySelector('canvas')
    if (!camera || !canvasElement) return null

    if (camera instanceof THREE.PerspectiveCamera && canvasElement.clientHeight > 0) {
      camera.aspect = canvasElement.clientWidth / canvasElement.clientHeight
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld(true)

    // A point behind the camera (the model moved forward past it) has no place
    // on screen; project() would mirror it onto the wrong side.
    if (point.clone().applyMatrix4(camera.matrixWorldInverse).z >= 0) return null

    const ndc = point.clone().project(camera)
    return {
      x: ((ndc.x + 1) / 2) * 100,
      y: ((1 - ndc.y) / 2) * 100,
    }
  }

  function worldUnitsPerPixelAtDistance(distance: number) {
    const canvasElement = containerRef.current?.querySelector('canvas')
    const camera = threeStateRef.current?.camera
    if (!camera || !canvasElement || !(camera instanceof THREE.PerspectiveCamera)) {
      return null
    }
    const fovRad = (camera.fov * Math.PI) / 180
    const worldHeightAtDistance = 2 * distance * Math.tan(fovRad / 2)
    return worldHeightAtDistance / canvasElement.clientHeight
  }

  // Scanning strictly left-right only measures a true cross-section when the
  // vessel happens to run vertically on screen — anywhere else it cuts the
  // vessel wall obliquely and over-measures the diameter. Estimate the local
  // vessel direction from two nearby hits and scan perpendicular to that
  // instead, so the measurement holds regardless of camera angle.
  function estimateLocalDirectionPx(xPercent: number, yPercent: number, width: number, height: number) {
    const probeStep = 1
    const up = findNearestHit(xPercent, yPercent - probeStep)
    const down = findNearestHit(xPercent, yPercent + probeStep)
    if (up && down) {
      const dxPx = ((down.x - up.x) / 100) * width
      const dyPx = ((down.y - up.y) / 100) * height
      const len = Math.hypot(dxPx, dyPx)
      if (len > 1e-6) return { x: dxPx / len, y: dyPx / len }
    }
    return { x: 0, y: 1 }
  }

  function computeVesselWidth(xPercent: number, yPercent: number) {
    const canvasElement = containerRef.current?.querySelector('canvas')
    const camera = threeStateRef.current?.camera
    if (!camera || !canvasElement || !(camera instanceof THREE.PerspectiveCamera)) {
      return null
    }

    const width = canvasElement.clientWidth
    const height = canvasElement.clientHeight

    const center = findNearestHit(xPercent, yPercent)
    if (!center) return null

    const centerX = center.x
    const centerY = center.y
    const tangent = estimateLocalDirectionPx(center.x, center.y, width, height)
    const perpX = -tangent.y
    const perpY = tangent.x
    const stepPx = (EDGE_SCAN_STEP_PERCENT / 100) * width
    const maxPx = (EDGE_SCAN_MAX_PERCENT / 100) * width

    function offsetPercent(pixelDistance: number, sign: 1 | -1) {
      return {
        x: centerX + sign * (perpX * pixelDistance) * (100 / width),
        y: centerY + sign * (perpY * pixelDistance) * (100 / height),
      }
    }

    let nearEdgePx = 0
    for (let d = stepPx; d <= maxPx; d += stepPx) {
      const p = offsetPercent(d, -1)
      if (!hitAt(p.x, p.y)) break
      nearEdgePx = d
    }

    let farEdgePx = 0
    for (let d = stepPx; d <= maxPx; d += stepPx) {
      const p = offsetPercent(d, 1)
      if (!hitAt(p.x, p.y)) break
      farEdgePx = d
    }

    const widthPx = nearEdgePx + farEdgePx

    const worldUnitsPerPixel = worldUnitsPerPixelAtDistance(center.hit.distance)
    if (!worldUnitsPerPixel) return null

    return widthPx * worldUnitsPerPixel
  }

  // Walks along the vessel from (xPercent, yPercent) in screen space, following the
  // nearest surface point step by step, and stops either where the model ends (branch
  // tip) or where the vessel widens sharply into a larger parent vessel (a bifurcation).
  // Returns the 3D distance travelled, used to judge how far into the branch the lesion sits.
  function walkBranchDistance(
    xPercent: number,
    yPercent: number,
    direction: 1 | -1,
    baselineWidth: number,
  ) {
    let x = xPercent
    let y = yPercent
    let lastPoint: THREE.Vector3 | null = null
    let distance = 0

    for (let step = 0; step < POSITION_SCAN_MAX_STEPS; step++) {
      const nextY = y + direction * POSITION_SCAN_STEP_PERCENT
      if (nextY <= 1 || nextY >= 99) break

      const found = findNearestHit(x, nextY)
      if (!found) break

      const width = computeVesselWidth(found.x, found.y)
      if (width && width > baselineWidth * POSITION_WIDTH_JUMP_RATIO) break

      const point = found.hit.point.clone()
      if (lastPoint) distance += lastPoint.distanceTo(point)
      lastPoint = point
      x = found.x
      y = found.y
    }

    return distance
  }

  // Walks outward the same way walkBranchDistance does, but stops once width
  // has held steady (within REFERENCE_PLATEAU_TOLERANCE_RATIO) for
  // REFERENCE_PLATEAU_STABLE_STEPS in a row — i.e. once we've walked out of
  // the narrowing into stable, healthy vessel. Falls back to the last valid
  // sample if a bifurcation is hit or the walk runs out of model before a
  // plateau is found, rather than returning nothing.
  function walkToStableReferenceWidth(
    xPercent: number,
    yPercent: number,
    direction: 1 | -1,
    baselineWidth: number,
  ): { width: number; y: number } | null {
    let x = xPercent
    let y = yPercent
    let lastWidth: number | null = null
    let stableSteps = 0
    let lastValid: { width: number; y: number } | null = null

    for (let step = 0; step < POSITION_SCAN_MAX_STEPS; step++) {
      const nextY = y + direction * POSITION_SCAN_STEP_PERCENT
      if (nextY <= 1 || nextY >= 99) break

      const found = findNearestHit(x, nextY)
      if (!found) break

      const width = computeVesselWidth(found.x, found.y)
      if (!width) break
      if (width > baselineWidth * POSITION_WIDTH_JUMP_RATIO) break

      lastValid = { width, y: found.y }

      if (lastWidth != null) {
        const relativeChange = Math.abs(width - lastWidth) / lastWidth
        stableSteps = relativeChange <= REFERENCE_PLATEAU_TOLERANCE_RATIO ? stableSteps + 1 : 0
        if (stableSteps >= REFERENCE_PLATEAU_STABLE_STEPS) return lastValid
      }

      lastWidth = width
      x = found.x
      y = found.y
    }

    return lastValid
  }

  // Local vessel width at the two clicked points is a weak, often-flat signal
  // for "which one is closer to the heart" — a lesion's two boundary points
  // are usually chosen on healthy vessel of near-identical caliber either
  // side of the narrowing, so there's often no real width difference to
  // compare. Instead, walk away from each point (continuing past it, away
  // from the other point) and track the widest cross-section found along
  // the way, starting from the point's own width. Whichever side's walk
  // reaches the higher width is more proximal — this covers both a point
  // that gradually widens toward the trunk, and a point that's already
  // sitting on the trunk itself (nothing wider to find, but its own width
  // already wins). A point walking toward a branch tip instead just tapers
  // or dead-ends without ever beating the other side's width.
  //
  // The walk direction is re-derived from where each step actually lands,
  // not fixed to the original two-point line — a real vessel curves in
  // screen space, and a rigid straight-line walk runs off the mesh (and
  // dead-ends) after a step or two on anything but a straight segment.
  //
  // Width at each step is measured with the same full-precision
  // computeVesselWidth used for the final on-screen measurement, not a
  // cheap proxy — a cheaper perpendicular-hit-count proxy (tried first) used
  // the walk's own forward direction as a stand-in for the local tangent,
  // which is fine on an open stretch of vessel but badly underestimates
  // width right at a narrow neck opening into a much wider chamber, exactly
  // the spot this comparison most needs to get right. computeVesselWidth
  // re-estimates the true local tangent at every sample, so it catches that
  // opening; confirmed live against two real failing cases where the proxy
  // missed a >2x real width difference that computeVesselWidth found
  // cleanly. This is a real, unavoidable cost (each sample is expensive on
  // this mesh, which has no spatial acceleration structure) — the decisive
  // ratio break below exists specifically to stop walking as soon as one
  // side has a confident answer, rather than spending the full step budget
  // on both sides every time.
  //
  // Returns the widest real cross-section reached alongside how many steps
  // the walk actually completed before running off the model — a point near
  // a branch tip dead-ends in a step or two, while a trunk-ward point
  // usually has much more vessel left to walk, which is a useful tiebreaker
  // when neither side's width is decisive.
  function walkAwayFrom(
    fromXPercent: number,
    fromYPercent: number,
    towardsXPercent: number,
    towardsYPercent: number,
  ): { maxWidth: number; stepsCompleted: number; hitDecisiveWidth: boolean } {
    const dx0 = fromXPercent - towardsXPercent
    const dy0 = fromYPercent - towardsYPercent
    const length0 = Math.hypot(dx0, dy0) || 1
    let dirX = dx0 / length0
    let dirY = dy0 / length0

    let x = fromXPercent
    let y = fromYPercent
    const startingWidth = computeVesselWidth(x, y) ?? 0
    const decisiveThreshold = Math.max(startingWidth, 1e-6) * HEART_PROXIMITY_DECISIVE_WIDTH_RATIO
    let maxWidth = startingWidth
    let hitDecisiveWidth = false
    let consecutiveStepsAboveThreshold = 0

    let step = 0
    for (; step < HEART_PROXIMITY_MAX_STEPS; step++) {
      const nextX = x + dirX * HEART_PROXIMITY_STEP_PERCENT
      const nextY = y + dirY * HEART_PROXIMITY_STEP_PERCENT
      if (nextX <= 1 || nextX >= 99 || nextY <= 1 || nextY >= 99) break
      // findNearestHit's snap-search recovers from a straight extrapolation
      // landing just off the vessel surface as it curves — the common case
      // (gentle curve, small step) still costs a single direct raycast.
      const found = findNearestHit(nextX, nextY)
      if (!found) break

      const stepDx = found.x - x
      const stepDy = found.y - y
      const stepLen = Math.hypot(stepDx, stepDy)
      if (stepLen > 1e-6) {
        dirX = stepDx / stepLen
        dirY = stepDy / stepLen
      }
      x = found.x
      y = found.y

      const width = computeVesselWidth(x, y)
      if (width == null) break
      if (width > maxWidth) maxWidth = width
      // A single step above the threshold isn't enough to commit — see
      // HEART_PROXIMITY_DECISIVE_CONFIRM_STEPS above. Width dropping back
      // down (a branch-root flare narrowing again) resets the streak rather
      // than ending the walk.
      consecutiveStepsAboveThreshold = width > decisiveThreshold ? consecutiveStepsAboveThreshold + 1 : 0
      if (consecutiveStepsAboveThreshold >= HEART_PROXIMITY_DECISIVE_CONFIRM_STEPS) {
        hitDecisiveWidth = true
        step += 1
        break
      }
    }
    return { maxWidth, stepsCompleted: step, hitDecisiveWidth }
  }

  // Returns which of the two points is proximal (closer to the heart) along
  // with the raw walk data for both sides, or null if the points themselves
  // couldn't be resolved on the mesh. decision is null when neither width
  // nor how far each side could walk distinguishes them — the caller can
  // hand reach1/reach2 to an external tiebreaker in that case instead of
  // guessing.
  function determineProximalPoint(
    x1Percent: number,
    y1Percent: number,
    x2Percent: number,
    y2Percent: number,
  ): {
    decision: 'first' | 'second' | null
    reach1: { maxWidth: number; stepsCompleted: number; hitDecisiveWidth: boolean }
    reach2: { maxWidth: number; stepsCompleted: number; hitDecisiveWidth: boolean }
  } | null {
    // findNearestHit's snap-search tolerates a click that's a little off the
    // (sometimes only a few pixels wide) vessel surface — worth paying for
    // once here, unlike inside the walk loop below where it's the dominant
    // cost. Walk from the snapped, on-mesh position it finds, not the raw
    // click, or a single missed direct hit would derail the whole walk.
    const start1 = findNearestHit(x1Percent, y1Percent)
    const start2 = findNearestHit(x2Percent, y2Percent)
    if (!start1 || !start2) return null

    const reach1 = walkAwayFrom(start1.x, start1.y, start2.x, start2.y)
    const reach2 = walkAwayFrom(start2.x, start2.y, start1.x, start1.y)

    // A width comparison is only trustworthy when at least one side actually
    // found something decisively wider than its OWN starting point along the
    // way (hitDecisiveWidth) — otherwise both maxWidth values are just
    // "whatever this budget-limited walk happened to pass on its way to
    // running out of steps", and a side branch that bulges locally before
    // tapering further out can rack up a higher maxWidth than the real trunk
    // ever did, confidently pointing the wrong way. Confirmed against a real
    // bifurcating vessel where this exact case produced a >20% "confident"
    // width gap in the wrong direction, with neither walk ever hitting the
    // decisive threshold — both had simply exhausted their step budget.
    if (reach1.hitDecisiveWidth !== reach2.hitDecisiveWidth) {
      return { decision: reach1.hitDecisiveWidth ? 'first' : 'second', reach1, reach2 }
    }
    if (reach1.hitDecisiveWidth && reach2.hitDecisiveWidth) {
      // Both sides found genuine widening — real measured widths, so exact
      // equality isn't the right bar for a "tie" — treat anything within a
      // small relative margin as too close to call from width alone.
      const widerWidth = Math.max(reach1.maxWidth, reach2.maxWidth)
      const widthGapRatio = widerWidth > 0 ? Math.abs(reach1.maxWidth - reach2.maxWidth) / widerWidth : 0
      if (widthGapRatio > HEART_PROXIMITY_WIDTH_TIE_TOLERANCE) {
        return { decision: reach1.maxWidth > reach2.maxWidth ? 'first' : 'second', reach1, reach2 }
      }
    }
    // Neither side's width is trustworthy (or both were decisive but tied) —
    // fall back to how far each side could walk before running off the
    // model. A point sitting near a branch tip dead-ends within a step or
    // two; a trunk-ward point almost always has much more vessel left to
    // traverse.
    if (reach1.stepsCompleted !== reach2.stepsCompleted) {
      return { decision: reach1.stepsCompleted > reach2.stepsCompleted ? 'first' : 'second', reach1, reach2 }
    }
    return { decision: null, reach1, reach2 }
  }

  function computeLesionPosition(xPercent: number, yPercent: number) {
    const baseline = computeVesselWidth(xPercent, yPercent)
    if (!baseline) return null

    const upstreamDistance = walkBranchDistance(xPercent, yPercent, -1, baseline)
    const downstreamDistance = walkBranchDistance(xPercent, yPercent, 1, baseline)
    const total = upstreamDistance + downstreamDistance
    if (total <= 0) return null

    const ratio = upstreamDistance / total
    if (ratio < 1 / 3) return '近位'
    if (ratio > 2 / 3) return '遠位'
    return '中間'
  }

  // Runs `take` with the flow effect off, the frame drawn again without it, then puts it back:
  // the saved pictures and the PDF never show the moving bands.
  function withoutFlow<T>(take: () => T): T {
    const restore = hideFlow()
    try {
      return take()
    } finally {
      restore()
    }
  }

  // Hides the flow and draws the frame again without it; the returned function shows it again.
  function hideFlow(): () => void {
    const group = flowGroupRef.current
    const three = threeStateRef.current
    if (!group || !group.visible || !three) return () => {}
    group.visible = false
    three.gl.render(three.scene, three.camera)
    return () => {
      group.visible = true
    }
  }

  // The flow along the whole vessel (Aki 11/26), not only between ① and ②: the centre line between
  // them with the vessel followed on beyond both, until it ends or splits.
  function wholeVesselPath(sweep: { centres: THREE.Vector3[]; profile: LesionProfileSample[] }) {
    if (wholeVesselRef.current?.sweep === sweep) return wholeVesselRef.current.path
    const root = modelGroupRef.current
    const count = Math.min(sweep.centres.length, sweep.profile.length)
    if (!root || count < 2) return null
    root.updateMatrixWorld(true)
    const span = Math.min(6, count - 1)
    const before = extendVesselSweep(
      root,
      sweep.centres[0],
      new THREE.Vector3().subVectors(sweep.centres[0], sweep.centres[span]),
    )
    const after = extendVesselSweep(
      root,
      sweep.centres[count - 1],
      new THREE.Vector3().subVectors(sweep.centres[count - 1], sweep.centres[count - 1 - span]),
    )
    const reach = before.length > 0 ? before[before.length - 1].arc : 0
    const refLength = sweep.profile[count - 1].arc
    const centres: THREE.Vector3[] = []
    const profile: LesionProfileSample[] = []
    for (let i = before.length - 1; i >= 0; i--) {
      centres.push(before[i].centre)
      profile.push({ arc: reach - before[i].arc, top: before[i].top, bottom: before[i].bottom })
    }
    for (let i = 0; i < count; i++) {
      centres.push(sweep.centres[i])
      profile.push({ arc: reach + sweep.profile[i].arc, top: sweep.profile[i].top, bottom: sweep.profile[i].bottom })
    }
    for (const station of after) {
      centres.push(station.centre)
      profile.push({ arc: reach + refLength + station.arc, top: station.top, bottom: station.bottom })
    }
    const path = { centres, profile, refLength }
    wholeVesselRef.current = { sweep, path }
    return path
  }

  // Looks at the picture the view shows (the model is the light grey, or the colour of the measured
  // stretch once the FFR is calculated: green, yellow or red, never blue; the background, the floor
  // and its grid are dark or blue) and picks the emptiest place for a box of `size`, near the middle.
  function findFreeSpot(
    size: { width: number; height: number },
    avoid: { x: number; y: number; width: number; height: number }[] = [],
  ) {
    const canvas = containerRef.current?.querySelector('canvas')
    if (!canvas || canvas.clientWidth === 0 || canvas.clientHeight === 0) return null
    const cell = 4
    const cols = Math.max(Math.round(canvas.clientWidth / cell), 1)
    const rows = Math.max(Math.round(canvas.clientHeight / cell), 1)
    const probe = document.createElement('canvas')
    probe.width = cols
    probe.height = rows
    const context = probe.getContext('2d', { willReadFrequently: true })
    if (!context) return null
    context.drawImage(canvas, 0, 0, cols, rows)
    const pixels = context.getImageData(0, 0, cols, rows).data
    // Running totals of the model's pixels, to count them in any rectangle at once.
    const sums = new Float64Array((cols + 1) * (rows + 1))
    for (let y = 0; y < rows; y += 1) {
      let line = 0
      for (let x = 0; x < cols; x += 1) {
        const k = (y * cols + x) * 4
        const r = pixels[k]
        const g = pixels[k + 1]
        const b = pixels[k + 2]
        // The coloured stretch is the vessel too (Aki 12/16: the slider must not sit on it).
        line += isVesselPixel(r, g, b, pixels[k + 3]) ? 1 : 0
        sums[(y + 1) * (cols + 1) + (x + 1)] = sums[y * (cols + 1) + (x + 1)] + line
      }
    }
    const w = Math.max(Math.ceil(size.width / cell), 1)
    const h = Math.max(Math.ceil(size.height / cell), 1)
    let best: { x: number; y: number; cost: number } | null = null
    // The middle of the view's width (a quarter either side) and most of its height, clear of the
    // step bar at the top and the cards at the bottom.
    for (let cy = Math.round(rows * 0.2); cy <= Math.round(rows * 0.8); cy += 2) {
      for (let cx = Math.round(cols * 0.25); cx <= Math.round(cols * 0.75); cx += 2) {
        const x0 = Math.max(cx - Math.floor(w / 2), 0)
        const y0 = Math.max(cy - Math.floor(h / 2), 0)
        const x1 = Math.min(x0 + w, cols)
        const y1 = Math.min(y0 + h, rows)
        const used = sums[y1 * (cols + 1) + x1] - sums[y0 * (cols + 1) + x1] - sums[y1 * (cols + 1) + x0] + sums[y0 * (cols + 1) + x0]
        const share = used / Math.max((x1 - x0) * (y1 - y0), 1)
        // Empty first; then near the middle across, and not far from it up and down.
        // A box laid over one of `avoid` costs as much as lying on the vessel.
        let covered = 0
        for (const box of avoid) {
          const overlapX = Math.min(x1, (box.x + box.width) / cell) - Math.max(x0, box.x / cell)
          const overlapY = Math.min(y1, (box.y + box.height) / cell) - Math.max(y0, box.y / cell)
          if (overlapX > 0 && overlapY > 0) covered += (overlapX * overlapY) / Math.max((x1 - x0) * (y1 - y0), 1)
        }
        const cost = (share + Math.min(covered, 1)) * 100 + Math.abs(cx / cols - 0.5) * 8 + Math.abs(cy / rows - 0.5) * 2
        if (!best || cost < best.cost) best = { x: (cx / cols) * 100, y: (cy / rows) * 100, cost }
      }
    }
    return best ? { x: best.x, y: best.y } : null
  }

  function resetView(): boolean {
    const controls = controlsRef.current
    const home = homeViewRef.current
    if (!controls || !home) return false
    const camera = controls.object
    cancelAlign()
    zoomGlideRef.current?.stop()
    zoomGlideRef.current = null
    depthOffsetRef.current = 0
    // Spin left over from a drag (damping) must not carry the view on after the reset.
    const damping = controls.enableDamping
    controls.enableDamping = false
    camera.up.copy(home.up)
    camera.position.copy(home.position)
    controls.target.copy(home.target)
    syncControlsUp(controls)
    controls.update()
    controls.enableDamping = damping
    onCameraMove?.()
    emitCameraChange()
    if (sliceModeRef.current) updateSlice()
    return true
  }

  useImperativeHandle(ref, () => ({
    resetView,
    pauseFlow: () => hideFlow(),
    setFlow: (flow) => {
      if (!flow) {
        setFlowPath(null)
        return
      }
      // The flow runs along the whole vessel: the centre line between ① and ② and the vessel on from
      // both of them, worked out once for each measurement.
      const sweep = lastSweepRef.current
      const whole = sweep ? wholeVesselPath(sweep) : null
      setFlowPath(whole ? { ...whole, ffr: flow.ffr } : null)
    },
    findFreeSpot: (size, avoid) => findFreeSpot(size, avoid),
    zoomIn: () => zoomBy(0.85),
    zoomOut: () => zoomBy(1.15),
    setTool: (tool) => {
      const controls = controlsRef.current
      if (!controls) return
      controls.mouseButtons.LEFT = tool === 'pan' ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE
    },
    capture: (options) =>
      withoutFlow(() => {
      const canvasElement = containerRef.current?.querySelector('canvas')
      if (!canvasElement) return null
      // The canvas draws the space and the floor itself.
      if (options?.asShown) return canvasElement.toDataURL('image/png')

      // Draw the frame once more without them, take it, then put them back.
      const three = threeStateRef.current
      const floor = floorRef.current
      const shownBackground = three?.scene.background ?? null
      const floorShown = floor?.visible ?? false
      if (three) {
        three.scene.background = null
        if (floor) floor.visible = false
        three.gl.render(three.scene, three.camera)
      }

      const sourceWidth = canvasElement.width
      const sourceHeight = canvasElement.height

      const outputCanvas = document.createElement('canvas')
      outputCanvas.width = sourceWidth
      outputCanvas.height = sourceHeight
      const ctx = outputCanvas.getContext('2d')
      if (!ctx) return canvasElement.toDataURL('image/png')

      // The plain light radial gradient (52.31% × 138.94% of the box) the
      // viewers had before the space background.
      const background = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
      background.addColorStop(0, '#F3F4F6')
      background.addColorStop(0.5, '#E5E7EB')
      background.addColorStop(1, '#D1D5DC')
      ctx.setTransform(sourceWidth * 0.5231, 0, 0, sourceHeight * 1.3894, sourceWidth / 2, sourceHeight / 2)
      ctx.fillStyle = background
      ctx.fillRect(-1, -1, 2, 2)
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.drawImage(canvasElement, 0, 0, sourceWidth, sourceHeight)

      if (three) {
        three.scene.background = shownBackground
        if (floor) floor.visible = floorShown
        three.gl.render(three.scene, three.camera)
      }
      return outputCanvas.toDataURL('image/png')
      }),
    measureVesselWidth: (xPercent, yPercent) => computeVesselWidth(xPercent, yPercent),
    measureAdaptiveReferenceWidth: (xPercent, yPercent, direction) => {
      const baseline = computeVesselWidth(xPercent, yPercent)
      if (!baseline) return null
      return walkToStableReferenceWidth(xPercent, yPercent, direction, baseline)
    },
    measureLesionPosition: (xPercent, yPercent) => computeLesionPosition(xPercent, yPercent),
    measureLesionSweep: (proximalWorld, distalWorld) => {
      const result = runSweep(proximalWorld, distalWorld)
      if (!result) return null
      reportCutFraction()
      return {
        proximalDiameter: result.proximalDiameter,
        distalDiameter: result.distalDiameter,
        minArea: result.minArea,
        minDiameter: result.minDiameter,
        length: result.length,
        narrowestFraction: result.narrowestFraction,
        narrowestPoint: projectWorldPointToScreen(result.narrowestPoint),
        narrowestWorld: result.narrowestPoint.toArray() as [number, number, number],
        stenosisLength: result.stenosisLength,
        profile: result.profile,
      }
    },
    getWorldPoint: (xPercent, yPercent) => {
      // Against the model only, so the slice plane or its gizmo can't be hit
      // instead of the vessel behind them; the whole scene is the fallback.
      const modelGroup = modelGroupRef.current
      if (modelGroup) {
        modelGroup.updateMatrixWorld(true)
        const direct = hitAt(xPercent, yPercent, modelGroup)
        if (direct) return [direct.point.x, direct.point.y, direct.point.z]
      }
      const hit = getHitResult(xPercent, yPercent)
      return hit ? [hit.point.x, hit.point.y, hit.point.z] : null
    },
    alignViewToVessel,
    setDepth,
    restoreSliceView,
    getPixelsPerUnit: () => {
      const camera = threeStateRef.current?.camera
      const controls = controlsRef.current
      const canvasElement = containerRef.current?.querySelector('canvas')
      if (!camera || !controls || !canvasElement || !(camera instanceof THREE.PerspectiveCamera)) return null
      const distance = camera.position.distanceTo(controls.target)
      if (distance <= 0 || canvasElement.clientHeight <= 0) return null
      return canvasElement.clientHeight / (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2))
    },
    measureDiameterAtScreenX: (xPercent, yPercent, options) => {
      const camera = threeStateRef.current?.camera
      const modelGroup = modelGroupRef.current
      if (!camera || !modelGroup) return null
      modelGroup.updateMatrixWorld(true)
      // Unless told otherwise, the vessel is seldom exactly at that height in
      // this column, so take the nearest vessel in a band around it (the plane
      // for a screen column is the same whatever the height, so only the hit
      // point depends on it).
      const offsets = options?.onlyThatRow ? [0] : LINE_SEARCH_OFFSETS_PERCENT
      let hit: THREE.Intersection | null = null
      for (const offset of offsets) {
        hit = hitAt(xPercent, yPercent + offset, modelGroup, options?.near)
        if (hit) break
      }
      if (!hit) return null
      camera.updateMatrixWorld()
      // The plane through the camera that contains the screen's vertical
      // direction and the ray at that column: it is the vertical line on
      // screen, seen edge-on, just like the fixed centre plane.
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize()
      const ray = hit.point.clone().sub(camera.position).normalize()
      const normal = new THREE.Vector3().crossVectors(ray, up)
      if (normal.lengthSq() < 1e-12) return null
      normal.normalize()
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, camera.position)

      // The hit point is on the plane and on the surface, so the cut outline
      // of that vessel passes through it: take the loop nearest to it.
      let best: { loop: THREE.Vector3[]; distance: number } | null = null
      modelGroup.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return
        const cut = computeCrossSection(child, plane)
        if (!cut) return
        for (const loop of cut.loops) {
          const distance = Math.min(...loop.map((point) => point.distanceTo(hit.point)))
          if (!best || distance < best.distance) best = { loop, distance }
        }
      })
      if (!best) return null
      const area = loopArea((best as { loop: THREE.Vector3[] }).loop, normal)
      const point = hit.point.toArray() as [number, number, number]
      return { area, diameter: 2 * Math.sqrt(area / Math.PI), point }
    },
    projectWorldPoint: (point) => projectWorldPointToScreen(new THREE.Vector3(...point)),
    getCameraState: () => {
      const camera = threeStateRef.current?.camera
      const controls = controlsRef.current
      if (!camera || !controls) return null
      return {
        position: camera.position.toArray() as [number, number, number],
        target: controls.target.toArray() as [number, number, number],
      }
    },
    measureDistance3D: (x1Percent, y1Percent, x2Percent, y2Percent) => {
      const hit1 = getHitResult(x1Percent, y1Percent)
      const hit2 = getHitResult(x2Percent, y2Percent)
      if (!hit1 || !hit2) return null
      return hit1.point.distanceTo(hit2.point)
    },
    determineProximalPoint: (x1Percent, y1Percent, x2Percent, y2Percent) =>
      determineProximalPoint(x1Percent, y1Percent, x2Percent, y2Percent),
    nearerToHeart: (first, second) => {
      const modelGroup = modelGroupRef.current
      if (!modelGroup) return null
      modelGroup.updateMatrixWorld(true)
      return nearerToHeart(modelGroup, new THREE.Vector3(...first), new THREE.Vector3(...second))
    },
    measureBifurcationAngle: (xPercent, yPercent) => {
      const camera = threeStateRef.current?.camera
      const scene = threeStateRef.current?.scene
      if (!camera || !scene || !(camera instanceof THREE.PerspectiveCamera)) return null

      const raycaster = new THREE.Raycaster()
      const ndc = new THREE.Vector2()

      function hitAt(xPct: number, yPct: number) {
        ndc.set((xPct / 100) * 2 - 1, -((yPct / 100) * 2 - 1))
        raycaster.setFromCamera(ndc, camera!)
        return raycaster.intersectObject(scene!, true)[0] ?? null
      }

      const reach: number[] = []
      for (let i = 0; i < BRANCH_SCAN_ANGLE_STEPS; i++) {
        const angle = (i / BRANCH_SCAN_ANGLE_STEPS) * Math.PI * 2
        let maxRadius = 0
        for (let r = 1; r <= BRANCH_SCAN_MAX_RADIUS_PERCENT; r += 1) {
          const x = xPercent + Math.cos(angle) * r
          const y = yPercent + Math.sin(angle) * r
          if (!hitAt(x, y)) break
          maxRadius = r
        }
        reach.push(maxRadius)
      }

      const rankedIndices = reach
        .map((value, index) => ({ value, index }))
        .sort((a, b) => b.value - a.value)
        .map((entry) => entry.index)

      const firstIndex = rankedIndices[0]
      const secondIndex = rankedIndices.slice(1).find((index) => {
        const diff = Math.abs(index - firstIndex)
        return Math.min(diff, BRANCH_SCAN_ANGLE_STEPS - diff) >= BRANCH_MIN_SEPARATION_STEPS
      })
      if (firstIndex === undefined || secondIndex === undefined) return null

      const angle1 = (firstIndex / BRANCH_SCAN_ANGLE_STEPS) * 360
      const angle2 = (secondIndex / BRANCH_SCAN_ANGLE_STEPS) * 360
      const diff = Math.abs(angle1 - angle2)
      return diff > 180 ? 360 - diff : diff
    },
    highlightAt: (xPercent, yPercent, referenceWidth) => {
      const hit = getHitResult(xPercent, yPercent)
      if (!hit || !(hit.object instanceof THREE.Mesh)) return false
      clearSegmentPaint()
      const width = referenceWidth ?? computeVesselWidth(xPercent, yPercent)
      let radius = width ? (width / 2) * 0.55 : FALLBACK_HIGHLIGHT_RADIUS

      const camera = threeStateRef.current?.camera
      if (camera) {
        const distance = camera.position.distanceTo(hit.point)
        const worldUnitsPerPixel = worldUnitsPerPixelAtDistance(distance)
        if (worldUnitsPerPixel) {
          radius = Math.max(radius, MIN_HIGHLIGHT_RADIUS_PX * worldUnitsPerPixel)
        }
      }

      if (paintedMeshRef.current && paintedMeshRef.current !== hit.object) {
        resetMeshColors(paintedMeshRef.current)
      }
      paintedMeshRef.current = hit.object
      lastHighlightRef.current = { points: [hit.point.clone()], radius }
      paintVesselFill(hit.object, [hit.point], radius)
      return true
    },
    highlightSegment: (x1Percent, y1Percent, x2Percent, y2Percent, referenceWidth, worldEnds) => {
      // The vessel itself, from the measurement; the rough walk below only when there is none.
      if (paintMeasuredStretch(x1Percent, y1Percent, x2Percent, y2Percent, worldEnds)) return true
      clearSegmentPaint()
      // Walk from point 1 toward point 2 rather than sampling a straight 2D
      // line: each step re-aims from where the vessel surface actually was
      // hit last, so the highlighted path bends to follow a curving or
      // branching vessel instead of cutting across the gap between them.
      const totalDistance = Math.hypot(x2Percent - x1Percent, y2Percent - y1Percent)
      const stepSize = totalDistance / SEGMENT_HIGHLIGHT_STEPS || 1

      const samples: { point: THREE.Vector3; object: THREE.Object3D }[] = []
      let x = x1Percent
      let y = y1Percent
      const startHit = getHitResult(x, y)
      if (startHit) samples.push({ point: startHit.point, object: startHit.object })

      for (let step = 1; step <= SEGMENT_HIGHLIGHT_STEPS; step++) {
        const remainingX = x2Percent - x
        const remainingY = y2Percent - y
        const remainingDistance = Math.hypot(remainingX, remainingY)
        if (remainingDistance < 0.01) break

        const travel = Math.min(stepSize, remainingDistance)
        const nextX = x + (remainingX / remainingDistance) * travel
        const nextY = y + (remainingY / remainingDistance) * travel

        const found = findNearestHit(nextX, nextY)
        if (found) {
          x = found.x
          y = found.y
          samples.push({ point: found.hit.point, object: found.hit.object })
        } else {
          x = nextX
          y = nextY
        }
      }

      const endHit = getHitResult(x2Percent, y2Percent)
      if (endHit) samples.push({ point: endHit.point, object: endHit.object })

      const targetObject = samples[0]?.object
      if (!targetObject || !(targetObject instanceof THREE.Mesh)) return false

      const points = samples.filter((sample) => sample.object === targetObject).map((sample) => sample.point)

      const midX = (x1Percent + x2Percent) / 2
      const midY = (y1Percent + y2Percent) / 2
      const width = referenceWidth ?? computeVesselWidth(midX, midY)
      let radius = width ? (width / 2) * 0.4 : FALLBACK_HIGHLIGHT_RADIUS * 0.7

      const camera = threeStateRef.current?.camera
      if (camera && points[0]) {
        const distance = camera.position.distanceTo(points[0])
        const worldUnitsPerPixel = worldUnitsPerPixelAtDistance(distance)
        if (worldUnitsPerPixel) {
          radius = Math.max(radius, SEGMENT_MIN_HIGHLIGHT_RADIUS_PX * worldUnitsPerPixel)
        }
      }

      if (paintedMeshRef.current && paintedMeshRef.current !== targetObject) {
        resetMeshColors(paintedMeshRef.current)
      }
      paintedMeshRef.current = targetObject
      lastHighlightRef.current = { points: points.map((point) => point.clone()), radius }
      paintVesselFill(targetObject, points, radius)
      return true
    },
    setSegmentColor: (rgb) => segmentUniformsRef.current.uSegColor.value.set(...rgb),
    clearSelection: () => {
      clearSegmentPaint()
      if (paintedMeshRef.current) {
        resetMeshColors(paintedMeshRef.current)
        paintedMeshRef.current = null
      }
      lastHighlightRef.current = null
    },
    hideHighlight: () => {
      if (paintedMeshRef.current) resetMeshColors(paintedMeshRef.current)
      showSegmentPaint(false)
    },
    showHighlight: () => {
      showSegmentPaint(true)
      if (paintedMeshRef.current && lastHighlightRef.current) {
        paintVesselFill(
          paintedMeshRef.current,
          lastHighlightRef.current.points,
          lastHighlightRef.current.radius,
        )
      }
    },
  }))

  return (
    <div ref={containerRef} className="h-full w-full">
      <Canvas
        camera={{ position: initialCamera?.position ?? [4, 3, 4], fov: 45 }}
        gl={{ alpha: true, preserveDrawingBuffer: true, localClippingEnabled: true }}
      >
        <SceneAccessor stateRef={threeStateRef} />
        {flowPath && <FlowLines path={flowPath} groupRef={flowGroupRef} />}
        {onModelSize && <ModelSizeReporter groupRef={modelGroupRef} onSize={onModelSize} />}
        <ambientLight intensity={0.7} />
        <directionalLight position={[5, 8, 5]} intensity={1.1} />
        <directionalLight position={[-5, -3, -5]} intensity={0.3} />
        <ViewerEnvironment modelGroupRef={modelGroupRef} floorRef={floorRef} />
        <Suspense fallback={null}>
          <Bounds fit={!initialCamera} clip margin={1.3} maxDuration={0}>
            <group ref={modelGroupRef}>
              {/* No clipping plane: the whole model stays visible while slicing;
                  the plane is only used to measure the cut. */}
              <Model3D url={url} extension={extension} color={color} />
              <ModelFadeIn key={url} groupRef={modelGroupRef} />
            </group>
          </Bounds>
          <CameraTargetRestorer target={initialCamera?.target} controlsRef={controlsRef} />
          <HomeViewRecorder key={url} groupRef={modelGroupRef} controlsRef={controlsRef} homeRef={homeViewRef} />
        </Suspense>
        {sliceMode && (
          <SliceCapMeshes
            modelGroupRef={modelGroupRef}
            plane={slicePlane}
            color={color}
            onAreaChange={onSliceAreaChange}
            onOutlineChange={onSliceOutlineChange}
            depthLimit={sliceDepthLimit}
            focusPoint={sliceFocusPoint}
          />
        )}
        <OrbitControls
          ref={controlsRef}
          makeDefault
          enabled={controlsEnabled}
          enableRotate={!viewLocked}
          enablePan={!viewLocked}
          enableZoom={!viewLocked}
          onChange={handleControlsChange}
          onStart={cancelAlign}
          onEnd={emitCameraChange}
        />
      </Canvas>
    </div>
  )
})
