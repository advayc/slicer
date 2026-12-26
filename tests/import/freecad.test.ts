import { readFileSync } from 'node:fs'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { parseModel } from '../../src/import/core'
import { readFreeCAD } from '../../src/import/freecad'
import { verify } from './helpers'

const box = readFileSync(new URL('./fixtures/box.brep', import.meta.url), 'utf8')
const cache = 'Box.Shape.brp'

function project(xml: string, extra: Record<string, string> = {}) {
  const files = { 'Document.xml': xml, [cache]: box, ...extra }
  return new Uint8Array(
    zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)]))),
  ).buffer
}

function visibility(value: boolean) {
  return `<Property name="Visibility" type="App::PropertyBool"><Bool value="${value}"/></Property>`
}

function gui(name: string, value: boolean) {
  return {
    'GuiDocument.xml': `<Document SchemaVersion="1"><ViewProviderData Count="1">
    <ViewProvider name="${name}"><Properties>${visibility(value)}</Properties></ViewProvider>
  </ViewProviderData></Document>`,
  }
}

function shape(file: string) {
  return `<Property name="Shape" type="Part::PropertyPartShape"><Part file="${file}"/></Property>`
}

function document(...features: [name: string, type: string, properties: string][]) {
  const objects = features.map(([name, type]) => `<Object name="${name}" type="${type}"/>`)
  const data = features.map(
    ([name, , properties]) => `<Object name="${name}"><Properties>${properties}</Properties></Object>`,
  )
  return `<Document SchemaVersion="4" FileVersion="1">
    <Objects Count="${objects.length}">${objects.join('')}</Objects>
    <ObjectData Count="${data.length}">${data.join('')}</ObjectData>
  </Document>`
}

const single = document(['Box', 'Part::Box', visibility(true) + shape(cache)])
const body = document(
  [
    'Body',
    'PartDesign::Body',
    visibility(true) +
      shape('Body.Shape.brp') +
      '<Property name="Group" type="App::PropertyLinkList"><LinkList count="3"><Link value="Sketch"/><Link value="Pad"/><Link value="Pocket"/></LinkList></Property>' +
      '<Property name="Tip" type="App::PropertyLink"><Link value="Pocket"/></Property>' +
      '<Property name="Placement" type="App::PropertyPlacement"><PropertyPlacement Px="10" Py="0" Pz="0" Q0="0" Q1="0" Q2="0" Q3="1"/></Property>',
  ],
  ['Axis', 'App::Line', visibility(true)],
  ['Sketch', 'Sketcher::SketchObject', visibility(false) + shape('Sketch.Shape.brp')],
  ['Pad', 'PartDesign::Pad', visibility(false) + shape('Pad.Shape.brp')],
  ['Pocket', 'PartDesign::Pocket', visibility(true) + shape(cache)],
)

// A one-child compound, typical of a cut. OCCT counts topology records backwards.
const wrapped = box
  .replace('DBRep_DrawableShape\n', '')
  .replace('TShapes 34', 'TShapes 35')
  .replace(/^[+-].*\*$/gm, (line) =>
    line.replace(/([+-])(\d+)/g, (_, sign, index) => sign + (Number(index) + 1)),
  )
  .replace(/\+1 0\s*$/, 'Co\n\n1100000\n+2 0 *\n\n+1 0 ')

