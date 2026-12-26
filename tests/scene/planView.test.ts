import { afterEach, describe, expect, it, vi } from 'vitest'
import { sample } from '../../src/model/examples'
import { place } from '../../src/model/plate'
import { parseMotion, Role, type Motion } from '../../src/motion'
import { createPlanView } from '../../src/scene/planView'
import { roles, type PathDisplay } from '../../src/scene/toolpath'
import { bedFromConfig, initialBed } from '../../src/slicer/bed'
import type { Workspace } from '../../src/useWorkspace'

// Record the Canvas API in machine coordinates. Preserve projected pixels for
// hit testing, without depending on a browser or a native graphics library.
class Surface extends EventTarget {
  width = 0
  height = 0
  strokeStyle = ''
  lineWidth = 0
  pixels = new Uint8ClampedArray()
  segments: { color: string; width: number; points: number[] }[] = []
  origin: number[] = []
  arc = vi.fn()
  clip = vi.fn()
  fillText = vi.fn()
  setPointerCapture = vi.fn()
  setTransform = vi.fn()
  clearRect = vi.fn(() => {
    this.segments = []
  })
  getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 640 })
  createImageData = (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) })
  putImageData = (image: ImageData) => {
    this.pixels = image.data
  }
  getImageData = (x: number, y: number) => {
    const i = (Math.floor(y) * this.width + Math.floor(x)) * 4
    return { data: this.pixels.subarray(i, i + 4) }
  }
  moveTo = (x: number, y: number) => {
    this.origin = [x, y]
  }
  lineTo = (x: number, y: number) =>
    this.segments.push({ color: this.strokeStyle, width: this.lineWidth, points: [...this.origin, x, y] })
  createLinearGradient = () => ({ addColorStop: () => {} })
  createRadialGradient = this.createLinearGradient
  getContext = () => new Proxy(this, { get: (obj, key) => Reflect.get(obj, key) ?? (() => {}) })
  pointer(type: string, x: number, y: number, id = 1) {
    this.dispatchEvent(Object.assign(new Event(type), { pointerId: id, clientX: x, clientY: y, button: 0 }))
  }
}

