// Optional native interoperability check. Run from the project root with
// node tests/package3mf/studio.ts /Applications/BambuStudio.app/Contents/MacOS/BambuStudio
// Creates test boxes and runs the CLI's --info locally. No hardware connection.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { unzipSync, strFromU8 } from 'fflate'
import { BoxGeometry } from 'three'
import { runnerImport } from 'vite'
import { connectNodeWorker } from '../../scripts/engineWorker.ts'
import { canPackageBambu, packageBambu } from '../../src/package3mf/index.ts'

type ProfilesModule = typeof import('../../src/slicer/profiles.ts')
type SettingsModule = typeof import('../../src/slicer/settings.ts')

const executable = process.argv[2]
if (!executable || !isAbsolute(executable))
  throw new Error('Pass the absolute path of the Bambu Studio executable.')
const {
  module: { makeCatalog, loadPrinter, decodeBundle },
} = (await runnerImport('./src/slicer/profiles.ts', { configFile: false })) as {
  module: ProfilesModule
}
const {
  module: { defaultSettings, configure, settingsIssue },
} = (await runnerImport('./src/slicer/settings.ts', { configFile: false })) as {
  module: SettingsModule
}
const root = new URL('../../public/', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root))
const catalog = makeCatalog(JSON.parse(read('profiles/index.json').toString('utf8')), async (path) =>
  decodeBundle(read(path)),
)
const manifest = JSON.parse(read('engine/manifest.json').toString('utf8')) as { host: { file: string } }
const worker = new Worker(new URL('engine/' + manifest.host.file, root))
const engine = connectNodeWorker(worker)
const tmp = mkdtempSync(join(tmpdir(), 'strata-studio-'))
async function checkPackage(
  printer: Awaited<ReturnType<typeof loadPrinter>>,
  settings: ReturnType<typeof defaultSettings>,
) {
  const name = printer.ref.name
  const configs = configure(printer, settings)
  assert.equal(settingsIssue(configs), null, name)
  const modelId = printer.modelId
  assert(canPackageBambu(configs, modelId), name)
  const { cx, cy } = printer.bed
  const box = new BoxGeometry(15, 9, 2.4).translate(cx, cy, 1.2).toNonIndexed()
  const objects = [
    { name: 'check.stl', mesh: { positions: Float32Array.from(box.getAttribute('position').array) } },
  ]
  const { stats, gcode } = await engine.request('slice', { configs, objects, output: { toolpaths: false } })
  const bytes = await packageBambu({ modelId, configs, objects, gcode, stats })
  const files = unzipSync(bytes)
  assert.deepEqual(files['Metadata/plate_1.gcode'], gcode, name)
  const sliceInfo = strFromU8(files['Metadata/slice_info.config'])
  assert.match(sliceInfo, /used_m="/, name)
  if (stats.filamentG !== null && stats.filamentG > 0) {
    assert.match(sliceInfo, /key="weight"/, name)
    assert.match(sliceInfo, /used_g="/, name)
  } else {
    assert.doesNotMatch(sliceInfo, /key="weight"|used_g="/, name)
  }
  assert.equal(
    strFromU8(files['Metadata/plate_1.gcode.md5']),
    createHash('md5').update(gcode).digest('hex').toUpperCase(),
    name,
  )
  const file = join(tmp, 'plate.gcode.3mf')
  writeFileSync(file, bytes)
  const info = execFileSync(executable, ['--datadir', tmp, '--outputdir', tmp, '--info', file], {
    cwd: tmp,
    env: { ...process.env, HOME: tmp, CFFIXED_USER_HOME: tmp },
    encoding: 'utf8',
    timeout: 30000,
    stdio: 'pipe',
  })
  assert.match(info, /number_of_facets = 12\b/, name)
  assert.match(info, /manifold = yes\b/, name)
  assert(Math.abs(Number(info.match(/volume = ([\d.]+)/)?.[1]) - 324) < 0.01, name)
}

let count = 0
try {
  await engine.open({ name: 'Bambu package verification', version: '1' })
  await engine.request('load', { variant: 'st' })
  for (const { name, vendor } of catalog.profiles) {
    if (vendor !== 'BBL') continue
    const printer = await loadPrinter(catalog, name)
    if (printer.machine.nozzle_diameter.length !== 1) continue
    const settings = defaultSettings(printer, '#72B222')
    await checkPackage(printer, settings)
    if (name === 'Bambu Lab A1 0.2 nozzle') {
      await checkPackage(printer, { ...settings, material: 'Generic EVA @System' })
      console.log('OK', name, 'without a weight estimate')
    }
    count++
    console.log('OK', name)
  }
  assert(count > 0)
  console.log('Bambu Studio loaded', count, 'single-nozzle profiles.')
} finally {
  engine.close()
  rmSync(tmp, { force: true, recursive: true })
}
