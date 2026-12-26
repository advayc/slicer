import init from 'occt-import-js'
import wasmURL from 'occt-import-js/dist/occt-import-js.wasm?url'
import { ImportError, maxBytes } from './formats'
import { Triangles } from './geometry'
import { archive } from './archive'

async function unpack(format: string, data: ArrayBuffer): Promise<Uint8Array> {
  const raw = new Uint8Array(data)
  if (!format.endsWith('z')) return raw
  if (raw[0] === 0x1f && raw[1] === 0x8b) {
    // Some exporters use a gzip stream instead of a ZIP container. Limit the actual
    // decoded bytes rather than trusting the file's advertised decompressed length.
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))
    const reader = stream.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > maxBytes) {
        await reader.cancel()
        throw new ImportError('Expanded CAD file exceeds 100 MiB.')
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(size)
    let at = 0
    for (const chunk of chunks) {
      bytes.set(chunk, at)
      at += chunk.length
    }
    return bytes
  }
  const pattern = format === 'igz' ? /\.(iges|igs)$/ : /\.(step|stp|p21)$/
  const files = archive(
    data,
    (name) => pattern.test(name) && !name.startsWith('__macosx/'),
    maxBytes / 1024 ** 2,
  )
  if (files.size !== 1) throw new ImportError('Choose a compressed file with exactly one CAD model.')
  return [...files.values()][0]
}

export async function readCAD(format: string, data: ArrayBuffer) {
  const content = await unpack(format, data)
  // Node uses OCCT's sibling WASM file. Vite emits a hashed, same-origin URL for browsers.
  const occt = await init(import.meta.env.SSR ? {} : { locateFile: () => wasmURL }).catch(() => {
    throw new ImportError('Could not load the CAD reader. Reconnect and retry or export an STL.')
  })
  const read = format.startsWith('ig')
    ? occt.ReadIgesFile
    : format.startsWith('br')
      ? occt.ReadBrepFile
      : occt.ReadStepFile
  const result = read(content, {
    linearUnit: 'millimeter',
    linearDeflectionType: 'absolute_value',
    linearDeflection: 0.025,
    angularDeflection: 0.15,
  })
  if (!result.success || !result.meshes?.length)
    throw new ImportError('No solid CAD geometry found. Export a solid body instead of sketches or curves.')
  const output = new Triangles()
  // OCCT has already applied assembly placements to each mesh's positions.
  for (const mesh of result.meshes) output.add(mesh.attributes.position.array, mesh.index.array)
  return output.finish()
}
