import { Matrix4 } from 'three/src/math/Matrix4.js'
import { Vector3 } from 'three/src/math/Vector3.js'
import { ImportError, maxTriangles } from './formats'
import { addFace, checkCount, parseNumber, Triangles } from './geometry'
import { type Attributes, readXML } from './xml'

type Element = { tag: string; attrs: Attributes; text: string; children: Element[] }
type Mesh = { points: number[]; indices: number[] }
type Budget = { vertices: number; triangles: number; edges: boolean; twoSided: boolean; flipped: boolean }

const primitives = ['triangles', 'polylist', 'polygons', 'trifans', 'tristrips']
const transforms = ['translate', 'rotate', 'scale', 'matrix']
const children: Record<string, string[]> = {
  COLLADA: [
    'library_geometries',
    'library_nodes',
    'library_visual_scenes',
    'scene',
    'library_animations',
    'library_animation_clips',
    'library_controllers',
  ],
  asset: ['unit', 'up_axis', 'contributor'],
  contributor: ['authoring_tool'],
  library_geometries: ['geometry'],
  geometry: ['mesh'],
  mesh: ['source', 'vertices', 'lines', 'linestrips', ...primitives],
  source: ['float_array', 'Name_array', 'technique_common'],
  technique_common: ['accessor'],
  accessor: ['param'],
  vertices: ['input'],
  triangles: ['input', 'p'],
  polylist: ['input', 'vcount', 'p'],
  polygons: ['input', 'p'],
  trifans: ['input', 'p'],
  tristrips: ['input', 'p'],
  library_nodes: ['node'],
  library_visual_scenes: ['visual_scene'],
  visual_scene: ['node'],
  node: ['node', 'instance_node', 'instance_geometry', ...transforms],
  scene: ['instance_visual_scene'],
}

function select(el: Element, tag: string) {
  return el.children.filter((child) => child.tag === tag)
}

function only(el: Element, tag: string) {
  const found = select(el, tag)
  if (found.length !== 1) throw new ImportError(`Expected one COLLADA ${tag} in ${el.tag}.`)
  return found[0]
}

function local(url: string) {
  if (!/^#[^#\s]+$/.test(url))
    throw new ImportError('Missing or external COLLADA reference. Export a self-contained DAE.')
  return url.slice(1)
}

/** Keep only static scene and mesh records. Appearance and extension subtrees never resolve URLs. */
function documentData(data: ArrayBuffer) {
  const ids = new Map<string, Element>()
  const stack: Element[] = []
  let root: Element | undefined,
    ignored = 0,
    records = 0
  readXML(new Uint8Array(data), {
    open(tag, attrs, parent) {
      if (!parent) {
        if (tag !== 'COLLADA' || !/^1\.[45]\.[01]$/.test(attrs.version))
          throw new ImportError('Choose a COLLADA 1.4 or 1.5 DAE file.')
      } else if (
        ignored ||
        tag === 'extra' ||
        tag === 'technique' ||
        tag === 'bind_material' ||
        ((parent === 'asset' || parent === 'contributor') && !children[parent].includes(tag)) ||
        (parent === 'COLLADA' && /^library_(?:images|materials|effects|cameras|lights)$/.test(tag)) ||
        (parent === 'node' && (tag === 'instance_camera' || tag === 'instance_light'))
      ) {
        ignored++
        return
      } else if ((tag === 'unit' || tag === 'up_axis') && stack.length !== 2) {
        throw new ImportError(
          'This DAE overrides units or axes locally. Export with a single coordinate system.',
        )
      } else if (tag !== 'asset' && !children[parent]?.includes(tag)) {
        if (tag === 'ph') throw new ImportError('Triangulate COLLADA polygons with holes before exporting.')
        if (tag.includes('animation') || tag.includes('controller'))
          throw new ImportError('Export animated or deformed COLLADA objects as static meshes first.')
        throw new ImportError(
          `Unsupported COLLADA element ${tag.slice(0, 48)}. Export a static triangle mesh.`,
        )
      }
      if (attrs['xml:base'] || (tag === 'instance_node' && attrs.proxy))
        throw new ImportError('Export a self-contained DAE without external base URLs or proxy nodes.')
      if (++records > 300_000)
        throw new ImportError('Too many COLLADA elements. Export a flat triangle mesh.')
      const el: Element = { tag, attrs, text: '', children: [] }
      if (attrs.id !== undefined) {
        if (!attrs.id || ids.has(attrs.id)) throw new ImportError('Missing or duplicate COLLADA ID.')
        ids.set(attrs.id, el)
      }
      if (parent) stack.at(-1)!.children.push(el)
      else root = el
      if (tag === 'lines' || tag === 'linestrips') ignored++
      else stack.push(el)
    },
    text(value, tag) {
      if (
        !ignored &&
        (tag === 'float_array' ||
          tag === 'p' ||
          tag === 'vcount' ||
          tag === 'up_axis' ||
          tag === 'authoring_tool' ||
          transforms.includes(tag))
      )
        stack.at(-1)!.text += value
    },
    close() {
      if (ignored) ignored--
      else stack.pop()
    },
  })
  if (!root) throw new ImportError('Missing COLLADA document.')
  return { root, ids }
}

function integer(token: string) {
  const n = Number(token)
  if (!/^\+?\d+$/.test(token) || !Number.isSafeInteger(n))
    throw new ImportError('Invalid COLLADA count, offset or index.')
  return n
}

function scalar(token: string) {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(token))
    throw new ImportError('Invalid COLLADA number.')
  return parseNumber(token)
}

