import { Matrix4 } from 'three/src/math/Matrix4.js'
import { Quaternion } from 'three/src/math/Quaternion.js'
import { Vector3 } from 'three/src/math/Vector3.js'
import { ImportError, maxTriangles } from './formats'
import { checkCount, Triangles } from './geometry'

interface GLTF {
  asset: { version: string }
  scene?: number
  scenes: { nodes: number[] }[]
  nodes: {
    mesh?: number
    children?: number[]
    matrix?: number[]
    scale?: number[]
    translation?: number[]
    rotation?: number[]
    skin?: number
  }[]
  meshes: {
    primitives: {
      mode?: number
      indices?: number
      attributes: { POSITION: number }
      targets?: unknown
    }[]
  }[]
  buffers: { uri?: string; byteLength: number }[]
  bufferViews: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[]
  accessors: {
    type: string
    bufferView: number
    byteOffset?: number
    count: number
    componentType: number
    normalized?: boolean
    sparse?: unknown
  }[]
  extensionsUsed?: string[]
  animations?: unknown[]
}

function unpack(data: ArrayBuffer) {
  const header = new DataView(data)
  let json = new Uint8Array(data)
  let binary: Uint8Array | undefined
  if (header.getUint32(0, true) === 0x46546c67) {
    if (
      header.getUint32(4, true) !== 2 ||
      header.getUint32(8, true) !== data.byteLength ||
      header.getUint32(16, true) !== 0x4e4f534a
    )
      throw new ImportError('Expected a complete GLB 2.0 file.')
    const length = header.getUint32(12, true)
    json = new Uint8Array(data, 20, length)
    const offset = 20 + length
    if (offset < data.byteLength && header.getUint32(offset + 4, true) === 0x004e4942)
      binary = new Uint8Array(data, offset + 8, header.getUint32(offset, true))
  }
  const file: GLTF = JSON.parse(new TextDecoder().decode(json))
  if (file.asset?.version !== '2.0') throw new ImportError('Export a glTF 2.0 file.')
  if (
    file.extensionsUsed?.some((name) =>
      ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'EXT_mesh_gpu_instancing'].includes(name),
    )
  )
    throw new ImportError('Export an uncompressed GLB with meshes converted to regular geometry.')
  // Only read embedded geometry. Never resolve image, material or external buffer URLs.
  const buffers = file.buffers.map(({ uri, byteLength }, i) => {
    let bytes = i === 0 ? binary : undefined
    if (uri !== undefined) {
      if (!/^data:[^,]*;base64,/i.test(uri))
        throw new ImportError('This glTF references external geometry. Export a self-contained GLB instead.')
      bytes = Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), (c) => c.charCodeAt(0))
    }
    if (!bytes || bytes.length < byteLength) throw new ImportError('Missing glTF buffer data.')
    return bytes.subarray(0, byteLength)
  })
  return { file, buffers }
}

