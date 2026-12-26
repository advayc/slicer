declare module 'occt-import-js' {
  type Reader = (
    data: Uint8Array,
    options: {
      linearUnit: 'millimeter'
      linearDeflectionType: 'absolute_value'
      linearDeflection: number
      angularDeflection: number
    },
  ) => {
    success: boolean
    meshes: {
      attributes: { position: { array: number[] } }
      index: { array: number[] }
    }[]
  }

  export default function init(options?: { locateFile?: () => string }): Promise<{
    ReadStepFile: Reader
    ReadIgesFile: Reader
    ReadBrepFile: Reader
  }>
}
