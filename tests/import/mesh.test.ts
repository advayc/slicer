import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { gzipSync, zipSync } from 'fflate'
import { parseModel } from '../../src/import/core'
import { checkFile, maxBytes } from '../../src/import/formats'
import { importModel } from '../../src/import'
import { encode, points, faces, tetrahedron, verify } from './helpers'

function stl() {
  const data = new ArrayBuffer(84 + 50 * faces.length)
  const view = new DataView(data)
  new Uint8Array(data).set(new TextEncoder().encode('solid misleading binary header'))
  view.setUint32(80, faces.length, true)
  tetrahedron.forEach((value, i) => view.setFloat32(96 + Math.floor(i / 9) * 50 + (i % 9) * 4, value, true))
  return data
}

const ascii =
  'solid tetra\n' +
  faces
    .map(
      (face) =>
        'facet normal 0 0 1\nouter loop\n' +
        face.map((i) => 'vertex ' + points[i].join(' ')).join('\n') +
        '\nendloop\nendfacet\n',
    )
    .join('') +
  'endsolid tetra\n'

const rows =
  points.map((p) => p.join(' ')).join('\n') + '\n' + faces.map((f) => '3 ' + f.join(' ')).join('\n')
const ply = (format: string) =>
  [
    'ply',
    'format ' + format + ' 1.0',
    'element vertex 4',
    'property float x',
    'property float y',
    'property float z',
    'element face 4',
    'property list uchar uint vertex_indices',
    'end_header',
    '',
  ].join('\r\n')

describe('mesh formats', () => {
  it.each([
    ['Binary.STL', stl()],
    ['ascii.stl', encode('\ufeff' + ascii.replaceAll('tetra', 'facet block').toUpperCase())],
    ['tetra.off', encode('OFF\n# Edges optional\n4 4 6\n' + rows)],
    ['tetra.ply', encode(ply('ascii') + rows)],
    [
      'tetra.obj',
      encode(
        points.map((p) => 'v ' + p.join(' ')).join('\n') +
          '\n' +
          faces.map((f) => 'f ' + f.map((i) => i - 4 + '//1').join(' ') + ' # face').join('\n'),
      ),
    ],
  ] as const)('preserves %s geometry and winding', async (name, bytes) => {
    const { positions, warnings } = await parseModel(name, bytes)
    expect([...positions]).toEqual(tetrahedron)
    expect(warnings).toEqual([])
    verify(positions, [0, 0, 0], [2, 3, 4], 4)
  })

  it('loads complete binary STL records with a readable text footer and warns about it', async () => {
    const data = await new Blob([stl(), 'Author=CAD exporter\nColor=#e59a41\n']).arrayBuffer()
    const { positions, warnings } = await parseModel('footer.stl', data)
    expect([...positions]).toEqual(tetrahedron)
    expect(warnings[0]).toMatch(/trailing text/)
  })

  it('rejects extra records, unknown binary trailers and incorrect binary STL counts', async () => {
    for (const trailing of [
      stl().slice(-50),
      new Uint8Array(50),
      new Uint8Array(47),
      new Uint8Array([0, 1, 2, 3]),
      ascii,
    ]) {
      const data = await new Blob([stl(), trailing]).arrayBuffer()
      await expect(parseModel('bad.stl', data)).rejects.toThrow(/Unexpected data/)
    }
    const padding = await new Blob([stl(), '\r\n']).arrayBuffer()
    expect([...(await parseModel('padding.stl', padding)).positions]).toEqual(tetrahedron)
    const nonfinite = stl()
    new DataView(nonfinite).setFloat32(84, Infinity, true)
    await expect(parseModel('invalid.stl', nonfinite)).rejects.toThrow(/normals/)
    const short = stl()
    new DataView(short).setUint32(80, faces.length + 1, true)
    await expect(parseModel('truncated.stl', short)).rejects.toThrow(/Incomplete STL/)
  })

  it('distinguishes a malformed OFF face count from the triangle limit', async () => {
    const text = 'OFF\n4 4 6\n' + rows.replace('3 0 2 1', '4 0 2 1')
    await expect(parseModel('bad.off', encode(text))).rejects.toThrow(/OFF face/)
  })

  it.each([true, false])('reads binary PLY with little endian = %s', async (little) => {
    const header = encode(ply(little ? 'binary_little_endian' : 'binary_big_endian'))
    const bytes = new Uint8Array(header.byteLength + 4 * 12 + 4 * 13)
    bytes.set(new Uint8Array(header))
    const raw = new DataView(bytes.buffer, header.byteLength)
    points.flat().forEach((n, i) => raw.setFloat32(i * 4, n, little))
    faces.forEach((face, i) => {
      raw.setUint8(48 + i * 13, 3)
      face.forEach((n, j) => raw.setUint32(49 + i * 13 + j * 4, n, little))
    })
    const { positions } = await parseModel('tetra.ply', bytes.buffer)
    expect([...positions]).toEqual(tetrahedron)
  })

  it('triangulates a concave, differently wound OBJ cap and side quads', async () => {
    const shape = [
      [0, 0],
      [3, 0],
      [3, 1],
      [1, 1],
      [1, 3],
      [0, 3],
    ]
    const prism = [0, 2].flatMap((z) => shape.map(([x, y]) => `v ${x} ${y} ${z}`))
    prism.push('f 6 5 4 3 2 1', 'f 7 8 9 10 11 12')
    shape.forEach((_, i) => {
      const j = (i + 1) % shape.length
      prism.push(`f ${i + 1} ${j + 1} ${j + 7} ${i + 7}`)
    })
    const { positions } = await parseModel('prism.obj', encode(prism.join('\n')))
    verify(positions, [0, 0, 0], [3, 3, 2], 10)
  })

  it('drops only zero-area faces and reports the repair', async () => {
    const mesh = ascii.replace(
      'endsolid',
      'facet normal 0 0 0 vertex 2 2 2 vertex 2 2 2 vertex 2 2 2 endfacet\nendsolid',
    )
    const result = await parseModel('model.stl', encode(mesh))
    expect([...result.positions]).toEqual(tetrahedron)
    expect(result.warnings[0]).toMatch(/zero-area/)
  })

  it('refuses truncated, non-finite and flat geometry', async () => {
    await expect(parseModel('broken.stl', stl().slice(0, -1))).rejects.toThrow(/Incomplete/)
    const bad = stl()
    new DataView(bad).setFloat32(96, NaN, true)
    await expect(parseModel('bad.stl', bad)).rejects.toThrow(/invalid/)
    await expect(parseModel('flat.stl', encode(ascii.replaceAll('0 0 4', '1 1 0')))).rejects.toThrow(/solid/)
    await expect(parseModel('bad.obj', encode('v 0 0 0\nf 1 2 3'))).rejects.toThrow(/missing vertex/)
    await expect(parseModel('bad.ply', encode('ply\n'))).rejects.toThrow(/header/)
  })

  it('warns about a missing face without claiming a full mesh repair', async () => {
    const points = ['v 0 0 0', 'v 1 0 0', 'v 1 1 0', 'v 0 1 0', 'v 0.5 0.5 1']
    const openPyramid = [...points, 'f 1 2 5', 'f 2 3 5', 'f 3 4 5', 'f 4 1 5']
    const { warnings, positions } = await parseModel('open.obj', encode(openPyramid.join('\n')))
    expect(warnings[0]).toMatch(/openings/)
    expect(positions.byteLength).toBe(positions.buffer.byteLength)
  })

  it('validates the file before reading bytes or spawning a worker', async () => {
    expect(() => checkFile('a.stl', 0)).toThrow(/empty/)
    expect(() => checkFile('a.stl', maxBytes + 1)).toThrow(/100 MiB/)
    expect(() => checkFile('a.stl.gcode', 100)).toThrow(/Unsupported/)
    const signal = AbortSignal.abort()
    await expect(importModel(new File([stl()], 'a.stl'), signal)).rejects.toHaveProperty('name', 'AbortError')
  })
})