// Iterate large lists without allocating an array of token strings.
function* numbers(el: Element, parse = integer) {
  for (const [token] of el.text.matchAll(/\S+/g)) yield parse(token)
}

function vertexData(mesh: Element, vertices: Element, budget: Budget, semantic: 'POSITION' | 'NORMAL') {
  const inputs = select(vertices, 'input').filter((e) => e.attrs.semantic === semantic)
  if (inputs.length !== 1) throw new ImportError(`Expected one COLLADA vertex ${semantic} input.`)
  const sourceId = local(inputs[0].attrs.source)
  const source = select(mesh, 'source').find((s) => s.attrs.id === sourceId)
  if (!source) throw new ImportError(`Missing COLLADA ${semantic} source.`)
  const array = only(source, 'float_array')
  const accessor = only(only(source, 'technique_common'), 'accessor')
  const a = accessor.attrs
  const size = integer(array.attrs.count),
    count = integer(a.count)
  const start = integer(a.offset ?? '0'),
    stride = integer(a.stride ?? '1')
  if (semantic === 'POSITION') budget.vertices += count
  checkCount(Math.max(budget.vertices, count), 3 * maxTriangles)
  checkCount(size, 12 * maxTriangles)
  const params = select(accessor, 'param')
  // The semantic fixes XYZ order. Param names are labels. Unnamed slots are padding.
  const xyz = params.length ? params.flatMap((p, i) => (p.attrs.name ? [i] : [])) : [0, 1, 2]
  if (
    local(a.source) !== array.attrs.id ||
    !count ||
    stride < 3 ||
    params.length > stride ||
    params.some((p) => p.attrs.type !== 'float') ||
    xyz.length !== 3 ||
    start + (count - 1) * stride + xyz[2] >= size
  )
    throw new ImportError(`Invalid COLLADA ${semantic} accessor. Export XYZ float coordinates.`)

  const points: number[] = []
  let index = 0
  for (const value of numbers(array, scalar)) {
    if (index >= size) throw new ImportError('Invalid COLLADA float count.')
    const at = index++ - start
    if (at < 0 || at >= count * stride) continue
    if (xyz.includes(at % stride)) points.push(value)
  }
  if (index !== size) throw new ImportError(`Incomplete COLLADA ${semantic} data.`)
  return points
}

function* primitiveFaces(primitive: Element, vertices: Element, points: number[]) {
  const { tag } = primitive
  const count = integer(primitive.attrs.count)
  checkCount(count)
  let stride = 0,
    vertex = -1
  for (const { attrs } of select(primitive, 'input')) {
    const offset = integer(attrs.offset ?? '0')
    stride = Math.max(stride, offset + 1)
    if (attrs.semantic === 'VERTEX') {
      if (vertex !== -1 || local(attrs.source) !== vertices.attrs.id)
        throw new ImportError('Invalid COLLADA vertex reference.')
      vertex = offset
    }
  }
  if (vertex < 0) throw new ImportError('Missing COLLADA vertex input.')
  const sizes = tag === 'polylist' ? numbers(only(primitive, 'vcount')) : undefined
  const invalid = new ImportError('COLLADA face sizes and indices do not match.')
  const fan = tag === 'trifans',
    strip = tag === 'tristrips'
  let total = 0
  for (const p of select(primitive, 'p')) {
    let n = 0,
      width = 0,
      a = 0,
      b = 0
    let face: number[] = []
    let size = tag === 'triangles' ? 3 : 0
    for (const i of numbers(p)) {
      if (n++ % stride !== vertex) continue
      if (i >= points.length / 3) throw new ImportError('A COLLADA face references a missing vertex.')
      if (sizes && !face.length) {
        size = sizes.next().value ?? 0
        if (size < 3 || size > 65_536) throw invalid
      }
      if (strip || fan) {
        if (width >= 2) {
          yield strip && width % 2 ? [b, a, i] : [a, b, i]
        }
        if (strip || width === 1) a = b
        b = i
        width++
        continue
      }
      if (face.length >= 65_536) throw invalid
      face.push(i)
      if (face.length === size) {
        if (++total > count) throw invalid
        yield face
        face = []
      }
    }
    if (n % stride || (size && face.length)) throw invalid
    if (tag === 'polygons' || fan || strip) {
      if (++total > count || (tag === 'polygons' ? face.length : width) < 3) throw invalid
      if (tag === 'polygons') yield face
    }
  }
  if (total !== count || (sizes && !sizes.next().done)) throw invalid
}

