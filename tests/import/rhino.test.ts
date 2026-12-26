import { it, expect, beforeAll } from 'vitest'
import rhino3dm, { type RhinoModule, type File3dm } from 'rhino3dm'
import { parseModel } from '../../src/import/core'
import { verify, faces, points, encode } from './helpers'

let r: RhinoModule
beforeAll(async () => {
  r = await rhino3dm()
})
function tetra() {
  const mesh = new r.Mesh()
  for (const [x, y, z] of points) mesh.vertices.add(x, y, z)
  for (const [a, b, c] of faces) mesh.faces.addFace(a, b, c)
  return mesh
}
const parse = (doc: File3dm) => parseModel('drawing.3DM', new Uint8Array(doc.toByteArray()).buffer)

it('reads a Rhino mesh in inches, excluding hidden content', async () => {
  const doc = new r.File3dm()
  doc.settings.modelUnitSystem = r.UnitSystem.Inches
  doc.objects.addMesh(tetra())
  const attributes = new r.ObjectAttributes()
  attributes.visible = false
  doc.objects.addMesh(tetra(), attributes)
  const { positions, warnings } = await parse(doc)
  verify(positions, [0, 0, 0], [50.8, 76.2, 101.6], 4 * 25.4 ** 3)
  expect(warnings.join(' ')).toContain('Hidden')
})
it('includes each Rhino block instance, preserves orientation and avoids duplicating the original', async () => {
  const doc = new r.File3dm()
  const id = doc.instanceDefinitions.add(
    'tetra',
    'unit',
    new r.Point3d(0, 0, 0),
    [tetra()],
    [new r.ObjectAttributes()],
  )
  doc.objects.addInstanceObject(id, { ...r.Transform.identity, M03: 10 })
  doc.objects.addInstanceObject(id, { ...r.Transform.identity, M00: -1, M03: 30 })
  const { positions } = await parse(doc)
  verify(positions, [10, 0, 0], [30, 3, 4], 8)
})
it('rejects missing surface meshes instead of returning a partial file', async () => {
  const doc = new r.File3dm()
  doc.objects.addMesh(tetra())
  const box = new r.BoundingBox(new r.Point3d(0, 0, 0), new r.Point3d(5, 5, 5))
  doc.objects.addBrep(r.Brep.createFromBox(box))
  await expect(parse(doc)).rejects.toThrow('render mesh')
  await expect(parseModel('broken.3dm', encode('bad'))).rejects.toThrow('3DM header')
})
