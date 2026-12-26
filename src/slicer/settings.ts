import type { Config, ConfigSet } from '@muon3d/slicer-engine-protocol'
import { first, plates, type Plate, type Printer } from './profiles'
import { adaptProcess, layerLimits } from './compat'
export { layerLimits } from './compat'
import { bedFromConfig } from './bed'
import { configureTools } from './tooling'

export type Value = number | string | boolean
export interface Field {
  key: string
  label: string
  kind: 'number' | 'enum' | 'boolean'
  options?: Record<string, string>
  min?: number
  max?: number
  step?: number
  unit?: string
  percent?: boolean
  material?: boolean
  onlyIf?: string
}
export interface Group {
  title: string
  fields: Field[]
}
export type Settings = {
  material: string
  process: string
  plate: Plate
  color: string
  overrides: Record<string, Value>
}
const num = (
  key: string,
  label: string,
  min: number,
  max: number,
  step = 1,
  unit = '',
  percent = false,
): Field => ({ key, label, kind: 'number', min, max, step, unit, percent })
const flag = (key: string, label: string): Field => ({ key, label, kind: 'boolean' })
const select = (key: string, label: string, options: Record<string, string>): Field => ({
  key,
  label,
  kind: 'enum',
  options,
})
const speed = (key: string, label: string) => num(key, label, 1, 2000, 1, 'mm/s')
const acceleration = (key: string, label: string) => num(key, label, 0, 100000, 100, 'mm/s²')
const mm = (key: string, label: string, min: number, max: number, step = 0.01) =>
  num(key, label, min, max, step, 'mm')
const pct = (key: string, label: string) => num(key, label, 0, 100, 1, '%', true)
const fan = (key: string, label: string) => num(key, label, 0, 100, 1, '%')
const temperature = (key: string, label: string) => num(key, label, 150, 350, 1, '°C')
const filament = (fields: Field[]) => fields.map((f) => ({ ...f, material: true }))
const support = (fields: Field[]) => fields.map((f) => ({ ...f, onlyIf: 'enable_support' }))

export const patternNames = {
  grid: 'Grid',
  gyroid: 'Gyroid',
  cubic: 'Cubic',
  crosshatch: 'Cross hatch',
  rectilinear: 'Rectilinear',
  honeycomb: 'Honeycomb',
  triangles: 'Triangles',
  'tri-hexagon': 'Tri-hexagon',
  concentric: 'Concentric',
  adaptivecubic: 'Adaptive cubic',
  '3dhoneycomb': '3D honeycomb',
  zigzag: 'Zigzag',
  lightning: 'Lightning',
  line: 'Line',
  alignedrectilinear: 'Aligned rectilinear',
  crosszag: 'Cross zag',
  lockedzag: 'Locked zag',
  quartercubic: 'Quarter cubic',
  supportcubic: 'Support cubic',
  'lateral-honeycomb': 'Lateral honeycomb',
  'lateral-lattice': 'Lateral lattice',
  tpmsd: 'TPMS D',
  tpmsfk: 'TPMS FK',
  hilbertcurve: 'Hilbert curve',
  archimedeanchords: 'Archimedean chords',
  octagramspiral: 'Octagram spiral',
}
const surfacePatterns = {
  monotonic: 'Monotonic',
  monotonicline: 'Monotonic line',
  rectilinear: 'Rectilinear',
  alignedrectilinear: 'Aligned rectilinear',
  concentric: 'Concentric',
  spiralinset: 'Spiral inset',
  hilbertcurve: 'Hilbert curve',
  archimedeanchords: 'Archimedean chords',
  octagramspiral: 'Octagram spiral',
}
const widths = [
  ['line_width', 'Default width'],
  ['initial_layer_line_width', 'First layer width'],
  ['outer_wall_line_width', 'Outer wall width'],
  ['inner_wall_line_width', 'Inner wall width'],
  ['top_surface_line_width', 'Top width'],
  ['sparse_infill_line_width', 'Infill width'],
  ['internal_solid_infill_line_width', 'Solid infill width'],
  ['support_line_width', 'Support width'],
].map(([key, label]) => mm(key, label, 0, 10))

