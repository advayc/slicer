import { readFileSync } from 'node:fs'
import { decodeBundle, makeCatalog } from '../../src/slicer/profiles'

export function localCatalog() {
  return makeCatalog(JSON.parse(readFileSync('public/profiles/index.json', 'utf8')), async (path) =>
    decodeBundle(readFileSync('public/' + path)),
  )
}
