import {
  AmbientLight,
  Box3,
  Box3Helper,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Euler,
  Group,
  HemisphereLight,
  MathUtils,
  type Material,
  Mesh,
  MeshStandardMaterial,
  MOUSE,
  Object3D,
  OrthographicCamera,
  PCFSoftShadowMap,
  Plane,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  Scene,
  ShadowMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Workspace } from '../useWorkspace'
import type { Bed } from '../slicer/bed'
import type { Part, Placed, XYZ } from '../model/plate'
import { buildBed } from './bedMesh'
import { shadeSurface } from './normals'
import { buildPaths, type PathDisplay, type Paths } from './toolpath'
import type { Motion } from '../motion'

export type ViewSide = 'home' | 'top' | 'bottom' | 'right' | 'left' | 'front' | 'back'
export type Basis = [XYZ, XYZ, XYZ]
const views: Record<ViewSide, XYZ> = {
  home: [0.7, -1.06, 0.9],
  top: [0, -0.0001, 1],
  bottom: [0, -0.0001, -1],
  front: [0, -1, 0.0001],
  back: [0, 1, 0.0001],
  right: [1, 0, 0.0001],
  left: [-1, 0, 0.0001],
}
function release(root?: Object3D) {
  if (!root) return
  root.removeFromParent()
  const released = new Set<Material>()
  root.traverse((node) => {
    if ('geometry' in node && 'material' in node) {
      const obj = node as Mesh
      obj.geometry.dispose()
      for (const mat of [obj.material].flat()) {
        if (released.has(mat)) continue
        released.add(mat)
        if ('map' in mat) (mat as MeshStandardMaterial).map?.dispose()
        mat.dispose()
      }
    }
  })
}
const zAxis = new Vector3(0, 0, 1)

function rotatedAxes(part: Part, delta: Quaternion): XYZ {
  const [rx, ry, rz] = part.rotation.map(MathUtils.degToRad)
  const orientation = new Quaternion().setFromEuler(new Euler(rx, ry, rz)).premultiply(delta)
  // Extract XYZ Euler angles from the rotated basis. Three's default
  // conversion drops Z within 0.026° of the pole, shifting long parts.
  const x = new Vector3(1, 0, 0).applyQuaternion(orientation)
  const y = new Vector3(0, 1, 0).applyQuaternion(orientation)
  const z = new Vector3(0, 0, 1).applyQuaternion(orientation)
  const cosY = Math.hypot(x.x, y.x)
  return [
    cosY > 1e-8 ? Math.atan2(-z.y, z.z) : Math.atan2(y.z, y.y),
    Math.atan2(z.x, cosY),
    cosY > 1e-8 ? Math.atan2(-y.x, x.x) : 0,
  ].map((rad) => +MathUtils.radToDeg(rad).toFixed(7)) as XYZ
}

export function dragRotation(part: Part, target: Mesh, bed: Bed) {
  // place() locates the part by its tight XY bounds. An asymmetric mesh's
  // bounds can shift as it turns about the old center under the pointer.
  const center = new Box3().setFromObject(target, true).getCenter(new Vector3())
  return {
    x: MathUtils.clamp(center.x - bed.cx, -100000, 100000),
    y: MathUtils.clamp(center.y - bed.cy, -100000, 100000),
    rotation: rotatedAxes(part, target.quaternion),
  }
}

export function layFlatRotation(item: Placed, point: Vector3, normal: Vector3): XYZ | null {
  // A face can touch the bed only when every vertex is on one side of
  // its plane. Use placed vertices so nonuniform scale is already applied.
  const axis = normal.clone().normalize()
  if (!axis.lengthSq()) return null
  const offset = axis.dot(point),
    p = item.positions
  let min = 0,
    max = 0
  for (let i = 0; i < p.length; i += 3) {
    const d = axis.x * p[i] + axis.y * p[i + 1] + axis.z * p[i + 2] - offset
    min = Math.min(min, d)
    max = Math.max(max, d)
    if (min < -0.002 && max > 0.002) return null
  }
  // Account for reversed triangle winding in an otherwise usable solid.
  if (max > -min) axis.negate()
  return rotatedAxes(item.part, new Quaternion().setFromUnitVectors(axis, new Vector3(0, 0, -1)))
}

