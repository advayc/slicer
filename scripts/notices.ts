import { readFileSync, existsSync, writeFileSync } from 'node:fs'

type PackageLock = {
  packages: Record<string, { dev?: boolean; version: string; license?: string }>
}

const root = new URL('../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')
const lock = JSON.parse(read('package-lock.json')) as PackageLock
const documents = [
  'Strata uses the Muon3D Slicer Engine and OrcaSlicer profiles in a Web Worker. Engine notices, license, and source locations are available in engine/NOTICE, engine/LICENSE, engine/THIRD-PARTY-NOTICES.md, engine/SOURCE.md, and profiles/SOURCE.json.',
  'CAD import uses facilities provided by Open CASCADE Technology via occt-import-js. The corresponding library code and build instructions are available at https://github.com/kovacsv/occt-import-js/tree/c2148e54b456b571238d35cac037d304053d64b2 and https://github.com/Open-Cascade-SAS/OCCT/tree/d2abb6d844231cb8f29be6894440874a4700e4a5. The Open CASCADE LGPL exception is included below.',
  'Rhino import uses rhino3dm.js from https://github.com/mcneel/rhino3dm/tree/9.2.0 with openNURBS and Draco. The original license texts are included below.',
]
for (const [directory, entry] of Object.entries(lock.packages)) {
  if (!directory || entry.dev || !directory.includes('node_modules/')) continue
  const name = directory.split('node_modules/').pop()
  if (!name) throw new Error('Invalid dependency path: ' + directory)
  const path =
    ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license', 'LICENCE']
      .map((n) => directory + '/' + n)
      .find((file) => existsSync(new URL(file, root))) ??
    { saxes: 'vendor/SAXES-LICENSE', rhino3dm: 'vendor/RHINO3DM-LICENSE' }[name]
  if (!path) throw new Error('Missing dependency notice for ' + name)
  documents.push(name + ' ' + entry.version + ' (' + entry.license + ')\n\n' + read(path))
}
documents.push(
  'Open CASCADE Technology\n\n' + read('vendor/OCCT-LICENSE') + '\n' + read('vendor/OCCT_LGPL_EXCEPTION.txt'),
)
documents.push('openNURBS\n\n' + read('vendor/OPENNURBS-LICENSE'), 'Draco\n\n' + read('vendor/DRACO-LICENSE'))
const content = documents.join('\n\n' + '-'.repeat(72) + '\n\n')
const file = 'public/THIRD-PARTY-NOTICES.txt'
if (!existsSync(new URL(file, root)) || content !== read(file)) writeFileSync(new URL(file, root), content)
