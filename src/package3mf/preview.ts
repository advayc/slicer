import { encode } from 'fast-png'
import type { PlateObject } from './model.ts'

const size = 512
const root2 = Math.sqrt(2)
const root6 = Math.sqrt(6)
const root3 = Math.sqrt(3)

function png(pixels: Uint8Array, side = size) {
  return encode({ width: side, height: side, data: pixels, channels: 4, depth: 8 }, { zlib: { level: 3 } })
}

function small(pixels: Uint8Array) {
  const data = new Uint8Array(128 * 128 * 4)
  // Average in premultiplied alpha to keep thin edges at printer resolution.
  for (let row = 0; row < 128; row++)
    for (let column = 0; column < 128; column++) {
      const i = 4 * (row * 128 + column)
      const start = 4 * (row * 4 * size + column * 4)
      let r = 0,
        g = 0,
        b = 0,
        n = 0
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) {
          const j = start + 4 * (y * size + x)
          if (!pixels[j + 3]) continue
          r += pixels[j]
          g += pixels[j + 1]
          b += pixels[j + 2]
          n++
        }
      if (n) data.set([r / n, g / n, b / n, Math.round((255 * n) / 16)], i)
    }
  return png(data, 128)
}

function projectedBounds(objects: PlateObject[]) {
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (const {
    mesh: { positions: p },
  } of objects) {
    if (!p.length || p.length % 9) throw new Error('The print package needs complete triangle meshes.')
    for (let i = 0; i < p.length; i += 3) {
      const x = (p[i] + p[i + 1]) / root2,
        y = (p[i] - p[i + 1] - 2 * p[i + 2]) / root6
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  const scale = (size * 0.88) / Math.max(right - left, bottom - top)
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('The plate has no visible geometry.')
  return { cx: (left + right) / 2, cy: (top + bottom) / 2, scale }
}

/** Orthographic, depth-tested rendering in the export worker. Does not rely on
 * a hidden WebGL context, the user's current camera, or the preview layer. */
export function previews(objects: PlateObject[], labels: number[], color: string, area: string[]) {
  const projection = projectedBounds(objects)
  const points = area.map((p) => p.split('x').map(Number))
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1])
  const w = Math.max(...xs) - Math.min(...xs),
    h = Math.max(...ys) - Math.min(...ys)
  if (!Number.isFinite(w + h) || Math.min(w, h) <= 0)
    throw new Error('The printer has no valid bed dimensions.')
  const bed = { cx: Math.min(...xs) + w / 2, cy: -Math.min(...ys) - h / 2, scale: size / Math.max(w, h) }
  const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
  const lit = new Uint8Array(size * size * 4),
    flat = new Uint8Array(lit.length)
  const depth = new Float32Array(size * size)
  const v = new Float64Array(9)
  let budget = 300_000_000
  function render(top: boolean) {
    lit.fill(0)
    flat.fill(0)
    depth.fill(-Infinity)
    const { cx, cy, scale } = top ? bed : projection
    for (const [
      n,
      {
        mesh: { positions: p },
      },
    ] of objects.entries()) {
      const id = labels[n]
      for (let i = 0; i < p.length; i += 9) {
        for (let j = 0; j < 9; j += 3) {
          const x = p[i + j],
            y = p[i + j + 1],
            z = p[i + j + 2]
          v[j] = ((top ? x : (x + y) / root2) - cx) * scale + size / 2 - 0.5
          v[j + 1] = ((top ? -y : (x - y - 2 * z) / root6) - cy) * scale + size / 2 - 0.5
          v[j + 2] = (top ? z : (x - y + z) / root3) * scale
        }
        const ux = v[3] - v[0],
          uy = v[4] - v[1],
          uz = v[5] - v[2]
        const vx = v[6] - v[0],
          vy = v[7] - v[1],
          vz = v[8] - v[2]
        const det = ux * vy - uy * vx
        if (Math.abs(det) < 1e-9) continue
        const left = Math.max(0, Math.ceil(Math.min(v[0], v[3], v[6])))
        const right = Math.min(size - 1, Math.floor(Math.max(v[0], v[3], v[6])))
        const start = Math.max(0, Math.ceil(Math.min(v[1], v[4], v[7])))
        const stop = Math.min(size - 1, Math.floor(Math.max(v[1], v[4], v[7])))
        if (right < left || stop < start) continue
        budget -= (right - left + 1) * (stop - start + 1)
        if (budget < 0)
          throw new Error('Geometry is too complex for a package preview. Download the G-code instead.')
        const nx = uy * vz - uz * vy,
          ny = uz * vx - ux * vz
        const light = ((0.18 * nx - 0.75 * ny + 0.6 * det) * Math.sign(det)) / Math.hypot(nx, ny, det)
        const shade = 0.52 + 0.48 * Math.max(0, light)
        for (let y = start; y <= stop; y++)
          for (let x = left; x <= right; x++) {
            const dx = x - v[0],
              dy = y - v[1]
            const a = (dx * vy - dy * vx) / det,
              b = (dy * ux - dx * uy) / det
            if (a < -1e-8 || b < -1e-8 || a + b > 1 + 1e-8) continue
            const d = v[2] + a * uz + b * vz,
              k = y * size + x
            if (d < depth[k]) continue
            depth[k] = d
            for (let c = 0; c < 3; c++) {
              lit[k * 4 + c] = rgb[c] * shade
              flat[k * 4 + c] = top ? (id >>> (8 * c)) & 255 : rgb[c]
            }
            lit[k * 4 + 3] = flat[k * 4 + 3] = 255
          }
      }
    }
  }
  render(false)
  const plate = png(lit),
    thumbnail = small(lit),
    plain = png(flat)
  render(true)
  return { plate, thumbnail, plain, top: png(lit), pick: png(flat) }
}
