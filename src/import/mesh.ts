import { ImportError, maxTriangles } from './formats'
import { addFace, checkCount, parseNumber, Triangles } from './geometry'

function checkSTLTrailer(bytes: Uint8Array, warnings: string[]) {
  // A facet is exactly 50 bytes. Never discard binary bytes that could be extra
  // or incomplete facet records when the header undercounts the triangle block.
  if (bytes.length <= 4 && bytes.every((b) => b === 0 || b === 9 || b === 10 || b === 13 || b === 32)) return
  const unexpected = new ImportError(
    'Unexpected data after the STL triangles. Re-export the mesh with the correct face count.',
  )
  if (bytes.length > 65_536 || !bytes.every((b) => b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126)))
    throw unexpected
  const text = new TextDecoder().decode(bytes).trim()
  if (!text || /\b(?:facet|vertex|solid|endsolid|endfacet)\b/i.test(text)) throw unexpected
  warnings.push('Ignored trailing text after the STL triangles. Check that the model is complete.')
}

export function readSTL(data: ArrayBuffer, warnings: string[]) {
  const view = new DataView(data)
  const count = data.byteLength >= 84 ? view.getUint32(80, true) : 0
  const end = 84 + count * 50
  // Binary exporters sometimes put "solid" in the 80-byte header.
  if (count && end <= data.byteLength) {
    if (end < data.byteLength) checkSTLTrailer(new Uint8Array(data, end), warnings)
    checkCount(count)
    const positions = new Float32Array(count * 9)
    for (let i = 0; i < count; i++) {
      const start = 84 + i * 50 + 12
      for (let j = start - 12; j < start; j += 4) {
        if (!Number.isFinite(view.getFloat32(j, true)))
          throw new ImportError('The binary STL contains invalid facet normals. Re-export the mesh.')
      }
      for (let j = 0; j < 9; j++) positions[9 * i + j] = view.getFloat32(start + 4 * j, true)
    }
    return positions
  }

  const invalid = new ImportError('Incomplete STL. Re-export the file in binary STL format.')
  const header = new TextDecoder().decode(new Uint8Array(data, 0, Math.min(512, data.byteLength)))
  if (!/^\s*solid\b/i.test(header) || header.includes('\0')) throw invalid
  // Names on solid/endsolid lines may themselves contain words like “facet”.
  const text = new TextDecoder()
    .decode(data)
    .replace(/^[ \t]*(?:end)?solid\b[^\r\n]*$/gim, (line) => (/\bfacet\s+normal\b/i.test(line) ? line : ''))
  const positions: number[] = []
  let vertexCount = -1
  for (const [token, x, y, z] of text.matchAll(/\b(?:facet\b|endfacet\b|vertex\s+(\S+)\s+(\S+)\s+(\S+))/gi)) {
    if (x !== undefined) {
      if (vertexCount < 0 || vertexCount >= 3) throw invalid
      positions.push(parseNumber(x), parseNumber(y), parseNumber(z))
      vertexCount++
    } else if (token.toLowerCase() === 'facet') {
      if (vertexCount !== -1) throw invalid
      checkCount(positions.length / 9 + 1)
      vertexCount = 0
    } else {
      if (vertexCount !== 3) throw invalid
      vertexCount = -1
    }
  }
  if (vertexCount !== -1 || !positions.length) throw invalid
  return new Float32Array(positions)
}

/** Iterate lines without materializing millions of rows in an array. */
function* rows(text: string) {
  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    if (line.length > 2_000_000) throw new ImportError('An unusually long mesh record could not be read.')
    const row = line.split('#', 1)[0].trim()
    if (row) yield row.split(/\s+/)
  }
}

export function readOBJ(data: ArrayBuffer) {
  const vertices: number[] = [],
    indices: number[] = []
  const text = new TextDecoder().decode(data).replace(/\\\r?\n/g, ' ')
  for (const row of rows(text)) {
    if (row[0] === 'v') {
      checkCount(vertices.length / 3 + 1, 3 * maxTriangles)
      vertices.push(parseNumber(row[1]), parseNumber(row[2]), parseNumber(row[3]))
    } else if (row[0] === 'f') {
      const face = row.slice(1).map((ref) => {
        const id = parseNumber(ref.split('/', 1)[0])
        return id < 0 ? vertices.length / 3 + id : id - 1
      })
      addFace(vertices, face, indices)
    } else if (row[0] === 'surf') {
      throw new ImportError('This OBJ uses free-form surfaces. Export a triangulated mesh or a STEP file.')
    }
  }
  const output = new Triangles()
  output.add(vertices, indices)
  return output.finish()
}

export function readOFF(data: ArrayBuffer) {
  const lines = rows(new TextDecoder().decode(data))
  const next = () => {
    const row = lines.next().value
    if (!row) throw new ImportError('Incomplete OFF mesh.')
    return row
  }
  const first = next()
  if (!/^(?:ST)?C?N?OFF$/i.test(first[0])) throw new ImportError('Choose an ASCII OFF mesh.')
  const dimensions = first.length === 1 ? next() : first.slice(1)
  const n = parseNumber(dimensions[0]),
    f = parseNumber(dimensions[1])
  checkCount(n, 3 * maxTriangles)
  checkCount(f)
  const vertices: number[] = [],
    indices: number[] = []
  for (let i = 0; i < n; i++) {
    const row = next()
    vertices.push(parseNumber(row[0]), parseNumber(row[1]), parseNumber(row[2]))
  }
  for (let i = 0; i < f; i++) {
    const row = next()
    const count = Number(row[0])
    if (!Number.isSafeInteger(count) || count < 3 || count > row.length - 1)
      throw new ImportError('Invalid OFF face. Check that the vertex count matches the listed indices.')
    addFace(vertices, row.slice(1, 1 + count).map(parseNumber), indices)
  }
  const output = new Triangles()
  output.add(vertices, indices)
  return output.finish()
}
