import type { Motion, MotionOptions } from './model.ts'

export const stride = 128

/** Read a small window for a code viewer without splitting a multi-megabyte file. */
export function getCodeLines(motion: Motion, gcode: string, firstLine: number, count: number): string[] {
  firstLine = Math.max(1, Math.trunc(firstLine))
  const block = Math.floor((firstLine - 1) / stride)
  let offset = motion.lineOffsets[block]
  const result: string[] = []
  for (let n = block * stride + 1; n <= motion.lineCount && n < firstLine + count; n++) {
    let end = gcode.indexOf('\n', offset)
    if (end < 0) end = gcode.length
    if (n >= firstLine) result.push(gcode.slice(offset, end - Number(gcode.charCodeAt(end - 1) === 13)))
    offset = end + 1
  }
  return result
}

export const layerMarker = /^;\s*(?:LAYER_CHANGE|CHANGE_LAYER)\s*$/i
const customMarker = /^;\s*(?:TYPE|FEATURE)\s*:\s*Custom\s*$/i

// The first pass indexes lines and sizes the buffers. No retained string or object per command.
export function indexSource(gcode: string, options: MotionOptions, orca: boolean) {
  const offsets: number[] = []
  let lineCount = 0,
    capacity = 0,
    body = 0,
    footer = 0
  let relativeE = false,
    configuredE = false,
    klipper = false,
    estimate = 0,
    modelTime = 0
  for (let offset = 0; offset < gcode.length;) {
    if (lineCount % stride === 0) offsets.push(offset)
    lineCount++
    let end = gcode.indexOf('\n', offset)
    if (end < 0) end = gcode.length
    const line = gcode.slice(offset, end).trim()
    offset = end + 1
    if (orca && !body) {
      if (layerMarker.test(line)) body = lineCount
      if (/^M8[23](?:$|[\s;])/i.test(line)) {
        configuredE = true
        relativeE = line[2] === '3'
      } else if (!configuredE && /^;\s*use_relative_e_distances\s*=\s*1$/i.test(line)) relativeE = true
    }
    if (line.startsWith(';')) {
      if (orca && body && customMarker.test(line)) footer = lineCount
      if (/^;\s*gcode_flavor\s*=\s*klipper$/i.test(line)) klipper = true
      if (orca && /^;\s*(?:model printing time:|estimated printing time \(normal mode\) =)/i.test(line)) {
        const text = line.slice(1).split(';', 1)[0]
        let seconds = 0
        for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi)) {
          seconds += Number(m[1]) * ({ d: 86400, h: 3600, m: 60, s: 1 }[m[2].toLowerCase()] ?? 0)
        }
        if (/model printing time:/i.test(text)) modelTime = seconds
        else estimate = seconds
      }
    } else if (/^G0*[01](?=[^\d])[^;]*[XYZ]/i.test(line)) capacity++
    else if (/^G0*[23](?=[^\d])/i.test(line)) capacity += 12
  }
  const first = orca ? body : (options.startLine ?? 1)
  const stop = orca ? footer : (options.endLine ?? lineCount + 1)
  if (
    !Number.isInteger(first) ||
    !Number.isInteger(stop) ||
    first < 1 ||
    stop <= first ||
    stop > lineCount + 1
  ) {
    throw new Error(orca ? 'Missing or incomplete OrcaSlicer print markers.' : 'Invalid G-code line range.')
  }
  return {
    first,
    stop,
    lineCount,
    lineOffsets: Uint32Array.from(offsets),
    capacity,
    relativeE,
    klipper,
    estimate: modelTime || estimate,
  }
}
