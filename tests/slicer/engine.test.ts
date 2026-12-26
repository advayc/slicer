import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import {
  EngineConnection,
  nodeWorkerTransport,
  type ConfigSet,
  type NodeMessageEndpoint,
} from '@muon3d/slicer-engine-protocol'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sample } from '../../src/model/examples'
import { partFrom, place, printObjects } from '../../src/model/plate'
import { analyze } from '../../src/slicer/analyze'
import { bedFromConfig } from '../../src/slicer/bed'
import { defaultMachine, first, loadPrinter } from '../../src/slicer/profiles'
import {
  configure,
  defaultSettings,
  fieldKey,
  groups,
  settingsIssue,
  type Value,
} from '../../src/slicer/settings'
import { Role } from '../../src/motion'
import { checkExtrusions } from '../motion/reference'
import { localCatalog } from './library'

const catalog = localCatalog()
let engine: EngineConnection
beforeAll(async () => {
  const manifest = JSON.parse(readFileSync('public/engine/manifest.json', 'utf8'))
  const host = new Worker(resolve('public/engine/', manifest.host.file))
  engine = new EngineConnection(nodeWorkerTransport(host as unknown as NodeMessageEndpoint))
  const { engine: info } = await engine.open({ name: 'Slicer verification', version: '1' })
  expect(info.orca.commit).toBe(catalog.index.engine.orca.commit)
  expect(info.commit).toBe(catalog.index.source.commit)
  await engine.request('load', { variant: 'st' })
})
afterAll(() => engine?.close())

async function settings(overrides: Record<string, Value>, name = defaultMachine) {
  const printer = await loadPrinter(catalog, name)
  const configs = configure(printer, { ...defaultSettings(printer), overrides })
  expect(settingsIssue(configs)).toBeNull()
  return configs
}
async function testSlice(
  configs: ConfigSet,
  parts = [{ ...sample(2), scale: [80, 80, 40] as [number, number, number] }],
  includeToolpaths = false,
) {
  const bed = bedFromConfig(configs.machine)
  const objects = printObjects(parts.map((part) => place(part, bed)))
  const checked = await engine.request('check', { configs, objects })
  expect(checked.objects.every((o) => o.inside && !o.exclusionHits.length)).toBe(true)
  const {
    gcode: bytes,
    stats,
    toolpaths,
  } = await engine.request('slice', {
    configs,
    objects,
    output: { toolpaths: includeToolpaths, toolpathExtras: false },
  })
  const input = {
    bytes,
    bed,
    nozzle: Number(first(configs.machine, 'nozzle_diameter')),
    layerHeight: Number(configs.process.layer_height),
    flavor: first(configs.machine, 'gcode_flavor'),
    layers: stats.layers,
  }
  const result = analyze(input)
  return { ...result, stats, input, toolpaths }
}

