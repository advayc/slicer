import type { BambuJob } from './index.ts'
import { blockWindow, orcaBlocks } from '../slicer/blocks.ts'
import { compatibility, escapeXml, xml } from './model.ts'

const decoder = new TextDecoder()

// Scan for feature comments without decoding another potentially large string.
function hasSupport(data: Uint8Array) {
  const marker = new TextEncoder().encode('\n; FEATURE: Support')
  for (let i = data.indexOf(10); i !== -1; i = data.indexOf(10, i + 1)) {
    if (data[i + 1] === 59 && marker.every((value, j) => data[i + j] === value)) return true
  }
  return false
}

/** Use the emitted settings, not UI defaults. Reject mismatched plate data rather
 * than labeling a different printer's instructions as a Bambu job. */
export function describe(job: BambuJob) {
  const {
    configs: {
      machine,
      process,
      filaments: [filament],
    },
    objects,
    stats,
    gcode,
  } = job
  const head = decoder.decode(gcode.subarray(0, blockWindow))
  const tail = decoder.decode(gcode.subarray(-64 * 1024))
  const blocks = orcaBlocks(head, tail)
  const header = head.match(/^; CONFIG_BLOCK_START\r?\n([\s\S]+?)^; CONFIG_BLOCK_END/m)?.[1]
  if (!blocks?.configFirst || !header) throw new Error('The Bambu G-code is incomplete.')
  const { version } = blocks
  const config = Object.fromEntries(
    [...header.matchAll(/^; (\w+) = (.*)$/gm)].map(([, k, v]) => [k, v.trim().replace(/^"|"$/g, '')]),
  )
  const color = config.filament_colour,
    nozzle = Number(config.nozzle_diameter)
  if (
    config.printer_model !== machine.printer_model ||
    config.printer_settings_id !== machine.name ||
    String(machine.nozzle_diameter) !== config.nozzle_diameter ||
    config.filament_type !== String(filament.filament_type) ||
    config.filament_settings_id !== filament.name ||
    !/^#[0-9a-f]{6}$/i.test(color) ||
    !config.curr_bed_type ||
    (process.filament_colour && color.toLowerCase() !== String(process.filament_colour).toLowerCase()) ||
    (process.curr_bed_type && config.curr_bed_type !== process.curr_bed_type) ||
    !Array.isArray(machine.printable_area) ||
    config.nozzle_volume_type !== 'Standard' ||
    config.extruder_type !== 'Direct Drive'
  )
    throw new Error('The Bambu profile does not match the sliced printer, nozzle or filament.')
  const labelText = head.match(/^; model label id: ([\d, ]+)/m)?.[1]
  const labels = labelText ? labelText.split(',').map(Number) : objects.map((_, i) => i + 1)
  if (
    !objects.length ||
    labels.length !== objects.length ||
    labels.some((id) => !Number.isSafeInteger(id) || id <= 0) ||
    new Set(labels).size !== labels.length ||
    (config.gcode_label_objects === '1' && !labelText)
  )
    throw new Error('The plate objects do not match the sliced object labels.')
  const { printTimeSeconds: time, filamentMm: mm, layers } = stats
  // A preset without a density still has a measurable extrusion length.
  // Keep its G-code intact and omit unavailable mass estimates from XML.
  // Match the slicer's own `density > 0` rule: a missing, zero, negative or
  // non-numeric density means mass is unknown (sentinel 0, omitted below),
  // not a slice error. Only a positive density with no computed mass is wrong.
  const grams = stats.filamentG ?? (Number(config.filament_density) > 0 ? null : 0)
  if (
    time == null ||
    mm == null ||
    grams == null ||
    layers == null ||
    !Number.isFinite(time + mm + grams + layers) ||
    Math.min(time, mm, grams) < 0 ||
    layers < 1 ||
    layers !== Number(head.match(/^; total layer number: (\d+)/m)?.[1])
  )
    throw new Error('The slice has missing or inconsistent print estimates.')
  const seconds = { d: 86400, h: 3600, m: 60, s: 1 }
  const first = [...(stats.firstLayerTimeText ?? '').matchAll(/([\d.]+)\s*([dhms])/g)].reduce(
    (sum, [, n, unit]) => sum + Number(n) * seconds[unit as keyof typeof seconds],
    0,
  )
  const project: Record<string, string | string[]> = {
    ...machine,
    ...process,
    ...filament,
    version: compatibility,
    name: 'project_settings',
    from: 'project',
    printer_settings_id: machine.name,
    print_settings_id: process.name,
    filament_settings_id: [String(filament.name)],
    filament_ids: [config.filament_ids ?? ''],
    filament_colour: [color],
    filament_map: ['1'],
    curr_bed_type: config.curr_bed_type,
    nozzle_volume_type: [config.nozzle_volume_type],
  }
  // Bambu Studio stores one index per supported nozzle variant. Standard
  // and high-flow variants here both use the job's single filament slot.
  if (Array.isArray(filament.filament_extruder_variant))
    project.filament_self_index = filament.filament_extruder_variant.map(() => '1')
  for (const key of [
    'inherits',
    'type',
    'filament_id',
    'compatible_printers',
    'compatible_printers_condition',
    'compatible_prints',
    'compatible_prints_condition',
  ])
    delete project[key]
  // Actual emitted support can differ from the support toggle.
  const support = hasSupport(gcode)
  return {
    project,
    config,
    support,
    version,
    labels,
    nozzle,
    color,
    area: machine.printable_area,
    first,
    time,
    mm,
    grams,
    layers,
  }
}
type Details = ReturnType<typeof describe>