describe('FreeCAD saved solids', () => {
  it('reads a declared shape once and ignores scripts, other caches and display units', async () => {
    const xml = single.replace(
      '<Objects ',
      '<Properties><Property name="UnitSystem"><Integer value="2"/></Property></Properties><Objects ',
    )
    const { positions, warnings } = await parseModel(
      'box.FCStd',
      project(xml, {
        ...gui('Box', true),
        'PartShape.brp': box,
        'Macro.FCMacro': 'raise Exception()',
        'Box.Shape.Map.txt': 'not geometry',
      }),
    )
    expect(positions.length).toBe(108)
    verify(positions, [-4.5, 2.5, 3.75], [7.5, 18.5, 8.75], 960)
    expect(warnings.join(' ')).toMatch(/last saved.*not recomputed/i)
  })

  it('uses legacy GUI-only visibility and numbered cache names', async () => {
    const xml = document(['Box', 'Part::Feature', shape('PartShape.brp2')])
    const points = await readFreeCAD(project(xml, { ...gui('Box', true), 'PartShape.brp2': box }), [])
    verify(points, [-4.5, 2.5, 3.75], [7.5, 18.5, 8.75], 960)
  })

  it('accepts hidden inputs belonging to a single visible boolean result', async () => {
    const xml = document(
      ['Box', 'Part::Box', visibility(false) + shape('Old.brp')],
      ['Tool', 'Part::Cylinder', visibility(false) + shape('Tool.brp')],
      [
        'Cut',
        'Part::Cut',
        visibility(true) +
          shape(cache) +
          '<Property name="Base"><Link value="Box"/></Property><Property name="Tool"><Link value="Tool"/></Property>',
      ],
    )
    verify(await readFreeCAD(project(xml), []), [-4.5, 2.5, 3.75], [7.5, 18.5, 8.75], 960)
  })

  it('uses the placed body once, excluding its visible tip, hidden history and auxiliary geometry', async () => {
    const placed = wrapped
      .replace('Locations 0', 'Locations 1\n1\n1 0 0 10\n0 1 0 0\n0 0 1 0')
      .replace(/\+1 0\s*$/, '+1 1 ')
    const points = await readFreeCAD(
      project(body, {
        'Body.Shape.brp': placed,
        'Pad.Shape.brp': box,
        'Sketch.Shape.brp': 'not a solid',
      }),
      [],
    )
    expect(points.length).toBe(108)
    verify(points, [5.5, 2.5, 3.75], [17.5, 18.5, 8.75], 960)
  })

  it.each([
    ['missing visibility', single.replace(visibility(true), '')],
    ['hidden solid', single.replace(visibility(true), visibility(false))],
    ['duplicate shape', single.replace(shape(cache), shape(cache).repeat(2))],
    ['missing declaration', single.replace('Objects Count="1"', 'Objects Count="2"')],
    ['wrong cache type', single.replace('Part::PropertyPartShape', 'App::PropertyPythonObject')],
    [
      'dangling dependency',
      single.replace(shape(cache), shape(cache) + '<Property name="Base"><Link value="Missing"/></Property>'),
    ],
    ['missing cache', single.replace(cache, 'Missing.brp')],
    ['binary cache', single.replace(cache, 'Box.Shape.bin')],
    ['external URL', single.replace(cache, 'https://example.org/Box.brp')],
    ['traversal', single.replace(cache, '../Box.brp')],
    ['encoded path', single.replace(cache, '..%2FBox.brp')],
    [
      'external link',
      single.replace(
        shape(cache),
        shape(cache) + '<Property type="App::PropertyXLink"><XLink file="other.FCStd"/></Property>',
      ),
    ],
    ['stale shape', single.replace('type="Part::Box"', 'type="Part::Box" Touched="1"')],
    ['invalid shape', single.replace('type="Part::Box"', 'type="Part::Box" Invalid="1"')],
    [
      'suppression',
      single.replace(
        shape(cache),
        shape(cache) + '<Property name="Suppressed"><Bool value="true"/></Property>',
      ),
    ],
    ['unsupported schema', single.replace('SchemaVersion="4"', 'SchemaVersion="5"')],
    ['DOCTYPE', '<!DOCTYPE Document>' + single],
    [
      'two visible solids',
      document(
        ['Box', 'Part::Box', visibility(true) + shape(cache)],
        ['Other', 'Part::Feature', visibility(true) + shape(cache)],
      ),
    ],
    [
      'unrelated hidden solid',
      document(
        ['Box', 'Part::Box', visibility(true) + shape(cache)],
        ['Other', 'Part::Feature', visibility(false) + shape(cache)],
      ),
    ],
    ['hidden body', body.replace(visibility(true), visibility(false))],
    ['hidden tip', body.replace(visibility(true) + shape(cache), visibility(false) + shape(cache))],
    ['missing tip', body.replace('<Link value="Pocket"/></Property>', '<Link value="Unknown"/></Property>')],
    ['wrong tip', body.replace('<Link value="Pocket"/></Property>', '<Link value="Pad"/></Property>')],
    ['tip outside body', body.replace('<Link value="Pocket"/></LinkList>', '</LinkList>')],
    [
      'two visible features',
      body.replace(visibility(false) + shape('Pad.Shape.brp'), visibility(true) + shape('Pad.Shape.brp')),
    ],
  ])('rejects %s with a STEP fallback', async (_, xml) => {
    await expect(readFreeCAD(project(xml, { 'Body.Shape.brp': box }), [])).rejects.toThrow(/export.*STEP/)
  })

  it.each(['App::Part', 'App::Link', 'Assembly::AssemblyObject', 'Part::FeaturePython', 'Mesh::Feature'])(
    'rejects %s even if a valid solid is present',
    async (type) => {
      const xml = document(
        ['Box', 'Part::Box', visibility(true) + shape(cache)],
        ['Other', type, visibility(false)],
      )
      await expect(readFreeCAD(project(xml), [])).rejects.toThrow(/STEP/)
    },
  )

  it('never guesses visibility or substitutes an unrelated cache', async () => {
    await expect(readFreeCAD(project(single, gui('Box', false)), [])).rejects.toThrow(/STEP/)
    await expect(readFreeCAD(project(body), [])).rejects.toThrow(/STEP/)
    await expect(readFreeCAD(project(single, { 'box.shape.brp': box }), [])).rejects.toThrow(
      /Duplicate.*STEP/,
    )
  })

  it.each([
    ['binary', 'Open CASCADE Topology V4'],
    ['shell', box.replace('\nSo\n', '\nSh\n')],
    ['concatenated shapes', box.replace('\nSo\n', '\nSh\n') + box],
    ['two solids', box.replace('\nSo\n', '\nSo\n\n1100000\n+3 0 *\nSo\n')],
    ['two instances', wrapped.replace('+2 0 *\n\n+1 0 ', '+2 0 +2 1 *\n\n+1 0 ')],
    ['truncated', box.slice(0, -5)],
  ])('rejects a %s cache', async (_, brep) => {
    await expect(readFreeCAD(project(single, { [cache]: brep }), [])).rejects.toThrow(/one solid.*STEP/)
  })
})