describe('pinned WASM engine', () => {
  it.each([
    ['Bambu Lab X1 Carbon', 'front'],
    ['CoLiDo DIY 4.0', 'right'],
    ['Elegoo Neptune 4', 'back'],
    ['FLSun S1', 'center'],
    ['FLSun T1', 'center'],
    ['UltiMaker S5', 'center'],
    ['Bambu Lab H2D', 'second'],
  ])('aligns deposition with Orca’s independent toolpaths on %s at the %s position', async (model, edge) => {
    const configs = await settings({}, model + ' 0.4 nozzle')
    // H2D selects the second physical tool for this job, even though
    // the start code uses T0. Distinct test offsets make the mapping visible.
    if (edge === 'second') configs.machine.extruder_offset = ['1x2', '5x13']
    const bed = bedFromConfig(configs.machine)
    const part = sample(2)
    part.scale = [60, 60, 8]
    if (edge === 'front') part.y = bed.minY - bed.cy + 6.6
    if (edge === 'back') part.y = bed.maxY - bed.cy - 6.6
    if (edge === 'right') part.x = bed.maxX - bed.cx - 6.6
    const { motion, toolpaths, code, input } = await testSlice(configs, [part], true)
    expect(code).toBe(new TextDecoder().decode(input.bytes))
    const { matched, maxError, datum } = checkExtrusions(motion, toolpaths, code)
    expect(datum).toBe(0)
    expect(matched).toBeGreaterThan(0)
    expect(maxError).toBeLessThan(0.0001)
  })
  it('preserves the commanded print height after the D8500 startup probe', async () => {
    const configs = await settings({}, 'M3D Enabler D8500 0.4 nozzle')
    const { motion, toolpaths, code } = await testSlice(configs, undefined, true)
    const firstMove = motion.roles.findIndex((role) => role !== Role.Travel)
    const line = code.split('\n')[motion.lines[firstMove] - 1]
    expect(line).toContain(' E')
    expect(line).not.toContain(' Z')
    const height = Number(configs.process.initial_layer_print_height)
    expect(motion.positions[6 * firstMove + 2]).toBeCloseTo(height)
    expect(motion.positions[6 * firstMove + 5]).toBeCloseTo(height)
    expect(checkExtrusions(motion, toolpaths, code).datum).toBe(0.5)
    expect(() => checkExtrusions(motion, toolpaths, code.replace('G92 Z-0.25', 'G92 Z-0.1'))).toThrow(
      'probe sequence',
    )
    const other = code.replace('; printer_settings_id = M3D', '; printer_settings_id = Unknown')
    expect(() => checkExtrusions(motion, toolpaths, other)).toThrow('Extrusion differs')
  })
  it('recognizes every field, choice, percent flag and numeric limit in the inspector', async () => {
    const { options } = await engine.request('config.definitions', {})
    for (const f of groups.flatMap((g) => g.fields)) {
      const def = options[fieldKey(f.key, 'High Temp Plate')]
      expect(def, f.key).toBeDefined()
      if (f.kind === 'number') {
        expect(f.min!, f.key).toBeGreaterThanOrEqual(def.min ?? -Infinity)
        expect(f.max!, f.key).toBeLessThanOrEqual(def.max ?? Infinity)
        expect(!!f.percent, f.key).toBe(def.type === 'percent' || def.type === 'percents')
      } else if (f.kind === 'enum') {
        for (const choice of Object.keys(f.options!)) expect(def.enumValues, f.key).toContain(choice)
      } else expect(['bool', 'bools']).toContain(def.type)
    }
  })
  it('reflects overrides in both toolpaths and the complete exported configuration', async () => {
    const base = await testSlice(await settings({}))
    const adjusted = await testSlice(
      await settings({
        layer_height: 0.1,
        initial_layer_print_height: 0.2,
        wall_loops: 3,
        sparse_infill_density: 30,
        sparse_infill_pattern: 'gyroid',
        outer_wall_speed: 48,
        nozzle_temperature: 210,
        bed: 55,
        brim_type: 'outer_only',
        brim_width: 3,
      }),
    )
    expect(adjusted.motion.layers.length).toBeGreaterThan(base.motion.layers.length * 1.8)
    expect(adjusted.motion.filament).toBeGreaterThan(base.motion.filament)
    expect(adjusted.motion.roles.includes(Role.Adhesion)).toBe(true)
    expect(adjusted.motion.roles.includes(Role.Infill)).toBe(true)
    expect(adjusted.code.includes('; outer_wall_speed = 48')).toBe(true)
    expect(adjusted.code.includes('; wall_loops = 3')).toBe(true)
    expect(adjusted.code.includes('; nozzle_temperature = 210')).toBe(true)
    expect(adjusted.code.includes('M104 S210')).toBe(true)
    expect(/M140 S55\b/.test(adjusted.code)).toBe(true)
    expect(adjusted.stats.printTimeSeconds).toBeGreaterThan(0)
    expect(adjusted.stats.filamentG).toBeGreaterThan(0)
    expect(() => analyze({ ...base.input, layers: 1 })).toThrow('layer count')
    expect(() => analyze({ ...base.input, bytes: base.input.bytes.slice(0, 1024) })).toThrow('incomplete')
  })
  it.each([
    defaultMachine,
    'Kingroon KP3S V1 0.4 nozzle',
    'M3D Enabler D7500 0.4 nozzle',
    'M3D Enabler D8500 0.4 nozzle',
  ])('creates actual automatic supports under a suspended overhang on %s', async (name) => {
    const shape = sample(2).source
    const triangles = new Float32Array(2 * shape.length)
    for (let i = 0; i < shape.length; i += 3) {
      const x = shape[i],
        y = shape[i + 1],
        z = shape[i + 2]
      triangles.set([x * 0.4, y * 0.55, z * 0.5 + 5], i)
      triangles.set([x * 1.6, y * 0.55, z * 0.13 + 11.3], i + shape.length)
    }
    const model = partFrom('Overhang.stl', triangles)
    const result = await testSlice(await settings({ enable_support: true }, name), [model])
    expect(result.motion.roles.includes(Role.Support)).toBe(true)
  })
  it('reflects the single-wall constraints of continuous spiral slicing before export', async () => {
    const config = await settings({
      spiral_mode: true,
      wall_loops: 4,
      sparse_infill_density: 25,
      top_shell_layers: 7,
      enable_support: true,
    })
    expect(config.process).toMatchObject({
      wall_loops: '1',
      sparse_infill_density: '0%',
      top_shell_layers: '0',
      enable_support: '0',
    })
    expect(settingsIssue(config, 2)).toMatch(/single object/)
    const result = await testSlice(config)
    expect(result.motion.roles.includes(Role.Support)).toBe(false)
    expect(result.motion.roles.includes(Role.Infill)).toBe(false)
    for (const s of [
      'spiral_mode = 1',
      'sparse_infill_density = 0%',
      'top_shell_layers = 0',
      'wall_loops = 1',
    ]) {
      expect(result.code.includes('; ' + s + '\n'), s).toBe(true)
    }
  })
  it.each(['LH Stinger', 'LH Stinger MMU'])(
    'verifies the repeated final vase wipe on %s without inventing another printed layer',
    async (name) => {
      const printer = await loadPrinter(catalog, name + ' 0.4 nozzle')
      const process = printer.processes.find((n) => n.includes('Vase Mode'))!
      const config = configure(printer, {
        ...defaultSettings(printer),
        process,
        material: printer.recommended(process),
      })
      const part = { ...sample(2), scale: [60, 60, 8] as [number, number, number] }
      const { motion, input, stats, code } = await testSlice(config, [part])
      expect(motion.terminalPass).toBe(true)
      expect(stats.layers).toBe(motion.layers.length + 1)
      expect(motion.roles.at(-1)).toBe(Role.Travel)
      expect(() => analyze({ ...input, layers: motion.layers.length + 2 })).toThrow('layer count')
      const other = new TextEncoder().encode(code.replace('; spiral_mode = 1', '; spiral_mode = 0'))
      expect(() => analyze({ ...input, bytes: other })).toThrow('layer count')
    },
  )
  it('allows 100% infill without creating an unusable file', async () => {
    const full = await testSlice(await settings({ sparse_infill_density: 100 }))
    expect(full.code.includes('; sparse_infill_density = 100%')).toBe(true)
  })
  it('applies advanced line width, acceleration and surface controls', async () => {
    const { code, motion } = await testSlice(
      await settings({
        outer_wall_line_width: 0.49,
        inner_wall_line_width: 0.47,
        outer_wall_acceleration: 630,
        travel_acceleration: 2700,
        internal_solid_infill_pattern: 'concentric',
        top_surface_pattern: 'hilbertcurve',
        support_interface_spacing: 0.21,
        bridge_flow: 0.95,
      }),
    )
    for (const value of [
      'outer_wall_line_width = 0.49',
      'inner_wall_line_width = 0.47',
      'outer_wall_acceleration = 630',
      'internal_solid_infill_pattern = concentric',
      'top_surface_pattern = hilbertcurve',
      'support_interface_spacing = 0.21',
      'bridge_flow = 0.95',
    ]) {
      expect(code.includes('; ' + value + '\n'), value).toBe(true)
    }
    expect(/^M204 S630\b/m.test(code)).toBe(true)
    expect(/^M204 S2700\b/m.test(code)).toBe(true)
    expect(motion.widths.some((w) => Math.abs(w - 0.49) < 0.001)).toBe(true)
  })
  it.each(['MyKlipper', 'MyMarlin', 'MyRRF', 'MyRepetier'])(
    'bounds prime and park to a custom centered bed on %s',
    async (id) => {
      const name = id + ' 0.4 nozzle'
      const { code } = await testSlice(
        await settings({ width: 90, depth: 122, height: 45, origin: 'center', diameter: '2.85' }, name),
      )
      const executable = code.slice(
        code.indexOf('; EXECUTABLE_BLOCK_START'),
        code.indexOf('; EXECUTABLE_BLOCK_END'),
      )
      for (const pattern of [
        /^G28\b/m,
        /^G1 X-42 Y-59 F2400/m,
        /^G1 X33 E[\d.]+ F\d+ ; prime line/m,
        /^G1 X-42 Y58 F2400 ; park/m,
        /^M104 S0/m,
        /^M140 S0/m,
        /^M84\b/m,
      ]) {
        expect(pattern.test(executable), pattern.toString()).toBe(true)
      }
    },
  )
})