function setup(motion?: Motion, bed = initialBed) {
  const canvas = new Surface(),
    buffers: Surface[] = []
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  const disconnect = vi.fn(),
    select = vi.fn(),
    updatePart = vi.fn(),
    onView = vi.fn()
  vi.stubGlobal('devicePixelRatio', 1)
  vi.stubGlobal('document', {
    createElement: () => {
      const buffer = new Surface()
      buffers.push(buffer)
      return buffer
    },
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect = disconnect
    },
  )
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(++id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (i: number) => frames.delete(i))
  const selected = place(sample(1), bed)
  const w = {
    bed,
    frame: 1,
    items: [selected],
    selected,
    tool: 'move',
    settings: { color: '#112233' },
    preview: !!motion,
    job: { motion },
    select,
    updatePart,
  } as unknown as Workspace
  const view = createPlanView(canvas as unknown as HTMLCanvasElement, () => w, onView)
  function tick() {
    for (const [key, cb] of [...frames]) {
      frames.delete(key)
      cb(0)
    }
  }
  return { view, canvas, base: buffers[0], frames, tick, onView, disconnect, select, updatePart }
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const moves = parseMotion(
  'M83\nG1 X100 Y100 Z0.2 F6000\nG1 X110\n;TYPE:Outer wall\n;WIDTH:0.5\nG1 Y120 E1 F600\n;TYPE:Sparse infill\nG1 X130 E1 F1200',
  { bounds: initialBed },
)
const state: PathDisplay = {
  start: 0,
  end: 2,
  fraction: 0.5,
  hidden: [Role.Travel],
  mode: 'feature',
  nozzle: true,
}

describe('top view fallback', () => {
  it('keeps the partial move out of the backing canvas and updates only its endpoint and nozzle', () => {
    const original = structuredClone(moves)
    const { view, canvas, base, tick, frames } = setup(moves)
    view.display(state)
    tick()
    expect(canvas.segments).toEqual([
      { color: roles[Role.Wall].color, width: 0.5, points: [110, 100, 110, 110] },
    ])
    expect(canvas.arc.mock.calls[0].slice(0, 2)).toEqual([110, 110])
    view.display({ ...state, end: 3, fraction: 0.25 })
    tick()
    expect(base.segments.at(-1)?.points).toEqual([110, 100, 110, 120])
    expect(canvas.segments[0].points).toEqual([110, 120, 115, 120])
    const count = base.segments.length
    view.display({ ...state, end: 3, fraction: 0.5 })
    tick()
    expect(canvas.segments[0].points).toEqual([110, 120, 120, 120])
    expect(base.segments).toHaveLength(count)
    expect(base.clearRect).toHaveBeenCalledTimes(1)
    view.display({ ...state, end: 3, fraction: 0.5 })
    expect(frames.size).toBe(0)
    expect(moves).toEqual(original)
    view.dispose()
  })

  it('honors layer windows, hidden roles, colors, travel, rewind and zero progress', () => {
    const { view, canvas, base, tick } = setup(moves)
    const end: PathDisplay = { ...state, end: 3, fraction: 1, start: 2, mode: 'material', nozzle: false }
    view.display(end)
    tick()
    expect(base.segments.filter((s) => s.color === '#112233').map((s) => s.points)).toEqual([
      [110, 120, 130, 120],
    ])
    expect(canvas.arc).not.toHaveBeenCalled()
    view.display({ ...end, start: 0, mode: 'speed', hidden: [Role.Wall] })
    tick()
    expect(base.segments.slice(-2).map((s) => s.color)).toEqual([roles[Role.Travel].color, '#fe6530'])
    view.display({ ...end, start: 0, mode: 'speed', hidden: [Role.Wall], end: 1, fraction: 0, nozzle: true })
    tick()
    expect(base.segments.some((s) => s.width === 0.12 || s.width === 0.5)).toBe(false)
    expect(canvas.arc.mock.calls[0].slice(0, 2)).toEqual([100, 100])
    view.dispose()
  })

  it('interrupts large seeks on rewind and releases deferred work on disposal', () => {
    const count = 100_000
    const { view, frames, tick, disconnect, base } = setup({
      ...moves,
      roles: new Uint8Array(count),
      speeds: new Float32Array(count),
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 20))
    tick()
    expect(frames.size).toBe(1)
    view.display({ ...state, end: 0, nozzle: false })
    tick()
    expect(frames.size).toBe(0)
    view.display({ ...state, end: count, fraction: 1, nozzle: false })
    tick()
    expect(frames.size).toBe(1)
    view.dispose()
    expect(disconnect).toHaveBeenCalledOnce()
    expect(frames.size).toBe(0)
    expect(base.width).toBe(0)
  })

  it('uses the printer origin, clips reserved areas and anchors wheel zoom to the cursor', () => {
    const bed = bedFromConfig({
      printable_area: ['-100x-40', '100x-40', '100x60', '-100x60'],
      printable_height: '220',
      bed_exclude_area: ['-100x-40', '-90x-40', '-90x-30', '-100x-30'],
    })
    const { view, canvas, base, tick } = setup(undefined, bed)
    tick()
    const [scale, , , sy, tx, ty] = canvas.setTransform.mock.lastCall!
    expect(sy).toBe(-scale)
    expect(tx + bed.cx * scale).toBeCloseTo(400)
    expect(ty + bed.cy * sy).toBeCloseTo(320)
    expect(base.fillText.mock.calls.map(([text]) => text)).toContain('-50')
    expect(base.clip).toHaveBeenCalledTimes(2)
    expect(base.segments.some((s) => s.color === '#b1592380')).toBe(true)
    const wheel = Object.assign(new Event('wheel', { cancelable: true }), {
      clientX: 200,
      clientY: 180,
      deltaY: -100,
    })
    canvas.dispatchEvent(wheel)
    tick()
    const [zoom, , , zy, zx0, zy0] = canvas.setTransform.mock.lastCall!
    expect(wheel.defaultPrevented).toBe(true)
    expect(zoom).toBeGreaterThan(scale)
    expect((200 - zx0) / zoom).toBeCloseTo((200 - tx) / scale)
    expect((180 - zy0) / zy).toBeCloseTo((180 - ty) / sy)
    view.focus('home', true)
    tick()
    expect(canvas.setTransform.mock.lastCall![0]).toBeGreaterThan(scale)
    view.focus('home')
    tick()
    expect(canvas.setTransform.mock.lastCall![0]).toBe(scale)
    view.dispose()
  })

  it('pans through the center hole, drags solid areas in XY, and cancels edits on pinch', () => {
    const { view, canvas, tick, select, updatePart, onView } = setup()
    tick()
    expect(onView).toHaveBeenCalledExactlyOnceWith([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ])
    const scale = canvas.setTransform.mock.lastCall![0]
    canvas.pointer('pointerdown', 400, 320)
    canvas.pointer('pointermove', 410, 310)
    canvas.pointer('pointerup', 410, 310)
    tick()
    expect(select).not.toHaveBeenCalled()
    view.focus('home')
    view.zoom(2)
    tick()
    const x = 400 + 20 * scale
    canvas.pointer('pointerdown', x, 320)
    canvas.pointer('pointermove', x + 6 * scale, 320 - 4 * scale)
    canvas.pointer('pointerup', x + 6 * scale, 320 - 4 * scale)
    tick()
    expect(updatePart).toHaveBeenCalledWith({ x: 3, y: 2 })
    canvas.pointer('pointerdown', x, 320)
    canvas.pointer('pointermove', x + 10, 320)
    canvas.pointer('pointerdown', 200, 320, 2)
    canvas.pointer('pointermove', 150, 320, 2)
    canvas.pointer('pointerup', 150, 320, 2)
    canvas.pointer('pointerup', x + 10, 320)
    tick()
    expect(canvas.setTransform.mock.lastCall![0]).toBeGreaterThan(2 * scale)
    expect(updatePart).toHaveBeenCalledOnce()
    view.dispose()
  })
})
