// All spatial data remains in the printer's millimetre coordinate system.
export const Role = {
  Travel: 0,
  Wall: 1,
  Infill: 2,
  Solid: 3,
  Support: 4,
  Adhesion: 5,
  Other: 6,
} as const
export type Role = (typeof Role)[keyof typeof Role]

export interface MotionOptions {
  bounds: { minX: number; minY: number; maxX: number; maxY: number; maxZ: number }
  /** Physical XY displacement of the active nozzle from commanded coordinates, in mm. */
  nozzleOffset?: readonly [number, number]
  containsXY?: (x: number, y: number, z: number) => boolean
  containsSegment?: (x0: number, y0: number, x1: number, y1: number, z0: number, z1: number) => boolean
  maxMoves?: number
  /** One-based, exclusive at the end. parseOrcaMotion locates its own print body. */
  startLine?: number
  endLine?: number
  initialE?: number
  relativeE?: boolean
  dialect?: 'marlin' | 'klipper' | 'independent'
  defaultWidth?: number
  defaultHeight?: number
  /** Seconds, as reported by the slicer. */
  timeEstimate?: number
  layerTimes?: readonly number[] | Record<string, number>
}

export interface Layer {
  /** Zero-based segment range, exclusive at the end. Includes travel. */
  start: number
  end: number
  /** Nominal layer Z, independent of transient lifts. */
  z: number
  /** One-based line in the original G-code. */
  line: number
}

export interface Motion {
  /** Start X,Y,Z then end X,Y,Z, six values per move. */
  positions: Float32Array
  roles: Uint8Array
  /** Commanded speed, mm/s. */
  speeds: Float32Array
  /** Width and height in mm, zero during travel. */
  widths: Float32Array
  heights: Float32Array
  /** Original one-based source line per move. Arc chords share a line. */
  lines: Uint32Array
  /** Monotonic seconds. Move i occupies [times[i], times[i+1]). */
  times: Float64Array
  layers: Layer[]
  duration: number
  /** Deposited filament in mm, excludes machine priming. */
  filament: number
  skippedBlocks: number
  /** A final repeated Z marker with no additional deposit, used for a vase wipe. */
  terminalPass?: boolean
  lineCount: number
  lineOffsets: Uint32Array
}

export function motionBuffers(motion: Motion): ArrayBuffer[] {
  return [
    motion.positions,
    motion.roles,
    motion.speeds,
    motion.widths,
    motion.heights,
    motion.lines,
    motion.times,
    motion.lineOffsets,
  ].map((view) => view.buffer as ArrayBuffer)
}

/** Return the active segment, clamped to the first and last moves. */
export function moveAtTime(motion: Motion, seconds: number): number {
  let lo = 0,
    hi = motion.lines.length
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1
    if (motion.times[mid] <= seconds) lo = mid
    else hi = mid
  }
  return lo
}

export function layerAtMove(motion: Motion, index: number): number {
  let lo = 0,
    hi = motion.layers.length
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1
    if (motion.layers[mid].start <= index) lo = mid
    else hi = mid
  }
  return lo
}
