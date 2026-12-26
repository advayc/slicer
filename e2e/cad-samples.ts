import { zipSync, strToU8 } from 'fflate'
import { readFile } from 'node:fs/promises'

// The same closed 12 × 16 × 5 mm part represented by independent encodings.
const vertices = [0, 5].flatMap((z) => [
  [0, 0, z],
  [12, 0, z],
  [12, 16, z],
  [0, 16, z],
])
const quads = [
  [0, 3, 2, 1],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [1, 2, 6, 5],
  [2, 3, 7, 6],
  [3, 0, 4, 7],
]

function dxf() {
  const faces = quads.flatMap((q) => [
    0,
    '3DFACE',
    8,
    'Solid',
    ...q.flatMap((idx, i) => {
      const [x, y, z] = vertices[idx]
      return [10 + i, x, 20 + i, y, 30 + i, z]
    }),
  ])
  return Buffer.from(
    [
      0,
      'SECTION',
      2,
      'HEADER',
      9,
      '$INSUNITS',
      70,
      4,
      0,
      'ENDSEC',
      0,
      'SECTION',
      2,
      'ENTITIES',
      ...faces,
      0,
      'ENDSEC',
      0,
      'EOF',
      '',
    ].join('\r\n'),
  )
}

function dae() {
  return Buffer.from(`<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
    <asset><unit meter="0.001"/><up_axis>Z_UP</up_axis></asset>
    <library_geometries><geometry id="box"><mesh>
      <source id="coords"><float_array id="xyz" count="24">${vertices.flat().join(' ')}</float_array>
        <technique_common><accessor count="8" source="#xyz" stride="3">
          <param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/>
        </accessor></technique_common></source>
      <vertices id="positions"><input semantic="POSITION" source="#coords"/></vertices>
      <polylist count="6"><input semantic="VERTEX" source="#positions" offset="0"/>
        <vcount>4 4 4 4 4 4</vcount><p>${quads.flat().join(' ')}</p>
      </polylist>
    </mesh></geometry></library_geometries>
    <library_visual_scenes><visual_scene id="main"><node><instance_geometry url="#box"/></node></visual_scene></library_visual_scenes>
    <scene><instance_visual_scene url="#main"/></scene></COLLADA>`)
}

async function freecad() {
  const xml = `<Document SchemaVersion="4" FileVersion="1"><Objects Count="1"><Object name="Box" type="Part::Box"/></Objects>
    <ObjectData Count="1"><Object name="Box"><Properties>
      <Property name="Visibility" type="App::PropertyBool"><Bool value="true"/></Property>
      <Property name="Shape" type="Part::PropertyPartShape"><Part file="Box.Shape.brp"/></Property>
    </Properties></Object></ObjectData></Document>`
  return Buffer.from(
    zipSync({
      'Document.xml': strToU8(xml),
      'Box.Shape.brp': await readFile(new URL('../tests/import/fixtures/box.brep', import.meta.url)),
    }),
  )
}

async function rhino() {
  const r = await (await import('rhino3dm')).default()
  const doc = new r.File3dm()
  const mesh = new r.Mesh()
  for (const [x, y, z] of vertices) mesh.vertices.add(x, y, z)
  for (const [a, b, c, d] of quads) mesh.faces.addFace(a, b, c, d)
  doc.objects.addMesh(mesh)
  return Buffer.from(doc.toByteArray())
}

export async function cadSamples() {
  const files = {
    'SketchUp.dae': dae(),
    'Polyface.dxf': dxf(),
    'FreeCAD.FCStd': await freecad(),
    'Rhino.3dm': await rhino(),
  }
  return Object.entries(files).map(([name, buffer]) => ({
    name,
    buffer,
    mimeType: 'application/octet-stream',
  }))
}

const triangles = quads.flatMap(([a, b, c, d]) => [
  [a, b, c],
  [a, c, d],
])