function metadata(values: Record<string, string | number | boolean>) {
  return Object.entries(values)
    .map(([k, v]) => `    <metadata key="${k}" value="${escapeXml(String(v))}"/>`)
    .join('\n')
}

export function modelSettings({ objects }: BambuJob, { labels }: Details) {
  return `${xml}<config>
${objects
  .map(
    ({ name, mesh }, i) => `  <object id="${i + 1}">
${metadata({ name, extruder: 1 })}
    <metadata face_count="${mesh.positions.length / 9}"/>
    <part id="${i + 1}" subtype="normal_part">
${metadata({ name, matrix: '1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1' })}
    </part>
  </object>`,
  )
  .join('\n')}
  <plate>
${metadata({
  plater_id: 1,
  plater_name: '',
  locked: false,
  filament_map_mode: 'Auto For Flush',
  filament_maps: 1,
  filament_volume_maps: 0,
  gcode_file: 'Metadata/plate_1.gcode',
  thumbnail_file: 'Metadata/plate_1.png',
  thumbnail_no_light_file: 'Metadata/plate_no_light_1.png',
  top_file: 'Metadata/top_1.png',
  pick_file: 'Metadata/pick_1.png',
})}
${labels
  .map(
    (label, i) => `    <model_instance>
${metadata({ object_id: i + 1, instance_id: 0, identify_id: label })}
    </model_instance>`,
  )
  .join('\n')}
  </plate>
  <assemble/>
</config>`
}

export function sliceInfo({ objects, modelId }: BambuJob, d: Details) {
  const { labels, config, time, nozzle, grams, mm, first, layers } = d
  const support = d.support
  const weight = grams > 0 ? grams.toFixed(2) : undefined
  const massAttribute = weight ? ` used_g="${weight}"` : ''
  return `${xml}<config>
  <header>
    <header_item key="X-BBL-Client-Type" value="slicer"/>
    <header_item key="X-BBL-Client-Version" value="${compatibility}"/>
    <header_item key="OrcaSlicer-Version" value="${escapeXml(d.version)}"/>
  </header>
  <plate>
${metadata({
  index: 1,
  extruder_type: 0,
  nozzle_volume_type: 0,
  printer_model_id: modelId,
  nozzle_diameters: nozzle,
  timelapse_type: Number(config.timelapse_type) || 0,
  prediction: Math.round(time),
  ...(weight ? { weight } : {}),
  ...(first > 0 ? { first_layer_time: first } : {}),
  outside: false,
  support_used: support,
  label_object_enabled: config.gcode_label_objects === '1',
  enable_filament_dynamic_map: false,
  has_filament_switcher: false,
  filament_maps: 1,
  limit_filament_maps: 0,
})}
${objects.map(({ name }, i) => `    <object identify_id="${labels[i]}" name="${escapeXml(name)}" skipped="false"/>`).join('\n')}
    <filament id="1" tray_info_idx="${escapeXml(config.filament_ids ?? '')}" type="${escapeXml(config.filament_type)}" color="${d.color}" used_m="${(mm / 1000).toFixed(2)}"${massAttribute} group_id="0" nozzle_diameter="${nozzle.toFixed(2)}" volume_type="Standard" used_for_object="true" used_for_support="${support}" directly_used="true"/>
    <nozzle id="0" extruder_id="1" nozzle_diameter="${nozzle}" volume_type="Standard"/>
    <layer_filament_lists><layer_filament_list filament_list="0" layer_ranges="0 ${layers - 1}"/></layer_filament_lists>
  </plate>
</config>`
}
