// Keep the scroller below browser layout limits, including on long prints.
// Only the scrollbar is compressed. All visible G-code rows stay 22px high.
const maxHeight = 8_000_000
const rowHeight = 22
const overscan = 12

function dimensions(lineCount: number, viewHeight: number) {
  const pixels = lineCount * rowHeight
  const height = Math.min(maxHeight, pixels)
  const travel = Math.max(0, height - viewHeight)
  const scale = travel > 0 ? (pixels - viewHeight) / travel : 1
  return { height, travel, scale }
}

export function codeWindow(lineCount: number, viewHeight: number, scrollTop: number) {
  const { height, travel, scale } = dimensions(lineCount, viewHeight)
  const scroll = Math.max(0, Math.min(travel, scrollTop))
  const offset = scroll * scale
  const row = Math.max(0, Math.floor(offset / rowHeight) - overscan)
  const top = Math.round(scroll + row * rowHeight - offset)
  return { height, top, first: row + 1, count: Math.ceil(viewHeight / rowHeight) + 2 * overscan + 1 }
}

export function scrollToLine(lineCount: number, viewHeight: number, line: number) {
  const { travel, scale } = dimensions(lineCount, viewHeight)
  return Math.min(travel, Math.max(0, ((line - 5) * rowHeight) / scale))
}
