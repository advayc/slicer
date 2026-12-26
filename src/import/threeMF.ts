import { Matrix4 } from 'three/src/math/Matrix4.js'
import { ImportError, maxTriangles } from './formats'
import { checkCount, parseNumber, Triangles } from './geometry'
import { archive, archivePath } from './archive'
import { type Attributes, millimetres, readXML } from './xml'

type Ref = { id: string; path?: string; transform: Matrix4 }
type Part = {
  id: string
  type: string
  vertices: number[]
  indices: number[]
  components: Ref[]
}

function reference(attrs: Attributes, unit: number): Ref {
  const key = Object.keys(attrs).find((key) => key.endsWith(':path') || key === 'path')
  const path = key && archivePath(attrs[key])
  const transform = new Matrix4()
  if (attrs.transform) {
    const m = attrs.transform.trim().split(/\s+/).map(parseNumber)
    if (m.length !== 12) throw new ImportError('Invalid 3MF transformation.')
    // 3MF uses row vectors. Three.js multiplies on the left, so transpose the 4×3.
    transform.set(
      m[0],
      m[3],
      m[6],
      m[9] * unit,
      m[1],
      m[4],
      m[7],
      m[10] * unit,
      m[2],
      m[5],
      m[8],
      m[11] * unit,
      0,
      0,
      0,
      1,
    )
    if (!transform.determinant()) throw new ImportError('A 3MF part has zero scale.')
  }
  return { id: attrs.objectid, transform, path }
}

function parsePart(
  bytes: Uint8Array,
  root: boolean,
  budget: { vertices: number; triangles: number; refs: number },
) {
  const objects = new Map<string, Part>()
  const items: Ref[] = []
  let current: Part | undefined,
    unit = 1
  readXML(bytes, {
    open(tag, attrs, parent) {
      if (tag === 'model') {
        unit = millimetres(attrs.unit)
      } else if (tag === 'object' && parent === 'resources') {
        const { id, type = 'model' } = attrs
        if (!id || objects.has(id)) throw new ImportError('Missing or duplicate 3MF object identifier.')
        checkCount(++budget.refs, 100_000)
        current = { id, type, vertices: [], indices: [], components: [] }
        objects.set(id, current)
      } else if (tag === 'vertex' && parent === 'vertices' && current) {
        checkCount(++budget.vertices, maxTriangles * 3)
        current.vertices.push(
          parseNumber(attrs.x) * unit,
          parseNumber(attrs.y) * unit,
          parseNumber(attrs.z) * unit,
        )
      } else if (tag === 'triangle' && parent === 'triangles' && current) {
        checkCount(++budget.triangles)
        current.indices.push(parseNumber(attrs.v1), parseNumber(attrs.v2), parseNumber(attrs.v3))
      } else if (tag === 'component' && parent === 'components' && current) {
        checkCount(++budget.refs, 100_000)
        const component = reference(attrs, unit)
        if (!root && component.path)
          throw new ImportError(
            'This 3MF contains invalid nested file references. Export a single merged mesh.',
          )
        current.components.push(component)
      } else if (tag === 'item' && parent === 'build' && !/^(0|false)$/i.test(attrs.printable)) {
        checkCount(++budget.refs, 100_000)
        items.push(reference(attrs, unit))
      } else if (['beamlattice', 'implicitfunction', 'volumetric'].includes(tag)) {
        throw new ImportError('This 3MF uses non-mesh geometry. Export a triangulated model first.')
      }
    },
    close(tag) {
      if (tag === 'object') current = undefined
    },
  })
  return { objects, items, unit }
}

