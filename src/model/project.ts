import { Vector3 } from 'three'
import { abortReason, cancellable, runWorker } from '../task'
import {
  magic,
  maxHeader,
  validPlacement,
  projectSettings,
  readProjectData,
  type ProjectData,
} from './projectData'
import type { Printer, Catalog } from '../slicer/profiles'
import { loadPrinter } from '../slicer/profiles'
import { configure, type Settings } from '../slicer/settings'
import { checkCapacity, copyPart, type Part, type Placed } from './plate'

export type Project = {
  parts: Part[]
  settings: Settings
  printer: Printer
  title: string
}

export function encodeProject({ parts, settings, printer, title }: Project) {
  checkCapacity(parts)
  if (
    title.length > 120 ||
    parts.some((part) => !validPlacement(part) || !part.source.length || part.source.length % 9)
  )
    throw new Error('Check the project title, object names and transforms before saving.')
  configure(printer, settings)
  // A length-prefixed JSON header and flat Float32 buffers avoid retaining a
  // second, much larger, base64 copy of a user's model.
  const header = new TextEncoder().encode(
    JSON.stringify({
      title,
      printer: printer.ref.name,
      settings: projectSettings(settings),
      parts: parts.map(({ source, name, x, y, rotation, scale }) => ({
        name,
        x,
        y,
        rotation,
        scale,
        length: source.length,
      })),
    }),
  )
  if (header.length > maxHeader) throw new Error('The project metadata is too large to save.')
  const length = new DataView(new ArrayBuffer(4))
  length.setUint32(0, header.length, true)
  return new Blob([magic, length, header, ...parts.map((p) => p.source as Float32Array<ArrayBuffer>)], {
    type: 'application/octet-stream',
  })
}

export async function decodeProject(file: Blob, catalog: Catalog, signal?: AbortSignal): Promise<Project> {
  if (signal?.aborted) throw abortReason(signal)
  const data =
    typeof Worker === 'undefined'
      ? await readProjectData(file)
      : await runWorker<ProjectData>(
          new Worker(new URL('./project.worker.ts', import.meta.url), { type: 'module' }),
          {
            input: file,
            signal,
            timeoutMessage: 'Reading this project took too long. Try a smaller plate.',
            failure: 'Could not open the project. Try a smaller plate.',
          },
        )
  const printer = await cancellable(loadPrinter(catalog, data.printer), signal)
  // Use a local printer profile and a checked set of overrides. Always issue
  // fresh IDs in this tab, independently of the worker's sequence.
  configure(printer, data.settings)
  return { ...data, parts: data.parts.map(copyPart), printer }
}

export function plateSTL(objects: Placed[]) {
  const count = objects.reduce((n, p) => n + p.positions.length / 9, 0)
  const data = new DataView(new ArrayBuffer(84 + count * 50))
  data.setUint32(80, count, true)
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3()
  let offset = 84
  for (const { positions: p } of objects) {
    for (let i = 0; i < p.length; i += 9) {
      a.fromArray(p, i)
      b.fromArray(p, i + 3)
        .sub(a)
        .cross(c.fromArray(p, i + 6).sub(a))
        .normalize()
      for (const n of [b.x, b.y, b.z]) {
        data.setFloat32(offset, n, true)
        offset += 4
      }
      for (let j = i; j < i + 9; j++) {
        data.setFloat32(offset, p[j], true)
        offset += 4
      }
      offset += 2
    }
  }
  return new Blob([data], { type: 'model/stl' })
}

export function download(name: string, data: Blob) {
  const url = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}
