import { Box3, Euler, Matrix4, Vector3 } from 'three'
import { onBed, pathOnBed, type Bed } from '../slicer/bed'

export type XYZ = [number, number, number]
export type Transform = {
  // XY offsets relative to the printable bed center. Z is seated automatically.
  x: number
  y: number
  rotation: XYZ
  scale: XYZ
}
export interface Part extends Transform {
  id: number
  name: string
  source: Float32Array
  warnings: string[]
  color?: string
}
export interface Placed {
  part: Part
  positions: Float32Array
  size: XYZ
  bounds: Box3
  outside: boolean
}
let sequence = 0
export const maxParts = 32
export const maxTriangles = 2_000_000

export function identity(): Transform {
  return { x: 0, y: 0, rotation: [0, 0, 0], scale: [100, 100, 100] }
}
export function partFrom(
  name: string,
  positions: Float32Array,
  warnings: string[] = [],
  color?: string,
): Part {
  if (!positions.length || positions.length % 9 || positions.length > maxTriangles * 9)
    throw new Error('Invalid mesh size.')
  return { id: ++sequence, name, source: positions, warnings, color, ...identity() }
}
export function copyPart(part: Part) {
  return { ...part, id: ++sequence }
}

export function checkCapacity(parts: Part[]) {
  if (parts.length > maxParts) throw new Error('A plate can hold up to 32 objects.')
  if (parts.reduce((total, p) => total + p.source.length, 0) > maxTriangles * 9) {
    throw new Error('This plate would exceed two million triangles. Simplify a model or split the job.')
  }
}

const rad = Math.PI / 180
const cached = new WeakMap<Part, { bed: Bed; placed: Placed }>()

// Most meshes are safely inside the plate. Only inspect individual triangles
// when the XY bounding rectangle may cross an outline or a reserved area.
function checkFootprint(bed: Bed, { min, max }: Box3, p: Float32Array) {
  if (bed.shape === 'rect' && !bed.excluded.length) return true
  if (
    onBed(bed, min.x, min.y) &&
    onBed(bed, min.x, max.y) &&
    onBed(bed, max.x, max.y) &&
    onBed(bed, max.x, min.y) &&
    pathOnBed(bed, min.x, min.y, min.x, max.y) &&
    pathOnBed(bed, min.x, max.y, max.x, max.y) &&
    pathOnBed(bed, max.x, max.y, max.x, min.y) &&
    pathOnBed(bed, max.x, min.y, min.x, min.y) &&
    !bed.excluded.some(([[x, y]]) => x >= min.x && x <= max.x && y >= min.y && y <= max.y)
  )
    return true

  for (let i = 0; i < p.length; i += 9) {
    const ax = p[i],
      ay = p[i + 1],
      bx = p[i + 3],
      by = p[i + 4],
      cx = p[i + 6],
      cy = p[i + 7]
    if (!onBed(bed, ax, ay) || !onBed(bed, bx, by) || !onBed(bed, cx, cy)) return false
    if (bed.shape === 'round' && !bed.excluded.length) continue
    if (!pathOnBed(bed, ax, ay, bx, by) || !pathOnBed(bed, bx, by, cx, cy) || !pathOnBed(bed, cx, cy, ax, ay))
      return false
    // A whole exclusion can lie inside a projected face without crossing
    // any edge. In that case testing one corner of the exclusion suffices.
    for (const [[x, y]] of bed.excluded) {
      const a = (bx - ax) * (y - ay) - (by - ay) * (x - ax)
      const b = (cx - bx) * (y - by) - (cy - by) * (x - bx)
      const c = (ax - cx) * (y - cy) - (ay - cy) * (x - cx)
      if ((a > 0 && b > 0 && c > 0) || (a < 0 && b < 0 && c < 0)) return false
    }
  }
  return true
}

export function place(part: Part, bed: Bed): Placed {
  const known = cached.get(part)
  if (known && known.bed === bed) return known.placed
  const positions = part.source.slice()
  const [rx, ry, rz] = part.rotation
  const transform = new Matrix4()
    .makeRotationFromEuler(new Euler(rx * rad, ry * rad, rz * rad, 'XYZ'))
    .scale(new Vector3(...part.scale).multiplyScalar(0.01))
  const v = new Vector3()
  const raw = new Box3().setFromArray(positions)
  const center = raw.getCenter(new Vector3())
  const bounds = new Box3()
  for (let i = 0; i < positions.length; i += 3) {
    v.fromArray(positions, i).sub(center).applyMatrix4(transform)
    v.toArray(positions, i)
    // Use the stored Float32 extrema so the lowest vertex seats at exactly Z=0.
    bounds.expandByPoint(v.fromArray(positions, i))
  }
  const size = bounds.getSize(v).toArray() as XYZ
  if (size.some((x) => !Number.isFinite(x) || x <= 0)) throw new Error('The model has no printable volume.')
  const dx = part.x + bed.cx - (bounds.min.x + bounds.max.x) / 2
  const dy = part.y + bed.cy - (bounds.min.y + bounds.max.y) / 2
  const dz = -bounds.min.z
  bounds.translate(v.set(dx, dy, dz))
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] += dx
    positions[i + 1] += dy
    positions[i + 2] += dz
  }
  const outside =
    size[2] > bed.maxZ + 0.001 ||
    bounds.min.x < bed.minX - 0.001 ||
    bounds.min.y < bed.minY - 0.001 ||
    bounds.max.x > bed.maxX + 0.001 ||
    bounds.max.y > bed.maxY + 0.001 ||
    !checkFootprint(bed, bounds, positions)
  const placed = { part, positions, size, bounds, outside }
  cached.set(part, { bed, placed })
  return placed
}

