// Optional validation of stock material values, without launching the slicer.
// Run from the repository root. Pass a printer-name expression for a subset.
import { runnerImport } from 'vite'
import { writeFileSync } from 'node:fs'

type LibraryModule = typeof import('./library.ts')
type ProfilesModule = typeof import('../../src/slicer/profiles.ts')
type SettingsModule = typeof import('../../src/slicer/settings.ts')

type MaterialsReport = {
  printers: number
  materialPresets: number
  pairs: number
  ready: number
  needsCorrection: number
  lengthOnly: number
  reasons: Record<string, number>
  failures: { name: string; material: string; preset: string; message: string }[]
}

const load = async <T>(name: string) => (await runnerImport(name, { configFile: false })).module as T
const { localCatalog } = await load<LibraryModule>('./tests/slicer/library.ts')
const { loadPrinter } = await load<ProfilesModule>('./src/slicer/profiles.ts')
const { defaultSettings, groups, resolveSettings, settingsIssue, validateValue, valueFor } =
  await load<SettingsModule>('./src/slicer/settings.ts')

const catalog = localCatalog()
const filter = new RegExp(process.argv[2] || '', 'i')
const fields = groups.flatMap((group) => group.fields).filter((field) => field.material)
const filaments = new Set<string>()
const report: MaterialsReport = {
  printers: 0,
  materialPresets: 0,
  pairs: 0,
  ready: 0,
  needsCorrection: 0,
  lengthOnly: 0,
  reasons: {},
  failures: [],
}
for (const { name } of catalog.profiles) {
  if (!filter.test(name)) continue
  const printer = await loadPrinter(catalog, name)
  const settings = defaultSettings(printer)
  // A material can be available only in certain processes. Resolve it once
  // per machine with the first compatible process, favoring the default.
  const choices = new Map<string, string>()
  for (const preset of new Set([settings.process, ...printer.processes])) {
    for (const material of printer.materials(preset)) {
      if (!choices.has(material)) choices.set(material, preset)
    }
  }
  for (const [material, preset] of choices) {
    filaments.add(material)
    report.pairs++
    try {
      const { configs, notes, temperatureLimits } = resolveSettings(printer, {
        ...settings,
        process: preset,
        material,
      })
      const issue = settingsIssue(configs)
      if (issue) {
        report.needsCorrection++
        report.reasons[issue] = (report.reasons[issue] ?? 0) + 1
        continue
      }
      for (const field of fields) {
        const value = valueFor(configs, field)
        if (validateValue(field, value, temperatureLimits[field.key])) continue
        if (field.key === 'filament_density' && value === 0 && notes.some((n) => n.includes('density'))) {
          report.lengthOnly++
          continue
        }
        throw new Error('Unreported invalid value for ' + field.key + ' = ' + value)
      }
      report.ready++
    } catch (error) {
      report.failures.push({
        name,
        material,
        preset,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  report.printers++
  if (report.printers % 100 === 0) console.error(report.printers, 'printers,', report.pairs, 'pairs checked')
}
if (!report.printers || !report.pairs) throw new Error('No matching profiles')
report.materialPresets = filaments.size
const output = JSON.stringify(report, null, 2)
if (process.env.SLICER_REPORT) {
  writeFileSync(process.env.SLICER_REPORT, output)
  console.log(report.pairs, 'pairs checked. Full results:', process.env.SLICER_REPORT)
} else console.log(output)
if (report.failures.length || !report.ready) process.exitCode = 1