export const groups: Group[] = [
  {
    title: 'Quality',
    fields: [
      mm('layer_height', 'Layer height', 0.04, 5),
      mm('initial_layer_print_height', 'First layer height', 0.04, 5),
      flag('spiral_mode', 'Spiral vase mode'),
      select('wall_generator', 'Wall generator', { classic: 'Classic', arachne: 'Arachne' }),
      select('seam_position', 'Seam position', {
        nearest: 'Nearest',
        aligned: 'Aligned',
        aligned_back: 'Aligned back',
        back: 'Back',
        random: 'Random',
      }),
      select('wall_sequence', 'Wall order', {
        'inner wall/outer wall': 'Inner / outer',
        'outer wall/inner wall': 'Outer / inner',
        'inner-outer-inner wall': 'Inner / outer / inner',
      }),
      flag('precise_outer_wall', 'Precise walls'),
      flag('reduce_crossing_wall', 'Avoid crossing walls'),
      mm('xy_contour_compensation', 'XY contour offset', -2, 2),
      mm('xy_hole_compensation', 'XY hole offset', -2, 2),
      mm('elefant_foot_compensation', 'Elephant foot compensation', 0, 2),
    ],
  },
  { title: 'Line width', fields: widths },
  {
    title: 'Strength',
    fields: [
      num('wall_loops', 'Wall loops', 1, 50),
      num('top_shell_layers', 'Top layers', 0, 999),
      num('bottom_shell_layers', 'Bottom layers', 0, 999),
      mm('top_shell_thickness', 'Min. top thickness', 0, 20, 0.1),
      mm('bottom_shell_thickness', 'Min. bottom thickness', 0, 20, 0.1),
      pct('sparse_infill_density', 'Infill density'),
      select('sparse_infill_pattern', 'Infill pattern', patternNames),
      select('internal_solid_infill_pattern', 'Solid infill pattern', surfacePatterns),
      num('infill_direction', 'Infill direction', 0, 360, 1, '°'),
      pct('infill_wall_overlap', 'Infill overlap'),
      flag('infill_combination', 'Combine infill layers'),
    ],
  },
  {
    title: 'Surface finish',
    fields: [
      select('top_surface_pattern', 'Top pattern', surfacePatterns),
      select('bottom_surface_pattern', 'Bottom pattern', surfacePatterns),
      select('ironing_type', 'Ironing', {
        'no ironing': 'Off',
        top: 'Top surfaces',
        topmost: 'Topmost only',
        solid: 'All solid layers',
      }),
      pct('ironing_flow', 'Ironing flow'),
      mm('ironing_spacing', 'Ironing spacing', 0.05, 1),
      speed('ironing_speed', 'Ironing speed'),
    ],
  },
  {
    title: 'Speed',
    fields: [
      speed('initial_layer_speed', 'First layer'),
      speed('initial_layer_infill_speed', 'First layer infill'),
      speed('outer_wall_speed', 'Outer wall'),
      speed('inner_wall_speed', 'Inner wall'),
      speed('sparse_infill_speed', 'Infill'),
      speed('internal_solid_infill_speed', 'Solid infill'),
      speed('top_surface_speed', 'Top surface'),
      speed('support_speed', 'Supports'),
      speed('bridge_speed', 'Bridges'),
      speed('travel_speed', 'Travel'),
      flag('enable_overhang_speed', 'Slow overhangs'),
    ],
  },
  {
    title: 'Acceleration',
    fields: [
      acceleration('default_acceleration', 'Default acceleration'),
      acceleration('initial_layer_acceleration', 'First layer accel.'),
      acceleration('outer_wall_acceleration', 'Outer wall accel.'),
      acceleration('inner_wall_acceleration', 'Inner wall accel.'),
      acceleration('top_surface_acceleration', 'Top surface accel.'),
      acceleration('travel_acceleration', 'Travel accel.'),
    ],
  },
  {
    title: 'Bridging',
    fields: [
      flag('detect_overhang_wall', 'Detect overhangs'),
      flag('thick_bridges', 'Thick bridges'),
      num('bridge_flow', 'Bridge flow ratio', 0.1, 2, 0.01),
    ],
  },
  {
    title: 'Supports',
    fields: [
      flag('enable_support', 'Supports'),
      ...support([
        select('support_type', 'Structure', { 'normal(auto)': 'Normal', 'tree(auto)': 'Tree' }),
        num('support_threshold_angle', 'Threshold angle', 0, 89, 1, '°'),
        flag('support_on_build_plate_only', 'On build plate only'),
        flag('support_critical_regions_only', 'Critical regions only'),
        mm('support_top_z_distance', 'Top Z distance', 0, 5),
        mm('support_bottom_z_distance', 'Bottom Z distance', 0, 5),
        mm('support_object_xy_distance', 'Object XY distance', 0, 5),
        num('support_interface_top_layers', 'Interface layers', 0, 20),
        mm('support_interface_spacing', 'Interface spacing', 0, 20, 0.01),
        num('support_interface_speed', 'Interface speed', 1, 2000, 0.5, 'mm/s'),
        select('support_interface_pattern', 'Interface pattern', {
          auto: 'Auto',
          rectilinear: 'Rectilinear',
          concentric: 'Concentric',
          spiralinset: 'Spiral inset',
          rectilinear_interlaced: 'Interlaced',
          grid: 'Grid',
        }),
        select('support_base_pattern', 'Base pattern', {
          default: 'Default',
          rectilinear: 'Rectilinear',
          'rectilinear-grid': 'Grid',
          honeycomb: 'Honeycomb',
          lightning: 'Lightning',
          hollow: 'Hollow',
        }),
        mm('support_base_pattern_spacing', 'Base spacing', 0, 20, 0.01),
      ]),
    ],
  },
  {
    title: 'Bed adhesion',
    fields: [
      select('brim_type', 'Brim', {
        auto_brim: 'Auto',
        no_brim: 'None',
        outer_only: 'Outer',
        inner_only: 'Inner',
        outer_and_inner: 'Both sides',
        brim_ears: 'Mouse ears',
      }),
      mm('brim_width', 'Brim width', 0, 50, 0.5),
      mm('brim_object_gap', 'Brim gap', 0, 2),
      num('skirt_loops', 'Skirt loops', 0, 10),
      mm('skirt_distance', 'Skirt distance', 0, 50, 0.5),
      num('raft_layers', 'Raft layers', 0, 10),
    ],
  },
  {
    title: 'Filament',
    fields: filament([
      temperature('nozzle_temperature_initial_layer', 'First layer nozzle'),
      temperature('nozzle_temperature', 'Nozzle'),
      num('bed_initial', 'First layer bed', 0, 130, 1, '°C'),
      num('bed', 'Bed', 0, 130, 1, '°C'),
      num('filament_flow_ratio', 'Flow ratio', 0.4, 1.5, 0.01),
      num('filament_max_volumetric_speed', 'Max. flow', 0.1, 250, 0.5, 'mm³/s'),
      num('filament_density', 'Density', 0.1, 10, 0.01, 'g/cm³'),
      num('filament_cost', 'Spool cost', 0, 10000, 0.5, '/kg'),
    ]),
  },
  {
    title: 'Cooling and retraction',
    fields: filament([
      fan('fan_min_speed', 'Min. fan'),
      fan('fan_max_speed', 'Max. fan'),
      num('close_fan_the_first_x_layers', 'Fan off for', 0, 1000, 1, 'layers'),
      flag('slow_down_for_layer_cooling', 'Slow for cooling'),
      num('slow_down_layer_time', 'Min. layer time', 0, 120, 0.1, 's'),
      mm('filament_retraction_length', 'Retraction', 0, 20, 0.1),
      num('filament_retraction_speed', 'Retraction speed', 0.1, 2000, 0.1, 'mm/s'),
      mm('filament_z_hop', 'Z hop', 0, 5, 0.1),
    ]),
  },
]
export const customFields: Field[] = [
  mm('width', 'Width', 20, 2500, 1),
  mm('depth', 'Depth', 20, 2500, 1),
  mm('height', 'Height', 20, 2500, 1),
  select('origin', 'Origin', { front: 'Front left', center: 'Center' }),
  select('diameter', 'Filament diameter', { '1.75': '1.75 mm', '2.85': '2.85 mm' }),
  flag('prime', 'Prime line'),
]
export const fields = new Map([...groups.flatMap((g) => g.fields), ...customFields].map((f) => [f.key, f]))
export const customKeys = new Set(customFields.map((f) => f.key))
// Orca automatically changes these for a continuous contour. Mirror that
// behavior before rendering settings so the displayed values are accurate.
export const vaseSettings = {
  wall_loops: '1',
  top_shell_layers: '0',
  sparse_infill_density: '0%',
  enable_support: '0',
  enforce_support_layers: '0',
  detect_thin_wall: '0',
  raft_layers: '0',
}
export const plateMismatch =
  'This build plate has no bed temperature for the filament. Check the temperature or change the plate.'