type Drag = {
  start: Vector3
  plane: Plane
  target: Mesh
  part: Part
  id: number
  startX: number
  startY: number
  mode: 'move' | 'scale' | 'rotate'
}

export function createViewport(
  canvas: HTMLCanvasElement,
  workspace: () => Workspace,
  onView: (axes: Basis) => void,
) {
  const attributes = { alpha: true, antialias: true, powerPreference: 'low-power' } as const
  const webgl2 = canvas.getContext('webgl2', attributes) as WebGL2RenderingContext | null
  const context = webgl2 ?? (canvas.getContext('webgl', attributes) as WebGLRenderingContext | null)
  if (!context || (!webgl2 && !context.getExtension('ANGLE_instanced_arrays')))
    throw new Error('WebGL instancing is unavailable.')
  const renderer = new WebGLRenderer({ canvas, context, ...attributes })
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  const scene = new Scene()
  const camera = new OrthographicCamera(-200, 200, 200, -200, 0.1, 50000)
  camera.up.copy(zAxis)
  camera.position
    .set(...views.home)
    .normalize()
    .multiplyScalar(4000)
  scene.add(new HemisphereLight(0xfdfdff, 0xc8d4ef, 1.23), new AmbientLight(0xffffff, 0.32))
  const sun = new DirectionalLight(0xfffcf3, 2.12)
  const fill = new DirectionalLight(0xd1e0ff, 0.92)
  fill.position.set(5, 2, 3)
  sun.castShadow = true
  sun.shadow.mapSize.set(1536, 1536)
  sun.shadow.normalBias = 0.17
  sun.shadow.bias = -0.00028
  sun.shadow.radius = 3
  scene.add(sun, sun.target, fill)
  const controls = new OrbitControls(camera, canvas)
  controls.minZoom = 0.03
  controls.maxZoom = 100
  controls.zoomToCursor = true
  controls.screenSpacePanning = true
  const ray = new Raycaster()
  const models = new Group()
  scene.add(models)
  let plate: Group | undefined
  let shadow: Mesh | undefined
  let paths: Paths | undefined
  let currentMotion: Motion | undefined
  let lastItems: Placed[] = []
  let bed: Bed
  let color = ''
  let empty = true
  let width = 0,
    height = 0
  let renderId = 0,
    animation = 0
  let dragging: Drag | undefined
  let frame = -1
  let automaticView: { side: ViewSide; zoomObject: boolean } | undefined
  let selection: Box3Helper | undefined

  const render = () => {
    if (renderId) return
    renderId = requestAnimationFrame(() => {
      renderId = 0
      if (width > 0 && height > 0) renderer.render(scene, camera)
    })
  }
  function updateView() {
    const inverse = camera.quaternion.clone().invert()
    const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)].map((v) =>
      v.applyQuaternion(inverse).toArray(),
    ) as Basis
    onView(axes)
    render()
  }
  function stopAnimation() {
    cancelAnimationFrame(animation)
  }
  controls.addEventListener('change', updateView)
  function manualView() {
    automaticView = undefined
    stopAnimation()
  }
  controls.addEventListener('start', manualView)

  function size() {
    if (!bed || !width || !height) return
    const dim = Math.max(bed.width, bed.depth)
    const aspect = width / height
    // Orthographic camera keeps the same physical scale across the bed.
    const tall = height > width * 1.06 && width < 580
    const viewHeight = Math.max(dim * 1.14, (dim * (width < 620 ? 1.52 : 1.66)) / aspect)
    camera.top = viewHeight / 2
    camera.bottom = -camera.top
    camera.right = (viewHeight * aspect) / 2
    camera.left = -camera.right
    if (tall && empty) camera.setViewOffset(width, height, 0, Math.min(75, height * 0.1), width, height)
    else camera.clearViewOffset()
    camera.updateProjectionMatrix()
    render()
  }

  function focus(side: ViewSide = 'home', zoomObject = false, animate = true) {
    if (!bed) return
    automaticView = { side, zoomObject }
    stopAnimation()
    const target = new Vector3(bed.cx, bed.cy, 0)
    const box = new Box3()
    let zoom = 1
    const goal = new Vector3(...views[side]).normalize()
    const maxDim = Math.max(bed.width, bed.depth)
    if (lastItems.length) {
      for (const item of lastItems) box.union(item.bounds)
      const dims = box.getSize(new Vector3())
      const center = box.getCenter(new Vector3())
      const preview = workspace().preview
      const screenRight = zAxis.clone().cross(goal).normalize()
      const screenUp = goal.clone().cross(screenRight)
      const extent = (v: Vector3) =>
        Math.max(0.01, Math.abs(v.x) * dims.x + Math.abs(v.y) * dims.y + Math.abs(v.z) * dims.z)
      const marginX = width < 555 ? 0.66 : 0.73
      const marginY = preview ? Math.min(0.63, Math.max(0.36, 1 - 195 / height)) : 0.7
      const idealZoom = Math.min(
        (camera.right * 2 * marginX) / extent(screenRight),
        (camera.top * 2 * marginY) / extent(screenUp),
      )
      if (zoomObject || side !== 'home' || preview) {
        target.copy(center)
        zoom = MathUtils.clamp(idealZoom * (zoomObject || side !== 'home' ? 1 : 0.9), 0.03, 100)
      } else {
        zoom = MathUtils.clamp(idealZoom * 0.8, 0.03, Math.min(5, Math.max(1.35, idealZoom * 0.53)))
        target.lerp(center, Math.min(1, 0.42 * zoom))
        target.z = Math.min(maxDim, center.z) * 0.97
      }
      if (preview) {
        const unitsPerPixel = (2 * camera.top) / zoom / Math.max(1, height)
        target.addScaledVector(screenUp, -Math.min(height * 0.09, 44) * unitsPerPixel)
        if (width < 620) target.addScaledVector(screenRight, 13 * unitsPerPixel)
      }
    }
    const start = performance.now()
    const original = controls.target.clone()
    const oldEye = camera.position.clone().sub(original).normalize()
    const oldZoom = camera.zoom
    const rot = new Quaternion().setFromUnitVectors(oldEye, goal)
    const turn = animate && !matchMedia('(prefers-reduced-motion: reduce)').matches
    function tick(now: number) {
      const ratio = turn ? 1 - Math.pow(1 - Math.min(1, (now - start) / 290), 3) : 1
      controls.target.lerpVectors(original, target, ratio)
      const dir = oldEye.clone().applyQuaternion(new Quaternion().slerp(rot, ratio))
      camera.position.copy(controls.target).addScaledVector(dir, Math.max(3000, maxDim * 4))
      camera.zoom = MathUtils.lerp(oldZoom, zoom, ratio)
      camera.updateProjectionMatrix()
      controls.update()
      if (ratio < 1) animation = requestAnimationFrame(tick)
      updateView()
    }
    tick(start)
  }
  function resize() {
    const rect = canvas.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return
    if (rect.width === width && rect.height === height) return
    width = rect.width
    height = rect.height
    renderer.setSize(width, height, false)
    size()
    if (automaticView) focus(automaticView.side, automaticView.zoomObject, false)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  function refreshBed() {
    release(plate)
    release(shadow)
    plate = buildBed(bed, empty)
    scene.add(plate)
    const dim = Math.max(bed.width, bed.depth)
    sun.position.set(bed.cx - dim * 0.65, bed.cy - dim * 0.5, dim * 1.7)
    sun.target.position.set(bed.cx, bed.cy, 0)
    Object.assign(sun.shadow.camera, {
      left: -dim,
      right: dim,
      top: dim,
      bottom: -dim,
      near: 0.5,
      far: dim * 5,
    })
    sun.shadow.camera.updateProjectionMatrix()
    shadow = new Mesh(
      new PlaneGeometry(bed.width, bed.depth),
      new ShadowMaterial({ opacity: 0.18, color: '#303747', transparent: true, depthWrite: false }),
    )
    shadow.position.set(bed.cx, bed.cy, 0.012)
    shadow.receiveShadow = true
    scene.add(shadow)
    size()
  }

  function sync() {
    const w = workspace()
    const motion = w.preview ? w.job?.motion : undefined
    const nextColor = w.settings?.color ?? '#FF753F'
    const bedChanged = bed !== w.bed
    const shouldFocus = frame !== w.frame || bedChanged || motion !== currentMotion
    frame = w.frame
    if (bedChanged || empty !== !w.items.length) {
      bed = w.bed
      empty = !w.items.length
      refreshBed()
    }
    if (motion !== currentMotion || color !== nextColor) {
      release(paths?.root)
      paths = motion ? buildPaths(motion, nextColor) : undefined
      if (paths) scene.add(paths.root)
    }
    if (lastItems !== w.items || nextColor !== color || currentMotion !== motion) {
      const previous = new Map(models.children.map((c) => [c.userData.part as Part, c as Mesh]))
      if (!motion)
        for (const item of w.items) {
          const prior = previous.get(item.part)
          if (prior && prior.userData.vertices === item.positions) {
            const mat = prior.material as MeshStandardMaterial
            mat.color.set(item.outside ? '#e44352' : nextColor)
            previous.delete(item.part)
            continue
          }
          const geometry = new BufferGeometry()
          geometry.setAttribute('position', new BufferAttribute(item.positions, 3))
          shadeSurface(geometry)
          const material = new MeshStandardMaterial({
            color: new Color(item.outside ? '#e44352' : nextColor),
            side: DoubleSide,
            roughness: 0.53,
            metalness: 0.04,
          })
          const mesh = new Mesh(geometry, material)
          mesh.castShadow = true
          mesh.receiveShadow = true
          mesh.userData = { part: item.part, vertices: item.positions }
          models.add(mesh)
        }
      for (const mesh of previous.values()) release(mesh)
      lastItems = w.items
      currentMotion = motion
      color = nextColor
      renderer.shadowMap.needsUpdate = true
      if (shadow) shadow.visible = !motion && !empty
    }
    release(selection)
    selection = undefined
    if (!motion && w.selected && (w.items.length > 1 || !['select', 'pan'].includes(w.tool))) {
      selection = new Box3Helper(w.selected.bounds.clone().expandByScalar(0.45), new Color('#3675fc'))
      if (!Array.isArray(selection.material)) {
        selection.material.transparent = true
        selection.material.opacity = 0.65
      }
      scene.add(selection)
    }
    controls.mouseButtons.LEFT = w.tool === 'pan' ? MOUSE.PAN : MOUSE.ROTATE
    if (shouldFocus) focus('home', false, false)
    render()
  }
  function pointer(e: PointerEvent) {
    const r = canvas.getBoundingClientRect()
    ray.setFromCamera(
      new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2),
      camera,
    )
  }
  function down(e: PointerEvent) {
    const w = workspace()
    if (e.button !== 0 || w.busy || w.preview || w.tool === 'pan' || e.shiftKey || dragging) return
    pointer(e)
    const hit = ray.intersectObjects(models.children, false)[0]
    if (!hit) return
    const target = hit.object as Mesh,
      part = target.userData.part as Part
    w.select(part.id)
    if (w.tool === 'face' && hit.face) {
      if (w.selected?.part.id !== part.id) w.notify('Object selected. Pick its bottom face.')
      else {
        const rotation = layFlatRotation(w.selected, hit.point, hit.face.normal)
        if (rotation) w.updatePart({ rotation })
        else w.notify('That face cannot rest on the bed. Pick an outer face.')
      }
      e.stopImmediatePropagation()
      return
    }
    if (w.tool === 'select' && e.pointerType === 'touch') return
    const normal = Math.abs(ray.ray.direction.z) > 0.06 ? zAxis : ray.ray.direction
    const plane = new Plane().setFromNormalAndCoplanarPoint(normal, hit.point)
    stopAnimation()
    canvas.setPointerCapture(e.pointerId)
    e.stopImmediatePropagation()
    dragging = {
      target,
      part,
      mode: w.tool === 'scale' || w.tool === 'rotate' ? w.tool : 'move',
      start: hit.point,
      plane,
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
    }
    canvas.style.cursor = 'grabbing'
  }
  function move(e: PointerEvent) {
    if (!dragging || e.pointerId !== dragging.id) return
    const { start, plane, target, part, mode, startX, startY } = dragging
    pointer(e)
    const point = ray.ray.intersectPlane(plane, new Vector3())
    if (!point) return
    const delta = point.sub(start)
    if (mode === 'move') target.position.set(delta.x, delta.y, 0)
    else {
      const center = new Vector3(bed.cx + part.x, bed.cy + part.y, 0)
      if (mode === 'rotate') target.rotation.z = MathUtils.degToRad((e.clientX - startX) * 0.65)
      else
        target.scale.setScalar(
          MathUtils.clamp(
            Math.exp((startY - e.clientY) * 0.005),
            0.001 / Math.min(...part.scale),
            100000 / Math.max(...part.scale),
          ),
        )
      target.position.copy(center).sub(center.clone().multiply(target.scale).applyEuler(target.rotation))
    }
    if (selection) selection.visible = false
    renderer.shadowMap.needsUpdate = true
    render()
  }
  function end(e: PointerEvent) {
    if (!dragging || e.pointerId !== dragging.id) return
    const { target, part, mode } = dragging
    dragging = undefined
    canvas.style.cursor = ''
    if (selection) selection.visible = true
    if (e.type === 'pointerup' && workspace().selected?.part.id === part.id && !workspace().preview) {
      const w = workspace()
      if (mode === 'move' && target.position.length() > 0.001) {
        const round = (n: number) => Math.round(MathUtils.clamp(n, -100000, 100000) * 100) / 100
        w.updatePart({ x: round(part.x + target.position.x), y: round(part.y + target.position.y) })
      }
      if (mode === 'rotate' && target.rotation.z) w.updatePart(dragRotation(part, target, bed))
      if (mode === 'scale' && target.scale.x !== 1)
        w.updatePart({
          scale: part.scale.map((s) =>
            Math.max(0.001, Math.min(100000, Math.round(s * target.scale.x * 1000) / 1000)),
          ) as XYZ,
        })
    }
    target.position.set(0, 0, 0)
    target.scale.setScalar(1)
    target.rotation.set(0, 0, 0)
    renderer.shadowMap.needsUpdate = true
    render()
  }
  canvas.addEventListener('pointerdown', down, true)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerup', end)
  canvas.addEventListener('pointercancel', end)
  canvas.addEventListener('lostpointercapture', end)
  sync()
  return {
    sync,
    focus,
    display(d: PathDisplay) {
      paths?.set(d)
      render()
    },
    zoom(ratio: number) {
      manualView()
      camera.zoom = MathUtils.clamp(camera.zoom * ratio, 0.03, 100)
      camera.updateProjectionMatrix()
      render()
    },
    dispose() {
      cancelAnimationFrame(renderId)
      stopAnimation()
      observer.disconnect()
      controls.dispose()
      canvas.removeEventListener('pointerdown', down, true)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', end)
      canvas.removeEventListener('pointercancel', end)
      canvas.removeEventListener('lostpointercapture', end)
      release(scene)
      sun.shadow.dispose()
      renderer.dispose()
    },
  }
}
export type Viewport = ReturnType<typeof createViewport>
