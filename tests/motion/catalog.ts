// Optional offline smoke test, one short single-filament slice per catalog profile.
// Run from the repository root after npm ci, on Node 24 or newer.
// Usage: SLICER_REPORT=report.json node tests/motion/catalog.ts [profile-name-regex]
// Set ALL_PROCESSES=1 to also slice every listed process and its recommended filament.
// Set CHECK_EXTRUSIONS=1 to compare against Orca's own internal preview.
// A profile passes only if all stages succeed. Settings failures also go
// through the offline engine for diagnostics, so failure groups can overlap.
import { Worker } from 'node:worker_threads'
import { createInterface } from 'node:readline'
import { readFileSync, writeFileSync } from 'node:fs'
import { runnerImport } from 'vite'
import { type OpResult } from '@muon3d/slicer-engine-protocol'
import { connectNodeWorker } from '../../scripts/engineWorker.ts'
import { checkExtrusions } from './reference.ts'

type ProfilesModule = typeof import('../../src/slicer/profiles.ts')
type SettingsModule = typeof import('../../src/slicer/settings.ts')
type BedModule = typeof import('../../src/slicer/bed.ts')
type AnalyzeModule = typeof import('../../src/slicer/analyze.ts')

const root = new URL('../../public/', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root))
const {
  module: { makeCatalog, loadPrinter, decodeBundle, first },
} = (await runnerImport('./src/slicer/profiles.ts', { configFile: false })) as {
  module: ProfilesModule
}
const {
  module: { defaultSettings, configure, settingsIssue },
} = (await runnerImport('./src/slicer/settings.ts', { configFile: false })) as {
  module: SettingsModule
}
const {
  module: { bedFromConfig },
} = (await runnerImport('./src/slicer/bed.ts', { configFile: false })) as { module: BedModule }
const {
  module: { analyze },
} = (await runnerImport('./src/slicer/analyze.ts', { configFile: false })) as { module: AnalyzeModule }
const index = JSON.parse(read('profiles/index.json').toString('utf8')) as Parameters<typeof makeCatalog>[0]
const catalog = makeCatalog(index, async (path) => decodeBundle(read(path)))
const manifest = JSON.parse(read('engine/manifest.json').toString('utf8')) as { host: { file: string } }
const filter = new RegExp(process.argv[2] || '', 'i')
const compare = process.env.CHECK_EXTRUSIONS === '1'
const report: {
  profiles: number
  settings: { name: string; reason: string }[]
  engine: { name: string; reason: string; detail: string }[]
  playback: { name: string; reason: string; sample?: string }[]
  diagnostics: Record<string, number>
  passed: number
  warnings: number
  warningMessages: Record<string, number>
  layers: number
  segments: number
  matchedExtrusions?: number
  maxErrorMm?: number
  probeReferences?: { name: string; shiftMm: number; matched: number }[]
} = {
  profiles: 0,
  settings: [],
  engine: [],
  playback: [],
  diagnostics: {},
  passed: 0,
  warnings: 0,
  warningMessages: {},
  layers: 0,
  segments: 0,
  ...(compare && { matchedExtrusions: 0, maxErrorMm: 0, probeReferences: [] }),
}

function coupon({ minX, minY, maxX, maxY }: { minX: number; minY: number; maxX: number; maxY: number }) {
  const x = (minX + maxX) / 2,
    y = (minY + maxY) / 2
  const vertices = [0, 1.6].flatMap((z) => [
    [x - 6, y - 6, z],
    [x + 6, y - 6, z],
    [x + 6, y + 6, z],
    [x - 6, y + 6, z],
  ])
  const faces = [
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4,
    7,
  ]
  return new Float32Array(faces.flatMap((i) => vertices[i]))
}

function prepare(printer: Awaited<ReturnType<typeof loadPrinter>>, process: string) {
  const configs = configure(printer, {
    ...defaultSettings(printer),
    process,
    material: printer.recommended(process),
  })
  const bed = bedFromConfig(configs.machine)
  return {
    bed,
    request: {
      configs,
      objects: [{ name: 'sample.stl', mesh: { positions: coupon(bed) } }],
      output: { toolpaths: compare, toolpathExtras: false },
    },
  }
}

