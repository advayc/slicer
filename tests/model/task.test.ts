import { expect, it, vi } from 'vitest'
import { cancellable, runWorker } from '../../src/task'

it('cancels an individual wait on a shared resource without poisoning the resource', async () => {
  let release!: (value: string) => void
  const pending = new Promise<string>((resolve) => {
    release = resolve
  })
  const cancelled = new AbortController()
  const first = cancellable(pending, cancelled.signal)
  const second = cancellable(pending, new AbortController().signal)
  cancelled.abort('stop')
  await expect(first).rejects.toMatchObject({ name: 'AbortError' })
  release('profile')
  await expect(second).resolves.toBe('profile')
})

it('terminates a busy worker on abort and preserves timeout errors', async () => {
  const w = { postMessage: vi.fn(), terminate: vi.fn() }
  const controller = new AbortController()
  const reason = new Error('Timeout')
  const p = runWorker(w as unknown as Worker, { input: 1, signal: controller.signal, failure: 'Failed' })
  controller.abort(reason)
  await expect(p).rejects.toBe(reason)
  expect(w.terminate).toHaveBeenCalledOnce()
})

it('does not start processing a cancelled job', async () => {
  const w = { postMessage: vi.fn(), terminate: vi.fn() }
  await expect(
    runWorker(w as unknown as Worker, { input: 0, signal: AbortSignal.abort('stop'), failure: 'Failed' }),
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(w.postMessage).not.toHaveBeenCalled()
  expect(w.terminate).toHaveBeenCalledOnce()
})
