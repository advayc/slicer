import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { flattenPreset, type ConfigSet, type ProfileIndex } from '@muon3d/slicer-engine-protocol'
import { describe, expect, it } from 'vitest'
import type { Bundle } from '../../src/slicer/profiles'
import { configureTools, unsupportedTooling } from '../../src/slicer/tooling'

const root = new URL('../../public/profiles/', import.meta.url)
const index: ProfileIndex = JSON.parse(readFileSync(new URL('index.json', root), 'utf8'))
function readBundle(id: string): Bundle {
  const path = index.vendors.find((v) => v.id === id)!.bundle.path
  return JSON.parse(gunzipSync(readFileSync(new URL(path, root))).toString())
}

function dual(): ConfigSet {
  return {
    machine: {
      nozzle_diameter: ['0.4', '0.4'],
      extruder_type: ['Direct Drive', 'Bowden'],
      printer_extruder_id: ['1', '1', '2'],
      printer_extruder_variant: ['Direct Drive Standard', 'Direct Drive High Flow', 'Bowden Standard'],
    },
    process: { filament_colour: ['#FF753F'] },
    filaments: [{ filament_type: ['PLA'] }],
  }
}

describe('single-filament tooling', () => {
  it('leaves single-nozzle jobs unchanged and sizes volume types by physical nozzle', () => {
    const single: ConfigSet = { machine: { nozzle_diameter: ['0.4'] }, process: {}, filaments: [{}] }
    configureTools(single)
    expect(single.process).toEqual({})
    const job = dual()
    const original = structuredClone(job)
    configureTools(job)
    expect(job).toEqual({
      ...original,
      process: { ...original.process, nozzle_volume_type: ['Standard', 'Standard'] },
    })
  })

  it('rejects incomplete or conflicting configurations even under an unknown name', () => {
    for (const overrides of [
      { nozzle_diameter: [] },
      { nozzle_diameter: ['0.4', '0.6'] },
      { nozzle_diameter: ['0', '0'] },
      { machine_start_gcode: 'G28\n  IDEX_COPY' },
      { machine_start_gcode: 'START_PRINT BED=65 MIRROR=1' },
      { extruder_type: ['Direct Drive'] },
      { printer_extruder_id: ['1', '1', '1'] },
      {
        printer_extruder_variant: [
          'Direct Drive Standard',
          'Direct Drive High Flow',
          'Direct Drive Standard',
        ],
      },
      { default_nozzle_volume_type: ['Standard', 'High Flow'] },
    ]) {
      const job = dual()
      Object.assign(job.machine, overrides)
      expect(() => configureTools(job)).toThrow()
      expect(job.process.nozzle_volume_type).toBeUndefined()
    }
    const job = dual()
    job.process.nozzle_volume_type = ['Standard']
    expect(() => configureTools(job)).toThrow()
    expect(() => configureTools({ ...dual(), filaments: [{}, {}] })).toThrow()
  })

  it('matches the unfiltered pinned catalog and preserves all eligible machine and process defaults', () => {
    expect(index.set).toBe('0.6.0-m1.9')
    const library = readBundle(index.library).bundle
    const counts = { mixed: 0, duplicate: 0, incomplete: 0, eligible: 0, combinations: 0 }
    for (const { id, printers } of index.vendors) {
      const multi = printers.filter((p) => p.nozzle.length > 1)
      for (const p of printers) if (p.nozzle.length === 1) expect(unsupportedTooling(p.name)).toBeUndefined()
      if (!multi.length) continue
      const { bundle: vendor, machines } = readBundle(id)
      const sources = { vendor, library, defaults: index.defaults }
      for (const { name, nozzle } of multi) {
        const machine = flattenPreset('machine', name, sources)
        expect(machine.nozzle_diameter, name).toEqual(nozzle)
        // Infer excluded groups independently from vendor data, including
        // the duplicate modes whose second extrusion is performed by firmware.
        if (new Set(nozzle).size > 1) counts.mixed++
        else if (
          /^(?:IDEX_(?:COPY|MIRROR)|START_PRINT .* (?:COPY|MIRROR)=1)\s*$/m.test(
            String(machine.machine_start_gcode),
          )
        )
          counts.duplicate++
        else if (machine.extruder_type.length < nozzle.length) counts.incomplete++
        else {
          counts.eligible++
          expect(unsupportedTooling(name), name).toBeUndefined()
          expect(machine.default_nozzle_volume_type).toEqual(nozzle.map(() => 'Standard'))
          expect(machine.nozzle_volume_type).toBeUndefined()
          for (const preset of machines[name].processes) {
            const process = flattenPreset('process', preset, sources)
            expect(process.nozzle_volume_type, preset).toBeUndefined()
            configureTools({ machine, process, filaments: [{}] })
            expect(process.nozzle_volume_type, name).toEqual(machine.default_nozzle_volume_type)
            counts.combinations++
          }
          continue
        }
        expect(unsupportedTooling(name), name).toBeTruthy()
        expect(() => configureTools({ machine, process: {}, filaments: [{}] })).toThrow()
      }
    }
    expect(counts).toEqual({ mixed: 1, duplicate: 30, incomplete: 10, eligible: 132, combinations: 743 })
  })
})