const host = new Worker(new URL('engine/' + manifest.host.file, root), { stdout: true, stderr: true })
// Aggregate repeated WASM diagnostics separately from protocol errors.
for (const input of [host.stdout, host.stderr]) {
  createInterface({ input }).on('line', (line: string) => {
    const message = line
      .replace(/^\[.*?\] \[.*?\] /, '')
      .trim()
      .slice(0, 250)
    if (message) report.diagnostics[message] = (report.diagnostics[message] || 0) + 1
  })
}
const connection = connectNodeWorker(host)
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))
const errorDetail = (error: unknown) =>
  typeof error === 'object' && error !== null && 'detail' in error ? String(error.detail ?? '') : ''
try {
  await connection.open({ name: 'Slicing and playback test', version: '1' })
  await connection.request('load', { variant: 'st' })
  for (const ref of catalog.profiles) {
    if (!filter.test(ref.name)) continue
    const printer = await loadPrinter(catalog, ref.name)
    const presets = process.env.ALL_PROCESSES === '1' ? printer.processes : [printer.defaults.process]
    for (const preset of presets) {
      const name = presets.length > 1 ? ref.name + ' / ' + preset : ref.name
      report.profiles++
      let slice: OpResult<'slice'> | undefined
      let bounds: ReturnType<typeof bedFromConfig> | undefined
      let configs: ReturnType<typeof configure> | undefined
      let issue: string | null = null
      try {
        const job = prepare(printer, preset)
        bounds = job.bed
        configs = job.request.configs
        issue = settingsIssue(configs)
        if (issue) report.settings.push({ name, reason: issue })
        const check = await connection.request('check', { configs, objects: job.request.objects })
        if (check.objects.some((o) => !o.inside || o.exclusionHits.length))
          throw new Error('Part crossed a build volume or plate exclusion.')
        slice = await connection.request('slice', job.request)
        if (slice.warnings?.length) report.warnings++
        for (const { message } of slice.warnings ?? [])
          report.warningMessages[message] = (report.warningMessages[message] ?? 0) + 1
      } catch (err) {
        report.engine.push({
          name,
          reason: errorMessage(err),
          detail: errorDetail(err).slice(0, 160),
        })
        continue
      }
      if (!slice || !bounds || !configs) throw new Error('Slice state was not initialized.')
      try {
        const { motion: m, code } = analyze({
          bytes: slice.gcode,
          bed: bounds,
          nozzle: Number(first(configs.machine, 'nozzle_diameter')),
          flavor: first(configs.machine, 'gcode_flavor'),
          layerHeight: Number(configs.process.layer_height),
          layers: slice.stats.layers,
        })
        if (issue) continue
        if (compare) {
          const { matched, maxError, datum } = checkExtrusions(m, slice.toolpaths, code)
          if (datum) (report.probeReferences ??= []).push({ name, shiftMm: datum, matched })
          report.matchedExtrusions = (report.matchedExtrusions ?? 0) + matched
          report.maxErrorMm = Math.max(report.maxErrorMm ?? 0, maxError)
        }
        report.layers += m.layers.length
        report.segments += m.lines.length
        report.passed++
      } catch (err) {
        const message = errorMessage(err)
        const line = Number(/G-code line (\d+)/.exec(message)?.[1])
        console.error('Playback failed for', name, message)
        report.playback.push({
          name,
          reason: message,
          sample: line
            ? new TextDecoder().decode(slice.gcode).split('\n')[line - 1].slice(0, 125)
            : undefined,
        })
      }
      if (report.profiles % 100 === 0) console.error(report.profiles, 'checked,', report.passed, 'passed')
    }
  }
} finally {
  connection.close()
}
if (!report.profiles) throw new Error('No matching profiles')
if (process.env.SLICER_REPORT) {
  writeFileSync(process.env.SLICER_REPORT, JSON.stringify(report, null, 2))
  console.log(report.passed, 'of', report.profiles, 'passed. Full results:', process.env.SLICER_REPORT)
} else console.log(JSON.stringify(report, null, 2))
if (
  report.passed !== report.profiles ||
  Object.keys(report.diagnostics).some((message) => /\[(?:error|fatal)\]/i.test(message))
)
  process.exitCode = 1