export function defaultSettings(printer: Printer, color = '#FF753F'): Settings {
  return { ...printer.defaults, color, overrides: {} }
}
export function fieldKey(key: string, plate: Plate) {
  if (key === 'bed' || key === 'bed_initial')
    return plates[plate] + (key === 'bed_initial' ? '_initial_layer' : '')
  return key
}

export function isCustom(printer: Printer) {
  return printer.ref.vendor === 'Custom' && printer.machine.nozzle_diameter.length === 1
}

export function validateValue(f: Field, v: unknown, max = f.max) {
  if (f.kind === 'boolean') return typeof v === 'boolean'
  if (f.kind === 'enum') return typeof v === 'string' && Object.hasOwn(f.options!, v)
  return (
    typeof v === 'number' &&
    Number.isFinite(v) &&
    v >= f.min! &&
    v <= max! &&
    (f.step !== 1 || Number.isInteger(v))
  )
}

function setValue(config: Config, key: string, text: string) {
  const current = config[key]
  config[key] = Array.isArray(current) ? current.map(() => text) : text
}

// A generic machine has no vendor purge/park coordinates. Never reuse fixed
// XY positions from a template after a user changes the dimensions or origin.
function customMachine(configs: ConfigSet, printer: Printer, values: Record<string, Value>) {
  const m = configs.machine
  const w = Number(values.width ?? printer.bed.width),
    d = Number(values.depth ?? printer.bed.depth)
  const x = values.origin === 'center' ? -w / 2 : 0,
    y = values.origin === 'center' ? -d / 2 : 0
  m.printable_area = [
    [x, y],
    [x + w, y],
    [x + w, y + d],
    [x, y + d],
  ].map((p) => p.join('x'))
  m.printable_height = String(values.height ?? printer.bed.maxZ)
  const diameter = Number(values.diameter ?? first(configs.filaments[0], 'filament_diameter', '1.75'))
  configs.filaments[0].filament_diameter = [String(diameter)]
  // Derive the priming stroke from this bed and nozzle. Keep a four mm
  // strip clear in the editor, in the engine, and in the path checks.
  const prime = values.prime !== false
  const length = Math.min(w - 6, 75)
  const z = Number(configs.process.initial_layer_print_height)
  const nozzle = Number(first(m, 'nozzle_diameter'))
  const volume = length * z * (nozzle * 1.15 - z * (1 - Math.PI / 4))
  const extrusion = Number((volume / (Math.PI * (diameter / 2) ** 2)).toFixed(4))
  const maxFlow = Number(first(configs.filaments[0], 'filament_max_volumetric_speed')) || 1
  const feedrate = Math.max(1, Math.floor(60 * Math.min(15, (maxFlow * length) / volume)))
  m.bed_exclude_area = prime
    ? [
        [x, y],
        [x + w, y],
        [x + w, y + 4],
        [x, y + 4],
      ].map((p) => p.join('x'))
    : ['0x0']
  m.machine_start_gcode = [
    'G21',
    'G90',
    'M83',
    'M140 S[bed_temperature_initial_layer_single]',
    'M190 S[bed_temperature_initial_layer_single]',
    'G28',
    'G90',
    'M83',
    ...(prime ? ['G1 Z3 F300', 'G1 X' + (x + 3) + ' Y' + (y + 2) + ' F2400'] : []),
    'M109 S[nozzle_temperature_initial_layer]',
    'G92 E0',
    ...(prime
      ? [
          'G1 Z' + z + ' F300',
          'G1 X' + (x + 3 + length) + ' E' + extrusion + ' F' + feedrate + ' ; prime line',
          'G92 E0',
          'G1 Z' + (z + 1) + ' F300',
        ]
      : []),
  ].join('\n')
  const retract = Math.min(1, Number(valueFor(configs, fields.get('filament_retraction_length')!)))
  m.machine_end_gcode = [
    'M400',
    'G90',
    'M83',
    ...(retract > 0 ? ['G1 E-' + retract + ' F900'] : []),
    'M104 S0',
    'M140 S0',
    'M107',
    '{if max_layer_z < max_print_height}G1 Z{min(max_layer_z+5, max_print_height)} F300{endif}',
    '{if max_layer_z+2 < max_print_height}G1 X' + (x + 3) + ' Y' + (y + d - 3) + ' F2400 ; park{endif}',
    'M400',
    'M84',
  ].join('\n')
}

