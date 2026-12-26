import { abortReason, runWorker } from '../task.ts'
import type { ConfigSet, GcodeStats } from '@muon3d/slicer-engine-protocol'

export interface BambuJob {
  gcode: Uint8Array
  configs: ConfigSet
  modelId: string
  stats: GcodeStats
  /** In the same order and plate coordinates as the actual slice request. */
  objects: { name: string; mesh: { positions: Float32Array } }[]
}

// Cross-check the ID and label independently. A stale ID must never turn a
// slice for one printer into a package advertised for another printer.
// Source: the BBL machine_model entries in the bundled Muon3D profile set.
const models = new Map([
  ['Bambu Lab A1', 'N2S'],
  ['Bambu Lab A1 mini', 'N1'],
  ['Bambu Lab A2L', 'N9'],
  ['Bambu Lab H2S', 'O1S'],
  ['Bambu Lab P1P', 'C11'],
  ['Bambu Lab P1S', 'C12'],
  ['Bambu Lab P2S', 'N7'],
  ['Bambu Lab X1', 'BL-P002'],
  ['Bambu Lab X1 Carbon', 'BL-P001'],
  ['Bambu Lab X1E', 'C13'],
])

export function canPackageBambu({ machine, process, filaments }: ConfigSet, modelId?: string): boolean {
  return Boolean(
    modelId &&
    typeof machine.printer_model === 'string' &&
    models.get(machine.printer_model) === modelId &&
    Array.isArray(machine.nozzle_diameter) &&
    machine.nozzle_diameter.length === 1 &&
    Number(machine.nozzle_diameter[0]) > 0 &&
    Array.isArray(machine.printable_area) &&
    String(machine.extruder_type) === 'Direct Drive' &&
    String(process.nozzle_volume_type ?? machine.nozzle_volume_type ?? machine.default_nozzle_volume_type) ===
      'Standard' &&
    filaments.length === 1,
  )
}

/** Preserve the source arrays so downloading a package never destroys the live preview. */
export async function packageBambu(job: BambuJob, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  if (signal?.aborted) throw abortReason(signal)
  if (!canPackageBambu(job.configs, job.modelId)) {
    throw new Error('A package needs a single-nozzle Bambu Lab profile and one filament.')
  }
  if (typeof Worker === 'undefined') return (await import('./archive.ts')).buildPackage(job)
  return runWorker<Uint8Array<ArrayBuffer>>(
    new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
    {
      input: job,
      signal,
      timeoutMessage: 'Packing timed out. Download the G-code or use a simpler mesh.',
      failure: 'Could not build the print package.',
    },
  )
}
