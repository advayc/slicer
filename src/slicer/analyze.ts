import { parseMotion, parseOrcaMotion, Role, type MotionOptions } from '../motion'
import { onBed, pathOnBed, type Bed } from './bed'
import { blockWindow, nozzleOffset, orcaBlocks } from './blocks'

export interface AnalysisInput {
  bytes: Uint8Array
  bed: Bed
  nozzle: number
  layerHeight: number
  flavor: string
  layers: number | null
}
export type ImportedGcodeInput = Omit<AnalysisInput, 'layers'>

export function analyzeImportedGcode({ bytes, bed, nozzle, layerHeight, flavor }: ImportedGcodeInput) {
  const code = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (code.includes('\0')) throw new Error('This file is not valid G-code.')
  const options: MotionOptions = {
    bounds: bed,
    dialect: flavor === 'klipper' ? 'klipper' : flavor.startsWith('marlin') ? 'marlin' : 'independent',
    containsXY: (x, y) => onBed(bed, x, y),
    containsSegment: (x, y, xx, yy) => pathOnBed(bed, x, y, xx, yy),
    defaultWidth: nozzle * 1.05,
    defaultHeight: layerHeight,
  }
  const blocks = orcaBlocks(code.slice(0, blockWindow), code.slice(-blockWindow))
  const motion = blocks
    ? parseOrcaMotion(code, { ...options, nozzleOffset: nozzleOffset(blocks.config) })
    : parseMotion(code, options)
  if (!motion.lines.length || !(motion.filament > 0))
    throw new Error('No printable extrusion moves were found in this G-code file.')
  return { code, motion }
}

export function analyze({ bytes, bed, nozzle, layerHeight, flavor, layers }: AnalysisInput) {
  const code = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const head = code.slice(0, blockWindow),
    tail = code.slice(-blockWindow)
  const blocks = orcaBlocks(head, tail)
  if (!blocks) {
    throw new Error('The engine returned incomplete G-code. Try a simpler print profile.')
  }
  const motion = parseOrcaMotion(code, {
    bounds: bed,
    nozzleOffset: nozzleOffset(blocks.config),
    dialect: flavor === 'klipper' ? 'klipper' : flavor.startsWith('marlin') ? 'marlin' : 'independent',
    containsXY: (x, y) => onBed(bed, x, y),
    containsSegment: (x, y, xx, yy) => pathOnBed(bed, x, y, xx, yy),
    defaultWidth: nozzle * 1.05,
    defaultHeight: layerHeight,
  })
  // Orca can count a final non-extruding wipe in spiral mode as another
  // layer. Keep that motion on the previous layer at the same Z. All other
  // count disagreements still block export.
  const vaseWipe =
    motion.terminalPass &&
    layers === motion.layers.length + 1 &&
    /^; spiral_mode = 1\r?$/m.test(blocks.config)
  if (layers && layers !== motion.layers.length && !vaseWipe)
    throw new Error('The layer count could not be verified. Use a different process preset.')
  if (
    !(motion.filament > 0) ||
    !motion.roles.some((r) => r !== Role.Travel && r !== Role.Adhesion && r !== Role.Support)
  ) {
    throw new Error('No printable model paths. Try a finer layer height or enlarge thin features.')
  }
  return { code, motion }
}
