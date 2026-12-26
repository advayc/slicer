import { ImportError, maxTriangles } from './formats'
import { addFace, checkCount, parseNumber, Triangles } from './geometry'

// Millimetres per drawing unit, indexed by Autodesk's $INSUNITS code (0–24).
const surveyFoot = 1_200_000 / 3937
const units = [
  1,
  25.4,
  304.8,
  1_609_344,
  1,
  10,
  1000,
  1e6,
  0.0000254,
  0.0254,
  914.4,
  1e-7,
  1e-6,
  0.001,
  100,
  1e4,
  1e5,
  1e12,
  1.495978707e14,
  9.4607304725808e18,
  3.0856775814913673e19,
  surveyFoot,
  surveyFoot / 12,
  surveyFoot * 3,
  surveyFoot * 5280,
]

const invalid = () => new ImportError('Incomplete or invalid DXF. Re-export the drawing as an ASCII 3D mesh.')
const blocks = () =>
  new ImportError('This DXF uses blocks. Explode the blocks or export the assembly as STEP or STL.')

function integer(value: string) {
  if (!/^[+-]?\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw invalid()
  return Number(value)
}

function coordinate(value: string, scale: number) {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) throw invalid()
  const n = parseNumber(value) * scale
  if (Math.abs(n) > 1e8)
    throw new ImportError('Extreme DXF coordinate. Export the model close to the origin.')
  return n
}

/** Decode bounded chunks ending on complete lines, including a split CRLF pair. */
function* lines(data: ArrayBuffer): Generator<string> {
  const bytes = new Uint8Array(data)
  const decoder = new TextDecoder()
  let start = 0
  while (start < bytes.length) {
    let end = Math.min(start + 128 * 1024, bytes.length)
    if (end < bytes.length) {
      while (end > start && bytes[end - 1] !== 10 && bytes[end - 1] !== 13) end--
      if (end === start) throw invalid()
      if (bytes[end - 1] === 13 && bytes[end] === 10) end++
    }
    const text = decoder.decode(bytes.subarray(start, end))
    if ((start === 0 && text.startsWith('AutoCAD Binary DXF')) || text.includes('\0'))
      throw new ImportError('Binary DXF is unsupported. Export an ASCII DXF, STEP or STL file.')
    let cursor = 0
    while (cursor < text.length) {
      const line = cursor
      while (cursor < text.length && text.charCodeAt(cursor) !== 10 && text.charCodeAt(cursor) !== 13)
        cursor++
      if (cursor - line > 65_536) throw invalid()
      yield text.slice(line, cursor).trim()
      if (text.charCodeAt(cursor++) === 13 && text.charCodeAt(cursor) === 10) cursor++
    }
    start = end
  }
}

function* pairs(data: ArrayBuffer): Generator<[number, string]> {
  const rows = lines(data)
  let depth = 0
  for (const key of rows) {
    if (!key) continue
    if (!/^\d{1,4}$/.test(key)) throw invalid()
    const code = Number(key)
    // Empty string values are legal and must not shift subsequent pairs.
    const value = rows.next().value
    if (value === undefined) throw invalid()
    if (code === 999) continue
    // Application data between 102 braces may reuse ordinary geometry codes.
    if (code === 102) {
      if (value.startsWith('{')) depth++
      else if (value.endsWith('}')) depth--
      if (depth < 0 || depth > 64) throw invalid()
    } else if (depth === 0) yield [code, value]
    else if (code === 0) throw invalid()
  }
  if (depth) throw invalid()
}

class Reader {
  private source: ReturnType<typeof pairs>
  private current?: [number, string]

  constructor(data: ArrayBuffer) {
    this.source = pairs(data)
    this.current = this.source.next().value
  }

  code() {
    return this.current?.[0] ?? -1
  }

  is(name: string) {
    return this.current?.[0] === 0 && this.current[1].toUpperCase() === name
  }

  take(expected?: number): string {
    if (!this.current || (expected !== undefined && expected !== this.code())) throw invalid()
    const value = this.current[1]
    this.current = this.source.next().value
    return value
  }
}

function checkEntity(code: number, value: string) {
  if (code === 39 && parseNumber(value) !== 0)
    throw new ImportError('This DXF includes extruded drawing entities. Export the solid as STEP or STL.')
  if (code === 67 && integer(value) !== 0)
    throw new ImportError('This DXF contains paper-space geometry. Export just the model-space mesh.')
}

