import { readProjectData } from './projectData'

self.onmessage = async ({ data }: MessageEvent<Blob>) => {
  try {
    const result = await readProjectData(data)
    self.postMessage(result, { transfer: result.parts.map((part) => part.source.buffer as ArrayBuffer) })
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Could not open this project.' })
  }
}
