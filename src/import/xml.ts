import { SaxesParser } from 'saxes'
import { ImportError } from './formats'

export function millimetres(unit = 'millimeter') {
  switch (unit.toLowerCase()) {
    case 'micron':
    case 'micrometer':
      return 0.001
    case 'millimeter':
      return 1
    case 'centimeter':
      return 10
    case 'inch':
      return 25.4
    case 'foot':
    case 'feet':
      return 304.8
    case 'meter':
      return 1000
    default:
      throw new ImportError('Unsupported model units. Export in millimetres.')
  }
}

export type Attributes = Record<string, string>

interface Visitor {
  open(name: string, attrs: Attributes, parent: string | undefined): void
  close?(name: string): void
  text?(value: string, tag: string): void
}

/** SAX keeps the working set proportional to the geometry, not the XML node count. */
export function readXML(bytes: Uint8Array, visitor: Visitor) {
  const parser = new SaxesParser({ xmlns: false })
  const stack: string[] = []
  parser.on('doctype', () => {
    throw new ImportError('XML documents with a doctype are unsupported.')
  })
  parser.on('opentag', (tag) => {
    if (stack.length >= 128) throw new ImportError('Model XML is nested too deeply.')
    const name = tag.name.slice(tag.name.indexOf(':') + 1)
    visitor.open(name, tag.attributes, stack.at(-1))
    stack.push(name)
  })
  parser.on('closetag', () => {
    const tag = stack.pop()!
    visitor.close?.(tag)
  })
  if (visitor.text) parser.on('text', (value) => visitor.text!(value, stack[stack.length - 1]))
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const chunk = 256 * 1024
  for (let i = 0; i < bytes.length; i += chunk)
    parser.write(decoder.decode(bytes.subarray(i, i + chunk), { stream: true }))
  parser.write(decoder.decode()).close()
}
