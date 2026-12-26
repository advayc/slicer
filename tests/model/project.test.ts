import { readFile } from 'node:fs/promises'
import { Vector3 } from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { readSTL } from '../../src/import/mesh'
import { sample } from '../../src/model/examples'
import { maxParts, maxTriangles, partFrom, place } from '../../src/model/plate'
import { decodeProject, encodeProject, plateSTL, type Project } from '../../src/model/project'
import { initialBed } from '../../src/slicer/bed'
import {
  decodeBundle,
  defaultMachine,
  loadPrinter,
  makeCatalog,
  type Catalog,
} from '../../src/slicer/profiles'
import { configure, defaultSettings } from '../../src/slicer/settings'
import { tetrahedron } from '../import/helpers'

let catalog: Catalog, project: Project, encoded: Blob

beforeAll(async () => {
  const read = (path: string) => readFile(new URL('../../public/' + path, import.meta.url))
  const index = JSON.parse((await read('profiles/index.json')).toString())
  catalog = makeCatalog(index, async (path) => decodeBundle(await read(path)))
  const printer = await loadPrinter(catalog, defaultMachine)
  project = {
    title: 'µ fixture',
    printer,
    settings: {
      ...defaultSettings(printer, '#C0FFEE'),
      overrides: { wall_loops: 3, enable_support: true, sparse_infill_pattern: 'gyroid' },
    },
    parts: [
      { ...sample(2), rotation: [30, 15, 7], scale: [110, 200, 60], x: -30.5, y: 3.2 },
      { ...partFrom('例.stl', new Float32Array(tetrahedron)), x: 30 },
    ],
  }
  encoded = encodeProject(project)
})

type Header = {
  printer: string
  title: string
  settings: Project['settings'] & Record<string, unknown>
  parts: Array<Pick<Project['parts'][number], 'name' | 'rotation' | 'scale' | 'x' | 'y'> & { length: number }>
}

async function editHeader(edit: (header: Header) => void) {
  const bytes = await encoded.arrayBuffer()
  const size = new DataView(bytes).getUint32(8, true)
  const header: Header = JSON.parse(new TextDecoder().decode(bytes.slice(12, 12 + size)))
  edit(header)
  const updated = new TextEncoder().encode(JSON.stringify(header))
  const prefix = bytes.slice(0, 12)
  new DataView(prefix).setUint32(8, updated.length, true)
  return new Blob([prefix, updated, bytes.slice(12 + size)])
}

