import { abortReason, runWorker } from '../task'
import {
  EngineConnection,
  workerTransport,
  type GcodeStats,
  type ConfigSet,
  type EngineManifest,
} from '@muon3d/slicer-engine-protocol'
import type { Motion } from '../motion'
import { printObjects, type Placed } from '../model/plate'
import { first, type Catalog } from './profiles'
import type { Bed } from './bed'
import type { AnalysisInput, ImportedGcodeInput } from './analyze'
import AnalysisWorker from './analyze.worker.ts?worker&inline'
import { settingsIssue } from './settings'

export interface Job {
  code: string
  motion: Motion
  stats?: GcodeStats
  warnings: string[]
}
export interface Progress {
  message: string
  percent: number
}

function analyzeJob(input: AnalysisInput, signal: AbortSignal) {
  // Keep the small verifier with the page. A long slice can still finish
  // and be exported if the static host goes away after the engine loads.
  return runWorker<Pick<Job, 'motion' | 'code'>>(new AnalysisWorker(), {
    input: { kind: 'slice', input },
    signal,
    transfer: [input.bytes.buffer as ArrayBuffer],
    failure: 'The preview stopped. Save your project and try again with a smaller job.',
  })
}

export function analyzeImportedJob(input: ImportedGcodeInput, signal: AbortSignal) {
  return runWorker<Pick<Job, 'motion' | 'code'>>(new AnalysisWorker(), {
    input: { kind: 'import', input },
    signal,
    transfer: [input.bytes.buffer as ArrayBuffer],
    timeoutMessage: 'G-code parsing took over two minutes. Try a smaller file.',
    failure: 'The G-code reader stopped. Reload the page or try a smaller file.',
  })
}

async function start(catalog: Catalog, signal: AbortSignal, threaded: boolean) {
  const base = new URL(import.meta.env.BASE_URL + 'engine/', document.baseURI)
  const response = await fetch(new URL('manifest.json', base), { signal })
  if (!response.ok) throw new Error('The slicing engine is unavailable. Reload and try again.')
  const manifest: EngineManifest = await response.json()
  signal.throwIfAborted()
  if (!manifest.host) throw new Error('The slicing runtime is missing. Refresh the page.')
  const url = new URL(manifest.host.file, base)
  if (url.origin !== location.origin) throw new Error('Invalid worker address.')
  const worker = new Worker(url, { type: 'module', name: 'Slicer · OrcaSlicer' })
  const engine = new EngineConnection(workerTransport(worker))
  const close = () => {
    signal.removeEventListener('abort', close)
    engine.close()
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    const { engine: info, variants } = await engine.open({ name: 'Slicer', version: '0.1.0' })
    if (
      info.orca.commit !== catalog.index.engine.orca.commit ||
      info.commit !== catalog.index.source.commit
    ) {
      throw new Error('The slicer and profile versions differ. Refresh the page to update both.')
    }
    const variant = threaded && variants.includes('mt') ? 'mt' : 'st'
    const threads = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1))
    await engine.request('load', { variant, threads }, { signal })
    return { engine, close }
  } catch (e) {
    close()
    signal.throwIfAborted()
    if (threaded) return start(catalog, signal, false)
    throw e
  }
}

export async function runSlice(
  catalog: Catalog,
  configs: ConfigSet,
  bed: Bed,
  items: Placed[],
  onProgress: (p: Progress) => void,
  signal: AbortSignal,
): Promise<Job> {
  const issue = settingsIssue(configs, items.length)
  if (issue) throw new Error(issue)
  if (!items.length || items.some((i) => i.outside))
    throw new Error('Place each model inside the printable area.')
  const objects = printObjects(items)
  const timer = new AbortController()
  const abort = () => timer.abort(abortReason(signal))
  signal.throwIfAborted()
  signal.addEventListener('abort', abort, { once: true })
  const timeout = window.setTimeout(
    () =>
      timer.abort(
        new Error('The slice took over ten minutes. Try fewer objects or a coarser print profile.'),
      ),
    600000,
  )
  try {
    onProgress({ percent: 1, message: 'Loading slicer' })
    // WebKit can terminate the entire page while JavaScriptCore optimizes
    // the threaded WASM module. A crashed tab cannot retry via start().
    const threaded = window.crossOriginIsolated && !navigator.vendor.startsWith('Apple')
    const { engine, close } = await start(catalog, timer.signal, threaded)
    let result
    try {
      onProgress({ percent: 3, message: 'Checking build volume' })
      const check = await engine.request('check', { configs, objects }, { signal: timer.signal })
      const failed = check.objects.findIndex((o) => !o.inside || o.exclusionHits.length)
      if (failed >= 0)
        throw new Error(
          items[failed].part.name +
            ' intersects a reserved area or leaves the build volume. Move it before slicing.',
        )
      result = await engine.request(
        'slice',
        { configs, objects, output: { toolpaths: false, toolpathExtras: false } },
        {
          signal: timer.signal,
          onProgress: ({ percent, message }) =>
            onProgress({ percent: Math.min(95, Math.round(4 + percent * 0.91)), message }),
        },
      )
    } finally {
      // A job owns its worker so cancellation also stops single-threaded WASM
      // and so the browser can reclaim the engine heap before playback.
      close()
    }
    const { gcode: bytes, stats } = result
    onProgress({ percent: 96, message: 'Verifying print moves' })
    if (!bytes.length || !stats.layers)
      throw new Error('No layers were produced. Check the model size and print settings.')
    const preview = await analyzeJob(
      {
        bytes,
        bed,
        nozzle: Number(first(configs.machine, 'nozzle_diameter')),
        flavor: first(configs.machine, 'gcode_flavor'),
        layerHeight: Number(configs.process.layer_height),
        layers: stats.layers,
      },
      timer.signal,
    )
    const warnings = [...new Set(result.warnings.map((w) => w.message).filter(Boolean))]
    if (!(Number(first(configs.filaments[0], 'filament_density')) > 0))
      warnings.push(
        'No filament density is set. The G-code may show 0 g. Enter density in Advanced settings to estimate weight and cost.',
      )
    if (preview.motion.terminalPass && stats.layers !== preview.motion.layers.length)
      warnings.push('The final vase pass adds no material. Playback groups it with the last printed layer.')
    return { ...preview, stats, warnings }
  } catch (e) {
    timer.signal.throwIfAborted()
    throw e
  } finally {
    signal.removeEventListener('abort', abort)
    clearTimeout(timeout)
  }
}
