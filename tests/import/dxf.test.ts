import { describe, expect, it } from 'vitest'
import { parseModel } from '../../src/import/core'
import { readDXF } from '../../src/import/dxf'
import { ImportError, maxTriangles } from '../../src/import/formats'
import { validate } from '../../src/import/geometry'
import { encode, points, faces, tetrahedron, verify } from './helpers'

type Tags = (string | number)[]

function drawing(entities: Tags, unit: number | null = 4, before: Tags = []) {
  const header =
    unit === null
      ? []
      : [0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1027', 9, '$INSUNITS', 70, unit, 0, 'ENDSEC']
  const tags = [...header, ...before, 0, 'SECTION', 2, 'ENTITIES', ...entities, 0, 'ENDSEC', 0, 'EOF']
  return tags.map((v, i) => (i % 2 ? v : String(v).padStart(3))).join('\r\n') + '\r\n'
}

function read(text: string) {
  const warnings: string[] = []
  const positions = validate(readDXF(encode(text), warnings), warnings)
  return { positions, warnings }
}

const xyz = ([x, y, z]: number[], i = 0) => [10 + i, x, 20 + i, y, 30 + i, z]

function faceEntities(vertices: number[][], polygons: number[][]) {
  return polygons.flatMap((poly, i) => [
    0,
    '3DFACE',
    5,
    (200 + i).toString(16),
    330,
    '1F',
    100,
    'AcDbEntity',
    8,
    'Part',
    100,
    'AcDbFace',
    ...poly.flatMap((n, j) => xyz(vertices[n], j)),
    70,
    5,
  ])
}

const tetra = faceEntities(
  points,
  faces.map(([a, b, c]) => [a, b, c, c]),
)
const cube = [3.75, 8.75].flatMap((z) => [
  [-4.5, 2.5, z],
  [7.5, 2.5, z],
  [7.5, 18.5, z],
  [-4.5, 18.5, z],
])
const quads = [
  [0, 3, 2, 1],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [1, 2, 6, 5],
  [2, 3, 7, 6],
  [3, 0, 4, 7],
]

function polyface(vertices: number[][], polygons: number[][]) {
  const coords = vertices.flatMap((p) => [
    0,
    'VERTEX',
    8,
    'Part',
    100,
    'AcDbVertex',
    100,
    'AcDbPolyFaceMeshVertex',
    ...xyz(p),
    70,
    192,
  ])
  const records = polygons.map((poly, i) => [
    0,
    'VERTEX',
    8,
    'Part',
    100,
    'AcDbFaceRecord',
    10,
    0,
    20,
    0,
    30,
    0,
    70,
    128,
    ...poly.flatMap((n, j) => [71 + j, (n + 1) * (j % 2 ? -1 : 1)]),
    ...(poly.length === 3 && i % 2 ? [74, 0] : []),
  ])
  // Some exporters put a face before the coordinates and leave stale counts.
  return [
    0,
    'POLYLINE',
    8,
    'Part',
    100,
    'AcDbPolyFaceMesh',
    66,
    1,
    10,
    0,
    20,
    0,
    30,
    0,
    70,
    64,
    71,
    0,
    72,
    17,
    ...records[0],
    ...coords,
    ...records.slice(1).flat(),
    0,
    'SEQEND',
    8,
    'Part',
  ]
}

const meshStart = [0, 'MESH', 100, 'AcDbEntity', 8, 'Part', 100, 'AcDbSubDMesh', 71, 2, 72, 0, 91, 0]
const meshPoints = [92, points.length, ...points.flatMap((p) => xyz(p))]

function mesh(vertices: number[][], polygons: number[][]) {
  const words = polygons.flatMap((p) => [p.length, ...p])
  return [
    ...meshStart,
    92,
    vertices.length,
    ...vertices.flatMap((p) => xyz(p)),
    93,
    words.length,
    ...words.flatMap((n) => [90, n]),
    94,
    2,
    90,
    0,
    90,
    1,
    90,
    1,
    90,
    2,
    95,
    2,
    140,
    0,
    140,
    0,
    90,
    0,
  ]
}

describe('ASCII DXF meshes', () => {
  it('routes mixed-case extensions through validation and accepts reverse-ordered corner tags', async () => {
    const entities = faces.flatMap(([a, b, c]) => [
      0,
      '3DFACE',
      8,
      0,
      70,
      0,
      ...xyz(points[c], 3),
      ...xyz(points[b], 2),
      ...xyz(points[a], 1),
      ...xyz(points[a]),
    ])
    const text = drawing(entities.map((v, i) => (i % 2 && v === 2 ? '+2.0e0' : v)))
    const { positions, warnings } = await parseModel('part.DxF', encode(text))
    expect(positions.length).toBe(36)
    verify(positions, [0, 0, 0], [2, 3, 4], 4)
    expect(warnings).toEqual([])
    await expect(parseModel('flat.dxf', encode(drawing(faceEntities(cube, [quads[0]]))))).rejects.toThrow(
      /thickness/,
    )
  })

  it('reads CRLF delimiters and code/value pairs across chunk boundaries', () => {
    for (const shift of [-4, -1, 0, 1, 3]) {
      const comment = (size: number) => '999\r\n' + 'x'.repeat(size - 7) + '\r\n'
      const text = comment(65_536) + comment(65_536 + shift) + drawing(tetra)
      expect([...read(text).positions]).toEqual(tetrahedron)
    }
  })

  it('reads padded Windows records with empty values, comments, app data and empty layout blocks', () => {
    const template = [
      0,
      'SECTION',
      2,
      'TABLES',
      0,
      'TABLE',
      2,
      'LAYER',
      0,
      'ENDTAB',
      0,
      'ENDSEC',
      0,
      'SECTION',
      2,
      'BLOCKS',
      ...['*Model_Space', '*Paper_Space'].flatMap((name) => [
        0,
        'BLOCK',
        100,
        'AcDbBlockBegin',
        2,
        name,
        70,
        0,
        10,
        0,
        20,
        0,
        30,
        0,
        3,
        name,
        1,
        '',
        0,
        'ENDBLK',
        100,
        'AcDbBlockEnd',
      ]),
      0,
      'ENDSEC',
    ]
    const text = '\ufeff' + drawing([...tetra, 999, 'comment', 102, '{APP', 10, 200, 102, '}'], 4, template)
    const { positions, warnings } = read(text)
    expect([...positions]).toEqual(tetrahedron)
    expect(warnings).toEqual([])
  })

  it.each([
    ['3DFACE', faceEntities(cube, quads)],
    ['POLYLINE', polyface(cube, quads)],
    ['MESH', mesh(cube, quads)],
  ] as const)('preserves the placement and signed volume of a %s box', (_, entities) => {
    const { positions, warnings } = read(drawing(entities))
    expect(positions.length).toBe(108)
    verify(positions, [-4.5, 2.5, 3.75], [7.5, 18.5, 8.75], 960)
    expect(warnings).toEqual([])
  })

  it('handles missing fourth corners, hidden polyface edges and multiple meshes with local indices', () => {
    const text = drawing([...faceEntities(points, faces), ...polyface(points, faces), ...mesh(points, faces)])
    const { positions } = read(text.toLowerCase().replaceAll('\r\n', '\n').trimEnd())
    expect([...positions]).toEqual([...tetrahedron, ...tetrahedron, ...tetrahedron])
  })

  it('triangulates concave MESH caps without counting edge and crease metadata as faces', () => {
    const base = [
      [0, 0],
      [3, 0],
      [3, 1],
      [1, 1],
      [1, 3],
      [0, 3],
    ]
    const prism = [0, 2].flatMap((z) => base.map(([x, y]) => [x, y, z]))
    const sides = base.map((_, i) => {
      const j = (i + 1) % base.length
      return [i, j, j + 6, i + 6]
    })
    const { positions, warnings } = read(
      drawing(mesh(prism, [[5, 4, 3, 2, 1, 0], [6, 7, 8, 9, 10, 11], ...sides])),
    )
    expect(positions.length).toBe(20 * 9)
    verify(positions, [0, 0, 0], [3, 3, 2], 10)
    expect(warnings).toEqual([])
  })

  it.each([
    [1, 25.4],
    [2, 304.8],
    [5, 10],
    [6, 1000],
    [9, 0.0254],
    [14, 100],
    [22, 100_000 / 3937],
  ])('honours $INSUNITS %i for mesh dimensions and placement', (unit, mm) => {
    const { positions, warnings } = read(drawing(tetra, unit))
    verify(positions, [0, 0, 0], [2 * mm, 3 * mm, 4 * mm], 4 * mm ** 3)
    expect(warnings).toEqual([])
  })

  it.each([null, 0])('warns once about missing or unspecified drawing units (%s)', (unit) => {
    const { positions, warnings } = read(drawing(tetra, unit))
    expect([...positions]).toEqual(tetrahedron)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/millimetres/)
  })

  it('warns when ignoring annotations and 2D outlines in a 3D drawing', () => {
    const { positions, warnings } = read(
      drawing([
        0,
        'TEXT',
        1,
        'Sample',
        0,
        'POLYLINE',
        70,
        1,
        0,
        'VERTEX',
        10,
        1,
        20,
        2,
        0,
        'SEQEND',
        ...tetra,
      ]),
    )
    expect([...positions]).toEqual(tetrahedron)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/annotations/)
  })
})

