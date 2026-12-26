import { checkFile, ImportError, type ImportedModel } from './formats'
import { validate } from './geometry'
import { readCAD } from './cad'
import { readOBJ, readOFF, readSTL } from './mesh'
import { readPLY } from './ply'
import { read3MF } from './threeMF'
import { readAMF } from './amf'
import { readGLTF } from './gltf'

export async function parseModel(name: string, data: ArrayBuffer): Promise<ImportedModel> {
  const ext = checkFile(name, data.byteLength)
  const warnings: string[] = []
  let positions: Float32Array
  try {
    switch (ext) {
      case 'stl':
        positions = readSTL(data, warnings)
        break
      case 'obj':
        positions = readOBJ(data)
        break
      case 'off':
        positions = readOFF(data)
        break
      case 'ply':
        positions = readPLY(data)
        break
      case '3mf':
        positions = read3MF(data, warnings)
        break
      case '3dm':
        positions = await (await import('./rhino')).readRhino(data, warnings)
        break
      case 'fcstd':
        positions = await (await import('./freecad')).readFreeCAD(data, warnings)
        break
      case 'dxf':
        positions = (await import('./dxf')).readDXF(data, warnings)
        break
      case 'dae':
        positions = (await import('./collada')).readCollada(data, warnings)
        break
      case 'amf':
        positions = readAMF(data, warnings)
        break
      case 'glb':
      case 'gltf':
        positions = readGLTF(data, warnings)
        break
      default:
        positions = await readCAD(ext, data)
    }
  } catch (error) {
    if (error instanceof ImportError) throw error
    throw new ImportError(
      `Could not read this ${ext.toUpperCase()} file. Check that it is complete and contains a solid model.`,
    )
  }
  return { positions: validate(positions, warnings), warnings }
}