export function readGLTF(data: ArrayBuffer, warnings: string[]) {
  const { file, buffers } = unpack(data)
  const output = new Triangles()
  const cache = new Map<number, Float32Array>()
  let decoded = 0
  function read(index: number, components: number) {
    const a = file.accessors[index]
    if (a.sparse || a.type !== (components === 1 ? 'SCALAR' : 'VEC3'))
      throw new ImportError('Unsupported glTF geometry. Export a dense triangle mesh.')
    const cached = cache.get(index)
    if (cached) return cached
    checkCount(a.count, 3 * maxTriangles)
    decoded += components * a.count
    checkCount(decoded, 12 * maxTriangles)
    const view = file.bufferViews[a.bufferView]
    const bytes = buffers[view.buffer]
    const offset = view.byteOffset ?? 0
    const start = a.byteOffset ?? 0
    const size =
      a.componentType === 5126
        ? 4
        : a.componentType === 5125 && components === 1
          ? 4
          : a.componentType === 5122 || a.componentType === 5123
            ? 2
            : a.componentType === 5120 || a.componentType === 5121
              ? 1
              : 0
    const stride = view.byteStride ?? components * size
    if (
      !size ||
      ![offset, start, view.byteLength, stride].every((v) => Number.isSafeInteger(v) && v >= 0) ||
      offset + view.byteLength > bytes.length ||
      stride < components * size ||
      start + (a.count - 1) * stride + components * size > view.byteLength
    )
      throw new ImportError('Invalid glTF buffer range.')
    const values = new Float32Array(a.count * components)
    const raw = new DataView(bytes.buffer, bytes.byteOffset + offset, view.byteLength)
    for (let i = 0; i < a.count; i++) {
      for (let j = 0; j < components; j++) {
        const at = start + i * stride + j * size
        let value: number
        switch (a.componentType) {
          case 5120:
            value = raw.getInt8(at)
            break
          case 5121:
            value = raw.getUint8(at)
            break
          case 5122:
            value = raw.getInt16(at, true)
            break
          case 5123:
            value = raw.getUint16(at, true)
            break
          case 5125:
            value = raw.getUint32(at, true)
            break
          default:
            value = raw.getFloat32(at, true)
        }
        if (a.normalized) {
          const signed = a.componentType === 5120 || a.componentType === 5122
          value = Math.max(-1, value / (2 ** (size * 8 - Number(signed)) - 1))
        }
        values[i * components + j] = value
      }
    }
    cache.set(index, values)
    return values
  }

  const seen = new Set<number>()
  let skipped = false
  function visit(id: number, parent: Matrix4, depth: number) {
    if (seen.has(id) || depth > 128 || seen.size >= 100_000)
      throw new ImportError('Invalid or deeply nested glTF scene.')
    seen.add(id)
    const node = file.nodes[id]
    const local = node.matrix
      ? new Matrix4().fromArray(node.matrix)
      : new Matrix4().compose(
          new Vector3().fromArray(node.translation ?? [0, 0, 0]),
          new Quaternion().fromArray(node.rotation ?? [0, 0, 0, 1]).normalize(),
          new Vector3().fromArray(node.scale ?? [1, 1, 1]),
        )
    const world = parent.clone().multiply(local)
    if (node.mesh !== undefined) {
      for (const primitive of file.meshes[node.mesh].primitives) {
        if (primitive.targets || node.skin !== undefined)
          throw new ImportError('Export the posed glTF model as a static mesh first.')
        const mode = primitive.mode ?? 4
        if (mode < 4) {
          skipped = true
          continue
        }
        const positions = read(primitive.attributes.POSITION, 3)
        const indices = primitive.indices === undefined ? undefined : read(primitive.indices, 1)
        if (mode === 4) output.add(positions, indices, world)
        else if (mode === 5 || mode === 6) {
          const count = (indices?.length ?? positions.length / 3) - 2
          checkCount(count)
          const triangles = new Uint32Array(count * 3)
          for (let i = 0; i < count; i++) {
            const a = mode === 6 ? 0 : i + (i % 2)
            const b = mode === 6 ? i + 1 : i + 1 - (i % 2)
            triangles.set([indices?.[a] ?? a, indices?.[b] ?? b, indices?.[i + 2] ?? i + 2], 3 * i)
          }
          output.add(positions, triangles, world)
        } else throw new ImportError('Unknown glTF face type.')
      }
    }
    for (const child of node.children ?? []) visit(child, world, depth + 1)
  }
  // glTF is Y-up in metres. Map (x, y, z) to (x, -z, y) millimetres.
  const basis = new Matrix4().set(1000, 0, 0, 0, 0, 0, -1000, 0, 0, 1000, 0, 0, 0, 0, 0, 1)
  for (const root of file.scenes[file.scene ?? 0].nodes) visit(root, basis, 0)
  if (skipped || file.animations?.length || file.scenes.length > 1)
    warnings.push('Imported static mesh geometry from the default glTF scene only.')
  return output.finish()
}
