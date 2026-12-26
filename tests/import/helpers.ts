import { expect } from 'vitest'
import { Box3, Vector3 } from 'three'

export const points = [
  [0, 0, 0],
  [2, 0, 0],
  [0, 3, 0],
  [0, 0, 4],
]
export const faces = [
  [0, 2, 1],
  [0, 1, 3],
  [0, 3, 2],
  [1, 2, 3],
]
export const tetrahedron = faces.flatMap((face) => face.flatMap((i) => points[i]))

export function encode(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer
}

export function verify(positions: Float32Array, from: number[], to: number[], volume: number) {
  const box = new Box3().setFromArray(positions)
  for (let i = 0; i < 3; i++) {
    expect(box.min.getComponent(i)).toBeCloseTo(from[i], 4)
    expect(box.max.getComponent(i)).toBeCloseTo(to[i], 4)
  }
  // The signed volume catches flipped faces even if all the bounds still match.
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3()
  let v = 0
  for (let i = 0; i < positions.length; i += 9) {
    a.fromArray(positions, i)
    b.fromArray(positions, i + 3)
    c.fromArray(positions, i + 6)
    v += a.dot(b.cross(c)) / 6
  }
  expect(v / volume).toBeCloseTo(1, 5)
}
