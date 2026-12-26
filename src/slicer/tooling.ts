import type { ConfigSet } from '@muon3d/slicer-engine-protocol'

const mixed = 'Choose a profile with the same diameter on every nozzle.'
const duplicate = 'Copy and mirror modes use a second head outside the single-filament preview.'
const incomplete =
  'This profile has incomplete or unsupported extruder settings. Choose another printer profile.'

// Muon 0.6.0-m1.9. The public index omits scripts and extruder tables. Avoid
// loading every vendor at startup. The offline test checks these groups against the actual
// scripts and flattened extruder tables (1 mixed, 30 copy/mirror, 10 more incomplete).
export function unsupportedTooling(name: string): string | undefined {
  if (name === 'Snapmaker U1 (0.4+0.6 nozzle)') return mixed
  if (/^(?:RatRig V-Core 4 IDEX (?:300|400|500)|(?:EXO42|EXO65|SH65) IDRE) (?:COPY|MIRROR) MODE /.test(name))
    return duplicate
  if (
    /^(?:Elegoo Neptune 2D|Sovol SV02) 0\.4 nozzle$/.test(name) ||
    /^Flashforge Adventurer 3 Series 0\.[46] Nozzle$/.test(name) ||
    /^Raise3D Pro3(?: Plus)? 0\.4 nozzle \((?:Dual|Left|Right)\)$/.test(name)
  )
    return incomplete
}

export function configureTools({ machine, process, filaments }: ConfigSet): void {
  const issue = unsupportedTooling(String(machine.name))
  if (issue) throw new Error(issue)
  if (filaments.length !== 1) throw new Error('Select one filament for this print.')
  if (
    /^[ \t]*(?:IDEX_(?:COPY|MIRROR)\b|START_PRINT\b[^;\r\n]*\b(?:COPY|MIRROR)=1\b)/m.test(
      String(machine.machine_start_gcode),
    )
  )
    throw new Error(duplicate)

  const nozzles = machine.nozzle_diameter
  if (
    !Array.isArray(nozzles) ||
    !nozzles.length ||
    nozzles.some((d) => !Number.isFinite(Number(d)) || Number(d) <= 0)
  )
    throw new Error(incomplete)
  if (nozzles.length === 1) return
  if (new Set(nozzles).size !== 1) throw new Error(mixed)

  // In 0.6.0-m1.9, engine/bridge/cli_config.cpp:633–679 reads extruder_type
  // and nozzle_volume_type by physical nozzle when filament_colour is set.
  // The absent volume type defaults to a one-element vector. Supply every
  // Standard slot explicitly. Variant rows can outnumber physical nozzles.
  const { extruder_type: types, printer_extruder_id: ids, printer_extruder_variant: variants } = machine
  if (
    !Array.isArray(types) ||
    types.length !== nozzles.length ||
    types.some((type) => type !== 'Direct Drive' && type !== 'Bowden') ||
    !Array.isArray(ids) ||
    !Array.isArray(variants) ||
    ids.length !== variants.length ||
    types.some((type, i) => !ids.some((id, j) => id === String(i + 1) && variants[j] === type + ' Standard'))
  )
    throw new Error(incomplete)
  for (const volumes of [
    machine.default_nozzle_volume_type,
    machine.nozzle_volume_type,
    process.nozzle_volume_type,
  ]) {
    if (
      volumes !== undefined &&
      (!Array.isArray(volumes) || volumes.length !== nozzles.length || volumes.some((v) => v !== 'Standard'))
    )
      throw new Error(incomplete)
  }
  process.nozzle_volume_type = nozzles.map(() => 'Standard')
}