/** Bambu Studio and OrcaSlicer may save settings volumes as ordinary mesh components. */
function projectSettings(files: Map<string, Uint8Array>, warnings: string[]) {
  const skip = new Set<string>()
  for (const path of ['metadata/model_settings.config', 'metadata/slic3r_pe_model.config']) {
    const config = files.get(path)
    if (!config) continue
    let owner = '',
      plates = 0
    readXML(config, {
      open(name, attrs) {
        if (name === 'object') owner = attrs.id
        if (name === 'plate') plates++
        if (name === 'part' && attrs.subtype && attrs.subtype !== 'normal_part') {
          if (/negative/i.test(attrs.subtype))
            throw new ImportError(
              'This 3MF uses negative parts. Apply the cuts and export a merged mesh first.',
            )
          skip.add(owner + '/' + attrs.id)
        }
        if (
          name === 'metadata' &&
          ((attrs.key === 'volume_type' && !/^modelpart$/i.test(attrs.value)) ||
            (attrs.key === 'modifier' && attrs.value === '1'))
        )
          throw new ImportError('This 3MF uses slicer-specific volumes. Export the finished object as STL.')
      },
    })
    if (plates > 1)
      throw new ImportError('This project contains multiple plates. Export a single plate or object.')
    warnings.push('Imported 3MF geometry only. Project settings, modifiers and embedded G-code are ignored.')
  }
  return skip
}

export function read3MF(data: ArrayBuffer, warnings: string[]) {
  const files = archive(
    data,
    (name) =>
      name.endsWith('.model') ||
      ['_rels/.rels', 'metadata/model_settings.config', 'metadata/slic3r_pe_model.config'].includes(name),
  )
  const skip = projectSettings(files, warnings)
  const rels = files.get('_rels/.rels')
  let root = ''
  if (rels)
    readXML(rels, {
      open(tag, attrs) {
        if (tag === 'Relationship' && /\/3dmodel$/i.test(attrs.Type)) root = archivePath(attrs.Target)
      },
    })
  if (!root) {
    const models = [...files.keys()].filter((name) => name.endsWith('.model'))
    root = models.length === 1 ? models[0] : '3d/3dmodel.model'
  }

  const parts = new Map<string, ReturnType<typeof parsePart>>()
  const budget = { vertices: 0, triangles: 0, refs: 0 }
  function load(path: string) {
    let part = parts.get(path)
    if (!part) {
      const bytes = files.get(path)
      if (!bytes) throw new ImportError('A model part is missing from the 3MF archive.')
      part = parsePart(bytes, path === root, budget)
      parts.set(path, part)
    }
    return part
  }

  const rootPart = load(root)
  const output = new Triangles()
  const modifierOwners = new Map<string, { file: string; target: string }>()
  const active = new Set<Part>()
  let placed = 0,
    skipped = false
  function place(ref: Ref, path: string, parent: Matrix4) {
    checkCount(++placed, 100_000)
    const file = ref.path || path
    const part = load(file)
    // Core §3.4 assigns lengths to each model, but Production §3.2 does not
    // define conversions across unlike units. Avoid guessing the assembly scale.
    if (part.unit !== rootPart.unit)
      throw new ImportError('This 3MF mixes different units. Export all parts in millimetres and try again.')
    const obj = part.objects.get(ref.id)
    if (!obj) throw new ImportError('This 3MF references a missing object.')
    if (active.has(obj) || active.size > 64) throw new ImportError('Cyclic or deeply nested 3MF assembly.')
    const matrix = parent.clone().multiply(ref.transform)
    if (obj.components.length) {
      active.add(obj)
      for (const child of obj.components) {
        const key = obj.id + '/' + child.id
        if (skip.has(key)) {
          // Project metadata has local numeric IDs and no path qualifier.
          const owner = modifierOwners.get(key)
          const target = child.path ?? file
          if (owner && (owner.file !== file || owner.target !== target))
            throw new ImportError('This 3MF has ambiguous modifier IDs. Export a merged mesh.')
          modifierOwners.set(key, { file, target })
          continue
        }
        place(child, file, matrix)
      }
      active.delete(obj)
    } else if (['other', 'support', 'solidsupport'].includes(obj.type)) {
      skipped = true
    } else {
      if (!obj.indices.length) throw new ImportError('A 3MF object contains no mesh triangles.')
      output.add(obj.vertices, obj.indices, matrix)
    }
  }
  const { items } = rootPart
  if (!items.length)
    throw new ImportError('This 3MF has no printable build items. Export a plate with model geometry.')
  for (const ref of items) place(ref, root, new Matrix4())
  if (skipped) warnings.push('Excluded 3MF support or helper objects. Recheck support settings.')
  return output.finish()
}