// Generated with Open CASCADE 8.0 from a 12 × 16 × 5 mm box at (-4.5, 2.5, 3.75).
describe('CAD tessellation', () => {
  it.each(['stpz', 'stepz', 'igz'])('meshes a compressed %s solid', async (ext) => {
    const format = ext === 'igz' ? 'iges' : 'step'
    const file = readFileSync(new URL(`./fixtures/box.${format}`, import.meta.url))
    const compressed = ext === 'stepz' ? gzipSync(file) : zipSync({ ['box.' + format]: file })
    const { positions } = await parseModel('box.' + ext, new Uint8Array(compressed).buffer)
    verify(positions, [-4.5, 2.5, 3.75], [7.5, 18.5, 8.75], 960)
  })

  it('rejects ambiguous multi-file CAD archives without choosing an arbitrary part', async () => {
    const file = readFileSync(new URL('./fixtures/box.step', import.meta.url))
    const compressed = zipSync({ 'first.step': file, 'second.stp': file })
    await expect(parseModel('model.stpz', new Uint8Array(compressed).buffer)).rejects.toThrow(/exactly one/)
  })

  it.each(['step', 'iges', 'brep'])('meshes the original %s solid in millimetres', async (format) => {
    const file = readFileSync(new URL(`./fixtures/box.${format}`, import.meta.url))
    const { positions } = await parseModel('box.' + format, new Uint8Array(file).buffer)
    expect(positions.length).toBe(108)
    verify(positions, [-4.5, 2.5, 3.75], [7.5, 18.5, 8.75], 960)
  })
})
