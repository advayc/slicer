import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  ExtrudeGeometry,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  Raycaster,
  Shape,
  Triangle,
  Vector3,
} from 'three'
import { describe, expect, it } from 'vitest'
import { sample } from '../../src/model/examples'
import { partFrom, place, type Placed, type XYZ } from '../../src/model/plate'
import { dragRotation, layFlatRotation } from '../../src/scene/viewport'
import { bedFromConfig } from '../../src/slicer/bed'

const bed = bedFromConfig({ printable_area: ['0x0', '250x0', '250x250', '0x250'], printable_height: '250' })
const offsetBed = bedFromConfig({
  printable_area: ['-200x5', '100x5', '100x265', '-200x265'],
  printable_height: '250',
})

function mesh(item: Placed) {
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(item.positions, 3))
  return new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }))
}

function wedge() {
  const shape = new Shape()
  shape.moveTo(0, 0)
  shape.lineTo(80, 0)
  shape.lineTo(0, 80)
  shape.closePath()
  const geometry = new ExtrudeGeometry(shape, { depth: 2, bevelEnabled: false })
  return partFrom('triangle.stl', new Float32Array(geometry.getAttribute('position').array))
}

describe('rotate on the build plate', () => {
  it.each([
    { name: 'right triangle', plate: bed, part: wedge() },
    {
      name: 'tilted and scaled triangle on an offset plate',
      plate: offsetBed,
      part: { ...wedge(), x: 13, y: -9, rotation: [17, -16, 29] as XYZ, scale: [123, 67, 83] as XYZ },
    },
    ...[45.13, 45.15, 45.17].map((y) => ({
      name: 'triangle passing through a 90° tilt (initial Y = ' + y + '°)',
      plate: offsetBed,
      part: { ...wedge(), rotation: [90, y, 90] as XYZ },
    })),
  ])('keeps every vertex where the drag ended for a $name', ({ plate, part }) => {
    const item = place(part, plate)
    const target = mesh(item)
    const pivot = new Vector3(plate.cx + part.x, plate.cy + part.y, 0)
    const turn = MathUtils.degToRad(69 * 0.65)
    target.rotation.z = turn
    target.position.copy(pivot).sub(pivot.clone().applyEuler(target.rotation))
    const next = place({ ...part, ...dragRotation(part, target, plate) }, plate)
    if (plate === bed) expect(next.part.y).toBeCloseTo(-28.2101, 3)
    const z = new Vector3(0, 0, 1)
    for (let i = 0; i < item.positions.length; i += 3) {
      const expected = new Vector3()
        .fromArray(item.positions, i)
        .sub(pivot)
        .applyAxisAngle(z, turn)
        .add(pivot)
      const actual = new Vector3().fromArray(next.positions, i)
      expect(actual.distanceTo(expected)).toBeLessThan(0.0001)
    }
  })
})

describe('lay flat', () => {
  it('rejects the inside floor of the spiral vase viewed from above', () => {
    const item = place(sample(0), bed)
    const ray = new Raycaster(new Vector3(bed.cx + 4, bed.cy + 1, 150), new Vector3(0, 0, -1))
    const hit = ray.intersectObject(mesh(item))[0]
    expect(hit.point.z).toBeCloseTo(2)
    expect(layFlatRotation(item, hit.point, hit.face!.normal)).toBeNull()
  })

  it('seats a supporting face after scaling and tilting, even with reversed winding', () => {
    const item = place({ ...sample(2), rotation: [12, -37, 14], scale: [65, 102, 187] }, offsetBed)
    const face = new Triangle(...[0, 3, 6].map((i) => new Vector3().fromArray(item.positions, i)))
    const point = face.getMidpoint(new Vector3())
    const normal = face.getNormal(new Vector3())
    for (const direction of [normal, normal.clone().negate()]) {
      const rotation = layFlatRotation(item, point, direction)
      expect(rotation).not.toBeNull()
      const next = place({ ...item.part, rotation: rotation! }, offsetBed)
      expect(next.bounds.min.z).toBe(0)
      for (const i of [2, 5, 8]) expect(next.positions[i]).toBeLessThan(0.0001)
    }
  })
})