/** Fixed-size records can list their coordinate components in any order. */
function fields(reader: Reader, scale: number) {
  const result: number[] = []
  while (reader.code() > 0) {
    const code = reader.code()
    const value = reader.take()
    checkEntity(code, value)
    const xyz = code >= 10 && code <= 33 && code % 10 <= 3
    if (!xyz && (code < 70 || code > 74)) continue
    if (result[code] !== undefined) throw invalid()
    result[code] = xyz ? coordinate(value, scale) : integer(value)
  }
  return result
}

function appendVertex(points: number[], record: number[], code = 10) {
  const x = record[code],
    y = record[code + 10],
    z = record[code + 20]
  if (x === undefined || y === undefined || z === undefined)
    throw new ImportError('Missing DXF coordinate. Export a complete 3D mesh.')
  points.push(x, y, z)
}

function readFace(reader: Reader, output: Triangles, scale: number) {
  const record = fields(reader, scale)
  const points: number[] = []
  for (let i = 10; i <= 12; i++) appendVertex(points, record, i)
  // A triangular 3DFACE normally repeats its third corner in the fourth slot.
  if ([13, 23, 33].some((c) => record[c] !== undefined)) {
    appendVertex(points, record, 13)
    if ([13, 23, 33].every((c) => record[c] === record[c - 1])) points.length = 9
  }
  if (points.length === 9) output.add(points)
  else {
    const indices: number[] = []
    addFace(points, [0, 1, 2, 3], indices)
    output.add(points, indices)
  }
}

function readPolyline(reader: Reader, output: Triangles, scale: number) {
  const flags = fields(reader, scale)[70] ?? 0
  if (flags < 0 || flags > 255) throw invalid()
  if (flags & (8 | 16))
    throw new ImportError('This DXF uses a 3D polyline or polygon grid. Export a polyface mesh or STL.')
  const polyface = (flags & 64) !== 0
  const points: number[] = [],
    faces: number[] = []
  // Autodesk permits unreliable header counts and interleaved vertex/face records.
  while (reader.is('VERTEX')) {
    reader.take()
    const vertex = fields(reader, scale)
    const mode = vertex[70] ?? 0
    if (mode < 0 || mode > 255) throw invalid()
    if (!polyface) {
      if (mode & (32 | 64 | 128)) throw invalid()
      continue
    }
    if (!(mode & 128)) throw invalid()
    if (mode & 64) {
      if ([71, 72, 73, 74].some((i) => vertex[i])) throw invalid()
      checkCount(points.length / 3 + 1, maxTriangles * 3)
      appendVertex(points, vertex)
    } else {
      checkCount(faces.length / 4 + 1)
      // One-based references. A minus sign only hides the outgoing edge.
      for (let i = 71; i <= 74; i++) faces.push(Math.abs(vertex[i] ?? 0) - 1)
    }
  }
  if (!reader.is('SEQEND')) throw invalid()
  reader.take()
  while (reader.code() > 0) reader.take()
  if (!polyface) return false
  if (!faces.length) throw invalid()
  const indices: number[] = []
  for (let i = 0; i < faces.length; i += 4) {
    const face = faces.slice(i, i + (faces[i + 3] < 0 ? 3 : 4))
    addFace(points, face, indices)
  }
  output.add(points, indices)
  return true
}

