import { Euler } from 'three/src/math/Euler.js'
import { Matrix4 } from 'three/src/math/Matrix4.js'
import { ImportError, maxTriangles } from './formats'
import { checkCount, parseNumber, Triangles } from './geometry'
import { archive } from './archive'
import { millimetres, readXML } from './xml'

type Instance = { id: string; transform: Matrix4 }
type Object3D = { points: number[]; indices: number[]; children: Instance[] }

export function readAMF(data: ArrayBuffer, warnings: string[]) {
  let bytes: Uint8Array = new Uint8Array(data)
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const files = archive(data, (name) => name.endsWith('.amf') || name.endsWith('.xml'))
    if (files.size !== 1) throw new ImportError('Choose an archive containing one AMF file.')
    bytes = [...files.values()][0]
  }

  const objects = new Map<string, Object3D>()
  const referenced = new Set<string>()
  let current: Object3D,
    ref = '',
    unit = 1,
    curved = false
  let vertices = 0,
    triangles = 0,
    refs = 0
  let fields: Record<string, number> = {}
  readXML(bytes, {
    open(tag, attrs) {
      if (tag === 'amf') unit = millimetres(attrs.unit)
      if (tag === 'object' || tag === 'constellation') {
        const id = attrs.id ?? 'unnamed'
        if (objects.has(id)) throw new ImportError('Duplicate AMF object identifier.')
        checkCount(++refs, 100_000)
        current = { points: [], indices: [], children: [] }
        objects.set(id, current)
      }
      if (tag === 'coordinates' || tag === 'triangle' || tag === 'instance') fields = {}
      if (tag === 'instance') {
        ref = attrs.objectid
        referenced.add(ref)
      }
      if (tag === 'edge' || tag === 'normal') curved = true
    },
    text(value, tag) {
      if (/^(?:[xyz]|v[123]|delta[xyz]|r[xyz])$/.test(tag)) fields[tag] = parseNumber(value)
    },
    close(tag) {
      if (tag === 'coordinates') {
        checkCount(++vertices, maxTriangles * 3)
        current.points.push(fields.x * unit, fields.y * unit, fields.z * unit)
      } else if (tag === 'triangle') {
        checkCount(++triangles)
        current.indices.push(fields.v1, fields.v2, fields.v3)
      } else if (tag === 'instance') {
        checkCount(++refs, 100_000)
        const { rx = 0, ry = 0, rz = 0, deltax = 0, deltay = 0, deltaz = 0 } = fields
        const rad = Math.PI / 180
        const transform = new Matrix4().makeRotationFromEuler(new Euler(rx * rad, ry * rad, rz * rad, 'ZYX'))
        transform.setPosition(deltax * unit, deltay * unit, deltaz * unit)
        current.children.push({ id: ref, transform })
      }
    },
  })

  const output = new Triangles()
  const active = new Set<string>(),
    seen = new Set<string>()
  let placed = 0
  function place(id: string, matrix: Matrix4) {
    checkCount(++placed, 100_000)
    if (active.has(id) || active.size > 64)
      throw new ImportError('Cyclic or deeply nested AMF constellation.')
    const obj = objects.get(id)
    if (!obj) throw new ImportError('AMF constellation references a missing object.')
    seen.add(id)
    active.add(id)
    if (obj.indices.length) output.add(obj.points, obj.indices, matrix)
    for (const child of obj.children) place(child.id, matrix.clone().multiply(child.transform))
    active.delete(id)
  }
  for (const id of objects.keys()) if (!referenced.has(id)) place(id, new Matrix4())
  if (seen.size !== objects.size) throw new ImportError('Cyclic AMF constellation.')
  if (curved) warnings.push('AMF curvature was approximated using the stored triangle mesh.')
  return output.finish()
}
