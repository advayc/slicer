import type { BambuJob } from './index.ts'

export type PlateObject = BambuJob['objects'][number]
export const xml = '<?xml version="1.0" encoding="UTF-8"?>\n'
// Same compatibility tag as OrcaSlicer's 2d1163eb6f version.inc. The OrcaSlicer
// and Description tags record the actual slicer and the application packaging it.
export const compatibility = '02.08.01.55'

export function escapeXml(text: string) {
  return text
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/** Keep memory proportional to the vertex index, not the much larger XML.
 * Hash exact float32 triplets into an open-addressed table, checking all three
 * coordinates for equality. Each triangle retains its original winding. */
function* mesh(positions: Float32Array) {
  const count = positions.length / 3
  const table = new Uint32Array(2 ** Math.ceil(Math.log2(count * 1.5)))
  const mask = table.length - 1
  const indices = new Uint32Array(count)
  const bits = new Uint32Array(positions.buffer, positions.byteOffset, positions.length)
  let vertexCount = 0
  let chunk = '<mesh><vertices>'
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i],
      y = positions[i + 1],
      z = positions[i + 2]
    const hash =
      Math.imul(x ? bits[i] : 0, 73856093) ^
      Math.imul(y ? bits[i + 1] : 0, 19349663) ^
      Math.imul(z ? bits[i + 2] : 0, 83492791)
    let slot = (hash ^ (hash >>> 16)) & mask
    while (table[slot]) {
      const other = table[slot] - 1
      if (x === positions[other] && y === positions[other + 1] && z === positions[other + 2]) break
      slot = (slot + 1) & mask
    }
    if (!table[slot]) {
      table[slot] = i + 1
      indices[i / 3] = vertexCount++
      chunk += `<vertex x="${x}" y="${y}" z="${z}"/>`
      if (chunk.length >= 65536) {
        yield chunk
        chunk = ''
      }
    } else indices[i / 3] = indices[(table[slot] - 1) / 3]
  }
  yield chunk + '</vertices><triangles>'
  chunk = ''
  for (let i = 0; i < indices.length; i += 3) {
    chunk += `<triangle v1="${indices[i]}" v2="${indices[i + 1]}" v3="${indices[i + 2]}"/>`
    if (chunk.length >= 65536) {
      yield chunk
      chunk = ''
    }
  }
  yield chunk + '</triangles></mesh>'
}

export function* model(objects: PlateObject[], version: string) {
  yield `${xml}<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021">
  <metadata name="Application">BambuStudio-${compatibility}</metadata>
  <metadata name="OrcaSlicer">${escapeXml(version)}</metadata>
  <metadata name="BambuStudio:3mfVersion">1</metadata>
  <metadata name="Description">Sliced with OrcaSlicer via Muon3D. Packaged by Slicer.</metadata>
  <resources>`
  for (const [i, item] of objects.entries()) {
    yield `<object id="${i + 1}" type="model" name="${escapeXml(item.name)}">`
    yield* mesh(item.mesh.positions)
    yield '</object>'
  }
  yield '</resources><build>'
  for (let i = 1; i <= objects.length; i++) yield `<item objectid="${i}" printable="1"/>`
  yield '</build></model>'
}
