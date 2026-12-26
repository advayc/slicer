import {
  flattenPreset,
  type Config,
  type ProfileIndex,
  type VendorBundle,
} from '@muon3d/slicer-engine-protocol'
import { gunzipSync } from 'fflate'
import { adaptMachine, unavailablePreset } from './compat'
import { unsupportedTooling } from './tooling'
import { bedFromConfig } from './bed'

export type ProfileRef = {
  vendor: string
  name: string
  model: string
  nozzle: number
  image?: string
}
type MachineOptions = { processes: string[]; filaments: string[] }
export interface Bundle {
  bundle: VendorBundle
  machines: Record<string, MachineOptions>
  restricted: Record<string, string[]>
}
export interface Catalog {
  index: ProfileIndex
  profiles: ProfileRef[]
  unavailable: { ref: ProfileRef; reason: string }[]
  loadBundle: (id: string) => Promise<Bundle>
}

export const defaultMachine = 'Bambu Lab A1 0.4 nozzle'

const base = import.meta.env.BASE_URL

async function read(path: string) {
  const response = await fetch(base + path)
  if (!response.ok) throw new Error('Could not load the printer library. Check your connection and retry.')
  return new Uint8Array(await response.arrayBuffer())
}

export function decodeBundle(b: Uint8Array): Bundle {
  // Static hosts can also apply gzip transfer encoding to an already compressed file.
  const raw = b[0] === 31 && b[1] === 139 ? gunzipSync(b) : b
  return JSON.parse(new TextDecoder().decode(raw))
}

export function makeCatalog(index: ProfileIndex, load: (path: string) => Promise<Bundle>): Catalog {
  const cache = new Map<string, Promise<Bundle>>()
  const presets = index.vendors.flatMap((v) =>
    v.printers.map((p) => {
      const cover = v.models.find((m) => m.name === p.model)?.cover
      return {
        name: p.name,
        vendor: v.id,
        model: p.model || p.name,
        nozzle: Number(p.nozzle[0]),
        image: cover ? base + 'printers/' + cover.split('/').pop() : undefined,
      }
    }),
  )
  const profiles: ProfileRef[] = []
  const unavailable: Catalog['unavailable'] = []
  for (const ref of presets) {
    const reason = unavailablePreset(ref.name) || unsupportedTooling(ref.name)
    if (reason) unavailable.push({ ref, reason })
    else profiles.push(ref)
  }
  return {
    index,
    profiles,
    unavailable,
    loadBundle(id: string) {
      const vendor = index.vendors.find((v) => v.id === id)
      if (!vendor) throw new Error('This printer is no longer in the catalog. Select a new one.')
      if (!cache.has(id)) {
        const pending = load('profiles/' + vendor.bundle.path)
          .then((data) => {
            if (data.bundle.vendor.id !== id) throw new Error('Mismatched machine presets. Refresh the page.')
            return data
          })
          .catch((error) => {
            cache.delete(id)
            throw error
          })
        cache.set(id, pending)
      }
      return cache.get(id)!
    },
  }
}

export async function loadCatalog() {
  const index: ProfileIndex = JSON.parse(new TextDecoder().decode(await read('profiles/index.json')))
  return makeCatalog(index, async (path) => decodeBundle(await read(path)))
}

export function first(config: Config, key: string, fallback = ''): string {
  const raw = config[key]
  const value = Array.isArray(raw) ? raw[0] : raw
  return value == null || value === '' ? fallback : String(value)
}

export const plates = {
  'High Temp Plate': 'hot_plate_temp',
  'Textured PEI Plate': 'textured_plate_temp',
  'Cool Plate': 'cool_plate_temp',
  'Engineering Plate': 'eng_plate_temp',
  'Textured Cool Plate': 'textured_cool_plate_temp',
  'Supertack Plate': 'supertack_plate_temp',
} as const
export type Plate = keyof typeof plates
export type Printer = ReturnType<typeof resolvePrinter>

export function alias(name: string) {
  return name.split('@')[0].trim()
}

export function resolvePrinter(catalog: Catalog, ref: ProfileRef, data: Bundle, library: VendorBundle) {
  const vendor = data.bundle
  const sources = { vendor, library, defaults: catalog.index.defaults }
  const { machine, changes } = adaptMachine(flattenPreset('machine', ref.name, sources))
  const { processes, filaments: stock } = data.machines[ref.name]
  // Volumic uses this zero-temperature preset to park the unused head
  // on dual-extruder jobs. It cannot serve as the single active filament.
  const filaments = ref.vendor === 'Volumic' ? stock.filter((name) => name !== 'Désactivé') : stock
  const modelInfo = vendor.models[ref.model]
  const requestedProcess = first(machine, 'default_print_profile')
  const requestedFilament = first(machine, 'default_filament_profile')
  const suggested = modelInfo?.default_bed_type || first(machine, 'default_bed_type')
  const plate: Plate = Object.hasOwn(plates, suggested) ? (suggested as Plate) : 'High Temp Plate'

  const process = processes.includes(requestedProcess)
    ? requestedProcess
    : (processes.find((n) => /0\.2(?:0)?\s*mm.*standard/i.test(n)) ??
      processes.find((n) => /standard|normal/i.test(n)) ??
      processes[0])
  const materials = (processName: string) =>
    filaments.filter((name) => !data.restricted[name] || data.restricted[name].includes(processName))
  function recommended(processName: string) {
    const names = materials(processName)
    return names.includes(requestedFilament)
      ? requestedFilament
      : (names.find((n) => /^generic pla\s*(?:@|$)/i.test(n)) ??
          names.find((n) => /\bPLA\b/i.test(n)) ??
          names[0])
  }
  const material = recommended(process)
  if (!process || !material) throw new Error('This nozzle has no matching print and material presets.')
  const bed = bedFromConfig(machine)
  return {
    ref,
    machine,
    bed,
    changes,
    modelId: modelInfo?.model_id,
    processes,
    materials,
    recommended,
    recommendedMaterials: (modelInfo?.default_materials || '').split(';'),
    defaults: { process, material, plate },
    process(name: string) {
      if (!processes.includes(name)) throw new Error('Select a matching print profile for this nozzle.')
      return flattenPreset('process', name, sources)
    },
    filament(name: string) {
      if (!filaments.includes(name)) throw new Error('Select a matching material for this printer.')
      return flattenPreset('filament', name, sources)
    },
  }
}

export async function loadPrinter(catalog: Catalog, name: string) {
  const ref = catalog.profiles.find((p) => p.name === name)
  if (!ref)
    throw new Error(
      unavailablePreset(name) ||
        unsupportedTooling(name) ||
        'Unknown printer profile. Choose another printer.',
    )
  const [data, { bundle: library }] = await Promise.all([
    catalog.loadBundle(ref.vendor),
    catalog.loadBundle(catalog.index.library),
  ])
  return resolvePrinter(catalog, ref, data, library)
}
