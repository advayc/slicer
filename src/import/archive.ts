import { unzipSync } from 'fflate'
import { ImportError } from './formats'

export function archivePath(path: string) {
  // OPC part names are compared without ASCII case distinctions (ECMA-376 Part 2 §7.2.3.5).
  const name = decodeURIComponent(path)
    .replaceAll('\\', '/')
    .replace(/^\//, '')
    .replace(/[A-Z]/g, (c) => c.toLowerCase())
  if (!name || name.includes(':') || name.includes('\0') || name.split('/').includes('..'))
    throw new ImportError('Invalid path in model archive.')
  return name
}

/** Inspect ZIP metadata before decompression and ignore thumbnails, scripts and slicer output. */
export function archive(data: ArrayBuffer, include: (name: string) => boolean, limitMiB = 256) {
  let total = 0,
    entries = 0
  const sizes = new Map<string, number>()
  const files = unzipSync(new Uint8Array(data), {
    filter(entry) {
      if (++entries > 4096) throw new ImportError('Too many files in this model archive.')
      if (entry.name.endsWith('/')) return false
      const name = archivePath(entry.name)
      if (!include(name)) return false
      if (sizes.has(name)) throw new ImportError('Duplicate file in model archive.')
      if (entry.compression === 0 && entry.originalSize !== entry.size)
        throw new ImportError('Incorrect archive size.')
      total += entry.originalSize
      if (total > limitMiB * 1024 * 1024 || !Number.isSafeInteger(total))
        throw new ImportError(`Expanded model exceeds ${limitMiB} MiB. Export a smaller mesh.`)
      sizes.set(name, entry.originalSize)
      return true
    },
  })
  const result = new Map<string, Uint8Array>()
  for (const [path, bytes] of Object.entries(files)) {
    const name = archivePath(path)
    if (bytes.length !== sizes.get(name)) throw new ImportError('Incomplete model archive.')
    result.set(name, bytes)
  }
  return result
}