describe('Slicer projects', () => {
  it('round-trips printer, UTF-8 names, settings and untransformed meshes with fresh identities', async () => {
    const loaded = await decodeProject(encoded, catalog)
    expect(loaded.printer.ref).toEqual(project.printer.ref)
    expect(loaded.settings).toEqual(project.settings)
    expect(loaded.title).toEqual(project.title)
    expect(loaded.parts).toHaveLength(project.parts.length)
    for (const [i, part] of loaded.parts.entries()) {
      const original = project.parts[i]
      expect(part.id).not.toBe(original.id)
      expect(part).toEqual({ ...original, id: part.id })
      expect(place(part, loaded.printer.bed).positions).toEqual(
        place(original, project.printer.bed).positions,
      )
    }
    expect(new Uint8Array(await encodeProject(loaded).arrayBuffer())).toEqual(
      new Uint8Array(await encoded.arrayBuffer()),
    )
    expect((await decodeProject(encodeProject({ ...project, parts: [] }), catalog)).parts).toEqual([])
  })

  it('resolves code from the local catalog and discards unrecognized project settings', async () => {
    const untrusted = await editHeader((h) => {
      h.settings.machine_start_gcode = 'M104 S999'
      h.settings.configs = { machine: { printable_height: '9999' } }
    })
    const result = await decodeProject(untrusted, catalog)
    expect(result.settings).toEqual(project.settings)
    expect(configure(result.printer, result.settings)).toEqual(configure(project.printer, project.settings))
  })

  it('rejects unknown printers, process and filament IDs, code overrides, enums and out-of-range edits', async () => {
    for (const edit of [
      (h: Header) => (h.printer = 'not in this catalog'),
      (h: Header) => (h.settings.process = 'missing'),
      (h: Header) => (h.settings.material = 'missing'),
      (h: Header) => (h.settings.color = '#123456\nM104 S999'),
      (h: Header) => (h.settings.overrides.machine_start_gcode = 'M104 S999'),
      (h: Header) => (h.settings.overrides.wall_loops = 0),
      (h: Header) => (h.settings.overrides.enable_support = 'yes'),
      (h: Header) => (h.settings.overrides.sparse_infill_pattern = 'constructor'),
    ])
      await expect(decodeProject(await editHeader(edit), catalog)).rejects.toThrow()
  })

  it('rejects damage to the prefix, UTF-8 header or exact payload boundaries', async () => {
    const invalid = new Uint8Array(await encoded.arrayBuffer())
    invalid[invalid.indexOf(0xc2)] = 0xff
    for (const blob of [
      encoded.slice(0, 11),
      new Blob(['STRATA00', encoded.slice(8)]),
      new Blob([encoded.slice(0, 8), new Uint8Array([255, 255, 255, 255]), encoded.slice(12)]),
      new Blob([invalid]),
      encoded.slice(0, -1),
      new Blob([encoded, '!']),
    ])
      await expect(decodeProject(blob, catalog)).rejects.toThrow(/damaged/)
  })

  it('rejects unsupported object counts, triangle sizes, transforms and invalid geometry', async () => {
    for (const edit of [
      (h: Header) => (h.parts = Array(maxParts + 1).fill(h.parts[0])),
      (h: Header) => (h.parts[0].length = 8),
      (h: Header) => (h.parts[0].length = (maxTriangles + 1) * 9),
      (h: Header) => (h.parts[0].x = 100001),
      (h: Header) => (h.parts[0].scale = [1, 0, 1]),
      (h: Header) => (h.parts[0].rotation = [0, 0, -36001]),
    ])
      await expect(decodeProject(await editHeader(edit), catalog)).rejects.toThrow(/damaged/)
    const corrupt = await encoded.arrayBuffer()
    const view = new DataView(corrupt)
    view.setFloat32(12 + view.getUint32(8, true), NaN, true)
    await expect(decodeProject(new Blob([corrupt]), catalog)).rejects.toThrow(/coordinates/)
  })

  it('prevents saving a project that exceeds the reader limits', () => {
    expect(() => encodeProject({ ...project, parts: Array(maxParts + 1).fill(project.parts[0]) })).toThrow()
    expect(() => encodeProject({ ...project, title: 'x'.repeat(121) })).toThrow()
    expect(() => encodeProject({ ...project, parts: [{ ...project.parts[0], x: 100001 }] })).toThrow()
  })
})

describe('binary STL export', () => {
  it('writes every transformed face, recomputes outward normals and clears the attribute field', async () => {
    const items = project.parts.map((p) => place(p, initialBed))
    const stl = plateSTL(items)
    const bytes = await stl.arrayBuffer()
    const view = new DataView(bytes)
    const expected = new Float32Array(items.flatMap((p) => [...p.positions]))
    const count = expected.length / 9
    expect(stl.type).toBe('model/stl')
    expect(stl.size).toBe(84 + 50 * count)
    expect(view.getUint32(80, true)).toBe(count)
    expect(readSTL(bytes, [])).toEqual(expected)
    for (let i = 0; i < count; i++) {
      const a = new Vector3().fromArray(expected, 9 * i)
      const b = new Vector3().fromArray(expected, 9 * i + 3)
      const c = new Vector3().fromArray(expected, 9 * i + 6)
      const normal = c.sub(b).cross(a.sub(b)).normalize()
      const start = 84 + i * 50
      normal
        .toArray()
        .forEach((coord, j) => expect(view.getFloat32(start + 4 * j, true)).toBeCloseTo(coord, 6))
      expect(view.getUint16(start + 48, true)).toBe(0)
    }
  })
})
