import type { Config } from '@muon3d/slicer-engine-protocol'

export type Point = [number, number]
export interface Bed {
  minX: number
  minY: number
  maxX: number
  maxY: number
  maxZ: number
  width: number
  depth: number
  cx: number
  cy: number
  shape: 'rect' | 'round' | 'polygon'
  outline: Point[]
  excluded: Point[][]
}

function points(raw: string | string[] = []): Point[] {
  return [raw]
    .flat()
    .join(',')
    .split(',')
    .filter(Boolean)
    .map((pair) => {
      const [x, y] = pair.split('x').map(Number)
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Invalid build plate coordinates.')
      return [x, y]
    })
}

export function bedFromConfig(machine: Config): Bed {
  const outline = points(machine.printable_area)
  const xs = outline.map((p) => p[0]),
    ys = outline.map((p) => p[1])
  const minX = Math.min(...xs),
    minY = Math.min(...ys)
  const maxX = Math.max(...xs),
    maxY = Math.max(...ys),
    maxZ = Number(machine.printable_height)
  const width = maxX - minX,
    depth = maxY - minY
  if (!(width > 0 && depth > 0 && maxZ > 0 && Number.isFinite(maxZ))) throw new Error('Invalid build volume.')
  const cx = (maxX + minX) / 2,
    cy = (maxY + minY) / 2
  const rect = outline.length === 4 && new Set(xs).size === 2 && new Set(ys).size === 2
  const round =
    outline.length > 12 && outline.every(([x, y]) => Math.abs(Math.hypot(x - cx, y - cy) - width / 2) < 0.1)
  let zoneData = machine.bed_exclude_area
  // This preset describes the reserved rim as a counter-clockwise rectangle
  // and a clockwise hole. Convert to the engine's four-corner exclusion zones.
  if (String(machine.bed_exclude_area) === '0x0,255x0,255x255,0x255,0x0,2x2,2x253,253x253,253x2,2x2') {
    zoneData = [
      '0x0',
      '255x0',
      '255x2',
      '0x2',
      '0x253',
      '255x253',
      '255x255',
      '0x255',
      '0x2',
      '2x2',
      '2x253',
      '0x253',
      '253x2',
      '255x2',
      '255x253',
      '253x253',
    ]
  }
  const zones = points(zoneData)
  const excluded: Point[][] = []
  // Orca stores excluded regions as consecutive quads. A lone 0x0 is an empty preset.
  for (let i = 0; i + 3 < zones.length; i += 4) {
    const quad = zones.slice(i, i + 4)
    if (quad.some(([x, y]) => x !== quad[0][0] || y !== quad[0][1])) excluded.push(quad)
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    maxZ,
    width,
    depth,
    cx,
    cy,
    outline,
    excluded,
    shape: rect ? 'rect' : round ? 'round' : 'polygon',
  }
}

const epsilon = 0.002

function inPolygon(points: Point[], x: number, y: number) {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i],
      [bx, by] = points[j]
    const dx = bx - ax,
      dy = by - ay
    if (
      Math.abs((x - ax) * dy - (y - ay) * dx) <= epsilon * (Math.abs(dx) + Math.abs(dy)) &&
      x >= Math.min(ax, bx) - epsilon &&
      x <= Math.max(ax, bx) + epsilon &&
      y >= Math.min(ay, by) - epsilon &&
      y <= Math.max(ay, by) + epsilon
    )
      return true
    if (ay > y !== by > y && x < (dx * (y - ay)) / dy + ax) inside = !inside
  }
  return inside
}

export function onBed(bed: Bed, x: number, y: number) {
  if (x < bed.minX - epsilon || x > bed.maxX + epsilon || y < bed.minY - epsilon || y > bed.maxY + epsilon)
    return false
  if (bed.shape === 'round' && Math.hypot(x - bed.cx, y - bed.cy) > bed.width / 2 + epsilon) return false
  if (bed.shape === 'polygon' && !inPolygon(bed.outline, x, y)) return false
  return !bed.excluded.some((zone) => inPolygon(zone, x, y))
}

function intersects(poly: Point[], x: number, y: number, xx: number, yy: number) {
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i],
      [bx, by] = poly[j]
    const d = (xx - x) * (by - ay) - (yy - y) * (bx - ax)
    if (Math.abs(d) < 1e-10) continue
    const t = ((ax - x) * (by - ay) - (ay - y) * (bx - ax)) / d
    const u = ((ax - x) * (yy - y) - (ay - y) * (xx - x)) / d
    if (t > 0 && t < 1 && u >= 0 && u <= 1) return true
  }
  return false
}

// Endpoint containment suffices for convex plates except for internal cutouts.
export function pathOnBed(bed: Bed, x: number, y: number, xx: number, yy: number) {
  if (bed.excluded.some((poly) => intersects(poly, x, y, xx, yy))) return false
  if (bed.shape === 'polygon' && intersects(bed.outline, x, y, xx, yy)) return false
  return true
}

export const initialBed = bedFromConfig({
  printable_area: ['0x0', '256x0', '256x256', '0x256'],
  printable_height: '256',
})
