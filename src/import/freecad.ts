import { archive, archivePath } from './archive'
import { readCAD } from './cad'
import { ImportError, maxBytes } from './formats'
import { readXML } from './xml'

interface Feature {
  name: string
  type: string
  inputs: Set<Feature>
  visible?: boolean
  tip?: string
  shape?: string
  group?: Set<string>
}

// Reference geometry can be marked visible even when its parent Origin is hidden.
const reference =
  /^(App::(Origin|Line|Plane|Point)|Sketcher::SketchObject|Part::Datum(Plane|Line|Point|CoordinateSystem))$/
const part =
  /^Part::(Feature|Box|Cylinder|Sphere|Cone|Torus|Wedge|Prism|Ellipsoid|Cut|Fuse|Common|MultiFuse|MultiCommon|Fillet|Chamfer|Extrusion|Revolution|Loft|Sweep|Mirroring|Thickness|Offset)$/
const design =
  /^PartDesign::(Body|Feature|Pad|Pocket|Revolution|Groove|Hole|Fillet|Chamfer|Draft|Thickness|Mirrored|PolarPattern|LinearPattern|MultiTransform|Scaled|(?:Additive|Subtractive)(Box|Cylinder|Sphere|Cone|Torus|Wedge|Prism|Ellipsoid|Loft|Pipe|Helix))$/

function invalid(): never {
  throw new ImportError('Missing or ambiguous FreeCAD object data.')
}

/** Join declarations, properties and legacy GUI visibility by internal object name, never label. */
function readObjects(bytes: Uint8Array, objects: Map<string, Feature>, gui: boolean) {
  const record = gui ? 'ViewProvider' : 'Object'
  const section = gui ? 'ViewProviderData' : 'ObjectData'
  const seen = new Set<string>()
  let current: Feature | undefined
  let property = ''
  let expected: number | undefined
  let hasVisibility = false
  let depth = 0
  readXML(bytes, {
    open(tag, a, parent) {
      depth++
      if (depth === 1) {
        if (
          tag !== 'Document' ||
          a.SchemaVersion !== (gui ? '1' : '4') ||
          (a.FileVersion && a.FileVersion !== '1')
        )
          throw new ImportError('Unsupported FreeCAD document version.')
      }
      if (
        tag.startsWith('XLink') ||
        a.type?.startsWith('App::PropertyXLink') ||
        a.type?.startsWith('App::LinkExtension') ||
        (tag.startsWith('Link') && (a.file || a.doc || a.document))
      )
        throw new ImportError('Linked FreeCAD documents are unsupported.')
      if (!gui && current && (tag === 'Link' || tag === 'LinkSub')) {
        const name = a.obj || a.value
        if (name) {
          const input = objects.get(name)
          if (!input) invalid()
          current.inputs.add(input)
        }
      }

      if (depth === 2 && (tag === section || (!gui && tag === 'Objects'))) {
        expected = a.Count === undefined ? undefined : Number(a.Count)
      } else if (!gui && tag === 'Object' && parent === 'Objects' && depth === 3) {
        const { name, type } = a
        if (!name || objects.has(name) || objects.size >= 4096) invalid()
        if (!reference.test(type) && !part.test(type) && !design.test(type))
          throw new ImportError('FreeCAD assemblies, links and custom objects are unsupported.')
        if (a.Touched || a.Invalid || a.Error || a.Freeze)
          throw new ImportError('Recompute the FreeCAD document and save it again.')
        objects.set(name, { name, type, inputs: new Set() })
      } else if (tag === record && depth === 3 && parent === section) {
        current = objects.get(a.name)
        if (!current || seen.has(a.name)) invalid()
        seen.add(a.name)
        hasVisibility = false
      } else if (current && tag === 'Property' && depth === 5 && parent === 'Properties') {
        property = a.name
        if (!gui && property === 'Shape' && a.type !== 'Part::PropertyPartShape') invalid()
        if (property === 'Group' && !gui) {
          if (current.group) invalid()
          current.group = new Set()
        }
      } else if (current && depth === 6 && parent === 'Property') {
        if (property === 'Visibility') {
          if (hasVisibility || tag !== 'Bool' || !/^(true|false|1|0)$/i.test(a.value)) invalid()
          const visible = /^(true|1)$/i.test(a.value)
          if (current.visible !== undefined && visible !== current.visible) invalid()
          current.visible = visible
          hasVisibility = true
        } else if (!gui && property === 'Shape' && tag === 'Part') {
          if (current.shape || !a.file || !/^[\w.-]+\.(brp\d*|brep)$/i.test(a.file))
            throw new ImportError('FreeCAD requires a saved text BREP shape.')
          current.shape = archivePath(a.file)
        } else if (!gui && property === 'Tip') {
          if (tag !== 'Link' || current.tip || !a.value) invalid()
          current.tip = a.value
        } else if (!gui && property === 'Suppressed' && !/^(false|0)$/i.test(a.value)) {
          throw new ImportError('Suppressed FreeCAD features are unsupported.')
        }
      } else if (
        !gui &&
        current?.group &&
        property === 'Group' &&
        depth === 7 &&
        tag === 'Link' &&
        parent === 'LinkList'
      ) {
        if (!objects.has(a.value) || current.group.has(a.value)) invalid()
        current.group.add(a.value)
      }
    },
    close(tag) {
      if (depth === 5 && tag === 'Property') property = ''
      if (depth === 3 && tag === record) current = undefined
      if (depth === 2 && expected !== undefined) {
        if (expected !== (tag === 'Objects' ? objects.size : seen.size)) invalid()
        expected = undefined
      }
      depth--
    },
  })
  if (!gui && seen.size !== objects.size) invalid()
}

