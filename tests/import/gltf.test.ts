import { describe, expect, it } from 'vitest'
import { parseModel } from '../../src/import/core'
import { encode, faces, points, verify } from './helpers'

// A tetrahedron in metres. Positions are interleaved with an unused fourth component.
const content = new Uint8Array(64 + 12)
const view = new DataView(content.buffer)
points.forEach((p, i) => p.forEach((n, j) => view.setFloat32(i * 16 + j * 4, n / 1000, true)))
content.set(faces.flat(), 64)

function model() {
  return {
    asset: { version: '2.0' },
    buffers: [{ byteLength: content.byteLength }],
    bufferViews: [
      { buffer: 0, byteLength: 64, byteStride: 16 },
      { buffer: 0, byteOffset: 64, byteLength: 12 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, type: 'VEC3', count: 4 },
      { bufferView: 1, componentType: 5121, type: 'SCALAR', count: 12 },
    ],
    scenes: [{ nodes: [0] }],
    nodes: [
      { children: [1], translation: [0.005, 0.006, 0.007] },
      { mesh: 0, scale: [-2, 1, 1] },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  }
}

function glb(meta: object) {
  const json = JSON.stringify(meta)
  const header = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4))
  const bytes = new Uint8Array(28 + header.length + content.byteLength)
  const v = new DataView(bytes.buffer)
  const set = (i: number, n: number) => v.setUint32(i, n, true)
  set(0, 0x46546c67)
  set(4, 2)
  set(8, bytes.byteLength)
  set(12, header.byteLength)
  set(16, 0x4e4f534a)
  bytes.set(header, 20)
  set(20 + header.length, content.byteLength)
  set(24 + header.length, 0x004e4942)
  bytes.set(content, 28 + header.length)
  return bytes.buffer
}

describe('glTF geometry', () => {
  it('maps binary GLB from Y up to Z up, retaining mirrored node placements', async () => {
    const { positions } = await parseModel('model.glb', glb(model()))
    verify(positions, [1, -11, 6], [5, -7, 9], 8)
  })

  it('loads glTF JSON with embedded data', async () => {
    const scene = model()
    const uri = 'data:application/octet-stream;base64,' + Buffer.from(content).toString('base64')
    const json = JSON.stringify({ ...scene, buffers: [{ ...scene.buffers[0], uri }] })
    const { positions } = await parseModel('model.gltf', encode(json))
    verify(positions, [1, -11, 6], [5, -7, 9], 8)
  })

  it('refuses external buffers, oversized accessors and cyclic scene graphs', async () => {
    const scene = model()
    const json = JSON.stringify({
      ...scene,
      buffers: [{ ...scene.buffers[0], uri: 'https://example.com/file.bin' }],
    })
    await expect(parseModel('model.gltf', encode(json))).rejects.toThrow(/external geometry/)
    scene.accessors[0].count = 100_000_000
    await expect(parseModel('model.glb', glb(scene))).rejects.toThrow(/too complex/)
    scene.accessors[0].count = 4
    scene.nodes[0].children = [0]
    await expect(parseModel('model.glb', glb(scene))).rejects.toThrow(/glTF scene/)
  })
})
