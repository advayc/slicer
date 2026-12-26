import { buildPackage } from './archive.ts'
import type { BambuJob } from './index.ts'

self.onmessage = (event: MessageEvent<BambuJob>) => {
  try {
    const bytes = buildPackage(event.data)
    self.postMessage(bytes, { transfer: [bytes.buffer] })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not build the print package.' })
  }
}
