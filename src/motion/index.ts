import { Role, type Layer, type Motion, type MotionOptions } from './model.ts'
import { indexSource, layerMarker, stride } from './source.ts'
import {
  arc,
  fail,
  fanConditional,
  nonMotion,
  printerHooks,
  readWords,
  roleFor,
  type Words,
} from './commands.ts'

export * from './model.ts'
export { getCodeLines } from './source.ts'

function makeStorage(size: number) {
  return {
    positions: new Float32Array(size * 6),
    speeds: new Float32Array(size),
    roles: new Uint8Array(size),
    lines: new Uint32Array(size),
    widths: new Float32Array(size),
    heights: new Float32Array(size),
    times: new Float64Array(size + 1),
  }
}
type Storage = ReturnType<typeof makeStorage>

function grow(old: Storage, maxMoves: number) {
  if (old.lines.length >= maxMoves)
    throw new Error('Too many moves to preview. Use a coarser layer height or a simpler model.')
  const next = makeStorage(Math.min(maxMoves, Math.ceil(old.lines.length * 1.5) + 64))
  for (const key of Object.keys(old) as (keyof Storage)[]) next[key].set(old[key])
  return next
}

/** Assign wall time according to feedrate, normalized to matching layer or overall estimates. */
function normalizeTimes(times: Float64Array, layers: Layer[], options: MotionOptions, estimate: number) {
  const values = options.layerTimes ? Object.values(options.layerTimes) : []
  const useLayers = values.length === layers.length && values.every((t) => Number.isFinite(t) && t > 0)
  let duration = 0
  for (let j = 0; j < layers.length; j++) {
    const { start, end } = layers[j]
    let sum = 0
    for (let i = start + 1; i <= end; i++) sum += times[i]
    const ratio = useLayers ? values[j] / sum : 1
    for (let i = start + 1; i <= end; i++) {
      duration += times[i] * ratio
      times[i] = duration
    }
  }
  const total = options.timeEstimate || (useLayers ? 0 : estimate)
  if (Number.isFinite(total) && total > 0) {
    const ratio = total / duration
    for (let i = 1; i < times.length; i++) times[i] *= ratio
    duration = total
    times[times.length - 1] = total
  }
  return duration
}

/** Read an explicit print sequence. Unknown commands fail closed rather than disappearing from preview. */
export function parseMotion(gcode: string, options: MotionOptions): Motion {
  return parse(gcode, options, false)
}

/**
 * Read the generated print body only. Setup, purge, shutdown and conditional vendor
 * checks (timelapse, head inspection) are machine routines outside model playback.
 */
export function parseOrcaMotion(gcode: string, options: MotionOptions): Motion {
  return parse(gcode, options, true)
}

