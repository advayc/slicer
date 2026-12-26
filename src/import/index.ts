import { abortReason, runWorker } from '../task'
import { checkFile, type ImportedModel } from './formats'
export { extensions, maxBytes, type ImportedModel } from './formats'

/** A disposable worker also frees the CAD kernel's WASM heap after each import. */
export async function importModel(file: File, signal?: AbortSignal): Promise<ImportedModel> {
  if (signal?.aborted) throw abortReason(signal)
  checkFile(file.name, file.size)
  return runWorker<ImportedModel>(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }), {
    input: file,
    signal,
    timeoutMessage: 'Import took over two minutes. Try a simpler export.',
    failure: 'The model reader stopped. Reload the page or try a smaller file.',
  })
}
