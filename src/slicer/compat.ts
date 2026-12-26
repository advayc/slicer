import type { Config, ConfigSet } from '@muon3d/slicer-engine-protocol'

// These pinned presets cannot produce a verified single-filament job.
// Keep them in the upstream archive so a future engine can re-test them.
export function unavailablePreset(name: string) {
  if (/^re3D (Giga|Tera)botX 2 /.test(name))
    return 'This pellet extruder needs its own heating and feeding routines.'
  if (/^Creality (?:(?:K2|Sermoon M300) 0\.4|SPARKX i7 0\.[2468]) nozzle$/.test(name))
    return 'The engine does not support this preset’s cutter retraction.'
  if (/^Anycubic Kobra S1 Max /.test(name))
    return 'This preset includes a purge move outside its build volume.'
  if (/^Lulzbot Taz Pro (Dual|S) 0\.5 nozzle$/.test(name))
    return 'This preset purges a second tool after single-filament jobs.'
}

// These exceptions are tied to the pinned 0.6.0-m1.9 vendor bundle. Preserve
// original printer scripts apart from the exact incompatibilities below.
export function adaptMachine(machine: Config) {
  const m = { ...machine }
  const name = String(m.name)
  const changes: string[] = []
  const before = 'before_layer_change_gcode'
  if (
    /^(Anycubic (Kobra (Max|Plus)|Vyper)|Raise3D Pro3 Plus|Wanhao D12-300) /.test(name) &&
    m.use_relative_e_distances === '1' &&
    !/^\s*G92\s+E0/m.test(String(m[before]))
  ) {
    m[before] = String(m[before] || '') + '\nG92 E0\n'
    changes.push('Added the layer reset required for relative extrusion.')
  }
  if (/^Anycubic Kobra 2 /.test(name)) {
    for (const key of [before, 'layer_change_gcode']) {
      m[key] = String(m[key] || '').replace(/^\[layer_num\] @ \[layer_z\]mm$/gm, '; $&')
    }
    changes.push('Commented out invalid layer labels in the printer preset.')
  }
  if (/^Dremel 3D4[05] /.test(name) && m.use_relative_e_distances === '0') {
    m[before] = String(m[before]).replace(/^G92 E0$/gm, '')
    changes.push('Removed the per-layer reset for absolute extrusion.')
  }
  if (/^E3NG v1\.2S /.test(name) && m.use_firmware_retraction === '1') {
    m.wipe = ['0']
    changes.push('Wiping is disabled because the firmware handles retractions.')
  }
  if (/^SeeMeCNC BOSSdelta 500 0521 /.test(name) && String(m.extruder_printable_height) === '2100') {
    m.extruder_printable_height = ['0']
    changes.push('Using the machine’s full printable height for its single extruder.')
  }
  if (
    /^Anycubic Kobra (S1 Max|X) /.test(name) &&
    String(m.retraction_distances_when_cut) === '0' &&
    m.enable_long_retraction_when_cut === '0'
  ) {
    // The engine validates even this unused field. Use its default, leaving long retraction off.
    m.retraction_distances_when_cut = ['18']
  }
  return { machine: m, changes }
}

const scalar = (config: Config, key: string) => Number([config[key]].flat()[0])
const fixed = (n: number) => Number(n.toFixed(4))

export function layerLimits({ machine }: ConfigSet) {
  const nozzle = scalar(machine, 'nozzle_diameter')
  const min = scalar(machine, 'min_layer_height')
  const max = scalar(machine, 'max_layer_height')
  // Non-positive machine limits mean automatic in Orca. Stock first
  // layers may be thicker than the profile's normal layer-height range.
  return {
    min: min > 0 ? min : Math.max(0.04, fixed(nozzle * 0.1)),
    max: max > 0 ? Math.min(max, fixed(nozzle * 0.8)) : fixed(nozzle * 0.8),
    firstMax: fixed(nozzle * 0.8),
  }
}

export function adaptProcess(configs: ConfigSet, overrides: Record<string, unknown>) {
  const {
    machine,
    process,
    filaments: [material],
  } = configs
  const notes: string[] = []
  const nozzle = scalar(machine, 'nozzle_diameter')
  const { min, max, firstMax } = layerLimits(configs)
  if (String(machine.name) === 'M3D Enabler D8500 0.4 nozzle')
    notes.push(
      'Startup turns off bed heat and resets Z after probing. Preview uses the commanded layer heights. Verify probe calibration before printing.',
    )
  // Manual support presets rely on painted enforcers that this workspace
  // cannot provide. Enabling supports here always means automatic placement.
  if (
    !Object.hasOwn(overrides, 'support_type') &&
    /^(normal|tree)\(manual\)$/.test(String(process.support_type))
  ) {
    process.support_type = String(process.support_type).replace('(manual)', '(auto)')
    process.support_style = 'default'
    if (overrides.enable_support ?? process.enable_support === '1')
      notes.push('Support placement is automatic for this profile.')
  }
  // A few vendor defaults (including 0.2 mm layers on a 0.2 mm nozzle)
  // exceed this nozzle's range. Always show corrections in the inspector.
  for (const [key, label, limit] of [
    ['layer_height', 'Layer height', max],
    ['initial_layer_print_height', 'First layer', firstMax],
  ] as const) {
    const original = scalar(process, key)
    if (
      !Object.hasOwn(overrides, key) &&
      original > 0 &&
      (original > limit + 0.0001 || original < min - 0.0001)
    ) {
      const height = Math.max(min, Math.min(limit, original >= nozzle ? fixed(0.6 * nozzle) : original))
      process[key] = String(height)
      notes.push(label + ' adjusted from ' + original + ' to ' + height + ' mm for this nozzle.')
    }
  }
  const low = scalar(material, 'fan_min_speed'),
    high = scalar(material, 'fan_max_speed')
  if (low > high && high >= 0 && !Object.hasOwn(overrides, 'fan_min_speed')) {
    material.fan_min_speed = [String(high)]
    notes.push('Minimum fan speed reduced to the filament’s preset maximum of ' + high + '%.')
  }
  return notes
}
