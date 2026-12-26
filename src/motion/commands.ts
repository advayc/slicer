import { Role } from './model.ts'

export function roleFor(name: string): Role {
  if (/brim|skirt|raft/i.test(name)) return Role.Adhesion
  if (/support/i.test(name)) return Role.Support
  if (/wall|perimeter|gap fill|thin wall/i.test(name)) return Role.Wall
  if (/solid|skin|surface|bridge|ironing|top|bottom/i.test(name)) return Role.Solid
  if (/infill|fill/i.test(name)) return Role.Infill
  return Role.Other
}

export function fail(line: number, message: string): never {
  throw new Error(`G-code line ${line}: ${message}`)
}

// Reused for every move. NaN means a word was omitted, never a valid supplied value.
type Axis = 'X' | 'Y' | 'Z' | 'E' | 'F' | 'I' | 'J'
export type Words = Record<Axis, number>

export function readWords(code: string, i: number, words: Words, line: number) {
  words.X = words.Y = words.Z = words.E = words.F = words.I = words.J = NaN
  while (i < code.length) {
    if (code.charCodeAt(i) <= 32) {
      i++
      continue
    }
    const axis = code[i++].toUpperCase() as Axis
    if (!Object.hasOwn(words, axis) || !Number.isNaN(words[axis])) fail(line, `Unexpected parameter ${axis}.`)
    while (code.charCodeAt(i) <= 32) i++
    const start = i
    if (code[i] === '-' || code[i] === '+') i++
    while (code.charCodeAt(i) >= 48 && code.charCodeAt(i) <= 57) i++
    if (code[i] === '.') {
      i++
      while (code.charCodeAt(i) >= 48 && code.charCodeAt(i) <= 57) i++
    }
    // Orca separates each word. Do not let X1e309 be reinterpreted
    // as X1 followed by a 309 mm extrusion.
    if (code[i] === 'e' || (code[i] === 'E' && /[0-9+-]/.test(code[i + 1]))) {
      fail(line, 'Ambiguous exponent or packed extrusion command.')
    }
    const value = Number(code.slice(start, i))
    if (i === start || !Number.isFinite(Math.fround(value))) fail(line, `Invalid ${axis} value.`)
    words[axis] = value
  }
}

// Known non-spatial commands emitted in the body of supported single-tool profiles.
export const nonMotion = new Set([
  'M17',
  'M18',
  'M73',
  'M74',
  'M84',
  'M104',
  'M106',
  'M107',
  'M109',
  'M117',
  'M118',
  'M140',
  'M141',
  'M142',
  'M190',
  'M191',
  'M201',
  'M202',
  'M203',
  'M204',
  'M205',
  'M300',
  'M400',
  'M486',
  'M566',
  'M572',
  'M593',
  'M624',
  'M625',
  'M900',
  'M976',
  'M981',
  'M991',
  'M1007',
  'EXCLUDE_OBJECT_START',
  'EXCLUDE_OBJECT_END',
  'SET_VELOCITY_LIMIT',
  'SET_PRESSURE_ADVANCE',
  'SET_FAN_SPEED',
  'SET_PRINT_STATS_INFO',
  'SET_INPUT_SHAPER',
  'RESPOND',
])

// Stock P2S conditionals around the auxiliary fan. Don't allow arbitrary
// M1002 subcommands or treat commands within a conditional as implicitly safe.
export const fanConditional = /^(?:M622\.1 S0|M1002 judge_flag ventobox_replace_aux1_fan_flag|M622 J0|M623)$/i

// Explicit vendor hooks in the stock catalog. Their device-side actions are
// outside model playback, as are setup and shutdown. No catch-all macro rule.
export const printerHooks = new Set([
  'TIMELAPSE_TAKE_FRAME',
  'DEFECT_DETECTION_DETECT',
  '_ON_LAYER_CHANGE',
  '_BEFORE_LAYER_CHANGE',
  '_AFTER_LAYER_CHANGE',
  '_MMU_UPDATE_HEIGHT',
  'LOG_Z',
])

// G17 with I/J relative to the start. Include cardinal extrema for bounds checks,
// and keep chords within 0.01 mm of the curve, even for a full circle or helix.
export function arc(
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number,
  words: Words,
  clockwise: boolean,
  line: number,
  remaining: number,
  point: (x: number, y: number, z: number) => void,
  segment: (x: number, y: number, z: number, fraction: number, layerZ: number) => void,
) {
  const i = words.I || 0,
    j = words.J || 0
  const cx = x + i,
    cy = y + j
  const r = Math.hypot(i, j)
  const error = Math.abs(Math.hypot(nx - cx, ny - cy) - r)
  if (!Number.isFinite(error) || r === 0 || error > Math.max(0.03, r * 0.001)) {
    fail(line, 'Invalid XY arc. Export with arc fitting disabled.')
  }
  const start = Math.atan2(-j, -i)
  const tau = 2 * Math.PI
  const sign = clockwise ? -1 : 1
  const distance = (angle: number) => ((angle - start) * sign + tau) % tau
  const sweep = distance(Math.atan2(ny - cy, nx - cx)) || tau
  for (let k = 0; k < 4; k++) {
    const angle = (k * Math.PI) / 2,
      along = distance(angle)
    if (along < sweep)
      point(cx + r * Math.cos(angle), cy + r * Math.sin(angle), z + ((nz - z) * along) / sweep)
  }
  const steps = Math.ceil(sweep / Math.min(Math.PI / 18, 2 * Math.acos(Math.max(-1, 1 - 0.01 / r))))
  if (steps > remaining || !Number.isFinite(steps)) fail(line, 'Too many arc segments to preview.')
  for (let k = 1; k < steps; k++) {
    const angle = start + (sign * sweep * k) / steps
    segment(cx + r * Math.cos(angle), cy + r * Math.sin(angle), z + ((nz - z) * k) / steps, 1 / steps, nz)
  }
  segment(nx, ny, nz, 1 / steps, nz)
}
