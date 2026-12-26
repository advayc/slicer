import { md5 } from '@noble/hashes/legacy.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { strToU8, Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import type { BambuJob } from './index.ts'
import { describe, modelSettings, sliceInfo } from './metadata.ts'
import { model, xml } from './model.ts'
import { previews } from './preview.ts'

const types = `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="png" ContentType="image/png"/>
 <Default Extension="gcode" ContentType="text/x.gcode"/>
 <Default Extension="md5" ContentType="text/plain"/>
 <Default Extension="json" ContentType="application/json"/>
 <Default Extension="config" ContentType="application/xml"/>
 <Override PartName="/Metadata/project_settings.config" ContentType="application/json"/>
</Types>`
const packageNs = 'http://schemas.openxmlformats.org/package/2006/relationships'
const bambuNs = 'http://schemas.bambulab.com/package/2021'
function relationships(entries: string[][]) {
  return `${xml}<Relationships xmlns="${packageNs}">
${entries.map(([target, type], i) => ` <Relationship Target="/${target}" Id="rel-${i + 1}" Type="${type}"/>`).join('\n')}
</Relationships>`
}

/** Bambu Studio / OrcaSlicer single-plate package. Stream entries to avoid
 * constructing a second, uncompressed copy of the model or the G-code. */
export function buildPackage(job: BambuJob) {
  const details = describe(job)
  const images = previews(job.objects, details.labels, details.color, details.area)
  const parts: Uint8Array[] = []
  const zip = new Zip((error, chunk) => {
    if (error) throw error
    parts.push(chunk)
  })
  function add(path: string, data: string | Uint8Array) {
    const file = path.endsWith('.png') ? new ZipPassThrough(path) : new ZipDeflate(path, { level: 4 })
    zip.add(file)
    if (typeof data === 'string') file.push(strToU8(data), true)
    else {
      const step = 1024 * 1024
      for (let i = 0; i < data.length; i += step)
        file.push(data.subarray(i, i + step), i + step >= data.length)
    }
  }
  add('[Content_Types].xml', types)
  add(
    '_rels/.rels',
    relationships([
      ['3D/3dmodel.model', 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel'],
      ['Metadata/plate_1.png', packageNs + '/metadata/thumbnail'],
      ['Metadata/plate_1.png', bambuNs + '/cover-thumbnail-middle'],
      ['Metadata/plate_1_small.png', bambuNs + '/cover-thumbnail-small'],
    ]),
  )
  add('Metadata/plate_1.png', images.plate)
  add('Metadata/plate_1_small.png', images.thumbnail)
  add('Metadata/plate_no_light_1.png', images.plain)
  add('Metadata/top_1.png', images.top)
  add('Metadata/pick_1.png', images.pick)
  const geometry = new ZipDeflate('3D/3dmodel.model', { level: 4 })
  zip.add(geometry)
  for (const section of model(job.objects, details.version)) geometry.push(strToU8(section))
  geometry.push(new Uint8Array(), true)
  add('Metadata/project_settings.config', JSON.stringify(details.project))
  // Bambu Studio requires an uppercase checksum over the unmodified bytes.
  add('Metadata/plate_1.gcode.md5', bytesToHex(md5(job.gcode)).toUpperCase())
  add('Metadata/plate_1.gcode', job.gcode)
  add('Metadata/model_settings.config', modelSettings(job, details))
  add(
    'Metadata/_rels/model_settings.config.rels',
    relationships([['Metadata/plate_1.gcode', bambuNs + '/gcode']]),
  )
  add('Metadata/slice_info.config', sliceInfo(job, details))
  add(
    'Metadata/filament_sequence.json',
    JSON.stringify({ plate_1: { nozzle_sequence: [0], optimal_assignment: [0], sequence: [1] } }),
  )
  zip.end()
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0))
  let offset = 0
  for (const p of parts) {
    bytes.set(p, offset)
    offset += p.byteLength
  }
  return bytes
}
