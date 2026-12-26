import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import {
  EngineConnection,
  nodeWorkerTransport,
  type NodeMessageEndpoint,
} from '@muon3d/slicer-engine-protocol'
import { decode } from 'fast-png'
import { strFromU8, unzipSync } from 'fflate'
import { BoxGeometry } from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { parseModel } from '../../src/import/core'
import { canPackageBambu, packageBambu, type BambuJob } from '../../src/package3mf'
import { decodeBundle, loadPrinter, makeCatalog } from '../../src/slicer/profiles'
import { configure, defaultSettings, settingsIssue } from '../../src/slicer/settings'

const catalog = makeCatalog(JSON.parse(readFileSync('public/profiles/index.json', 'utf8')), async (path) =>
  decodeBundle(readFileSync('public/' + path)),
)
const machine = 'Bambu Lab X1 Carbon 0.4 nozzle'

function part(name: string, x: number) {
  const mesh = new BoxGeometry(10, 8, 2).translate(x, 128, 1).toNonIndexed()
  return { name, mesh: { positions: new Float32Array(mesh.getAttribute('position').array) } }
}

async function slice(name = machine, material?: string): Promise<BambuJob> {
  const printer = await loadPrinter(catalog, name)
  const settings = defaultSettings(printer, '#CA430C')
  if (material) settings.material = material
  const configs = configure(printer, settings)
  expect(settingsIssue(configs)).toBeNull()
  const objects = [part('north.stl', 100), part('south.stl', 150)]
  const host = JSON.parse(readFileSync('public/engine/manifest.json', 'utf8')).host
  const worker = new Worker(resolve('public/engine/', host.file))
  // The published protocol's off() listener is typed never[] instead of
  // Node's overloaded event map. The endpoint here is a real Worker.
  const client = new EngineConnection(nodeWorkerTransport(worker as unknown as NodeMessageEndpoint))
  try {
    await client.open({ name: 'Package tests', version: '1' })
    await client.request('load', { variant: 'st' })
    const { gcode, stats } = await client.request('slice', { configs, objects, output: { toolpaths: false } })
    return { configs, objects, modelId: printer.modelId!, gcode, stats }
  } finally {
    client.close()
  }
}

