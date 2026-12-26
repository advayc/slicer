import { validate } from '../import/geometry'
import type { Settings } from '../slicer/settings'
import { maxParts, maxTriangles, partFrom, type Part, type Transform, type XYZ } from './plate'

export const magic = 'STRATA01'
export const maxHeader = 128 * 1024

export function validPlacement({ name, x, y, rotation, scale }: Transform & { name: string }) {
  return (
    typeof name === 'string' &&
    name.length <= 300 &&
    tuple(rotation, -36000, 36000) &&
    tuple(scale, 0.001, 100000) &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Math.max(Math.abs(x), Math.abs(y)) <= 100000
  )
}

export function projectSettings({ process, material, plate, color, overrides }: Settings): Settings {
  return { process, material, plate, color, overrides }
}

function tuple(value: unknown, min: number, max: number): value is XYZ {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((v) => Number.isFinite(v) && v >= min && v <= max)
  )
}
export type ProjectData = { parts: Part[]; settings: Settings; printer: string; title: string }
export async function readProjectData(file: Blob): Promise<ProjectData> {
  const error = new Error('This project is damaged or uses an unsupported version.')
  if (file.size < 12 || file.size > 12 + maxHeader + 36 * maxTriangles) throw error
  const data = await file.arrayBuffer()
  const text = new TextDecoder('utf-8', { fatal: true })
  const size = new DataView(data).getUint32(8, true)
  let offset = 12 + size
  if (size > maxHeader || offset > file.size) throw error
  let project
  try {
    if (text.decode(new Uint8Array(data, 0, 8)) !== magic) throw error
    project = JSON.parse(text.decode(new Uint8Array(data, 12, size)))
  } catch {
    throw error
  }
  const { title, settings, parts, printer: name } = project ?? {}
  if (
    typeof title !== 'string' ||
    title.length > 120 ||
    !Array.isArray(parts) ||
    parts.length > maxParts ||
    typeof name !== 'string' ||
    typeof settings?.process !== 'string' ||
    typeof settings?.material !== 'string' ||
    typeof settings?.color !== 'string' ||
    typeof settings?.plate !== 'string' ||
    !settings?.overrides ||
    typeof settings.overrides !== 'object' ||
    Array.isArray(settings.overrides)
  )
    throw error
  let triangles = 0
  const decoded = parts.map((entry) => {
    const { name, x, y, rotation, scale, length } = entry ?? {}
    if (
      !validPlacement({ name, x, y, rotation, scale }) ||
      !Number.isInteger(length) ||
      length <= 0 ||
      length % 9
    )
      throw error
    triangles += length / 9
    if (triangles > maxTriangles || offset + length * 4 > file.size) throw error
    const warnings: string[] = []
    const positions = validate(new Float32Array(data.slice(offset, offset + length * 4)), warnings)
    offset += length * 4
    return { ...partFrom(name, positions, warnings), x, y, scale, rotation }
  })
  if (offset !== file.size) throw error
  return { title, parts: decoded, printer: name, settings: projectSettings(settings) }
}
