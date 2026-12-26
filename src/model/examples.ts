import { BoxGeometry, ExtrudeGeometry, Path, Shape, Vector2 } from 'three'
import { partFrom, type XYZ } from './plate'

const tau = 2 * Math.PI
function vase() {
  // A closed, gently twisted fluted shell with a flat base and a real inner cavity.
  const positions: number[] = []
  const slices = 180
  const ring = (z: number, inside = false) =>
    Array.from({ length: slices }, (_, i): XYZ => {
      const t = z / 95,
        angle = (tau * i) / slices
      const flute = Math.sin(15 * angle - t * 14)
      const r = 28 + 11 * Math.sin(t * Math.PI) + 2.6 * flute - (inside ? 2.35 : 0)
      return [Math.cos(angle) * r, Math.sin(angle) * r, z]
    })
  const connect = (a: XYZ[], b: XYZ[]) => {
    for (let i = 0; i < slices; i++) {
      const next = (i + 1) % slices
      positions.push(...a[i], ...a[next], ...b[i], ...a[next], ...b[next], ...b[i])
    }
  }
  const bottom = ring(0),
    floor = ring(2, true)
  let prev = bottom
  for (let j = 1; j <= 48; j++) {
    const next = ring((j * 95) / 48)
    connect(prev, next)
    prev = next
  }
  for (let j = 48; j >= 0; j--) {
    const next = ring(2 + (j * 93) / 48, true)
    connect(prev, next)
    prev = next
  }
  for (let i = 0; i < slices; i++) {
    const next = (i + 1) % slices
    positions.push(0, 0, 0, ...bottom[next], ...bottom[i], 0, 0, 2, ...floor[i], ...floor[next])
  }
  return new Float32Array(positions)
}

function gear() {
  const profile = new Shape()
  for (let tooth = 0; tooth < 22; tooth++) {
    for (const [t, r] of [
      [0, 32],
      [0.18, 36],
      [0.52, 36],
      [0.7, 32],
    ]) {
      const a = ((tooth + t) * tau) / 22
      const x = Math.cos(a) * r,
        y = Math.sin(a) * r
      if (tooth === 0 && !t) profile.moveTo(x, y)
      else profile.lineTo(x, y)
    }
  }
  profile.closePath()
  for (let i = 0; i <= 6; i++) {
    const hole = new Path()
    const a = (i * tau) / 6
    hole.absarc(i ? 20 * Math.cos(a) : 0, i ? 20 * Math.sin(a) : 0, i ? 6.8 : 7, 0, tau, true)
    profile.holes.push(hole)
  }
  const geo = new ExtrudeGeometry(profile, {
    depth: 8,
    bevelThickness: 0.45,
    bevelSize: 0.45,
    bevelSegments: 2,
    curveSegments: 22,
  })
  return new Float32Array(geo.getAttribute('position').array)
}

function polygon(sides: number, radius: number, inner = radius) {
  return Array.from({ length: sides }, (_, i) => {
    const angle = (i * tau) / sides
    const r = i % 2 ? inner : radius
    return new Vector2(Math.cos(angle) * r, Math.sin(angle) * r)
  })
}

function extrude(shape: Shape, depth: number) {
  const mesh = new ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 32 })
  return new Float32Array(mesh.getAttribute('position').array)
}

function coaster() {
  const shape = new Shape()
  shape.absarc(0, 0, 45, 0, tau, false)
  for (let q = -3; q <= 3; q++) {
    for (let r = -3; r <= 3; r++) {
      if (Math.abs(q + r) > 3) continue
      const center = new Vector2(6 * Math.sqrt(3) * q, 12 * r + 6 * q)
      shape.holes.push(new Path(polygon(6, 5.7).map((p) => p.add(center))))
    }
  }
  return extrude(shape, 4)
}

export const examples = [
  { name: 'Spiral vase', detail: 'Fluted shell · 95 mm tall', generate: vase },
  { name: 'Spur gear', detail: '22 teeth · 73 mm wide', generate: gear },
  {
    name: 'Calibration cube',
    detail: '20 × 20 × 20 mm',
    generate: () =>
      new Float32Array(new BoxGeometry(20, 20, 20).toNonIndexed().getAttribute('position').array),
  },
  { name: 'Honeycomb coaster', detail: '37 cells · 90 mm wide', generate: coaster },
  {
    name: 'Star pendant',
    detail: '5 points · 4 mm hanging hole',
    generate: () => {
      const shape = new Shape(polygon(10, 30, 15))
      shape.holes.push(new Path().absarc(21, 0, 2, 0, tau, true))
      return extrude(shape, 3)
    },
  },
  {
    name: 'Hex spacer',
    detail: '8 mm bore · 12 mm tall',
    generate: () => {
      const shape = new Shape(polygon(6, 12))
      shape.holes.push(new Path().absarc(0, 0, 4, 0, tau, true))
      return extrude(shape, 12)
    },
  },
]
export function sample(index: number) {
  const example = examples[index]
  return partFrom(example.name + '.stl', example.generate())
}
