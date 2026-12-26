import { Color } from 'three'
import type { Placed } from '../model/plate'
import type { Motion } from '../motion'
import type { Bed, Point } from '../slicer/bed'
import type { Workspace } from '../useWorkspace'
import { roles, type PathDisplay } from './toolpath'
import type { Basis, Viewport, ViewSide } from './viewport'

type Context = CanvasRenderingContext2D
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))
const top: Basis = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
const speeds = Array.from(
  { length: 256 },
  (_, i) => '#' + new Color(0.028, 0.2, 0.89).lerp(new Color(0.99, 0.13, 0.03), i / 255).getHexString(),
)

function context(canvas: HTMLCanvasElement, willReadFrequently = false) {
  const ctx = canvas.getContext('2d', { willReadFrequently })
  if (!ctx) throw new Error('Canvas 2D is unavailable.')
  return ctx
}

// All drawing uses machine millimetres, with positive Y towards the back.
function plate(ctx: Context, bed: Bed, scale: number, empty: boolean) {
  const { minX: left, minY: front, maxX: right, maxY: back, width, depth, cx, cy } = bed
  const polygon = (points: Point[]) => {
    ctx.beginPath()
    points.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y))
    ctx.closePath()
  }
  ctx.save()
  if (bed.shape === 'rect' && ctx.roundRect) {
    ctx.beginPath()
    ctx.roundRect(left, front, width, depth, Math.min(4, width / 24, depth / 24))
  } else polygon(bed.outline)
  const surface = ctx.createLinearGradient(left, back, right, front)
  surface.addColorStop(0, '#dce2ea')
  surface.addColorStop(0.5, '#e6ebf2')
  surface.addColorStop(1, '#d6dee8')
  ctx.fillStyle = surface
  ctx.shadowColor = '#1a315138'
  ctx.shadowOffsetY = 6
  ctx.shadowBlur = 22
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.strokeStyle = '#98a9bf'
  ctx.lineWidth = 1.5 / scale
  ctx.stroke()
  ctx.clip()
  const step = Math.max(5, Math.round(Math.max(width, depth) / 265) * 10)
  const line = (x: number, y: number, xx: number, yy: number) => {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(xx, yy)
    ctx.stroke()
  }
  for (const horizontal of [false, true]) {
    const length = horizontal ? depth : width
    for (let t = step; t < length; t += step) {
      const major = t % (step * 5) === 0,
        x = horizontal ? left : left + t,
        y = horizontal ? front + t : front
      ctx.strokeStyle = major ? '#9baabd' : '#b9c5d3'
      ctx.lineWidth = (major ? 0.85 : 0.52) / scale
      line(x, y, horizontal ? right : x, horizontal ? y : back)
      if (bed.shape !== 'rect') continue
      const tick = (major ? 6 : 3) / scale
      ctx.strokeStyle = '#8292a8'
      ctx.lineWidth = 1 / scale
      line(x, y, horizontal ? x + tick : x, horizontal ? y : y + tick)
      if (major && step * scale > 8 && (length - t) * scale > 24) {
        ctx.save()
        ctx.translate(x, y)
        ctx.scale(1 / scale, -1 / scale)
        ctx.font = '500 10px "Inter Variable", sans-serif'
        ctx.fillStyle = '#5b6a7d'
        ctx.fillText(String(+(horizontal ? y : x).toFixed(1)), horizontal ? 8 : 3, horizontal ? -3 : -5)
        ctx.restore()
      }
    }
  }
  if (empty) {
    const radius = Math.min(width, depth) * 0.46
    const wash = ctx.createRadialGradient(cx, cy, radius * 0.3, cx, cy, radius)
    wash.addColorStop(0, '#f5f8fdf5')
    wash.addColorStop(1, '#f5f8fd00')
    ctx.fillStyle = wash
    ctx.fillRect(left, front, width, depth)
  }
  for (const region of bed.excluded) {
    ctx.save()
    polygon(region)
    ctx.clip()
    ctx.fillStyle = '#c966341a'
    ctx.fill()
    ctx.strokeStyle = '#b1592380'
    ctx.lineWidth = 1 / scale
    for (let x = left - depth; x < right; x += step / 3) line(x, front, x + depth, back)
    ctx.restore()
  }
  ctx.restore()
}