describe('single-nozzle Bambu print package', () => {
  let job: BambuJob
  let archive: Uint8Array<ArrayBuffer>
  let files: ReturnType<typeof unzipSync>
  const text = (name: string) => strFromU8(files['Metadata/' + name])
  beforeAll(async () => {
    job = await slice()
    archive = await packageBambu(job)
    files = unzipSync(archive)
  }, 30000)

  it('retains the exact engine bytes and the native uppercase G-code checksum', () => {
    expect(Buffer.from(files['Metadata/plate_1.gcode']).equals(job.gcode)).toBe(true)
    expect(text('plate_1.gcode.md5')).toBe(createHash('md5').update(job.gcode).digest('hex').toUpperCase())
    expect(text('_rels/model_settings.config.rels')).toContain('Target="/Metadata/plate_1.gcode"')
    expect(strFromU8(files['_rels/.rels'])).toContain('Target="/3D/3dmodel.model"')
  })

  it('round trips two meshes with exact bed placement and winding', async () => {
    const { positions } = await parseModel('plate.gcode.3mf', archive.buffer)
    expect(positions).toEqual(new Float32Array(job.objects.flatMap((o) => Array.from(o.mesh.positions))))
    const model = strFromU8(files['3D/3dmodel.model'])
    expect(model.match(/<vertex /g)).toHaveLength(16)
    expect(model.match(/<triangle /g)).toHaveLength(24)
    expect(text('model_settings.config')).toContain('key="identify_id" value="2"')
  })

  it('matches the emitted machine, color, material mapping and estimates', () => {
    const project = JSON.parse(text('project_settings.config'))
    expect(project.printer_settings_id).toBe(machine)
    expect(project.nozzle_diameter).toEqual(['0.4'])
    expect(project.filament_colour).toEqual(['#CA430C'])
    expect(project.filament_self_index).toEqual(project.filament_extruder_variant.map(() => '1'))
    expect(project.filament_self_index.length).toBeGreaterThan(1)
    const info = text('slice_info.config')
    expect(info).toContain('key="printer_model_id" value="BL-P001"')
    expect(info).toContain('key="prediction" value="' + job.stats.printTimeSeconds + '"')
    expect(info).toContain('key="weight" value="' + job.stats.filamentG!.toFixed(2) + '"')
    expect(info).toContain('used_g="' + job.stats.filamentG!.toFixed(2) + '"')
    expect(info).toContain('used_m="' + (job.stats.filamentMm! / 1000).toFixed(2) + '"')
    expect(info).toContain('color="#CA430C"')
  })

  it('omits unknown weight while retaining the measured length and original G-code', async () => {
    const eva = await slice('Bambu Lab A1 0.2 nozzle', 'Generic EVA @System')
    expect(eva.stats.filamentG).toBeNull()
    expect(eva.stats.filamentMm).toBeGreaterThan(0)
    for (const filamentG of [null, 0]) {
      const stats = { ...eva.stats, filamentG }
      const contents = unzipSync(await packageBambu({ ...eva, stats }))
      const info = strFromU8(contents['Metadata/slice_info.config'])
      expect(info).not.toContain('key="weight"')
      expect(info).not.toContain('used_g=')
      expect(info).toContain('used_m="' + (eva.stats.filamentMm! / 1000).toFixed(2) + '"')
      expect(Buffer.from(contents['Metadata/plate_1.gcode']).equals(eva.gcode)).toBe(true)
    }
    const missing = { ...job, stats: { ...job.stats, filamentG: null } }
    await expect(packageBambu(missing)).rejects.toThrow('estimates')
  }, 30000)

  it('treats a missing or non-numeric density as unknown mass, not a slice error', async () => {
    // The engine config lives in the G-code header. Rewrite the filament_density
    // line to simulate upstream presets that omit or malform the value, with no
    // computed mass. Packaging must keep the G-code and omit mass, matching the
    // slicer's own `density > 0` rule, rather than rejecting the whole job.
    const header = Buffer.from(job.gcode.subarray(0, 64 * 1024)).toString('latin1')
    const line = header.match(/^; filament_density = .*$/m)
    expect(line).not.toBeNull()
    const stats = { ...job.stats, filamentG: null }
    for (const value of ['', '0', '0.0', 'nil']) {
      const edited = Buffer.from(
        Buffer.from(job.gcode).toString('latin1').replace(line![0], `; filament_density = ${value}`),
        'latin1',
      )
      const gcode = new Uint8Array(edited)
      const contents = unzipSync(await packageBambu({ ...job, gcode, stats }))
      const info = strFromU8(contents['Metadata/slice_info.config'])
      expect(info).not.toContain('key="weight"')
      expect(info).not.toContain('used_g=')
      expect(info).toContain('used_m="' + (job.stats.filamentMm! / 1000).toFixed(2) + '"')
      expect(Buffer.from(contents['Metadata/plate_1.gcode']).equals(gcode)).toBe(true)
    }
    // A positive density with no computed mass is a genuine inconsistency.
    const positive = Buffer.from(
      Buffer.from(job.gcode).toString('latin1').replace(line![0], '; filament_density = 1.24'),
      'latin1',
    )
    await expect(packageBambu({ ...job, gcode: new Uint8Array(positive), stats })).rejects.toThrow(
      'estimates',
    )
  }, 30000)

  it('renders real 512/128 PNGs and a top-down object identification mask', () => {
    for (const [name, side] of [
      ['plate_1', 512],
      ['plate_1_small', 128],
      ['plate_no_light_1', 512],
      ['top_1', 512],
    ] as const) {
      const { data, width, height } = decode(files['Metadata/' + name + '.png'], { checkCrc: true })
      expect([width, height]).toEqual([side, side])
      expect(data.some((n, i) => i % 4 === 3 && n > 0)).toBe(true)
      expect(data[3]).toBe(0)
    }
    const pick = decode(files['Metadata/pick_1.png'], { checkCrc: true }).data
    expect(pick[(256 * 512 + 200) * 4]).toBe(1)
    expect(pick[(256 * 512 + 300) * 4]).toBe(2)
    expect(pick[(256 * 512 + 256) * 4 + 3]).toBe(0)
  })

  it('rejects an incomplete file, mismatched hardware and stale objects', async () => {
    await expect(packageBambu({ ...job, gcode: job.gcode.subarray(0, 1200) })).rejects.toThrow(/incomplete/)
    await expect(packageBambu({ ...job, objects: job.objects.slice(1) })).rejects.toThrow(/objects/)
    await expect(packageBambu({ ...job, modelId: 'N2S' })).rejects.toThrow(/Bambu/)
    await expect(packageBambu(job, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
    const configs = structuredClone(job.configs)
    configs.machine.nozzle_diameter = ['0.2']
    await expect(packageBambu({ ...job, configs })).rejects.toThrow(/nozzle/)
    configs.machine.nozzle_diameter = ['0.4', '0.4']
    expect(canPackageBambu(configs, job.modelId)).toBe(false)
    configs.machine.nozzle_diameter = ['0.4']
    configs.process.nozzle_volume_type = ['High Flow']
    expect(canPackageBambu(configs, job.modelId)).toBe(false)
    configs.process.nozzle_volume_type = ['Standard']
    configs.machine.extruder_type = ['Bowden']
    expect(canPackageBambu(configs, job.modelId)).toBe(false)
    configs.machine.extruder_type = ['Direct Drive']
    expect(canPackageBambu(configs, job.modelId)).toBe(true)
    configs.machine.printer_model = 'Example i3'
    expect(canPackageBambu(configs, job.modelId)).toBe(false)
  })
})