function meshExports() {
  const rows = vertices.map((v) => v.join(' ')).join('\n')
  const faces = triangles.map((f) => '3 ' + f.join(' ')).join('\n')
  const stl = Buffer.alloc(84 + triangles.length * 50)
  stl.writeUInt32LE(triangles.length, 80)
  triangles.forEach((f, i) =>
    f.flatMap((n) => vertices[n]).forEach((x, k) => stl.writeFloatLE(x, 96 + i * 50 + k * 4)),
  )
  const obj = [
    ...vertices.map((v) => 'v ' + v.join(' ')),
    ...quads.map((q) => 'f ' + q.map((n) => n + 1).join(' ')),
  ].join('\n')
  const amf = `<amf unit="millimeter"><object id="1"><mesh><vertices>${vertices
    .map(([x, y, z]) => `<vertex><coordinates><x>${x}</x><y>${y}</y><z>${z}</z></coordinates></vertex>`)
    .join('')}</vertices>
    <volume>${triangles.map(([a, b, c]) => `<triangle><v1>${a}</v1><v2>${b}</v2><v3>${c}</v3></triangle>`).join('')}</volume></mesh></object></amf>`
  const model = `<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter">
    <resources><object id="1" type="model"><mesh><vertices>${vertices
      .map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`)
      .join('')}</vertices><triangles>${triangles
      .map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`)
      .join('')}</triangles></mesh></object></resources>
    <build><item objectid="1"/></build></model>`
  return {
    stl,
    obj: Buffer.from(obj),
    amf: Buffer.from(amf),
    off: Buffer.from('OFF\n8 12 0\n' + rows + '\n' + faces + '\n'),
    ply: Buffer.from(
      [
        'ply',
        'format ascii 1.0',
        'element vertex 8',
        'property float x',
        'property float y',
        'property float z',
        'element face 12',
        'property list uchar int vertex_indices',
        'end_header',
        rows,
        faces,
        '',
      ].join('\n'),
    ),
    '3mf': Buffer.from(zipSync({ '3D/3dmodel.model': strToU8(model) })),
  }
}

function sceneExports() {
  // Convert the sample from Z-up millimetres to Y-up metres.
  const xyz = vertices.flatMap(([x, y, z]) => [x, z, -y].map((v) => v / 1000))
  const data = Buffer.concat([Buffer.from(new Float32Array(xyz).buffer), Buffer.from(triangles.flat())])
  const meta = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 8,
        type: 'VEC3',
        min: [0, 0, -0.016],
        max: [0.012, 0.005, 0],
      },
      { bufferView: 1, componentType: 5121, count: 36, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteLength: 96 },
      { buffer: 0, byteOffset: 96, byteLength: 36 },
    ],
    buffers: [{ byteLength: data.length }],
  }
  const json = JSON.stringify(meta)
  const padded = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4))
  const words = (...values: number[]) => Buffer.from(new Uint32Array(values).buffer)
  const glb = Buffer.concat([
    words(0x46546c67, 2, 28 + padded.length + data.length, padded.length, 0x4e4f534a),
    padded,
    words(data.length, 0x004e4942),
    data,
  ])
  const buffer = {
    byteLength: data.length,
    uri: 'data:application/octet-stream;base64,' + data.toString('base64'),
  }
  return { glb, gltf: Buffer.from(JSON.stringify({ ...meta, buffers: [buffer] })) }
}

export async function allExports() {
  const box = (ext: string) => readFile(new URL('../tests/import/fixtures/box.' + ext, import.meta.url))
  const [step, iges, brep] = await Promise.all(['step', 'iges', 'brep'].map(box))
  const stpz = Buffer.from(zipSync({ 'box.step': step }))
  const igz = Buffer.from(zipSync({ 'box.iges': iges }))
  const exports = {
    step,
    stp: step,
    p21: step,
    stpz,
    stepz: stpz,
    iges,
    igs: iges,
    igz,
    brep,
    brp: brep,
    ...meshExports(),
    ...sceneExports(),
  }
  const files = Object.entries(exports).map(([ext, buffer], index) => ({
    name: 'Part' + (index + 1) + '.' + ext,
    buffer,
    mimeType: 'application/octet-stream',
  }))
  return [...files, ...(await cadSamples())]
}
