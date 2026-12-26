import rhino3dm, { type File3dmObject, type Mesh } from 'rhino3dm'
import wasmURL from 'rhino3dm/rhino3dm.wasm?url'
import { Matrix4 } from 'three/src/math/Matrix4.js'
import { ImportError, maxTriangles } from './formats'
import { checkCount, Triangles } from './geometry'

const noMesh =
  'This Rhino model has a surface without a saved render mesh. Save it with render meshes or export STEP or STL.'
const badBlock =
  'This Rhino block is linked, incomplete or too deeply nested. Explode the block and export STEP or STL.'

// The worker only reads geometry and document tables. No render materials,
// textures, linked files, plug-ins or script data are opened.
export async function readRhino(data: ArrayBuffer, warnings: string[]) {
  if (new TextDecoder().decode(data.slice(0, 24)) !== '3D Geometry File Format ')
    throw new ImportError('Invalid Rhino 3DM header.')
  const r = await rhino3dm(import.meta.env.SSR ? {} : { locateFile: () => wasmURL })
  const doc = r.File3dm.fromByteArray(new Uint8Array(data))
  if (!doc) throw new ImportError('Cannot read this 3DM document. Export a STEP or STL from Rhino.')
  try {
    const units = doc.settings.modelUnitSystem
    if (units === r.UnitSystem.None || units === r.UnitSystem.Unset || units === r.UnitSystem.CustomUnits)
      throw new ImportError('Set the Rhino document units to millimeters before saving.')
    const scale = r.RhinoMath.unitScale(units, r.UnitSystem.Millimeters)
    if (!Number.isFinite(scale) || scale <= 0) throw new ImportError('Unknown Rhino document units.')
    const world = new Matrix4().makeScale(scale, scale, scale)
    const objects = doc.objects,
      layers = doc.layers
    const triangles = new Triangles()
    const visibility = new Map<number, boolean>()
    const trail = new Set<string>()
    let placements = 0,
      facesRead = 0,
      hidden = false,
      drawing = false
    checkCount(objects.count, 100000)
    function visible(index: number) {
      if (index < 0) return true
      if (visibility.has(index)) return visibility.get(index)!
      let item = layers.findIndex(index),
        depth = 0
      while (item?.isVisible && item.parentLayerId !== '00000000-0000-0000-0000-000000000000') {
        if (++depth > 64) throw new ImportError('Invalid Rhino layer hierarchy.')
        item = layers.findId(item.parentLayerId)
      }
      if (!item) throw new ImportError('A Rhino object refers to a missing layer. Export STEP or STL.')
      visibility.set(index, item.isVisible)
      return item.isVisible
    }
    function addMesh(mesh: Mesh | undefined, transform: Matrix4) {
      if (!mesh || !mesh.faces.count) throw new ImportError(noMesh)
      const vertices = mesh.vertices,
        faces = mesh.faces
      checkCount(vertices.count, maxTriangles * 3)
      checkCount(facesRead + faces.count)
      const indices: number[] = []
      for (let i = 0; i < faces.count; i++) {
        const { A, B, C, D } = faces.getFace(i)
        indices.push(A, B, C)
        if (C !== D) indices.push(A, C, D)
      }
      facesRead += indices.length / 3
      checkCount(facesRead)
      triangles.add(vertices.toFloatArray(), indices, transform)
    }
    function draw(object: File3dmObject, transform: Matrix4, definition = false) {
      if (!object) throw new ImportError(badBlock)
      const attr = object.attributes
      if (!definition && attr.isInstanceDefinitionObject) return
      if (
        !attr.visible ||
        attr.mode === r.ObjectMode.Hidden ||
        attr.space === r.ActiveSpace.PageSpace ||
        !visible(attr.layerIndex)
      ) {
        hidden = true
        return
      }
      checkCount(++placements, 100000)
      const geo = object.geometry
      if (!geo) throw new ImportError(noMesh)
      if (geo instanceof r.Mesh) addMesh(geo, transform)
      else if (geo instanceof r.Brep) {
        const faces = geo.faces
        if (!faces.count) throw new ImportError(noMesh)
        checkCount(faces.count)
        for (let i = 0; i < faces.count; i++) addMesh(faces.get(i).getMesh(r.MeshType.Render), transform)
      } else if (geo instanceof r.Extrusion) addMesh(geo.getMesh(r.MeshType.Render), transform)
      else if (geo instanceof r.InstanceReferenceGeometry) {
        const id = geo.parentIdefId
        if (trail.has(id) || trail.size >= 48) throw new ImportError(badBlock)
        const block = doc.instanceDefinitions.findId(id)
        if (!block || block.isLinkedType) throw new ImportError(badBlock)
        const matrix = new Matrix4().fromArray(r.Transform.toDoubleArray(geo.xform, false))
        if (
          !matrix.elements.every(Number.isFinite) ||
          !matrix.determinant() ||
          matrix.elements[3] ||
          matrix.elements[7] ||
          matrix.elements[11] ||
          matrix.elements[15] !== 1
        )
          throw new ImportError(badBlock)
        const local = transform.clone().multiply(matrix)
        const ids = block.getObjectIds()
        if (!ids.length) throw new ImportError(badBlock)
        trail.add(id)
        for (const child of ids) draw(objects.findId(child), local, true)
        trail.delete(id)
      } else if (
        [
          r.ObjectType.Point,
          r.ObjectType.PointSet,
          r.ObjectType.Curve,
          r.ObjectType.Light,
          r.ObjectType.Annotation,
          r.ObjectType.TextDot,
          r.ObjectType.Hatch,
          r.ObjectType.Detail,
          r.ObjectType.ClipPlane,
        ].includes(geo.objectType)
      ) {
        drawing = true
      } else
        throw new ImportError(
          'This 3DM has unsupported geometry. Convert it to a mesh in Rhino or export STEP or STL.',
        )
    }
    for (const item of objects) draw(item, world)
    if (!facesRead)
      throw new ImportError('The 3DM file has no visible meshes. Export a closed solid or mesh.')
    if (hidden) warnings.push('Hidden objects and page layouts were skipped.')
    if (drawing) warnings.push('Rhino curves, annotations and other non-solid drawing elements were skipped.')
    return triangles.finish()
  } finally {
    // Embind exposes delete even though this release omits it from the declarations.
    ;(doc as unknown as { delete(): void }).delete()
  }
}