// Rasterize each part once. A depth buffer retains the actual upper face,
// including cavities and through-holes, without keeping a path per triangle.
function project(
  { positions: p, bounds: { min, max }, size: [w, h, height] }: Placed,
  color: string,
  limit: number,
) {
  const image = document.createElement('canvas')
  // Bound overdraw on meshes with many large overlapping faces.
  let area = 0
  for (let i = 0; i < p.length; i += 9) {
    area +=
      Math.abs((p[i + 3] - p[i]) * (p[i + 7] - p[i + 1]) - (p[i + 6] - p[i]) * (p[i + 4] - p[i + 1])) / 2
  }
  const density = limit / Math.max(w, h, Math.sqrt(area / 12))
  const width = (image.width = Math.ceil(w * density)),
    depth = (image.height = Math.ceil(h * density))
  const ctx = context(image, true),
    pixels = ctx.createImageData(width, depth)
  const zBuffer = new Float32Array(width * depth).fill(-Infinity)
  const rgb = parseInt(color.slice(1), 16)
  const sx = width / w,
    sy = depth / h
  for (let i = 0; i < p.length; i += 9) {
    const ax = p[i],
      ay = p[i + 1],
      az = p[i + 2]
    const ux = p[i + 3] - ax,
      uy = p[i + 4] - ay,
      uz = p[i + 5] - az
    const vx = p[i + 6] - ax,
      vy = p[i + 7] - ay,
      vz = p[i + 8] - az
    const det = ux * vy - uy * vx
    if (!det) continue
    const y0 = Math.max(0, Math.ceil((max.y - ay - Math.max(0, uy, vy)) * sy - 0.5))
    const y1 = Math.min(depth - 1, Math.floor((max.y - ay - Math.min(0, uy, vy)) * sy - 0.5))
    if (y0 > y1) continue
    const dx = (uz * vy - vz * uy) / det,
      dy = (vz * ux - uz * vx) / det
    const light = 0.58 + 0.42 * Math.max(0, (1 + 0.55 * dx - 0.45 * dy) / Math.sqrt(1 + dx * dx + dy * dy))
    // Intersect just the two edges crossing each scanline. Long, thin
    // triangles on rounded faces can otherwise scan the entire image.
    for (let y = y0; y <= y1; y++) {
      const py = max.y - (y + 0.5) / sy - ay
      const ab = py < 0 !== py < uy,
        ac = py < 0 !== py < vy
      if (!ab && !ac) continue
      const bc = ab && ac ? 0 : ux + ((vx - ux) * (py - uy)) / (vy - uy)
      const a = ab ? (ux * py) / uy : bc,
        b = ac ? (vx * py) / vy : bc
      const x0 = Math.max(0, Math.ceil((ax + Math.min(a, b) - min.x) * sx - 0.5))
      const x1 = Math.min(width - 1, Math.floor((ax + Math.max(a, b) - min.x) * sx - 0.5))
      let z = az + (min.x + (x0 + 0.5) / sx - ax) * dx + py * dy
      for (let x = x0; x <= x1; x++, z += dx / sx) {
        const index = y * width + x
        if (z <= zBuffer[index]) continue
        zBuffer[index] = z
        const shade = light * (0.74 + (0.26 * z) / height)
        pixels.data[4 * index] = (rgb >> 16) * shade
        pixels.data[4 * index + 1] = ((rgb >> 8) & 255) * shade
        pixels.data[4 * index + 2] = (rgb & 255) * shade
        pixels.data[4 * index + 3] = 255
      }
    }
  }
  ctx.putImageData(pixels, 0, 0)
  return image
}

