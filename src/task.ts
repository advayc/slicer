export function abortReason(signal?: AbortSignal) {
  return signal?.reason instanceof Error ? signal.reason : new DOMException('Cancelled', 'AbortError')
}

// Stop waiting for a shared profile promise without aborting the cached
// request that another part of the workspace may still need.
export async function cancellable<T>(promise: Promise<T>, signal?: AbortSignal) {
  if (!signal) return promise
  let abort: (() => void) | undefined
  try {
    return await new Promise<T>((resolve, reject) => {
      promise.then(resolve, reject)
      abort = () => reject(abortReason(signal))
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    })
  } finally {
    if (abort) signal.removeEventListener('abort', abort)
  }
}

interface WorkerOptions {
  input: unknown
  signal?: AbortSignal
  transfer?: Transferable[]
  timeoutMessage?: string
  failure: string
}

// Each import, analysis or export has a short-lived worker. Terminating it
// on every exit also stops WASM and frees its heap when a user cancels.
export async function runWorker<T extends object>(
  worker: Worker,
  { input, signal, transfer = [], timeoutMessage, failure }: WorkerOptions,
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    if (signal?.aborted) throw abortReason(signal)
    const result = new Promise<T>((resolve, reject) => {
      if (timeoutMessage) timer = setTimeout(() => reject(new Error(timeoutMessage)), 120_000)
      worker.onerror = worker.onmessageerror = () => reject(new Error(failure))
      worker.onmessage = ({ data }: MessageEvent<T | { error: string }>) => {
        if ('error' in data) reject(new Error(data.error))
        else resolve(data)
      }
      worker.postMessage(input, transfer)
    })
    return await cancellable(result, signal)
  } finally {
    clearTimeout(timer)
    worker.terminate()
  }
}
