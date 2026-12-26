export interface ImportedModel {
  /** Unindexed triangle positions in millimetres, Z up. Original placement is preserved. */
  positions: Float32Array
  warnings: string[]
  colors?: string[]
}

export const extensions: string[] = [
  'stl',
  'obj',
  '3mf',
  '3dm',
  'fcstd',
  'dxf',
  'dae',
  'step',
  'stp',
  'p21',
  'stpz',
  'stepz',
  'iges',
  'igs',
  'igz',
  'brep',
  'brp',
  'ply',
  'glb',
  'gltf',
  'off',
  'amf',
]

export const maxBytes = 100 * 1024 * 1024
export const maxTriangles = 2_000_000

export class ImportError extends Error {}

export function checkFile(name: string, size: number): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (!name.includes('.') || !extensions.includes(ext))
    throw new ImportError('Unsupported model. Export a STEP, 3MF or STL from your CAD software.')
  if (size === 0) throw new ImportError('This file is empty. Choose a model with solid geometry.')
  if (size > maxBytes)
    throw new ImportError('This model exceeds 100 MiB. Export a simpler mesh or split the assembly.')
  return ext
}