function readMesh(reader: Reader, output: Triangles, scale: number) {
  while (reader.code() > 0 && reader.code() !== 92) {
    const code = reader.code()
    const value = reader.take()
    checkEntity(code, value)
    if (code === 91 && integer(value) !== 0)
      throw new ImportError('This DXF mesh uses subdivision. Export the smoothed result as STL or 3MF.')
    if ([10, 20, 30, 90, 93, 94, 95].includes(code)) throw invalid()
  }
  const count = integer(reader.take(92))
  checkCount(count, maxTriangles * 3)
  const points: number[] = [],
    indices: number[] = []
  for (let i = 0; i < count; i++)
    for (const code of [10, 20, 30]) points.push(coordinate(reader.take(code), scale))

  // Code 93 counts all code-90 words, including the length prefix on each face.
  let remaining = integer(reader.take(93))
  checkCount(remaining, maxTriangles * 4)
  while (remaining > 0) {
    const n = integer(reader.take(90))
    if (n < 3 || n > 65_536 || n >= remaining) throw invalid()
    const face = []
    for (let i = 0; i < n; i++) face.push(integer(reader.take(90)))
    addFace(points, face, indices)
    remaining -= n + 1
  }
  if (!indices.length) throw invalid()
  // Edge and crease data use some of the same tags as faces.
  if (reader.code() === 94) {
    const edges = integer(reader.take())
    checkCount(edges, maxTriangles * 3)
    for (let i = 0; i < edges * 2; i++) {
      const vertex = integer(reader.take(90))
      if (vertex < 0 || vertex >= count) throw invalid()
    }
  }
  let overrides = 0
  if (reader.code() === 95) {
    const creases = integer(reader.take())
    checkCount(creases, maxTriangles * 3)
    for (let i = 0; i < creases; i++) parseNumber(reader.take(140))
    if (reader.code() === 90) {
      overrides = integer(reader.take())
      checkCount(overrides, maxTriangles * 3)
    }
  }
  // Override properties after the crease list can repeat codes 90–92.
  while (reader.code() > 0) {
    const code = reader.code()
    if ([10, 20, 30, 93, 94, 95].includes(code) || (!overrides && code >= 90 && code <= 92)) throw invalid()
    checkEntity(code, reader.take())
  }
  output.add(points, indices)
}

const drawingEntities = new Set([
  'LINE',
  'LWPOLYLINE',
  'ARC',
  'CIRCLE',
  'ELLIPSE',
  'POINT',
  'SPLINE',
  'RAY',
  'XLINE',
  'HATCH',
  'DIMENSION',
  'TEXT',
  'MTEXT',
  'ATTDEF',
  'LEADER',
  'MULTILEADER',
  'VIEWPORT',
])

export function readDXF(data: ArrayBuffer, warnings: string[]): Float32Array {
  const reader = new Reader(data)
  const output = new Triangles()
  let unit: number | undefined
  let entities = false,
    ignored = false
  while (!reader.is('EOF')) {
    if (!reader.is('SECTION')) throw invalid()
    reader.take()
    const section = reader.take(2).toUpperCase()
    if (section === 'HEADER' && entities) throw invalid()
    if (section === 'ENTITIES') {
      if (entities) throw invalid()
      entities = true
    }
    while (!reader.is('ENDSEC')) {
      if (reader.is('SECTION') || reader.is('EOF')) throw invalid()
      const code = reader.code()
      const value = reader.take()
      if (section === 'HEADER' && code === 9 && value.toUpperCase() === '$INSUNITS') {
        if (unit !== undefined) throw invalid()
        unit = integer(reader.take(70))
        if (units[unit] === undefined)
          throw new ImportError('Unknown DXF drawing units. Export in millimetres.')
      }
      if (section === 'BLOCKS' && code === 0 && !/^(?:BLOCK|ENDBLK)$/i.test(value)) throw blocks()
      if (section !== 'ENTITIES') continue
      if (code !== 0) throw invalid()
      const type = value.toUpperCase()
      const scale = units[unit ?? 0]
      if (type === '3DFACE') readFace(reader, output, scale)
      else if (type === 'MESH') readMesh(reader, output, scale)
      else if (type === 'POLYLINE') {
        if (!readPolyline(reader, output, scale)) ignored = true
      } else if (drawingEntities.has(type)) {
        ignored = true
        while (reader.code() > 0) {
          const tag = reader.code()
          const field = reader.take()
          if (tag === 39) checkEntity(tag, field)
        }
      } else if (type === 'INSERT' || type === 'MINSERT' || type === 'BLOCK') throw blocks()
      else
        throw new ImportError(
          `Unsupported DXF entity ${type.slice(0, 40)}. Export the entire model as STEP or STL.`,
        )
    }
    reader.take(0)
  }
  reader.take(0)
  if (reader.code() !== -1) throw invalid()
  const positions = output.finish()
  if (!positions.length)
    throw new ImportError(
      'This DXF has no printable 3D mesh. Extrude 2D outlines into a solid and export STEP or STL.',
    )
  if (!unit) warnings.push('DXF units are unspecified. Assumed millimetres. Check the model size.')
  if (ignored) warnings.push('Ignored drawing lines and annotations. Only DXF mesh faces were imported.')
  return positions
}
