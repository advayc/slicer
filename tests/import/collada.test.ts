import { describe, expect, it } from 'vitest'
import { readCollada } from '../../src/import/collada'
import { parseModel } from '../../src/import/core'
import { encode, faces, points, tetrahedron, verify } from './helpers'

const input = '<input semantic="VERTEX" source="#vertices" offset="0"/>'
const triangles = `<triangles count="4">${input}<p>${faces.flat().join(' ')}</p></triangles>`
const instance = '<instance_geometry url="#part"/>'
const units = '<unit meter="0.001" name="millimeter"/><up_axis>Z_UP</up_axis>'
const sketchUp = '<contributor><authoring_tool>SketchUp 17.3</authoring_tool></contributor>' + units

function model({
  vertices = points,
  body = triangles,
  nodes = `<node>${instance}</node>`,
  asset = units,
  other = '',
} = {}) {
  return `<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
    <asset>${asset}</asset>
    <library_geometries><geometry id="part"><mesh>
      <source id="pos">
        <float_array id="xyz" count="${vertices.length * 3}">${vertices.flat().join(' ')}</float_array>
        <technique_common><accessor count="${vertices.length}" source="#xyz" stride="3">
          <param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/>
        </accessor></technique_common>
      </source>
      <vertices id="vertices"><input semantic="POSITION" source="#pos"/></vertices>
      ${body}
    </mesh></geometry></library_geometries>
    ${other}
    <library_visual_scenes><visual_scene id="main">${nodes}</visual_scene></library_visual_scenes>
    <scene><instance_visual_scene url="#main"/></scene>
  </COLLADA>`
}

function load(xml: string, warnings: string[] = []) {
  return readCollada(encode(xml), warnings)
}

