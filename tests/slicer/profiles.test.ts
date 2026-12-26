import { describe, it, expect } from 'vitest'
import { defaultMachine, first, loadPrinter, plates } from '../../src/slicer/profiles'
import {
  configure,
  defaultSettings,
  fields,
  groups,
  plateStatus,
  resolveSettings,
  settingsIssue,
  switchMaterial,
  switchProcess,
  validateValue,
  valueFor,
} from '../../src/slicer/settings'
import { bedFromConfig, onBed, pathOnBed } from '../../src/slicer/bed'
import { localCatalog } from './library'

const catalog = localCatalog()
describe('qualified printer catalog', () => {
  it('checks unavailable Bambu plate combinations without rejecting unheated printers', async () => {
    const bambu = await loadPrinter(catalog, defaultMachine)
    const material = bambu.materials(bambu.defaults.process).find((n) => n.startsWith('Generic ABS @BBL A1'))!
    expect(
      settingsIssue(configure(bambu, { ...defaultSettings(bambu), plate: 'Cool Plate', material })),
    ).toContain('build plate')
    expect(settingsIssue(configure(bambu, { ...defaultSettings(bambu), overrides: { bed: 0 } }))).toContain(
      'build plate',
    )
    expect(
      settingsIssue(configure(bambu, { ...defaultSettings(bambu), overrides: { bed_initial: 0 } })),
    ).toContain('build plate')
    for (const name of ['MyMarlin 0.4 nozzle', 'DeltaMaker 2 0.35 nozzle']) {
      const p = await loadPrinter(catalog, name)
      expect(settingsIssue(configure(p, { ...defaultSettings(p), overrides: { bed: 0 } }))).toBeNull()
    }
  })
  it('identifies a malformed stock fan setting and accepts a corrected value', async () => {
    const p = await loadPrinter(catalog, 'E3NG v1.2S - 0.4 nozzle')
    const s = { ...defaultSettings(p), material: 'Generic TPU @E3NG v1.2S' }
    const invalid = configure(p, s)
    expect(first(invalid.filaments[0], 'fan_max_speed')).toBe('1000')
    expect(settingsIssue(invalid)).toContain('fan speeds')
    const fixed = configure(p, { ...s, overrides: { fan_max_speed: 100 } })
    expect(settingsIssue(fixed)).toBeNull()
  })
  it.each(['EXO42', 'EXO65', 'SH65'])(
    'excludes the inactive second head from %s material choices',
    async (model) => {
      const p = await loadPrinter(catalog, model + ' IDRE (0.4 nozzle)')
      for (const process of p.processes) expect(p.materials(process)).not.toContain('Désactivé')
      expect(() => p.filament('Désactivé')).toThrow('matching material')
      expect(() =>
        configure(p, {
          ...defaultSettings(p),
          material: 'Désactivé',
          overrides: { nozzle_temperature: 220, nozzle_temperature_initial_layer: 220 },
        }),
      ).toThrow('compatible')
    },
  )
  it('reports plates with a regular temperature but no Bambu first layer setting as unavailable', async () => {
    const p = await loadPrinter(catalog, defaultMachine)
    const settings = { ...defaultSettings(p), material: 'Bambu Support For PLA/PETG @BBL A1' }
    const c = configure(p, { ...settings, plate: 'Supertack Plate' })
    expect(valueFor(c, fields.get('bed')!)).toBe(45)
    expect(valueFor(c, fields.get('bed_initial')!)).toBe(0)
    expect(plateStatus(c, 'Supertack Plate')).toBe('unavailable')
    expect(settingsIssue(c)).toContain('build plate')
    expect(plateStatus(c, 'High Temp Plate')).toBe('heated')
  })
  it('distinguishes first-layer temperature errors from the regular nozzle setting', async () => {
    const p = await loadPrinter(catalog, 're3D Gigabot 4 0.4 nozzle')
    const s = { ...defaultSettings(p), material: 're3D PC @0.4 nozzle' }
    expect(settingsIssue(configure(p, s))).toContain('First layer nozzle temperature')
    const fixed = configure(p, { ...s, overrides: { nozzle_temperature_initial_layer: 260 } })
    expect(settingsIssue(fixed)).toBeNull()
  })
  it.each([
    ['MM BoneKing 0.4 nozzle', 'Generic PEEK @MM', 'nozzle_temperature', 420],
    ['Z-Bolt S300 0.4 nozzle', 'Generic PA @Z-Bolt 0.4 nozzle', 'bed', 140],
  ] as const)(
    'ties higher temperature limits to the installed %s material preset',
    async (name, material, key, limit) => {
      const p = await loadPrinter(catalog, name)
      const s = { ...defaultSettings(p), material }
      const { temperatureLimits, notes, configs } = resolveSettings(p, {
        ...s,
        overrides: { [key]: limit - 5 },
      })
      expect(temperatureLimits[key]).toBe(limit)
      expect(valueFor(configs, fields.get(key)!)).toBe(limit - 5)
      expect(notes.join(' ')).toContain('high temperatures')
      expect(settingsIssue(configs)).toBeNull()
      if (key === 'nozzle_temperature') {
        const low = configure(p, { ...s, overrides: { [key]: 370 } })
        expect(settingsIssue(low)).toContain('at least 380 °C')
      }
      expect(() => configure(p, { ...s, overrides: { [key]: limit + 1 } })).toThrow('Invalid setting')
      const standard = await loadPrinter(catalog, defaultMachine)
      expect(() =>
        configure(standard, { ...defaultSettings(standard), overrides: { [key]: limit } }),
      ).toThrow('Invalid setting')
    },
  )
  it.each([
    ['Afinia H+1(HS) 0.4 nozzle', 'eSUN ePLA-LW @System', 'filament_flow_ratio', 0.48],
    ['Bambu Lab X1 0.6 nozzle', 'Bambu ASA @BBL X1 0.6 nozzle', 'filament_retraction_speed', 0.4],
    ['Creality K2 Pro 0.4 nozzle', 'JAYO PETG @Creality K2 Pro 0.4 nozzle', 'slow_down_layer_time', 6.2],
    ['SeeMeCNC Artemis 0.7 nozzle', 'SeeMeCNC TPU', 'close_fan_the_first_x_layers', 999],
  ] as const)('round-trips the %s preset value for %s', async (name, material, key, expected) => {
    const p = await loadPrinter(catalog, name)
    const process = p.processes.find((name) => p.materials(name).includes(material))!
    const s = { ...defaultSettings(p), material, process }
    const field = fields.get(key)!
    const value = valueFor(configure(p, s), field)
    expect(value).toBe(expected)
    expect(valueFor(configure(p, { ...s, overrides: { [key]: value } }), field)).toBe(expected)
  })
  it('keeps length estimates available if the material has no stock density', async () => {
    const p = await loadPrinter(catalog, 'Afinia H+1(HS) 0.4 nozzle')
    const s = { ...defaultSettings(p), material: 'Generic EVA @System' }
    const { configs, notes } = resolveSettings(p, s)
    expect(settingsIssue(configs)).toBeNull()
    expect(notes.join(' ')).toContain('weight and cost')
    const { notes: fixed } = resolveSettings(p, { ...s, overrides: { filament_density: 0.94 } })
    expect(fixed.join(' ')).not.toContain('weight and cost')
  })
  it('has a unique machine identifier and validated defaults for every offered profile', async () => {
    expect(catalog.index.set).toBe('0.6.0-m1.9')
    expect(catalog.profiles).toHaveLength(983)
    expect(new Set(catalog.profiles.map((p) => p.name)).size).toEqual(catalog.profiles.length)
    expect(new Set(catalog.profiles.map((p) => p.model)).size).toBe(388)
    expect(new Set(catalog.profiles.map((p) => p.vendor)).size).toBe(64)
    const failures: string[] = []
    const editable = groups.flatMap((g) => g.fields)
    let combinations = 0
    for (const { name } of catalog.profiles) {
      const p = await loadPrinter(catalog, name)
      const s = defaultSettings(p)
      for (const process of p.processes) {
        const material = p.recommended(process)
        const c = configure(p, { ...s, process, material })
        const issue = settingsIssue(c)
        if (issue) failures.push([name, process, issue].join(' / '))
        if (process === s.process) {
          const bed = bedFromConfig(c.machine)
          if (!onBed(bed, bed.cx, bed.cy)) failures.push(name + ' center')
        }
        for (const field of editable) {
          const v = valueFor(c, field)
          if (!validateValue(field, v)) failures.push(name + ' ' + process + ' ' + field.key + ' ' + v)
        }
        combinations++
      }
    }
    expect(failures).toEqual([])
    expect(combinations).toBe(4959)
  }, 60000)
  it('rejects unsupported profiles on project load as well as in the picker', async () => {
    expect(catalog.unavailable).toHaveLength(59)
    for (const { ref, reason } of catalog.unavailable)
      await expect(loadPrinter(catalog, ref.name)).rejects.toThrow(reason)
    await expect(loadPrinter(catalog, 'Unknown')).rejects.toThrow('Unknown printer')
  })
  it('maps only compatible material and process settings and preserves the base defaults', async () => {
    const p = await loadPrinter(catalog, defaultMachine)
    const s = defaultSettings(p)
    const initial = configure(p, s)
    const snapshot = JSON.stringify(initial)
    const overrides = {
      wall_loops: 4,
      enable_support: true,
      sparse_infill_density: 40,
      bed_initial: 55,
      bed: 50,
      nozzle_temperature: 205,
      filament_flow_ratio: 0.95,
    }
    const c = configure(p, { ...s, overrides })
    expect(c.process).toMatchObject({ wall_loops: '4', enable_support: '1', sparse_infill_density: '40%' })
    expect(first(c.filaments[0], 'nozzle_temperature')).toBe('205')
    expect(first(c.filaments[0], plates[s.plate] + '_initial_layer')).toBe('55')
    expect(first(c.filaments[0], plates[s.plate])).toBe('50')
    expect(first(c.filaments[0], 'filament_flow_ratio')).toBe('0.95')
    expect(JSON.stringify(configure(p, s))).toBe(snapshot)
    const other = p.processes.find(
      (process) => process !== s.process && p.materials(process).includes(s.material),
    )!
    const changed = switchProcess(p, { ...s, overrides }, other)
    expect(changed.overrides).toEqual({
      bed_initial: 55,
      bed: 50,
      nozzle_temperature: 205,
      filament_flow_ratio: 0.95,
    })
    expect(
      switchMaterial(
        { ...s, overrides },
        p.materials(s.process).find((n) => n !== s.material)!,
      ).overrides,
    ).toEqual({ wall_loops: 4, enable_support: true, sparse_infill_density: 40 })
    const invalidOverrides: Record<string, string | number>[] = [
      { stale_profile_option: 10 },
      { machine_start_gcode: 'M999' },
      { width: 75 },
      { enable_support: 1 },
      { brim_type: 'no_brim\nG1' },
      { wall_loops: 1.1 },
      { sparse_infill_density: 101 },
      { nozzle_temperature: 999 },
    ]
    for (const bad of invalidOverrides) expect(() => configure(p, { ...s, overrides: bad })).toThrow()
    expect(() => configure(p, { ...s, material: 'unknown' })).toThrow('filament')
    expect(() => configure(p, { ...s, color: '#bad' })).toThrow()
  })
  it('surfaces invalid user settings without silently changing them', async () => {
    const p = await loadPrinter(catalog, defaultMachine)
    const s = defaultSettings(p)
    for (const [overrides, issue] of [
      [{ nozzle_temperature: 300 }, 'temperature'],
      [{ fan_min_speed: 90, fan_max_speed: 10 }, 'fan'],
      [{ layer_height: 1 }, 'Layer height'],
      [{ initial_layer_print_height: 0.5 }, 'First layer'],
    ] as const) {
      const c = configure(p, { ...s, overrides })
      expect(settingsIssue(c)).toContain(issue)
      for (const [key, val] of Object.entries(overrides)) expect(valueFor(c, fields.get(key)!)).toBe(val)
    }
    const fine = await loadPrinter(catalog, 'Creality CR-10 SE 0.2 nozzle')
    const { configs, notes } = resolveSettings(fine, defaultSettings(fine))
    expect(notes.join(' ')).toContain('Layer height adjusted')
    expect(notes.join(' ')).toContain('fan speed')
    expect(settingsIssue(configs)).toBeNull()
    expect(+configs.process.layer_height).toBe(0.12)
  })
  it('keeps the Kobra center clear while blocking the whole reserved rim', async () => {
    const p = await loadPrinter(catalog, 'Anycubic Kobra 3 0.4 nozzle')
    expect(onBed(p.bed, 127, 127)).toBe(true)
    for (const [x, y] of [
      [1, 127],
      [127, 1],
      [254, 127],
      [127, 254],
    ])
      expect(onBed(p.bed, x, y)).toBe(false)
    expect(pathOnBed(p.bed, 12, 12, 120, 120)).toBe(true)
  })
})