export function resolveSettings(printer: Printer, settings: Settings) {
  const { process, material, plate, color, overrides } = settings
  if (!Object.hasOwn(plates, plate) || !/^#[0-9a-f]{6}$/i.test(color))
    throw new Error('Invalid plate or filament color.')
  if (!printer.materials(process).includes(material))
    throw new Error('Select a filament compatible with this print profile.')
  const configs: ConfigSet = {
    machine: { ...printer.machine },
    process: {
      ...printer.process(process),
      enable_arc_fitting: '0',
      curr_bed_type: plate,
      filament_colour: [color.toUpperCase()],
    },
    filaments: [{ ...printer.filament(material) }],
  }
  const notes = adaptProcess(configs, overrides)
  // A few specialty presets exceed the ordinary editor limits. Allow a
  // reduction and a return to the original setting without raising the
  // limit for other printers, plates or materials. Only the installed
  // preset can supply that upper bound, never an imported project.
  const temperatureLimits: Record<string, number> = {}
  for (const key of ['nozzle_temperature', 'nozzle_temperature_initial_layer', 'bed', 'bed_initial']) {
    const stock = Number(first(configs.filaments[0], fieldKey(key, plate)))
    if (Number.isFinite(stock) && stock > fields.get(key)!.max!) temperatureLimits[key] = stock
  }
  for (const [k, value] of Object.entries(overrides)) {
    const f = fields.get(k)
    if (!f || !validateValue(f, value, temperatureLimits[k]))
      throw new Error('Invalid setting for ' + (f?.label ?? k) + '. Reset the print settings.')
    if (customKeys.has(k)) {
      if (!isCustom(printer)) throw new Error('Custom dimensions require a generic printer.')
      continue
    }
    const key = fieldKey(k, plate)
    const target = f.material ? configs.filaments[0] : configs.process
    const raw = typeof value === 'boolean' ? (value ? '1' : '0') : String(value) + (f.percent ? '%' : '')
    setValue(target, key, raw)
  }
  if (
    Object.keys(temperatureLimits).some(
      (key) => Number(first(configs.filaments[0], fieldKey(key, plate))) > fields.get(key)!.max!,
    )
  )
    notes.push('This preset uses high temperatures. Verify your hotend and bed limits before printing.')
  if (!(Number(first(configs.filaments[0], 'filament_density')) > 0))
    notes.push('Enter the filament density in Advanced settings to estimate weight and cost.')
  if (Object.hasOwn(overrides, 'support_type')) configs.process.support_style = 'default'
  if (first(configs.process, 'spiral_mode') === '1') {
    Object.assign(configs.process, vaseSettings)
    notes.push(
      'Spiral vase mode uses one continuous wall, no infill, top or supports. Use a single solid outline.',
    )
  }
  if (isCustom(printer)) customMachine(configs, printer, overrides)
  configureTools(configs)
  return { configs, notes, temperatureLimits }
}

export function configure(printer: Printer, settings: Settings) {
  return resolveSettings(printer, settings).configs
}

export function valueFor(configs: ConfigSet, field: Field): Value {
  const {
    machine,
    process,
    filaments: [material],
  } = configs
  if (customKeys.has(field.key)) {
    const bed = bedFromConfig(machine)
    return (
      {
        width: bed.width,
        depth: bed.depth,
        height: bed.maxZ,
        origin: bed.minX < 0 ? 'center' : 'front',
        diameter: first(material, 'filament_diameter', '1.75'),
        prime: bed.excluded.length > 0,
      } as Record<string, Value>
    )[field.key]
  }
  const key = fieldKey(field.key, first(process, 'curr_bed_type') as Plate)
  let raw = first(field.material ? material : process, key)
  if (raw === 'nil' || !raw) raw = first(machine, key.replace(/^filament_/, ''), '0')
  if (field.kind === 'boolean') return raw === '1'
  if (field.kind === 'enum') return raw
  if (raw.endsWith('%') && (key === 'line_width' || key.endsWith('_line_width'))) {
    return Number(((parseFloat(raw) * Number(first(machine, 'nozzle_diameter'))) / 100).toFixed(5))
  }
  return parseFloat(raw)
}

// Bambu uses zero for a plate and material that cannot be combined.
// Other machines can legitimately start and print on an unheated bed.
export function plateStatus(configs: ConfigSet, plate: Plate) {
  const f = configs.filaments[0]
  const heated = Number(first(f, plates[plate])) > 0
  if (first(configs.machine, 'printer_model').startsWith('Bambu Lab ')) {
    const firstLayer = Number(first(f, plates[plate] + '_initial_layer'))
    if (!heated || !(firstLayer > 0)) return 'unavailable'
  }
  return heated ? 'heated' : 'unheated'
}

export function settingsIssue(configs: ConfigSet, objectCount = 1): string | null {
  const {
    process,
    filaments: [f],
  } = configs
  if (objectCount > 1 && first(process, 'spiral_mode') === '1')
    return 'Print a single object in spiral vase mode, or turn it off in Advanced settings.'
  const { min, max, firstMax } = layerLimits(configs)
  for (const [key, label, limit] of [
    ['layer_height', 'Layer height', max],
    ['initial_layer_print_height', 'First layer height', firstMax],
  ] as const) {
    const height = Number(first(process, key))
    if (!Number.isFinite(height) || height <= 0)
      return label + ' is missing. Choose a different print profile.'
    if (height < min - 0.0001 || height > limit + 0.0001)
      return label + ' must be ' + min + '–' + limit + ' mm for this nozzle.'
  }
  const low = Number(first(f, 'nozzle_temperature_range_low'))
  const high = Number(first(f, 'nozzle_temperature_range_high'))
  for (const key of ['nozzle_temperature', 'nozzle_temperature_initial_layer']) {
    const t = Number(first(f, key))
    if (!Number.isFinite(t) || t <= 0)
      return 'This filament has no usable nozzle temperature. Choose another preset.'
    if (high > low && (t < low || t > high)) {
      const label = key === 'nozzle_temperature' ? 'Nozzle' : 'First layer nozzle'
      const limit = t < low ? 'at least ' + low : 'at most ' + high
      return label + ' temperature must be ' + limit + ' °C. Check Filament in Advanced settings.'
    }
  }
  if (plateStatus(configs, first(process, 'curr_bed_type') as Plate) === 'unavailable') {
    return plateMismatch
  }
  const minFan = Number(first(f, 'fan_min_speed'))
  const maxFan = Number(first(f, 'fan_max_speed'))
  if (![minFan, maxFan].every((n) => n >= 0 && n <= 100))
    return 'Set both fan speeds to 0–100% in Advanced settings or choose another filament.'
  if (minFan > maxFan) return 'Minimum fan speed exceeds maximum fan speed.'
  return null
}

export function switchProcess(printer: Printer, settings: Settings, process: string): Settings {
  const material = printer.materials(process).includes(settings.material)
    ? settings.material
    : printer.recommended(process)
  return {
    ...settings,
    process,
    material,
    overrides: Object.fromEntries(
      Object.entries(settings.overrides).filter(
        ([k]) => customKeys.has(k) || (material === settings.material && fields.get(k)?.material),
      ),
    ),
  }
}
export function switchMaterial(settings: Settings, material: string): Settings {
  return {
    ...settings,
    material,
    overrides: Object.fromEntries(
      Object.entries(settings.overrides).filter(([k]) => !fields.get(k)?.material),
    ),
  }
}
