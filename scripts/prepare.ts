import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { unzipSync } from 'fflate'
import './notices.ts'

type EngineManifest = {
  files: Record<string, { sha256: string }>
  variants: Record<'st' | 'mt', { wasm: string; sha256: { wasm: string } }>
}

type ProfileIndex = {
  all: { path: string; sha256: string }
  set: string
  library: string
  vendors: { id: string; bundle: { path: string } }[]
}

const engine = new URL('../public/engine/', import.meta.url)
const vendor = new URL('../vendor/', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('manifest.json', engine), 'utf8')) as EngineManifest
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
for (const [name, entry] of Object.entries(manifest.files)) {
  // Only the two browser runtimes, uncompressed worker host and notices ship.
  if (/\.(gz|br|wasm)$/.test(name) || name.startsWith('engine-mt64.')) continue
  if (digest(readFileSync(new URL(name, engine))) !== entry.sha256)
    throw new Error('Engine file failed verification: ' + name)
}
for (const name of ['st', 'mt'] as const) {
  const entry = manifest.variants[name]
  const out = new URL(entry.wasm, engine)
  if (existsSync(out) && digest(readFileSync(out)) === entry.sha256.wasm) continue
  const bytes = gunzipSync(readFileSync(new URL(entry.wasm + '.gz', vendor)))
  if (digest(bytes) !== entry.sha256.wasm)
    throw new Error('The slicing engine does not match its release manifest.')
  writeFileSync(out, bytes)
}
const printers = new URL('../public/printers/', import.meta.url)
mkdirSync(printers, { recursive: true })
for (const [name, image] of Object.entries(unzipSync(readFileSync(new URL('printers.zip', vendor))))) {
  if (name !== digest(image) + '.webp') throw new Error('Invalid printer image.')
  const out = new URL(name, printers)
  if (!existsSync(out) || !readFileSync(out).equals(image)) writeFileSync(out, image)
}

// Serve only the selected vendor and shared filament library on the first load.
// The original profile archive stays intact so the combinations can be regenerated.
const profiles = new URL('../public/profiles/', import.meta.url)
const index = JSON.parse(readFileSync(new URL('index.json', profiles), 'utf8')) as ProfileIndex
const combined = readFileSync(new URL(index.all.path, vendor))
if (digest(combined) !== index.all.sha256) throw new Error('Mismatched profile archive.')
const { vendors } = JSON.parse(gunzipSync(combined).toString('utf8')) as {
  vendors: { vendor: { id: string } }[]
}
const combos = JSON.parse(
  gunzipSync(readFileSync(new URL('compatibility.json.gz', vendor))).toString('utf8'),
) as {
  set: string
  data: Record<string, Record<string, unknown>>
}
if (index.set !== combos.set) throw new Error('Mismatched profile compatibility data.')
mkdirSync(new URL('vendors/', profiles), { recursive: true })
for (const bundle of vendors) {
  const id = bundle.vendor.id
  const info = index.vendors.find((v) => v.id === id)
  if (!info) throw new Error('Missing printer profile bundle for ' + id)
  const file = new URL(info.bundle.path, profiles)
  const packed = gzipSync(JSON.stringify({ bundle, ...combos.data[id] }), { level: 6 })
  if (!existsSync(file) || !readFileSync(file).equals(packed)) writeFileSync(file, packed)
}