// SketchUp can export a separate reversed material group. Compare whole polygon
// boundaries before triangulating, as either side can choose a different diagonal.
function pairedSides(groups: Element[], vertices: Element, points: number[]) {
  if (groups.length !== 2 || groups[0].tag !== groups[1].tag) return false
  if (groups[0].tag === 'trifans' || groups[0].tag === 'tristrips') return false
  const back = primitiveFaces(groups[1], vertices, points)
  function equal(i: number, j: number) {
    return (
      points[i * 3] === points[j * 3] &&
      points[i * 3 + 1] === points[j * 3 + 1] &&
      points[i * 3 + 2] === points[j * 3 + 2]
    )
  }
  for (const front of primitiveFaces(groups[0], vertices, points)) {
    const other = back.next().value
    if (!other || other.length !== front.length) return false
    const start = other.findIndex((v) => equal(front[0], v))
    if (start < 0 || !front.every((v, i) => equal(v, other[(start + other.length - i) % other.length])))
      return false
  }
  return back.next().done
}

// SketchUp can pre-reverse all faces of a mirrored component while keeping
// its normals in local space. Only undo that if the entire mesh agrees.
function opposesNormals(points: number[], indices: number[], normals: number[]) {
  if (normals.length !== points.length) throw new ImportError('Invalid SketchUp normal count.')
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3()
  let reversed = false
  for (let i = 0; i < indices.length; i += 3) {
    a.fromArray(points, indices[i] * 3)
    b.fromArray(points, indices[i + 1] * 3).sub(a)
    c.fromArray(points, indices[i + 2] * 3).sub(a)
    const cross = b.cross(c)
    if (!cross.lengthSq()) continue
    for (let j = i; j < i + 3; j++) {
      const dot = cross.dot(a.fromArray(normals, indices[j] * 3))
      if (!(dot < 0)) return false
    }
    reversed = true
  }
  return reversed
}

function readGeometry(el: Element, budget: Budget, sketchUp: boolean): Mesh {
  const mesh = only(el, 'mesh')
  const vertices = only(mesh, 'vertices')
  const points = vertexData(mesh, vertices, budget, 'POSITION')
  const indices: number[] = []
  const groups = mesh.children.filter((child) => primitives.includes(child.tag))
  if (sketchUp && pairedSides(groups, vertices, points)) {
    budget.twoSided = true
    groups.pop()
  }
  for (const group of groups) {
    for (const face of primitiveFaces(group, vertices, points)) {
      const before = indices.length
      checkCount(budget.triangles + face.length - 2)
      addFace(points, face, indices)
      if (indices.length - before !== 3 * (face.length - 2))
        throw new ImportError('Incomplete COLLADA polygon. Export a triangulated mesh.')
      budget.triangles += face.length - 2
    }
  }
  if (mesh.children.some((child) => child.tag === 'lines' || child.tag === 'linestrips')) budget.edges = true
  else if (!indices.length) throw new ImportError('A COLLADA part has no mesh faces.')
  if (
    sketchUp &&
    indices.length &&
    select(vertices, 'input').some((e) => e.attrs.semantic === 'NORMAL') &&
    opposesNormals(points, indices, vertexData(mesh, vertices, budget, 'NORMAL'))
  ) {
    budget.flipped = true
    for (let i = 0; i < indices.length; i += 3)
      [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]]
  }
  return { points, indices }
}

function basis(root: Element) {
  const asset = only(root, 'asset')
  const unit = select(asset, 'unit'),
    axis = select(asset, 'up_axis')
  const mm = 1000 * scalar(unit[0]?.attrs.meter ?? '1')
  if (unit.length > 1 || axis.length > 1 || !Number.isFinite(mm) || mm <= 0)
    throw new ImportError('Invalid COLLADA units or up axis.')
  // COLLADA 1.4.1, asset: X_UP has right = -Y, up = X, in = Z.
  switch (axis[0]?.text.trim() ?? 'Y_UP') {
    case 'Z_UP':
      return new Matrix4().makeScale(mm, mm, mm)
    case 'Y_UP':
      return new Matrix4().set(mm, 0, 0, 0, 0, 0, -mm, 0, 0, mm, 0, 0, 0, 0, 0, 1)
    case 'X_UP':
      return new Matrix4().set(0, -mm, 0, 0, 0, 0, -mm, 0, mm, 0, 0, 0, 0, 0, 0, 1)
    default:
      throw new ImportError('Unknown COLLADA up axis.')
  }
}