function parse(gcode: string, options: MotionOptions, orca: boolean): Motion {
  const { minX, minY, maxX, maxY, maxZ } = options.bounds
  if (![minX, minY, maxX, maxY, maxZ].every(Number.isFinite) || minX >= maxX || minY >= maxY || maxZ <= 0) {
    throw new Error('Invalid printer build volume.')
  }
  const maxMoves = options.maxMoves ?? 3_000_000
  if (!Number.isSafeInteger(maxMoves) || maxMoves <= 0) throw new Error('Invalid move limit.')
  const index = indexSource(gcode, options, orca)
  let data = makeStorage(Math.min(maxMoves, index.capacity))
  const layers: Layer[] = []
  const dialect = options.dialect ?? (index.klipper ? 'klipper' : 'marlin')
  let relativeE = options.relativeE ?? index.relativeE
  const [offsetX, offsetY] = options.nozzleOffset ?? [0, 0]
  if (!Number.isFinite(offsetX) || !Number.isFinite(offsetY)) throw new Error('Invalid nozzle offset.')
  let e = options.initialE ?? 0,
    relative = false
  let x = NaN,
    y = NaN,
    z = orca ? NaN : 0
  let width = options.defaultWidth ?? 0.4,
    height = options.defaultHeight ?? 0.2
  if (![e, width, height].every((value) => Number.isFinite(Math.fround(value))) || width <= 0 || height <= 0)
    throw new Error('Invalid extrusion settings.')
  let role: Role = Role.Other
  let count = 0,
    filament = 0,
    speed = 25,
    wait = 0,
    extrusion = 0
  let marker = false,
    markerCount = 0,
    markerStart = 0,
    markerZ = NaN,
    markerLine = index.first
  let explicit = false,
    skip = false,
    crealityTimelapse = false,
    skippedBlocks = 0
  const words: Words = { X: NaN, Y: NaN, Z: NaN, E: NaN, F: NaN, I: NaN, J: NaN }
  let line = index.first

  function checkPoint(px: number, py: number, pz: number) {
    // Accommodate decimal roundoff at a boundary, not an off-bed move.
    const eps = 1e-6
    if (
      px < minX - eps ||
      px > maxX + eps ||
      py < minY - eps ||
      py > maxY + eps ||
      pz < -eps ||
      pz > maxZ + eps ||
      (options.containsXY && Number.isFinite(px + py + pz) && !options.containsXY(px, py, pz))
    ) {
      fail(
        line,
        `Move outside the printable volume (${px.toFixed(2)}, ${py.toFixed(2)}, ${pz.toFixed(2)} mm).`,
      )
    }
  }

  // Every chord of a helical command shares its one nominal destination Z.
  function append(nx: number, ny: number, nz: number, fraction = 1, layerZ = nz) {
    checkPoint(nx, ny, Number.isNaN(nz) ? markerZ : nz)
    const dx = nx - x,
      dy = ny - y,
      dz = nz - z
    const length = Math.sqrt(dx * dx + dy * dy + dz * dz)
    // Firmware homing and vendor macros do not imply an XY origin. Establish
    // the first known location without drawing a fictitious segment to it.
    if (Number.isNaN(length)) {
      if (extrusion > 0) fail(line, 'Extrusion before a known starting position.')
      x = nx
      y = ny
      z = nz
      return
    }
    if (!Number.isFinite(length)) fail(line, 'Invalid travel distance.')
    if (!length) return
    if (options.containsSegment && !options.containsSegment(x, y, nx, ny, z, nz)) {
      fail(line, 'Move crosses an excluded area on the build plate.')
    }
    const print = extrusion > 0 && (dx !== 0 || dy !== 0)
    if (print) {
      const last = layers.at(-1)
      if (marker || !last || (!explicit && layerZ > last.z + 1e-5)) {
        const start = !last ? 0 : marker ? markerStart : count
        if (last) last.end = start
        layers.push({
          start,
          end: 0,
          line: marker ? markerLine : line,
          z: marker && Number.isFinite(markerZ) ? markerZ : layerZ,
        })
        marker = false
      }
      filament += extrusion * fraction
    }
    if (count === data.lines.length) data = grow(data, maxMoves)
    const p = count * 6
    data.positions[p] = x
    data.positions[p + 1] = y
    data.positions[p + 2] = z
    data.positions[p + 3] = nx
    data.positions[p + 4] = ny
    data.positions[p + 5] = nz
    data.roles[count] = print ? role : Role.Travel
    data.lines[count] = line
    data.widths[count] = print ? width : 0
    data.heights[count] = print ? height : 0
    data.speeds[count] = speed
    data.times[++count] = wait + length / speed
    wait = 0
    x = nx
    y = ny
    z = nz
  }

  const block = Math.floor((index.first - 1) / stride)
  let offset = index.lineOffsets[block]
  for (let n = block * stride + 1; n < index.first; n++) offset = gcode.indexOf('\n', offset) + 1
  for (; line < index.stop; line++) {
    let end = gcode.indexOf('\n', offset)
    if (end < 0) end = gcode.length
    const raw = gcode.slice(offset, end).trim()
    offset = end + 1
    if (!raw) continue
    if (raw[0] === ';') {
      if (orca && /^;\s*SKIPPABLE_(?:START|END)$/i.test(raw)) {
        const start = /START$/i.test(raw)
        if (start === skip) fail(line, 'Unbalanced printer routine.')
        skip = start
        if (skip) skippedBlocks++
        continue
      }
      if (skip) continue
      if (orca && /^;\s*time lapse (?:begin|end)$/i.test(raw)) {
        const start = /begin$/i.test(raw)
        if (start === crealityTimelapse) fail(line, 'Unbalanced timelapse routine.')
        crealityTimelapse = start
        if (start) skippedBlocks++
        continue
      }
      if (layerMarker.test(raw) || (!orca && /^;\s*LAYER:\s*\d+$/i.test(raw))) {
        markerCount++
        if (!marker) {
          marker = true
          markerStart = count
          markerLine = line
          markerZ = NaN
        }
        explicit = true
        continue
      }
      const tag = /^;\s*(TYPE|FEATURE|Z|Z_HEIGHT|HEIGHT|LAYER_HEIGHT|WIDTH|LINE_WIDTH)\s*:\s*(.*)$/i.exec(raw)
      if (!tag) continue
      const name = tag[1].toUpperCase()
      if (name === 'TYPE' || name === 'FEATURE') {
        role = roleFor(tag[2])
        continue
      }
      const value = Number(tag[2])
      if (!tag[2] || !Number.isFinite(Math.fround(value)) || value < 0)
        fail(line, `Invalid ${name} annotation.`)
      if (name === 'Z' || name === 'Z_HEIGHT') {
        if (value > maxZ + 1e-6) fail(line, 'Layer above the printable volume.')
        markerZ = value
      } else if (value > 0) {
        if (name.endsWith('WIDTH')) width = value
        else height = value
      }
      continue
    }
    if (skip) continue
    const comment = raw.indexOf(';')
    const code = comment < 0 ? raw : raw.slice(0, comment).trimEnd()
    // Creality Hi wraps optional camera moves in a marked M5001 block.
    if (crealityTimelapse && /^M5001\s/i.test(code)) continue
    const motion = /^G0*([0-3])(?=$|[\sXYZEFIJ])/i.exec(code)
    if (motion) {
      readWords(code, motion[0].length, words, line)
      if (!Number.isNaN(words.F)) {
        speed = words.F / 60
        if (speed < 1e-6 || speed > 1e6) fail(line, 'Invalid feedrate.')
      }
      const isArc = motion[1] === '2' || motion[1] === '3'
      if (!isArc && (!Number.isNaN(words.I) || !Number.isNaN(words.J))) fail(line, 'Unexpected arc offset.')
      // A layer tag describes the planned height, not a physical Z move.
      // Use it only if printing starts without an explicit Z position.
      if (
        Number.isNaN(z) &&
        Number.isNaN(words.Z) &&
        !Number.isNaN(words.E) &&
        Number.isFinite(x + y + markerZ)
      ) {
        z = markerZ
      }
      // Keep the nozzle position in bed coordinates throughout, including
      // collision checks. Relative moves and arc I/J already describe deltas.
      const nx = Number.isNaN(words.X) ? x : relative ? x + words.X : words.X + offsetX
      const ny = Number.isNaN(words.Y) ? y : relative ? y + words.Y : words.Y + offsetY
      const nz = Number.isNaN(words.Z) ? z : relative ? z + words.Z : words.Z
      if (
        relative &&
        ((!Number.isNaN(words.X) && Number.isNaN(nx)) ||
          (!Number.isNaN(words.Y) && Number.isNaN(ny)) ||
          (!Number.isNaN(words.Z) && Number.isNaN(nz)))
      )
        fail(line, 'Relative move before a known starting position.')
      const increments = relativeE || (relative && dialect === 'klipper')
      const delta = Number.isNaN(words.E) ? 0 : increments ? words.E : words.E - e
      if (!Number.isNaN(words.E)) e = increments ? e + delta : words.E
      if (!Number.isFinite(e) || !Number.isFinite(delta)) fail(line, 'Invalid extrusion distance.')
      // A profile may deliberately restore less than it retracted. Orca
      // treats the next positive XY extrusion as print, even a tiny one.
      // Pure E moves already contribute time without drawing material.
      extrusion = Math.max(0, delta)
      if (isArc) {
        arc(x, y, z, nx, ny, nz, words, motion[1] === '2', line, maxMoves - count, checkPoint, append)
      } else if (Number.isNaN(words.X) && Number.isNaN(words.Y) && Number.isNaN(words.Z)) {
        wait += Math.abs(delta) / speed
      } else append(nx, ny, nz)
      continue
    }
    const command = code.split(/\s/, 1)[0].toUpperCase()
    if (/(?:^|[\s=])[a-z]?[+-]?(?:NaN|Inf(?:inity)?)(?:$|\s)/i.test(code))
      fail(line, 'Invalid numeric parameter.')
    if (orca && fanConditional.test(code)) continue
    // Bare firmware retract/recover instructions contain no XYZ or E target.
    // G10 with parameters can set offsets and is intentionally rejected.
    if (orca && /^G1[01]$/i.test(code)) continue
    if (orca && printerHooks.has(command)) {
      skippedBlocks++
      continue
    }
    if (nonMotion.has(command) || command === 'G21' || command === 'G17') continue
    if (/^G9[01]$/i.test(code)) {
      relative = command === 'G91'
      // Marlin clears M82/M83 on G90 and G91. Klipper retains M83.
      if (dialect === 'marlin') relativeE = relative
    } else if (/^M8[23]$/i.test(code)) {
      relativeE = command === 'M83'
    } else if (/^G92\s*E[+-]?(?:\d+\.?\d*|\.\d+)$/i.test(code)) {
      e = Number(code.slice(code.toUpperCase().indexOf('E') + 1))
      if (!Number.isFinite(e)) fail(line, 'Invalid extrusion origin.')
    } else if (/^G28$/i.test(code) && !orca) {
      x = y = NaN
      z = 0
    } else if (/^G4\s+[PS](?:\d+\.?\d*|\.\d+)$/i.test(code)) {
      const amount = Number(code.slice(code.search(/[PS]/i) + 1))
      if (!Number.isFinite(amount)) fail(line, 'Invalid dwell.')
      wait += /P/i.test(code) ? amount / 1000 : amount
    } else fail(line, `Unsupported command ${command.slice(0, 42)}.`)
  }
  if (skip || crealityTimelapse) throw new Error('Unclosed skippable printer routine.')
  if (!layers.length || !(filament > 0) || !Number.isFinite(filament))
    throw new Error('No usable extrusion paths in the print body.')
  layers[layers.length - 1].end = count
  data.times[count] += wait
  const times = data.times.subarray(0, count + 1)
  const duration = normalizeTimes(times, layers, options, index.estimate)
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid toolpath timing.')
  return {
    positions: data.positions.subarray(0, count * 6),
    roles: data.roles.subarray(0, count),
    heights: data.heights.subarray(0, count),
    widths: data.widths.subarray(0, count),
    speeds: data.speeds.subarray(0, count),
    lines: data.lines.subarray(0, count),
    times,
    layers,
    duration,
    filament,
    skippedBlocks,
    terminalPass: marker && markerCount === layers.length + 1 && markerZ === layers.at(-1)?.z,
    lineCount: index.lineCount,
    lineOffsets: index.lineOffsets,
  }
}
