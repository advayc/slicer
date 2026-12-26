import { it, expect } from 'vitest'
import { BoxGeometry, CylinderGeometry, Vector3 } from 'three'
import { shadeSurface } from '../../src/scene/normals'

it('smooths a curved side and preserves a sharp cube without changing printable positions', () => {
  const cube = new BoxGeometry().toNonIndexed()
  const original = Array.from(cube.getAttribute('normal').array)
  shadeSurface(cube)
  expect(Array.from(cube.getAttribute('normal').array).map((n) => n || 0)).toEqual(
    original.map((n) => n || 0),
  )
  const drum = new CylinderGeometry(10, 10, 5, 48, 1, true).toNonIndexed()
  const positions = drum.getAttribute('position')
  const before = positions.array.slice()
  shadeSurface(drum)
  const normals = drum.getAttribute('normal')
  const actual = new Vector3(),
    expected = new Vector3()
  for (let i = 0; i < positions.count; i++) {
    actual.fromBufferAttribute(normals, i)
    expected.fromBufferAttribute(positions, i).setY(0).normalize()
    expect(actual.angleTo(expected)).toBeLessThan(0.035)
  }
  expect(positions.array).toEqual(before)
})
