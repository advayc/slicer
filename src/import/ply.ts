import { ImportError, maxTriangles } from './formats'
import { addFace, checkCount, parseNumber, Triangles } from './geometry'

type Field = { name: string; read: () => number; count?: () => number }
type Section = { name: string; count: number; fields: Field[] }

export function readPLY(data: ArrayBuffer) {
  // Decode only the ASCII header. Decoding a whole binary PLY can corrupt the payload offset.
  const prefix = new TextDecoder('latin1').decode(new Uint8Array(data, 0, Math.min(data.byteLength, 65_536)))
  const header = /^ply\s[\s\S]*?[\r\n]end_header[ \t]*(?:\r\n|\r|\n)/.exec(prefix)?.[0]
  if (!header) throw new ImportError('Missing or oversized PLY header.')
  const format = /^format\s+(\S+)/m.exec(header)?.[1]
  const ascii = format === 'ascii'
  const little = format === 'binary_little_endian'
  if (!ascii && !little && format !== 'binary_big_endian') throw new ImportError('Unknown PLY encoding.')
  const stream = new DataView(data, header.length)
  const tokens = ascii ? new TextDecoder().decode(stream).matchAll(/\S+/g) : undefined
  let cursor = 0
  function reader(type: string) {
    if (tokens) return () => parseNumber(tokens.next().value?.[0] ?? '')
    switch (type) {
      case 'char':
      case 'int8':
        return () => stream.getInt8(cursor++)
      case 'uchar':
      case 'uint8':
        return () => stream.getUint8(cursor++)
      case 'short':
      case 'int16':
        return () => stream.getInt16((cursor += 2) - 2, little)
      case 'ushort':
      case 'uint16':
        return () => stream.getUint16((cursor += 2) - 2, little)
      case 'int':
      case 'int32':
        return () => stream.getInt32((cursor += 4) - 4, little)
      case 'uint':
      case 'uint32':
        return () => stream.getUint32((cursor += 4) - 4, little)
      case 'float':
      case 'float32':
        return () => stream.getFloat32((cursor += 4) - 4, little)
      case 'double':
      case 'float64':
        return () => stream.getFloat64((cursor += 8) - 8, little)
      default:
        throw new ImportError('Unsupported PLY field type.')
    }
  }
  const sections: Section[] = []
  for (const line of header.split(/[\r\n]+/)) {
    const [keyword, type, value, itemType, listName] = line.trim().split(/\s+/)
    if (keyword === 'element') {
      const count = parseNumber(value)
      checkCount(count, 3 * maxTriangles)
      sections.push({ name: type, count, fields: [] })
    }
    if (keyword === 'property') {
      const fields = sections[sections.length - 1].fields
      fields.push(
        type === 'list'
          ? { name: listName, count: reader(value), read: reader(itemType) }
          : { name: value, read: reader(type) },
      )
    }
  }

  const vertices: number[] = [],
    indices: number[] = []
  for (const { name, count, fields } of sections) {
    if (!fields.length) throw new ImportError('Invalid PLY element.')
    for (let i = 0; i < count; i++) {
      let x = NaN,
        y = NaN,
        z = NaN
      for (const field of fields) {
        if (field.count) {
          const n = field.count()
          checkCount(n, 65_536)
          if (name === 'face' && ['vertex_indices', 'vertex_index'].includes(field.name)) {
            const face = []
            for (let j = 0; j < n; j++) face.push(field.read())
            addFace(vertices, face, indices)
          } else {
            for (let j = 0; j < n; j++) field.read()
          }
        } else {
          const value = field.read()
          if (field.name === 'x') x = value
          if (field.name === 'y') y = value
          if (field.name === 'z') z = value
        }
      }
      if (name === 'vertex') {
        checkCount(vertices.length / 3 + 1, 3 * maxTriangles)
        vertices.push(x, y, z)
      }
    }
  }
  if (!indices.length)
    throw new ImportError('This PLY has no faces. Convert the point cloud to a solid mesh first.')
  const output = new Triangles()
  output.add(vertices, indices)
  return output.finish()
}