describe('COLLADA static mesh import', () => {
  it('loads a DAE through the shared importer and validates the completed solid', async () => {
    const { positions, warnings } = await parseModel('bracket.DAE', encode(model()))
    expect([...positions]).toEqual(tetrahedron)
    expect(warnings).toEqual([])
    await expect(
      parseModel('edges.dae', encode(model({ body: `<lines count="1">${input}<p>1 2</p></lines>` }))),
    ).rejects.toThrow(/no mesh faces/)
  })

  it('converts the default metres and Y-up axes and honours X-up inch exports', () => {
    verify(load(model({ asset: '' })), [0, -4000, 0], [2000, 0, 3000], 4e9)
    const asset = '<unit meter="2.54e-2" name="inch"/><up_axis>X_UP</up_axis>'
    verify(load(model({ asset })), [-76.2, -101.6, 0], [0, 0, 50.8], 4 * 25.4 ** 3)
  })

  it('places only the active scene, retaining instanced, nested and mirrored components', () => {
    const warnings: string[] = []
    const other = `<library_visual_scenes>
        <visual_scene id="unused"><node>${instance}</node></visual_scene>
      </library_visual_scenes>
      <library_nodes><node id="component">
        <matrix>1 0 0 2  0 1 0 0  0 0 1 0  0 0 0 1</matrix>${instance}
      </node></library_nodes>`
    const nodes = `<node><translate>10 20 30</translate><rotate>0 0 1 90</rotate>
        <node><scale>-2 1 1</scale><instance_node url="#component"/></node></node>
      <node><translate>20 0 0</translate><instance_node url="#component"/></node>`
    const result = load(model({ other, nodes }), warnings)
    expect(result).toHaveLength(72)
    verify(result.subarray(0, 36), [7, 12, 30], [10, 16, 34], 8)
    verify(result.subarray(36), [22, 0, 0], [24, 3, 4], 4)
    expect(warnings.join()).toMatch(/active COLLADA/)
  })

  it('removes paired SketchUp back faces before correcting pre-reversed mirrored components', () => {
    const vertices = [...points, ...points]
    const normals = [
      [-1, -1, -1],
      [6, -1, -1],
      [-1, 6, -1],
      [-1, -1, 6],
    ]
    const source = `<source id="mat"><Name_array id="materials" count="0"/></source>
      <source id="normals"><float_array id="dir" count="24">${[...normals, ...normals.map((n) => n.map((v) => -v))].flat().join(' ')}</float_array>
        <technique_common><accessor count="8" source="#dir" stride="3">
          <param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/>
        </accessor></technique_common>
      </source>`
    const group = (polygons: number[][]) => `<polylist count="4">${input}
      <vcount>3 3 3 3</vcount><p>${polygons.flat().join(' ')}</p></polylist>`
    const body =
      group(faces.map(([a, b, c]) => [a, c, b])) + group(faces.map(([a, b, c]) => [b + 4, c + 4, a + 4]))
    const nodes = `<node><scale>-1 1 1</scale>${instance}</node>`
    const xml = model({ vertices, body, nodes, asset: sketchUp })
      .replace('<vertices', source + '<vertices')
      .replace('</vertices>', '<input semantic="NORMAL" source="#normals"/></vertices>')
    const warnings: string[] = []
    const result = load(xml, warnings)
    expect(result).toHaveLength(36)
    verify(result, [-2, 0, 0], [0, 3, 4], 4)
    expect(warnings.join()).toMatch(/back faces/)
    expect(warnings.join()).toMatch(/stored normals/)
  })

  it('keeps different SketchUp materials even when their face counts match', () => {
    const body = [faces.slice(0, 2), faces.slice(2)]
      .map((group) => `<triangles count="2">${input}<p>${group.flat().join(' ')}</p></triangles>`)
      .join('')
    const warnings: string[] = []
    expect([...load(model({ body, asset: sketchUp }), warnings)]).toEqual(tetrahedron)
    expect(warnings).toEqual([])
  })

  it('refuses a self-intersecting polygon instead of importing a partial surface', () => {
    const vertices = [
      [0, 0, 0],
      [3, 2, 0],
      [0, 1, 0],
      [2, 0, 0],
    ]
    const body = `<polygons count="1">${input}<p>0 1 2 3</p></polygons>`
    expect(() => load(model({ body, vertices }))).toThrow(/polygon/)
  })

  it('reads strided, padded parameters by position, input offsets, and split XML text', () => {
    const body = `<triangles count="4">
      <input semantic="NORMAL" source="#normals" offset="0"/>
      <input semantic="VERTEX" source="#vertices" offset="2"/>
      <p>${faces
        .flat()
        .map((i) => '0 0 ' + i)
        .join(' ')}</p></triangles>`
    const xml = model({ body })
      .replace(
        /<float_array.*<\/float_array>/,
        `<float_array id="xyz" count="17">
        0<!-- header --> ${points.map(([x, y, z]) => [x, 42, y, z].join(' ')).join(' ')}
      </float_array>`,
      )
      .replace('stride="3"', 'stride="4" offset="1"')
      .replace(
        /<param .*/,
        '<param name="ONE" type="float"/><param type="float"/><param name="TWO" type="float"/><param name="THREE" type="float"/>',
      )
      .replace(
        '<vertices',
        '<source id="normals"><float_array id="n" count="3">0 0 1</float_array></source><vertices',
      )
    expect([...load(xml)]).toEqual(tetrahedron)
  })

  it.each(['polygons', 'polylist'])('triangulates concave %s with outward winding', (type) => {
    const loop = [
      [0, 0],
      [3, 0],
      [3, 1],
      [1, 1],
      [1, 3],
      [0, 3],
    ]
    const vertices = [0, 2].flatMap((z) => loop.map(([x, y]) => [x, y, z]))
    const sides = loop.map((_, i) => {
      const j = (i + 1) % 6
      return [i, j, j + 6, i + 6]
    })
    const polygons = [[5, 4, 3, 2, 1, 0], [6, 7, 8, 9, 10, 11], ...sides]
    const data =
      type === 'polygons'
        ? polygons.map((f) => `<p>${f.join(' ')}</p>`).join('')
        : `<vcount>6 6 4 4 4 4 4 4</vcount><p>${polygons.flat().join(' ')}</p>`
    const body = `<${type} count="8">${input}${data}</${type}>`
    const result = load(model({ vertices, body }))
    expect(result).toHaveLength(20 * 9)
    verify(result, [0, 0, 0], [3, 3, 2], 10)
    for (let i = 0; i < result.length; i += 9) {
      const x = (result[i] + result[i + 3] + result[i + 6]) / 3
      const y = (result[i + 1] + result[i + 4] + result[i + 7]) / 3
      expect(x <= 1 || y <= 1).toBe(true)
    }
  })

  it('preserves winding in strips and fans, skips edges and ignores external appearances', () => {
    const body = `<tristrips count="1">${input}<p>2 1 0 3</p></tristrips>
      <trifans count="1">${input}<p>2 0 3 1</p></trifans>
      <lines count="1">${input}<p>1 2</p></lines>`
    const other =
      '<library_images><image id="img"><init_from>https://example.invalid/image.png</init_from></image></library_images>'
    const warnings: string[] = []
    verify(load(model({ body, other }), warnings), [0, 0, 0], [2, 3, 4], 4)
    expect(warnings.join()).toMatch(/edges/)
  })

  it.each([
    ['url="#part"', 'url="other.dae#part"', /external/],
    ['url="#part"', 'url="#missing"', /Missing/],
    ['source="#pos"', 'source="https://example.invalid#pos"', /external/],
    ['source="#vertices"', 'source="#wrong"', /vertex reference/],
    ['id="pos"', 'id="vertices"', /duplicate/],
    ['count="12"', 'count="13"', /Incomplete/],
    ['stride="3"', 'stride="4"', /accessor/],
    ['count="4" source', 'count="999999999" source', /too complex/],
    ['<p>0', '<p>4', /missing vertex/],
    ['<p>0', '<p>-1', /index/],
    ['<p>0', '<p>', /face sizes/],
    ['<triangles count="4"', '<triangles count="3"', /face sizes/],
    ['<node>', '<node><scale>1 0 1</scale>', /zero scale/],
    ['<node>', '<node><matrix>1 0 0 0 0 1 0 0 0 0 1 0 1 2 3 1</matrix>', /affine/],
    ['<node>', '<node><instance_node url="#component" proxy="other.dae#x"/>', /proxy/],
    ['<node>', '<node><asset><unit meter="1"/></asset>', /overrides/],
    ['<node>', '<node><instance_controller url="#rig"/>', /static meshes/],
    ['<node>', '<node><skew>0 1 2 3 4 5 6</skew>', /skew/],
    ['<node>', '<node id="loop"><instance_node url="#loop"/>', /Cyclic/],
    ['<scene>', '<library_animations><animation/></library_animations><scene>', /static meshes/],
    ['</geometry>', '<spline/></geometry>', /spline/],
    ['</mesh>', '<polygons count="1"><ph/></polygons></mesh>', /holes/],
    ['<unit meter="0.001"', '<unit meter="-1"', /units/],
    ['Z_UP', 'T_UP', /up axis/],
    ['<COLLADA', '<!DOCTYPE COLLADA><COLLADA', /doctype/],
  ] as const)('rejects invalid or unsupported data in %s replaced by %s', (from, to, error) => {
    expect(() => load(model().replace(from, to))).toThrow(error)
  })

  it('rejects incomplete polygon lists and excessive expansion of shared nodes', () => {
    const body = `<polylist count="1">${input}<vcount>4</vcount><p>0 2 1</p></polylist>`
    expect(() => load(model({ body }))).toThrow(/face sizes/)
    const chain = Array.from(
      { length: 20 },
      (_, i) => `<node id="n${i}">${i ? `<instance_node url="#n${i - 1}"/>`.repeat(2) : ''}</node>`,
    )
    const other = `<library_nodes>${chain.join('')}</library_nodes>`
    const nodes = `<node>${instance}<instance_node url="#n19"/></node>`
    expect(() => load(model({ other, nodes }))).toThrow(/too complex/)
  })
})
