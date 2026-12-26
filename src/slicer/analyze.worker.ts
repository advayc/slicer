import { analyze, analyzeImportedGcode, type AnalysisInput, type ImportedGcodeInput } from './analyze'
import { motionBuffers } from '../motion'

type Request = { kind: 'slice'; input: AnalysisInput } | { kind: 'import'; input: ImportedGcodeInput }

self.onmessage = ({ data }: MessageEvent<Request>) => {
  try {
    const result = data.kind === 'import' ? analyzeImportedGcode(data.input) : analyze(data.input)
    self.postMessage(result, { transfer: motionBuffers(result.motion) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not read the print moves.' })
  }
}