describe('unsupported and malformed DXF drawings', () => {
  it('explains the need for a solid when a drawing is 2D or all faces are flat', () => {
    expect(() => read(drawing([0, 'LWPOLYLINE', 90, 2, 10, 0, 20, 1, 10, 2, 20, 1]))).toThrow(/Extrude 2D/)
    expect(() => read(drawing(faceEntities(cube, [quads[0]])))).toThrow(/thickness/)
  })

  it.each([
    '3DSOLID',
    'BODY',
    'REGION',
    'SURFACE',
    'LOFTEDSURFACE',
    'ACAD_PROXY_ENTITY',
    'INSERT',
    'MINSERT',
  ])('does not silently omit %s from a mixed model', (type) => {
    expect(() => read(drawing([...tetra, 0, type]))).toThrow(/STEP or STL/)
  })

  it('refuses block geometry, extrusions, paper space, grids and subdivision', () => {
    const block = [0, 'SECTION', 2, 'BLOCKS', 0, 'BLOCK', 2, 'Part', ...tetra, 0, 'ENDBLK', 0, 'ENDSEC']
    expect(() => read(drawing(tetra, 4, block))).toThrow(/blocks/)
    expect(() => read(drawing([...tetra, 0, 'CIRCLE', 39, 5]))).toThrow(/extruded/)
    expect(() => read(drawing([...tetra, 67, 1]))).toThrow(/paper-space/)
    expect(() => read(drawing([...tetra, 0, 'POLYLINE', 70, 16]))).toThrow(/polygon grid/)
    expect(() => read(drawing([...tetra, 0, 'MESH', 91, 1]))).toThrow(/subdivision/)
  })

  it('rejects binary, broken pairs, invalid sections, unknown units and trailing geometry', () => {
    expect(() => read('AutoCAD Binary DXF\r\n\x1a\0')).toThrow(/ASCII/)
    expect(() => read(drawing(tetra, 25))).toThrow(/units/)
    for (const text of [
      drawing(tetra).replace('ENDSEC', 'SECTION'),
      drawing(tetra).replace('EOF', ''),
      drawing(tetra) + '0\n3DFACE\n',
      drawing(tetra) + '999\n',
      drawing([...tetra, 102, '{APP']),
      drawing([...tetra, 999, 'A'.repeat(65_537)]),
      drawing(tetra, 4, [0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, 5, 0, 'ENDSEC']),
    ])
      expect(() => read(text)).toThrow(ImportError)
  })

  it('rejects incomplete, duplicate and non-finite face coordinates', () => {
    expect(() => read(drawing([...tetra, 0, '3DFACE', 10, 0, 20, 0]))).toThrow(/coordinate/)
    expect(() => read(drawing([...tetra, 13, 10]))).toThrow(ImportError)
    for (const n of ['', 'NaN', '0x21', 'Infinity', '1e999', '1e12']) {
      const bad = tetra.slice()
      bad[bad.indexOf(10) + 1] = n
      expect(() => read(drawing(bad))).toThrow(ImportError)
    }
  })

  it('rejects orphaned or unterminated polyfaces and invalid one-based references', () => {
    const valid = polyface(points, faces)
    for (const record of [
      valid.slice(0, -4),
      [0, 'VERTEX', 70, 192],
      [0, 'POLYLINE', 70, 64, 0, 'SEQEND'],
      polyface(points, [[0, 1, 4]]),
      polyface(points, [[0, 1]]),
      polyface(points, [[0, 1, 2.5]]),
    ])
      expect(() => read(drawing([...tetra, ...record]))).toThrow(ImportError)
  })

  it('checks MESH bounds, list lengths, zero-based indices and excess records before returning any geometry', () => {
    for (const record of [
      [92, maxTriangles * 3 + 1],
      [92, -1],
      [92, 2, 10, 0, 20, 0],
      [...meshPoints, 93, 4 * maxTriangles + 1],
      [...meshPoints, 93, 4, 90, 3, 90, 0],
      [...meshPoints, 93, 3, 90, 3, 90, 0, 90, 1, 90, 2],
      [...meshPoints, 93, 4, 90, 3, 90, 0, 90, 1, 90, 4],
      [...meshPoints, 93, 4, 90, 3, 90, 0, 90, 1, 90, 2, 90, 3],
      [...meshPoints, 93, 4, 90, 3, 90, 0, 90, 1, 90, 2, 94, 1, 90, 0, 90, 5],
      [...meshPoints, 93, 4, 90, 3, 90, 0, 90, 1, 90, 2, 94, 0, 95, 0, 90, 0, 91, 2],
    ])
      expect(() => read(drawing([...tetra, ...meshStart, ...record]))).toThrow(ImportError)
  })
})
