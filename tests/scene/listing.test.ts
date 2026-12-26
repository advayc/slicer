import { expect, it } from 'vitest'
import { codeWindow, scrollToLine } from '../../src/ui/listing'

it.each([7, 200, 300_000, 1_462_310, 3_950_777])(
  'lets the G-code viewer reach all %i lines without oversized elements',
  (n) => {
    for (const viewport of [216, 599, 600]) {
      expect(codeWindow(n, viewport, 0).first).toBe(1)
      const { height } = codeWindow(n, viewport, 0)
      expect(height).toBeLessThanOrEqual(8_000_000)
      for (const line of [1, 6, Math.floor(n / 2), Math.max(1, n - 5), n]) {
        const scroll = Math.round(scrollToLine(n, viewport, line))
        const { top, first, count } = codeWindow(n, viewport, scroll)
        expect(line).toBeGreaterThanOrEqual(first)
        expect(line).toBeLessThan(first + count)
        const y = top + (line - first) * 22 - scroll
        expect(y).toBeGreaterThanOrEqual(0)
        expect(y + 22).toBeLessThanOrEqual(viewport)
      }
      const { first, top } = codeWindow(n, viewport, Number.MAX_SAFE_INTEGER)
      expect(top + (n - first + 1) * 22).toBe(height)
    }
  },
)