export function overlap(a: Placed, b: Placed, gap = 0) {
  return (
    a.bounds.min.x < b.bounds.max.x + gap &&
    b.bounds.min.x < a.bounds.max.x + gap &&
    a.bounds.min.y < b.bounds.max.y + gap &&
    b.bounds.min.y < a.bounds.max.y + gap
  )
}

export function plateIssue(items: Placed[]) {
  const outside = items.find((p) => p.outside)
  if (outside) return outside.part.name + ' is outside the printable area. Move, rotate or scale the object.'
  const tiny = items.find(
    ({ size, bounds: { min, max } }) =>
      size.some((x) => x < 1e-6) ||
      Math.fround(min.x) === Math.fround(max.x) ||
      Math.fround(min.y) === Math.fround(max.y),
  )
  if (tiny) return tiny.part.name + ' is too small to print. Increase its scale.'
  return null
}

// First keep a margin. If that fails, try the full rectangle and validate
// the group after centering, so parts can fit together on a round bed.
export function arrange(parts: Part[], bed: Bed): Part[] | null {
  return pack(parts, bed, 4) ?? (parts.length > 1 ? pack(parts, bed, 0) : null)
}

function pack(parts: Part[], bed: Bed, inset: number): Part[] | null {
  const order = parts.map((p) => place(p, bed)).sort((a, b) => b.size[0] * b.size[1] - a.size[0] * a.size[1])
  const placed: Placed[] = []
  const gap = 6
  for (const {
    part,
    size: [w, d, h],
  } of order) {
    if (w > bed.width || d > bed.depth || h > bed.maxZ) return null
    const margin = Math.min(inset, Math.max(0, (bed.width - w) / 2), Math.max(0, (bed.depth - d) / 2))
    const left = bed.minX + w / 2 + margin,
      right = bed.maxX - w / 2 - margin
    const front = bed.minY + d / 2 + margin,
      back = bed.maxY - d / 2 - margin
    const xs = new Set([left, right, bed.cx]),
      ys = new Set([front, back, bed.cy])
    for (const { bounds: b } of placed) {
      xs.add(b.min.x - w / 2 - gap).add(b.max.x + w / 2 + gap)
      ys.add(b.min.y - d / 2 - gap).add(b.max.y + d / 2 + gap)
    }
    const candidates = [...xs].flatMap((x) => [...ys].map((y) => ({ x, y })))
    candidates.sort((a, b) =>
      parts.length === 1
        ? Math.hypot(a.x - bed.cx, a.y - bed.cy) - Math.hypot(b.x - bed.cx, b.y - bed.cy)
        : a.y - b.y || a.x - b.x,
    )
    let done = false
    for (const { x, y } of candidates) {
      if (x < left - 0.001 || x > right + 0.001 || y < front - 0.001 || y > back + 0.001) continue
      if (
        placed.some(
          ({ bounds: b }) =>
            x + w / 2 + gap > b.min.x + 0.001 &&
            x - w / 2 - gap < b.max.x - 0.001 &&
            y + d / 2 + gap > b.min.y + 0.001 &&
            y - d / 2 - gap < b.max.y - 0.001,
        )
      )
        continue
      const trial = place({ ...part, x: x - bed.cx, y: y - bed.cy }, bed)
      if (inset && trial.outside) continue
      placed.push(trial)
      done = true
      break
    }
    if (!done) return null
  }
  if (!parts.length) return []
  const union = placed.reduce((bounds, t) => bounds.union(t.bounds), new Box3()).getCenter(new Vector3())
  const centered = placed.map((p) =>
    place({ ...p.part, x: p.part.x + bed.cx - union.x, y: p.part.y + bed.cy - union.y }, bed),
  )
  const final = centered.some((p) => p.outside) ? placed : centered
  if (final.some((p) => p.outside)) return null
  return parts.map((part) => final.find((p) => p.part.id === part.id)!.part)
}

export function fitPart(placed: Placed, bed: Bed): Part {
  const {
    size: [w, d, h],
    part,
  } = placed
  const r = bed.shape === 'round' ? bed.width / Math.hypot(w, d) : Math.min(bed.width / w, bed.depth / d)
  let ratio = Math.min(r, bed.maxZ / h) * 0.94
  for (let i = 0; i < 30; i++) {
    const scale = part.scale.map((x) =>
      Math.max(0.001, Math.min(100000, Math.floor(x * ratio * 1000) / 1000)),
    ) as XYZ
    const candidate = { ...part, x: 0, y: 0, scale }
    if (!place(candidate, bed).outside) return candidate
    ratio *= 0.9
  }
  throw new Error('Cannot fit this object on this plate. Change its orientation or choose another printer.')
}

export function safeName(input: string) {
  // G-code object names can be interpolated into printer macros. Never pass
  // arbitrary file names, control characters or template delimiters to the engine.
  return (
    input
      .normalize('NFKD')
      .replace(/[^a-z0-9_.-]+/gi, '_')
      .replace(/^\.+/, '')
      .slice(0, 70) || 'part'
  )
}
export function printObjects(placed: Placed[]) {
  return placed.map(({ part, positions }, i) => ({
    name: String(i + 1) + '_' + safeName(part.name),
    mesh: { positions },
  }))
}

export function formatSize(size: XYZ) {
  return size.map((n) => Number(n.toFixed(2))).join(' × ') + ' mm'
}
