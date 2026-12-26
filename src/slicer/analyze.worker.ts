import { analyze, type AnalysisInput } from './analyze'
import { motionBuffers } from '../motion'

self.onmessage = ({ data }: MessageEvent<AnalysisInput>) => {
  try {
    const result = analyze(data)
    self.postMessage(result, { transfer: motionBuffers(result.motion) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not read the print moves.' })
  }
}