function savedShape(data: ArrayBuffer) {
  const files = archive(data, (name) => name === 'document.xml' || name === 'guidocument.xml', 32)
  const doc = files.get('document.xml')
  const gui = files.get('guidocument.xml')
  if (!doc) invalid()
  const objects = new Map<string, Feature>()
  readObjects(doc, objects, false)
  if (gui) readObjects(gui, objects, true)

  const features = [...objects.values()].filter((o) => !reference.test(o.type))
  if (features.some((o) => o.visible === undefined)) invalid()
  const visible = features.filter((o) => o.visible)
  const bodies = features.filter((o) => o.type === 'PartDesign::Body')
  const [body] = bodies
  if (body) {
    // Body.Shape already includes the Tip geometry and the body's placement.
    // Importing the tip separately would duplicate the part or lose its placement.
    const tip = body.tip && objects.get(body.tip)
    if (
      bodies.length !== 1 ||
      !body.visible ||
      !tip ||
      tip === body ||
      !tip.visible ||
      !design.test(tip.type) ||
      !body.group?.has(tip.name) ||
      visible.length !== 2
    )
      throw new ImportError('FreeCAD requires one visible body with its final feature visible.')
  } else if (visible.length !== 1) {
    throw new ImportError('FreeCAD requires one visible solid.')
  }
  // Hidden construction history is normal. A separate hidden model is ambiguous.
  const selected = body ?? visible[0]
  const history = new Set([selected])
  for (const feature of history) {
    for (const input of feature.inputs) history.add(input)
  }
  if (features.some((feature) => !history.has(feature))) invalid()
  const path = selected.shape
  if (!path) invalid()
  // Inflate only the selected cache. A long feature history may contain many full copies.
  const shape = archive(data, (name) => name === path, maxBytes / 1024 ** 2).get(path)
  if (!shape?.length) throw new ImportError('Missing FreeCAD shape cache.')
  return shape
}

/** OCCT ASCII BREP numbers shapes backwards. Accept one solid (So), optionally
 * wrapped in a compound (Co) whose only child is that solid, as in PartDesign cuts. */
function singleSolid(bytes: Uint8Array) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (!/^(?:DBRep_DrawableShape)?\s*CASCADE Topology V[123],/.test(text)) return false
  const table = text.indexOf('\nTShapes ')
  if (table < 0 || table !== text.lastIndexOf('\nTShapes ')) return false
  const solid = text.indexOf('\nSo')
  if (solid <= table || solid !== text.lastIndexOf('\nSo')) return false
  return /^So\s+[01]{7}\s+(?:[+-]\d+\s+\d+\s+)+\*\s+(?:Co\s+[01]{7}\s+\+2\s+\d+\s+\*\s+)?\+1\s+\d+\s*$/.test(
    text.slice(solid + 1),
  )
}

export async function readFreeCAD(data: ArrayBuffer, warnings: string[]): Promise<Float32Array> {
  try {
    const shape = savedShape(data)
    if (!singleSolid(shape)) throw new ImportError('The saved FreeCAD shape must contain one solid.')
    const buffer =
      shape.buffer instanceof ArrayBuffer && shape.byteLength === shape.buffer.byteLength
        ? shape.buffer
        : shape.slice().buffer
    const points = await readCAD('brep', buffer)
    warnings.push('Imported the last saved FreeCAD solid. Features and expressions were not recomputed.')
    return points
  } catch (error) {
    const reason = error instanceof ImportError ? error.message : 'Could not read this FreeCAD document.'
    throw new ImportError(`${reason} In FreeCAD, select the finished solid and export it as STEP.`)
  }
}
