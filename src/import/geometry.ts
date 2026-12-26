import { type Matrix4 } from 'three/src/math/Matrix4.js'
import { ShapeUtils } from 'three/src/extras/ShapeUtils.js'
import { Vector2 } from 'three/src/math/Vector2.js'
import { Vector3 } from 'three/src/math/Vector3.js'
import { ImportError, maxTriangles } from './formats'

export function checkCount(count: number, limit = maxTriangles) {
  if (!Number.isSafeInteger(count) || count < 0) throw new ImportError('Invalid geometry count in model.')
  if (count > limit)
    throw new ImportError('This model is too complex. Simplify it to under two million triangles.')
}

export function parseNumber(value: string) {
  const result = Number(value)
  if (!Number.isFinite(result) || !value.trim())
    throw new ImportError('The model contains a missing or invalid coordinate.')
  return result
}

function checkIndex(i: number, points: ArrayLike<number>) {
  if (!Number.isSafeInteger(i) || i < 0 || i * 3 >= points.length)
    throw new ImportError('A face refers to a missing vertex. Re-export the mesh and try again.')
}

/** Expand only placed triangles, checking instance expansion before allocating. */
export class Triangles {
  private data = new Float32Array(0)
  private size = 0

  add(points: ArrayLike<number>, indices?: ArrayLike<number>, matrix?: Matrix4) {
    const length = indices ? indices.length : points.length / 3
    checkCount(this.size / 9 + length / 3)
    if (points.length % 3) throw new ImportError('Incomplete vertex data.')
    const required = this.size + length * 3
    if (required > this.data.length) {
      const grown = new Float32Array(Math.min(maxTriangles * 9, Math.max(required, this.size * 2, 1024)))
      grown.set(this.data)
      this.data = grown
    }

    const flip = matrix && matrix.determinant() < 0
    const point = new Vector3()
    for (let i = 0; i < length; i++) {
      // A reflection reverses winding. Swap the second and third vertices to keep solids outward.
      const j = flip && i % 3 ? i + (i % 3 === 1 ? 1 : -1) : i
      const index = indices ? indices[j] : j
      checkIndex(index, points)
      point.fromArray(points, 3 * index)
      if (matrix) point.applyMatrix4(matrix)
      point.toArray(this.data, this.size)
      this.size += 3
    }
  }

  finish(): Float32Array {
    return this.data.subarray(0, this.size)
  }
}

/** Project onto the dominant plane so concave polygon faces and their winding survive triangulation. */
export function addFace(points: number[], face: number[], indices: number[]) {
  if (face.length > 3 && face[0] === face.at(-1)) face.pop()
  if (face.length < 3 || face.length > 65_536)
    throw new ImportError('Invalid polygon. Try exporting a triangulated mesh.')
  checkCount(indices.length / 3 + face.length - 2)
  for (const i of face) checkIndex(i, points)
  if (face.length === 3) {
    indices.push(face[0], face[1], face[2])
    return
  }
  const normal = new Vector3()
  const a = new Vector3()
  const b = new Vector3().fromArray(points, 3 * face[face.length - 1])
  for (const i of face) {
    a.copy(b)
    b.fromArray(points, 3 * i)
    normal.add(a.cross(b))
  }
  const { x, y, z } = normal
  const max = Math.max(Math.abs(x), Math.abs(y), Math.abs(z))
  const plane = face.map((i) => {
    const [px, py, pz] = a.fromArray(points, i * 3)
    return max === Math.abs(x)
      ? new Vector2(py, pz)
      : max === Math.abs(y)
        ? new Vector2(pz, px)
        : new Vector2(px, py)
  })
  const reverse = ShapeUtils.isClockWise(plane)
  const triangles = ShapeUtils.triangulateShape(plane, [])
  if (!triangles.length) throw new ImportError('A polygon has no area. Repair the mesh and re-export it.')
  for (const [i, j, k] of triangles) indices.push(face[i], face[reverse ? k : j], face[reverse ? j : k])
}

export function validate(points: Float32Array, warnings: string[]) {
  checkCount(points.length / 9)
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3()
  const plane = new Vector3(),
    origin = new Vector3()
  const areaVector = new Vector3()
  let count = 0,
    nonplanar = false,
    area = 0
  for (let i = 0; i < points.length; i += 9) {
    for (let j = i; j < i + 9; j++) {
      if (!Number.isFinite(points[j]) || Math.abs(points[j]) > 1e8)
        throw new ImportError('The model has invalid or extreme coordinates. Export it close to the origin.')
    }
    a.fromArray(points, i)
    b.fromArray(points, i + 3)
    c.fromArray(points, i + 6)
    const normal = b.sub(a).cross(c.sub(a))
    if (normal.lengthSq() === 0) continue
    areaVector.add(normal)
    area += normal.length()
    if (count === 0) {
      plane.copy(normal).normalize()
      origin.copy(a)
    } else if (!nonplanar) {
      for (let j = i; j < i + 9; j += 3)
        if (Math.abs(plane.dot(a.fromArray(points, j).sub(origin))) > 1e-6) nonplanar = true
    }
    if (count !== i) points.copyWithin(count, i, i + 9)
    count += 9
  }
  if (count < 36 || !nonplanar)
    throw new ImportError('This file has no printable solid. Export a closed 3D mesh with thickness.')
  if (count < points.length) warnings.push('Removed zero-area triangles. Check the sliced layers for gaps.')
  // A closed, consistently wound boundary has zero net oriented area. A zero
  // result alone cannot prove watertightness, so this is only a warning.
  if (areaVector.length() > area * 1e-5)
    warnings.push('This mesh may have openings or reversed faces. Check the preview for missing material.')
  return count === points.length && points.byteLength === points.buffer.byteLength
    ? points
    : points.slice(0, count)
}