function strokes(
  ctx: Context,
  m: Motion,
  d: PathDisplay,
  color: string,
  maxSpeed: number,
  from: number,
  to: number,
  fraction = 1,
) {
  const p = m.positions
  let ink = '',
    width = 0
  ctx.lineCap = 'round'
  for (let i = from; i < to; i++) {
    const role = m.roles[i]
    if (d.hidden.includes(role)) continue
    const next =
      !role || d.mode === 'feature'
        ? roles[role].color
        : d.mode === 'material'
          ? color
          : speeds[Math.round((255 * m.speeds[i]) / maxSpeed)]
    const size = role ? Math.max(0.08, m.widths[i]) : 0.12
    if (ink !== next || width !== size) {
      if (ink) ctx.stroke()
      ctx.beginPath()
      ctx.strokeStyle = ink = next
      ctx.lineWidth = width = size
    }
    const j = i * 6,
      x = p[j],
      y = p[j + 1]
    ctx.moveTo(x, y)
    ctx.lineTo(x + (p[j + 3] - x) * fraction, y + (p[j + 4] - y) * fraction)
  }
  if (ink) ctx.stroke()
}

export function createPlanView(
  canvas: HTMLCanvasElement,
  workspace: () => Workspace,
  onView: (axes: Basis) => void,
): Viewport {
  const ctx = context(canvas)
  const base = document.createElement('canvas'),
    background = context(base)
  const images = new Map<Placed, HTMLCanvasElement>()
  const pointers = new Map<number, Point>()
  let drag: { item: Placed; x: number; y: number } | undefined
  let width = 0,
    height = 0,
    dpr = 1,
    cx = 0,
    cy = 0,
    scale = 1
  let bed: Bed,
    frame = -1,
    color = '',
    empty = true
  let motion: Motion | undefined,
    display: PathDisplay | undefined,
    maxSpeed = 1
  let pending = 0,
    dirty = true,
    painted = 0,
    disposed = false

  function render(reset = false) {
    dirty ||= reset
    if (!pending && !disposed) pending = requestAnimationFrame(draw)
  }
  function world(target: Context) {
    target.setTransform(
      dpr * scale,
      0,
      0,
      -dpr * scale,
      dpr * (width / 2 - cx * scale),
      dpr * (height / 2 + cy * scale),
    )
  }
  function draw() {
    pending = 0
    if (!width || !height) return
    const w = workspace(),
      m = motion,
      d = display
    const end = clamp(d?.end ?? 0, 0, m?.roles.length ?? 0),
      start = clamp(d?.start ?? 0, 0, end)
    const fraction = end ? clamp(d?.fraction ?? 1, 0, 1) : 0
    const done = end > start && fraction < 1 ? end - 1 : end
    if (dirty || painted > done) {
      background.resetTransform()
      background.clearRect(0, 0, base.width, base.height)
      world(background)
      plate(background, bed, scale, empty)
      dirty = false
      painted = start
    }
    // Commit only complete moves to the backing canvas. Large seeks yield
    // between batches so another seek or a filter change can interrupt them.
    if (m && d && painted < done) {
      const deadline = performance.now() + 9
      do {
        const next = Math.min(painted + 2048, done)
        strokes(background, m, d, color, maxSpeed, painted, next)
        painted = next
      } while (painted < done && performance.now() < deadline)
      if (painted < done) render()
    }
    ctx.resetTransform()
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(base, 0, 0)
    world(ctx)
    if (m && d) {
      if (done < end && fraction > 0) strokes(ctx, m, d, color, maxSpeed, done, end, fraction)
      if (d.nozzle && m.roles.length) {
        const j = Math.max(0, end - 1) * 6,
          p = m.positions
        const x = p[j] + (p[j + 3] - p[j]) * fraction,
          y = p[j + 1] + (p[j + 4] - p[j + 1]) * fraction
        ctx.beginPath()
        ctx.arc(x, y, clamp(2.2 * scale, 5, 14) / scale, 0, Math.PI * 2)
        ctx.fillStyle = '#f6bb58'
        ctx.fill()
        ctx.strokeStyle = '#293446'
        ctx.lineWidth = 1.5 / scale
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(x, y, 2 / scale, 0, Math.PI * 2)
        ctx.fillStyle = '#192745'
        ctx.fill()
      }
    } else
      for (const item of w.items) {
        const {
          bounds: { min, max },
          size: [a, b],
        } = item
        let image = images.get(item)
        if (!image) {
          const limit = Math.min(
            1280,
            Math.sqrt(2_000_000 / w.items.length),
            Math.max(512, Math.min(canvas.width, canvas.height)),
          )
          image = project(item, item.outside ? '#e44352' : color, limit)
          images.set(item, image)
        }
        ctx.save()
        if (drag?.item === item) ctx.translate(drag.x, drag.y)
        ctx.scale(1, -1)
        ctx.imageSmoothingQuality = 'high'
        if (Math.max(a, b) * scale < 4096) {
          ctx.shadowColor = '#23334a44'
          ctx.shadowOffsetY = 3
          ctx.shadowBlur = 8
        }
        ctx.drawImage(image, min.x, -max.y, a, b)
        if (item === w.selected && (w.items.length > 1 || !['select', 'pan'].includes(w.tool))) {
          ctx.shadowColor = 'transparent'
          ctx.strokeStyle = '#3675fc'
          ctx.lineWidth = 1.35 / scale
          ctx.strokeRect(min.x - 0.45, -max.y - 0.45, a + 0.9, b + 0.9)
        }
        ctx.restore()
      }
  }

  function focus(side: ViewSide = 'home', fit = false) {
    if (!width || !height) return
    const { items, preview } = workspace()
    let { minX, minY, maxX, maxY } = bed
    if (items.length && (fit || side !== 'home')) {
      minX = Math.min(...items.map((i) => i.bounds.min.x))
      minY = Math.min(...items.map((i) => i.bounds.min.y))
      maxX = Math.max(...items.map((i) => i.bounds.max.x))
      maxY = Math.max(...items.map((i) => i.bounds.max.y))
    }
    const offset = preview
      ? Math.min(54, height * 0.15)
      : empty && width < 580 && height > width * 1.06
        ? Math.min(height * 0.1, 75)
        : 0
    scale = Math.min(
      (width * (width < 580 ? 0.79 : 0.73)) / Math.max(0.01, maxX - minX),
      ((height - 2 * offset) * 0.79) / Math.max(0.01, maxY - minY),
    )
    cx = (minX + maxX) / 2 + (preview && width < 620 ? 14 / scale : 0)
    cy = (minY + maxY) / 2 - offset / scale
    render(true)
  }
  function resize() {
    const rect = canvas.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return
    const ratio = Math.min(
      devicePixelRatio || 1,
      2,
      4096 / Math.max(rect.width, rect.height),
      Math.sqrt(3_000_000 / (rect.width * rect.height)),
    )
    if (width === rect.width && height === rect.height && dpr === ratio) return
    width = rect.width
    height = rect.height
    dpr = ratio
    canvas.width = base.width = Math.round(width * dpr)
    canvas.height = base.height = Math.round(height * dpr)
    focus('home', !!motion)
  }
  function sync() {
    const w = workspace(),
      next = w.preview ? w.job?.motion : undefined
    const reset = bed !== w.bed || frame !== w.frame || motion !== next || empty !== !w.items.length
    if (motion !== next) {
      motion = next
      maxSpeed = 1
      if (motion)
        for (let i = 0; i < motion.roles.length; i++)
          if (motion.roles[i]) maxSpeed = Math.max(maxSpeed, motion.speeds[i])
      display = motion
        ? { start: 0, end: motion.roles.length, fraction: 1, hidden: [0], mode: 'feature', nozzle: false }
        : undefined
    }
    const nextColor = w.settings?.color ?? '#FF753F'
    const recolor = color !== nextColor
    const rebuild = motion || recolor || images.size !== w.items.length
    for (const [item, image] of images) {
      if (rebuild || !w.items.includes(item)) {
        image.width = 0
        images.delete(item)
      }
    }
    bed = w.bed
    frame = w.frame
    empty = !w.items.length
    color = nextColor
    if (reset) focus('home', !!motion)
    else render(recolor)
  }
  function zoom(ratio: number, x = width / 2, y = height / 2) {
    if (!width || !height || !(ratio > 0)) return
    const unit = Math.min(width / bed.width, height / bed.depth)
    const next = clamp(scale * ratio, unit * 0.025, Math.max(unit * 100, scale))
    cx += (x - width / 2) * (1 / scale - 1 / next)
    cy -= (y - height / 2) * (1 / scale - 1 / next)
    scale = next
    render(true)
  }
  function point(e: MouseEvent): Point {
    const rect = canvas.getBoundingClientRect()
    return [e.clientX - rect.left, e.clientY - rect.top]
  }
  function wheel(e: WheelEvent) {
    e.preventDefault()
    zoom(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.035 : 0.0015)), ...point(e))
  }
  function down(e: PointerEvent) {
    if (pointers.size >= 2) return
    const [x, y] = point(e),
      w = workspace()
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, [x, y])
    if (pointers.size > 1) {
      drag = undefined
      render()
      return
    }
    if (e.button !== 0 || e.shiftKey || w.busy || w.preview || w.tool === 'pan') return
    for (let i = w.items.length - 1; i >= 0; i--) {
      const item = w.items[i],
        image = images.get(item)
      if (!image) continue
      const u = (cx + (x - width / 2) / scale - item.bounds.min.x) / item.size[0]
      const v = (item.bounds.max.y - cy + (y - height / 2) / scale) / item.size[1]
      if (
        u < 0 ||
        v < 0 ||
        u >= 1 ||
        v >= 1 ||
        !context(image).getImageData(u * image.width, v * image.height, 1, 1).data[3]
      )
        continue
      w.select(item.part.id)
      if (w.tool === 'move' || (w.tool === 'select' && e.pointerType !== 'touch')) drag = { item, x: 0, y: 0 }
      return
    }
  }
  function move(e: PointerEvent) {
    const prev = pointers.get(e.pointerId)
    if (!prev) return
    const [x, y] = point(e),
      dx = x - prev[0],
      dy = y - prev[1]
    pointers.set(e.pointerId, [x, y])
    if (drag) {
      drag.x += dx / scale
      drag.y -= dy / scale
      render()
      return
    }
    for (const [id, [a, b]] of pointers)
      if (id !== e.pointerId) {
        const before = Math.hypot(prev[0] - a, prev[1] - b),
          after = Math.hypot(x - a, y - b)
        if (before && after) zoom(after / before, (prev[0] + a) / 2, (prev[1] + b) / 2)
      }
    cx -= dx / scale / pointers.size
    cy += dy / scale / pointers.size
    render(true)
  }
  function end(e: PointerEvent) {
    if (!pointers.delete(e.pointerId) || !drag) return
    const { item, x, y } = drag,
      w = workspace()
    drag = undefined
    render()
    if (e.type !== 'pointerup' || w.busy || w.preview || w.selected !== item || Math.hypot(x, y) < 0.001)
      return
    const round = (n: number) => Math.round(clamp(n, -100000, 100000) * 100) / 100
    w.updatePart({ x: round(item.part.x + x), y: round(item.part.y + y) })
  }
  const menu = (e: MouseEvent) => e.preventDefault()
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  canvas.addEventListener('wheel', wheel, { passive: false })
  canvas.addEventListener('contextmenu', menu)
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerup', end)
  canvas.addEventListener('pointercancel', end)
  canvas.addEventListener('lostpointercapture', end)
  sync()
  resize()
  onView(top)
  return {
    sync,
    focus,
    zoom,
    display(d: PathDisplay) {
      if (!motion) return
      const reset =
        d.start !== display?.start || d.mode !== display.mode || d.hidden.join() !== display.hidden.join()
      if (!reset && d.end === display?.end && d.fraction === display.fraction && d.nozzle === display.nozzle)
        return
      display = d
      render(reset)
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(pending)
      observer.disconnect()
      canvas.removeEventListener('wheel', wheel)
      canvas.removeEventListener('contextmenu', menu)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', end)
      canvas.removeEventListener('pointercancel', end)
      canvas.removeEventListener('lostpointercapture', end)
      for (const id of pointers.keys()) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
      pointers.clear()
      drag = undefined
      for (const image of images.values()) image.width = 0
      images.clear()
      base.width = 0
      motion = undefined
    },
  }
}
