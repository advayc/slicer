import { parseModel } from './core'
import { ImportError } from './formats'

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  try {
    const result = await parseModel(file.name, await file.arrayBuffer())
    self.postMessage(result, { transfer: [result.positions.buffer] })
  } catch (error) {
    self.postMessage({
      error:
        error instanceof ImportError
          ? error.message
          : 'Could not read the file. Export a fresh copy from your CAD software.',
    })
  }
}
