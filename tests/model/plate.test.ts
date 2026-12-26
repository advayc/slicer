import { Box3, BoxGeometry, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { bedFromConfig, initialBed } from '../../src/slicer/bed'
import {
  arrange,
  checkCapacity,
  copyPart,
  fitPart,
  maxParts,
  maxTriangles,
  overlap,
  partFrom,
  place,
  plateIssue,
  printObjects,
  safeName,
  type Part,
} from '../../src/model/plate'
import { sample } from '../../src/model/examples'
import { tetrahedron, verify } from '../import/helpers'

function box(w: number, d: number, h: number) {
  const mesh = new BoxGeometry(w, d, h).toNonIndexed().getAttribute('position')
  return partFrom('box.stl', new Float32Array(mesh.array))
}

const round = bedFromConfig({
  printable_height: '100',
  printable_area: Array.from({ length: 60 }, (_, i) =>
    [26 * Math.cos((i * Math.PI) / 30), 26 * Math.sin((i * Math.PI) / 30)].join('x'),
  ),
})

const shifted = bedFromConfig({
  printable_area: ['-80x5', '20x5', '20x85', '-80x85'],
  printable_height: '40',
})

describe('model placement', () => {
  it('scales local axes before rotation, applies bed-relative XY and seats the lowest point at zero', () => {
    const source = new Float32Array(tetrahedron.map((v, i) => v + [1000, -900, 60][i % 3]))
    const before = source.slice()
    const part: Part = { ...partFrom('a', source), x: 8, y: -4, rotation: [0, 0, 90], scale: [200, 50, 150] }
    const p = place(part, shifted)
    expect(p.outside).toBe(false)
    verify(p.positions, [-22.75, 39, 0], [-21.25, 43, 6], 6)
    expect([...p.positions.slice(0, 9)]).toEqual([-21.25, 39, 0, -22.75, 39, 0, -21.25, 43, 0])
    expect(source).toEqual(before)
    expect(place(part, shifted)).toBe(p)
    expect(place(part, initialBed).bounds.getCenter(new Vector3()).toArray()).toEqual([136, 124, 3])
  })

  it('seats rotated Float32 vertices exactly on the bed', () => {
    const p = place({ ...sample(2), rotation: [5, 13, 9] }, initialBed)
    expect(new Box3().setFromArray(p.positions).min.z).toBe(0)
    expect(p.bounds.min.z).toBe(0)
  })

  it('keeps a tiny but valid mesh editable so its scale can be restored', () => {
    const part = box(0.02, 0.02, 0.02)
    const tiny = place({ ...part, scale: [0.001, 0.001, 0.001] }, initialBed)
    expect(plateIssue([tiny])).toMatch(/small|volume/i)
    expect(plateIssue([place({ ...tiny.part, scale: part.scale }, initialBed)])).toBeNull()
  })

  it('allows touching the edges and rejects excess height, offsets and curved corners', () => {
    expect(place(box(100, 80, 40), shifted).outside).toBe(false)
    expect(place(box(10, 10, 40.01), shifted).outside).toBe(true)
    expect(place({ ...box(20, 20, 20), x: 40.1 }, shifted).outside).toBe(true)
    const corner = place({ ...sample(2), x: 10, y: 10 }, round)
    expect(plateIssue([corner])).toContain(corner.part.name)
    expect(place(fitPart(corner, round), round).outside).toBe(false)
    const tall = place(box(20, 10, 500), shifted)
    const reduced = place(fitPart(tall, shifted), shifted)
    expect(reduced.size[2]).toBeCloseTo(37.6, 2)
    expect(reduced.size[0] / reduced.size[1]).toBeCloseTo(2)
  })

  it('detects edge crossings and whole excluded islands inside a triangle, while allowing holes', () => {
    const withZone = (zone: string[]) =>
      bedFromConfig({
        printable_area: ['0x0', '100x0', '100x100', '0x100'],
        printable_height: '100',
        bed_exclude_area: zone,
      })
    const cut = withZone(['44x49', '56x49', '56x51', '44x51'])
    const island = withZone(['45x52', '46x52', '46x53', '45x53'])
    expect(place(box(8, 8, 1), cut).outside).toBe(true)
    expect(place(sample(2), island).outside).toBe(true)
    expect(place(sample(1), withZone(['49x49', '51x49', '51x51', '49x51'])).outside).toBe(false)
  })

  it('detects faces spanning a notch in a nonconvex plate', () => {
    const notched = bedFromConfig({
      printable_area: ['0x0', '100x0', '100x100', '52x100', '52x50', '48x50', '48x100', '0x100'],
      printable_height: '100',
    })
    expect(place(sample(2), notched).outside).toBe(true)
    expect(place({ ...sample(2), x: -20 }, notched).outside).toBe(false)
  })
})

describe('multi-object plates', () => {
  it('packs a mixed plate without mutating inputs or losing identity, source or rotation', () => {
    const first = sample(2)
    const parts: Part[] = [first, { ...box(13, 30, 15), rotation: [0, 0, 90] }, copyPart(first)]
    const before = structuredClone(parts)
    const packed = arrange(parts, shifted)!
    expect(packed.map((p) => p.id)).toEqual(parts.map((p) => p.id))
    expect(new Set(packed.map((p) => p.id)).size).toBe(3)
    expect(packed[1].rotation).toEqual([0, 0, 90])
    expect(packed[2].source).toBe(first.source)
    const items = packed.map((part) => place(part, shifted))
    expect(plateIssue(items)).toBeNull()
    expect(items.some((item, i) => items.slice(i + 1).some((other) => overlap(item, other, 5.999)))).toBe(
      false,
    )
    expect(parts).toEqual(before)
    expect(arrange([...parts, box(200, 100, 50)], shifted)).toBeNull()
    expect(parts).toEqual(before)
  })

  it('uses available edge clearance when two objects fit with exactly the requested gap', () => {
    const tight = bedFromConfig({ printable_area: ['0x0', '46x0', '46x30', '0x30'], printable_height: '100' })
    const packed = arrange([sample(2), sample(2)], tight)
    expect(packed?.map((p) => p.x)).toEqual([-13, 13])
  })

  it('centers a pair together on a round plate when centering the first alone blocks the second', () => {
    const packed = arrange([sample(2), sample(2)], round)
    expect(packed).toHaveLength(2)
    const [a, b] = packed!.map((p) => place(p, round))
    expect(a.outside || b.outside || overlap(a, b, 5.999)).toBe(false)
  })

  it('caps plate capacity and rejects partial triangles', () => {
    const p = sample(2)
    expect(() => partFrom('bad', new Float32Array(8))).toThrow(/size/)
    expect(() => checkCapacity(Array(maxParts + 1).fill(p))).toThrow(/32/)
    const heavy = partFrom('large', new Float32Array(Math.ceil(maxTriangles / maxParts + 1) * 9))
    expect(() => checkCapacity(Array(maxParts).fill(heavy))).toThrow(/million/)
  })

  it('uses unique printer-safe names for repeated untrusted file names', () => {
    const p = place({ ...sample(2), name: '../a\n;M104 S99 [x]{y}.stl' }, initialBed)
    const objects = printObjects([p, p])
    expect(objects.map((o) => o.name)).toEqual(['1__a_M104_S99_x_y_.stl', '2__a_M104_S99_x_y_.stl'])
    expect(objects[0].mesh.positions).toBe(p.positions)
    expect(safeName('...')).toBe('part')
    expect(safeName('x'.repeat(300))).toHaveLength(70)
  })
})
