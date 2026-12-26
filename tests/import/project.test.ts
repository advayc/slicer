import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { parseModel } from '../../src/import/core'
import { encode, faces, points, tetrahedron, verify } from './helpers'

function zip(files: Record<string, string>) {
  return new Uint8Array(
    zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)]))),
  ).buffer
}

const tetra = `<object id="1"><mesh><vertices>${points
  .map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`)
  .join('')}</vertices><triangles>${faces
  .map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`)
  .join('')}</triangles></mesh></object>`

function model(resources = tetra, build = '<item objectid="1"/>', unit = 'millimeter') {
  return `<model unit="${unit}" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">
    <resources>${resources}</resources><build>${build}</build></model>`
}

function parse3MF(xml: string, extra: Record<string, string> = {}) {
  return parseModel('assembly.3mf', zip({ '3D/3dmodel.model': xml, ...extra }))
}

describe('3MF projects', () => {
  it('honors build transforms, reflection, units and nested components', async () => {
    const objects =
      tetra +
      '<object id="2"><components><component objectid="1" transform="0 1 0 -1 0 0 0 0 1 10 0 0"/></components></object>' +
      '<object id="3"><components><component objectid="2" transform="-1 0 0 0 1 0 0 0 1 0 2 0"/></components></object>'
    const items =
      '<item objectid="3" transform="1 0 0 0 1 0 0 0 1 20 0 0"/><item printable="0" objectid="1"/>'
    const { positions } = await parse3MF(model(objects, items, 'inch'))
    expect(positions.length).toBe(36)
    verify(positions, [254, 50.8, 0], [330.2, 101.6, 101.6], 4 * 25.4 ** 3)
  })

  it('selects the root through OPC relationships and places external parts exactly once', async () => {
    const root = model(
      '<object id="2"><components><component p:path="/3D/Objects/Part.model" objectid="1"/></components></object>',
      '<item objectid="2" transform="1 0 0 0 1 0 0 0 1 1 0 0"/>',
      'centimeter',
    )
    const { positions } = await parse3MF(model(), {
      '_rels/.rels':
        '<Relationships><Relationship Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="/3D/Root.model"/></Relationships>',
      '3D/Root.model': root,
      '3D/Objects/Part.model': model(tetra, '<item objectid="1"/><item objectid="1"/>', 'centimeter'),
    })
    expect(positions.length).toBe(36)
    verify(positions, [10, 0, 0], [30, 30, 40], 4000)
  })

  it('rejects mixed-unit references instead of guessing the assembly scale or translation', async () => {
    const item = '<item objectid="1" p:path="/3D/sub.model" transform="1 0 0 0 1 0 0 0 1 10 0 0"/>'
    const sub = { '3D/sub.model': model(tetra, '', 'millimeter') }
    await expect(parse3MF(model('', item, 'inch'), sub)).rejects.toThrow(/different units/)
    const assembly =
      '<object id="2"><components><component objectid="1" p:path="/3D/sub.model"/></components></object>'
    await expect(parse3MF(model(assembly, '<item objectid="2"/>', 'inch'), sub)).rejects.toThrow(
      /different units/,
    )
    const result = await parse3MF(model(), { '3D/unreferenced.model': model(tetra, '', 'inch') })
    verify(result.positions, [0, 0, 0], [2, 3, 4], 4)
  })

  it('keeps same-unit cross-file translations in the specified unit', async () => {
    const item = '<item objectid="1" p:path="/3D/Sub.model" transform="1 0 0 0 1 0 0 0 1 10 0 0"/>'
    const sub = { '3D/sub.model': model(tetra, '', 'inch') }
    const { positions } = await parse3MF(model('', item, 'inch'), sub)
    verify(positions, [254, 0, 0], [304.8, 76.2, 101.6], 4 * 25.4 ** 3)
    await expect(parse3MF(model(), { '3d/3DMODEL.MODEL': model() })).rejects.toThrow(/Duplicate file/)
  })

  it('skips flagged modifier volumes inside external assemblies and disallows deeper file references', async () => {
    const root = model('', '<item p:path="/3D/sub.model" objectid="7"/>')
    const meshes = tetra + tetra.replace('id="1"', 'id="2"')
    const children =
      '<object id="7"><components><component objectid="1"/><component objectid="2"/></components></object>'
    const { positions } = await parse3MF(root, {
      '3D/sub.model': model(meshes + children, ''),
      'Metadata/model_settings.config':
        '<config><object id="7"><part id="1" subtype="normal_part"/><part id="2" subtype="modifier_part"/></object></config>',
    })
    expect([...positions]).toEqual(tetrahedron)
    const nested =
      '<object id="7"><components><component p:path="/3D/other.model" objectid="1"/></components></object>'
    await expect(
      parse3MF(root, {
        '3D/sub.model': model(nested, ''),
        '3D/other.model': model(tetra, ''),
      }),
    ).rejects.toThrow(/nested file references/)
  })

  it('keeps repeated instances but skips Bambu modifier volumes, project scripts and unused resources', async () => {
    const root = model(
      '<object id="7"><components><component p:path="/3D/Objects/o.model" objectid="1"/>' +
        '<component p:path="/3D/Objects/o.model" objectid="2"/></components></object>',
      '<item objectid="7"/><item objectid="7" transform="1 0 0 0 1 0 0 0 1 16 0 0"/>',
    )
    const { positions, warnings } = await parse3MF(root, {
      '3D/Objects/o.model': model(tetra + tetra.replace('id="1"', 'id="2"'), ''),
      'Metadata/model_settings.config':
        '<config><object id="7"><part id="1" subtype="normal_part"/><part id="2" subtype="modifier_part"/></object></config>',
      'Metadata/plate_1.gcode': 'not geometry',
    })
    expect(positions.length).toBe(72)
    expect(warnings.join(' ')).toMatch(/geometry only/)
    verify(positions, [0, 0, 0], [18, 3, 4], 8)
  })

  it('rejects conflicting modifier IDs in multiple component files', async () => {
    const root = model(
      '<object id="7"><components><component p:path="/3D/A.model" objectid="1"/>' +
        '<component p:path="/3D/B.model" objectid="1"/></components></object>',
      '<item objectid="7"/>',
    )
    await expect(
      parse3MF(root, {
        '3D/A.model': model(tetra, ''),
        '3D/B.model': model(tetra, ''),
        'Metadata/model_settings.config':
          '<config><object id="7"><part id="1" subtype="modifier_part"/></object></config>',
      }),
    ).rejects.toThrow(/ambiguous modifier/)
  })

  it('rejects unprintable or ambiguous packages', async () => {
    const config = (value: string) => ({ 'Metadata/model_settings.config': '<config>' + value + '</config>' })
    await expect(parse3MF(model(), config('<part id="2" subtype="negative_part"/>'))).rejects.toThrow(
      /negative parts/,
    )
    const prusa = {
      'Metadata/Slic3r_PE_model.config':
        '<config><object id="1"><volume firstid="0" lastid="3"><metadata key="modifier" value="1"/></volume></object></config>',
    }
    await expect(parse3MF(model(), prusa)).rejects.toThrow(/slicer-specific/)
    await expect(parse3MF(model(), config('<plate/><plate/>'))).rejects.toThrow(/multiple plates/)
    await expect(parse3MF(model(tetra, '<item objectid="1" printable="false"/>'))).rejects.toThrow(
      /no printable/,
    )
    await expect(parse3MF(model(tetra, '<item objectid="4"/>'))).rejects.toThrow(/missing object/)
    await expect(
      parse3MF(model('<object id="1"><components><component objectid="1"/></components></object>')),
    ).rejects.toThrow(/Cyclic/)
    await expect(parse3MF('<!DOCTYPE model>' + model())).rejects.toThrow(/doctype/)
    await expect(parse3MF(model(tetra, '<item objectid="1" p:path="../other.model"/>'))).rejects.toThrow(
      /path/,
    )
    await expect(
      parse3MF(model(tetra, '<item objectid="1" p:path="https://example.com/model"/>')),
    ).rejects.toThrow(/path/)
    await expect(
      parse3MF(model(tetra, '<item objectid="1" transform="0 0 0 0 0 0 0 0 0 0 0 0"/>')),
    ).rejects.toThrow(/zero scale/)
    await expect(parse3MF(model(tetra.replace('v1="0"', 'v1="44"')))).rejects.toThrow(/missing vertex/)
  })

  it('rejects malformed or oversized expanded data before inflating', async () => {
    // A real archive with a dishonest central directory must not allocate its declared output.
    const data = zip({ '3D/3dmodel.model': model() })
    const view = new DataView(data)
    const centralOffset = view.getUint32(data.byteLength - 6, true)
    view.setUint32(centralOffset + 24, 300 * 1024 * 1024, true)
    await expect(parseModel('oversize.3mf', data)).rejects.toThrow()
  })
})

const amfObject = `<object id="1"><mesh><vertices>${points
  .map(([x, y, z]) => `<vertex><coordinates><x>${x}</x><y>${y}</y><z>${z}</z></coordinates></vertex>`)
  .join('')}</vertices><volume>${faces
  .map(([a, b, c]) => `<triangle><v1>${a}</v1><v2>${b}</v2><v3>${c}</v3></triangle>`)
  .join('')}</volume></mesh></object>`

describe('AMF', () => {
  it('loads plain triangular AMF', async () => {
    const { positions } = await parseModel('test.amf', encode('<amf>' + amfObject + '</amf>'))
    expect([...positions]).toEqual(tetrahedron)
  })
  it('applies zipped nested constellation rotation then translation', async () => {
    const xml =
      '<amf unit="inch">' +
      amfObject +
      '<constellation id="2"><instance objectid="1"><rz>90</rz><deltax>3</deltax></instance></constellation>' +
      '<constellation id="3"><instance objectid="2"><deltay>2</deltay></instance></constellation></amf>'
    const { positions } = await parseModel('test.amf', zip({ 'test.amf': xml }))
    verify(positions, [0, 50.8, 0], [76.2, 101.6, 101.6], 4 * 25.4 ** 3)
  })
})