function transform(el: Element) {
  const values: number[] = []
  const invalid = new ImportError('Invalid COLLADA transformation. Export an affine, nonzero transform.')
  for (const v of numbers(el, scalar)) {
    if (values.length === 16) throw invalid
    values.push(v)
  }
  if (values.length !== (el.tag === 'matrix' ? 16 : el.tag === 'rotate' ? 4 : 3)) throw invalid
  const [x, y, z, angle] = values
  const m = new Matrix4()
  if (el.tag === 'translate') return m.makeTranslation(x, y, z)
  if (el.tag === 'scale') return m.makeScale(x, y, z)
  if (el.tag === 'rotate') {
    const axis = new Vector3(x, y, z)
    if (!axis.length() || !Number.isFinite(axis.length())) throw invalid
    return m.makeRotationAxis(axis.normalize(), (angle * Math.PI) / 180)
  }
  // COLLADA uses column vectors but serializes the rows of each matrix in order.
  if (values[12] || values[13] || values[14] || values[15] !== 1) throw invalid
  return m.fromArray(values).transpose()
}

export function readCollada(data: ArrayBuffer, warnings: string[]): Float32Array {
  const { root, ids } = documentData(data)
  const scene = only(only(root, 'scene'), 'instance_visual_scene')
  function resolve(ref: Element, tag: string) {
    const target = ids.get(local(ref.attrs.url))
    if (target?.tag !== tag) throw new ImportError(`Missing COLLADA ${tag} reference.`)
    return target
  }

  const output = new Triangles()
  const sketchUp = select(only(root, 'asset'), 'contributor').some((c) =>
    select(c, 'authoring_tool').some((tool) => /\bSketchUp\b/i.test(tool.text)),
  )
  const budget = { vertices: 0, triangles: 0, edges: false, twoSided: false, flipped: false }
  const meshes = new Map<Element, Mesh>()
  const active = new Set<Element>()
  const nodes = new Map<Element, { matrix: Matrix4; parts: Element[] }>()
  let placed = 0
  function place(el: Element, parent: Matrix4) {
    if (++placed > 100_000)
      throw new ImportError('This COLLADA scene is too complex. Export it with fewer instances.')
    if (el.tag === 'geometry') {
      let mesh = meshes.get(el)
      if (!mesh) {
        mesh = readGeometry(el, budget, sketchUp)
        meshes.set(el, mesh)
      }
      output.add(mesh.points, mesh.indices, parent)
      return
    }
    if (active.has(el) || active.size >= 64) throw new ImportError('Cyclic or deeply nested COLLADA nodes.')
    let node = nodes.get(el)
    if (!node) {
      node = { matrix: new Matrix4(), parts: [] }
      for (const child of el.children) {
        if (transforms.includes(child.tag)) node.matrix.multiply(transform(child))
        if (child.tag === 'node') node.parts.push(child)
        if (child.tag === 'instance_node') node.parts.push(resolve(child, 'node'))
        if (child.tag === 'instance_geometry') node.parts.push(resolve(child, 'geometry'))
      }
      nodes.set(el, node)
    }
    const world = parent.clone().multiply(node.matrix)
    const det = world.determinant()
    if (!det || !Number.isFinite(det) || !world.elements.every(Number.isFinite))
      throw new ImportError('A COLLADA node has zero scale or an invalid transformation.')
    active.add(el)
    for (const child of node.parts) place(child, world)
    active.delete(el)
  }

  place(resolve(scene, 'visual_scene'), basis(root))
  if (budget.twoSided)
    warnings.push('Removed matching back faces from a two-sided SketchUp export. Check the preview for gaps.')
  if (budget.flipped) warnings.push('Aligned reversed SketchUp faces with their stored normals.')
  if (budget.edges) warnings.push('Ignored COLLADA edges and lines, which have no printable thickness.')
  if (select(root, 'library_visual_scenes').flatMap((lib) => select(lib, 'visual_scene')).length > 1)
    warnings.push('Imported only the active COLLADA visual scene.')
  const result = output.finish()
  if (!result.length) throw new ImportError('The active COLLADA scene contains no mesh faces.')
  return result
}
