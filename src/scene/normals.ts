import { BufferAttribute, type BufferGeometry } from 'three'

// Smooth visual tessellation on curves without welding or otherwise changing
// a single printable vertex. Keep sharp creases and cap work at high-valence
// corners (a common case at the center of a triangulated circular face).
export function shadeSurface(geometry: BufferGeometry) {
  geometry.computeVertexNormals()
  const positions = geometry.getAttribute('position').array as Float32Array
  if (positions.length > 9 * 180_000) return
  const faces = geometry.getAttribute('normal').array as Float32Array
  const normals = new Float32Array(positions.length)
  const size = 2 ** Math.ceil(Math.log2(positions.length))
  const heads = new Int32Array(size).fill(-1)
  const links = new Int32Array(positions.length / 3)
  const crease = Math.cos((44 * Math.PI) / 180)
  // Closing a circle with sin(2π) can leave tiny round-off at the seam.
  const quantize = (v: number) => Math.round(100_000 * v)
  for (let i = 0; i < positions.length; i += 3) {
    const h =
      Math.imul(quantize(positions[i]), 73856093) ^
      Math.imul(quantize(positions[i + 1]), 19349663) ^
      Math.imul(quantize(positions[i + 2]), 83492791)
    const bucket = (h ^ (h >>> 16)) & (size - 1)
    links[i / 3] = heads[bucket]
    heads[bucket] = i
  }
  for (let i = 0; i < positions.length; i += 3) {
    const a = faces[i],
      b = faces[i + 1],
      c = faces[i + 2]
    let x = a,
      y = b,
      z = c
    // Link only the preceding vertices, accumulating both ways in one pass.
    let count = 0
    for (let j = links[i / 3]; j >= 0 && count < 48; j = links[j / 3], count++) {
      if (
        Math.abs(positions[i] - positions[j]) > 1e-5 ||
        Math.abs(positions[i + 1] - positions[j + 1]) > 1e-5 ||
        Math.abs(positions[i + 2] - positions[j + 2]) > 1e-5
      )
        continue
      if (a * faces[j] + b * faces[j + 1] + c * faces[j + 2] < crease) continue
      x += faces[j]
      y += faces[j + 1]
      z += faces[j + 2]
      normals[j] += a
      normals[j + 1] += b
      normals[j + 2] += c
    }
    normals[i] = x
    normals[i + 1] = y
    normals[i + 2] = z
  }
  geometry.setAttribute('normal', new BufferAttribute(normals, 3))
  geometry.normalizeNormals()
}
