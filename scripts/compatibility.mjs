// Run when replacing the engine or profile set. Query Orca itself for the
// permitted combinations, including presets with expression-based conditions.
import { Worker } from 'node:worker_threads'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { EngineConnection, nodeWorkerTransport } from '@muon3d/slicer-engine-protocol'

const root = new URL('../public/', import.meta.url)
const read = (file) => readFileSync(new URL(file, root))
const index = JSON.parse(read('profiles/index.json'))
const { vendors } = JSON.parse(gunzipSync(read('../vendor/' + index.all.path)))
const manifest = JSON.parse(read('engine/manifest.json'))
const host = new Worker(new URL('engine/' + manifest.host.file, root))
const connection = new EngineConnection(nodeWorkerTransport(host))
const golden = process.argv[2] && JSON.parse(gunzipSync(readFileSync(process.argv[2])))
const hash = (list) => createHash('sha256').update(list.slice().sort().join('\n')).digest('hex')

function folder(bundle) {
  const { id, ...index } = bundle.vendor
  const files = {}
  for (const [kind, entries] of Object.entries({ machine_model: bundle.models, ...bundle.presets })) {
    index[kind + '_list'] = Object.entries(entries).map(([name, config], i) => {
      const sub_path = kind + '/' + i + '.json'
      files[sub_path] = config
      return { name, sub_path }
    })
  }
  return { id, index, files }
}

try {
  await connection.open({ name: 'Strata profile verification', version: '1' })
  await connection.request('load', { variant: 'st' })
  const library = folder(vendors.find((v) => v.vendor.id === index.library))
  const data = {}
  let mismatches = 0,
    count = 0
  for (const v of vendors) {
    const id = v.vendor.id
    if (id === index.library) continue
    const { compatibility, printRestricted } = await connection.request('profiles.resolve', {
      vendor: folder(v),
      library,
      compatibility: true,
      presets: [],
    })
    const machines = {}
    for (const { printer, processes, filaments } of compatibility) {
      const expected = golden?.compatibility[id][printer]
      if (
        golden &&
        (!expected || expected.processes !== hash(processes) || expected.filaments !== hash(filaments))
      ) {
        console.warn('Mismatch:', printer, expected?.counts, [processes.length, filaments.length])
        mismatches++
      }
      machines[printer] = { processes, filaments }
      count++
    }
    data[id] = {
      machines,
      restricted: Object.fromEntries((printRestricted ?? []).map((r) => [r.filament, r.processes])),
    }
  }
  console.log({ count, mismatches })
  if (mismatches || count !== index.vendors.reduce((n, v) => n + v.printers.length, 0))
    throw new Error('Unexpected combinations')
  writeFileSync(
    new URL('../vendor/compatibility.json.gz', root),
    gzipSync(JSON.stringify({ set: index.set, data }), { level: 9 }),
  )
} finally {
  connection.close()
}
