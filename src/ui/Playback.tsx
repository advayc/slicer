import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Clock3,
  CodeXml,
  Copy,
  Download,
  Eye,
  EyeOff,
  Layers3,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Spool,
  Tag,
} from 'lucide-react'
import type { Job } from '../slicer/run'
import { getCodeLines, layerAtMove, moveAtTime, type Motion } from '../motion'
import { roles, type PathDisplay } from '../scene/toolpath'
import { Dialog, IconButton, Select, Toggle } from './controls'
import type { Common } from './Header'
import { SectionTitle } from './Inspector'
import { alias } from '../slicer/profiles'
import { codeWindow, scrollToLine } from './listing'

type Player = ReturnType<typeof usePlayback>
function clock(t: number) {
  const seconds = Math.max(0, Math.floor(t))
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}
const rates = [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000]
export function usePlayback(job?: Job) {
  const m = job?.motion
  const duration = m?.duration ?? 0
  const [playing, setPlaying] = useState(false)
  const [seconds, setSeconds] = useState(duration)
  const playhead = useRef(seconds)
  playhead.current = seconds
  const [rate, setRate] = useState(100)
  const [single, setSingle] = useState(false)
  const [mode, setMode] = useState<PathDisplay['mode']>('feature')
  const [hidden, setHidden] = useState<number[]>([0])
  const [showNozzle, setShowNozzle] = useState(true)
  useEffect(() => {
    setSeconds(duration)
    setPlaying(false)
    setSingle(false)
    setHidden([0])
    setRate(rates.find((r) => duration / r <= 55) ?? rates.at(-1)!)
  }, [duration, m])
  useEffect(() => {
    if (!playing || !m) return
    const start = performance.now()
    const initial = playhead.current
    let frame = 0,
      last = 0
    const tick = (now: number) => {
      if (now - last >= 32) {
        last = now
        const next = initial + (rate * (now - start)) / 1000
        setSeconds(Math.min(duration, next))
        if (next >= duration) {
          setPlaying(false)
          return
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, m, rate, duration])
  const move = m ? moveAtTime(m, seconds) : 0
  const current = m ? layerAtMove(m, move) : 0
  const layer = m?.layers[current]
  const end = seconds >= duration
  const display: PathDisplay | undefined =
    m && layer
      ? {
          start: single ? layer.start : 0,
          end: move + 1,
          mode,
          hidden,
          fraction: end
            ? 1
            : Math.max(0, Math.min(1, (seconds - m.times[move]) / (m.times[move + 1] - m.times[move] || 1))),
          nozzle: showNozzle && !end,
        }
      : undefined
  const seek = (time: number) => {
    setPlaying(false)
    setSeconds(Math.max(0, Math.min(time, duration)))
  }
  const goLayer = (i: number) => {
    if (!m) return
    const l = m.layers[Math.min(m.layers.length - 1, Math.max(0, i))]
    if (l) seek(m.times[l.end] - (l.end === m.lines.length ? 0 : 1e-7))
  }
  const toggle = () => {
    if (!m) return
    if (end) setSeconds(0)
    setPlaying(!playing)
  }
  return {
    motion: m,
    layer,
    move,
    current,
    goLayer,
    playing,
    toggle,
    seek,
    duration,
    seconds,
    rate,
    setRate,
    single,
    setSingle,
    mode,
    setMode,
    hidden,
    setHidden,
    showNozzle,
    setShowNozzle,
    display,
  }
}

export function Timeline({ p }: { p: Player }) {
  const { motion: m, current, layer } = p
  if (!m || !layer) return null
  return (
    <>
      <div className="layer-scrub popover">
        <IconButton
          label="Next layer"
          onClick={() => p.goLayer(current + 1)}
          disabled={current === m.layers.length - 1}
        >
          <ChevronUp />
        </IconButton>
        <div className="layer-track">
          <input
            type="range"
            aria-label="Layer"
            min={1}
            max={m.layers.length}
            value={current + 1}
            onChange={(e) => p.goLayer(Number(e.target.value) - 1)}
            style={{ backgroundSize: '100% ' + (100 * (current + 1)) / m.layers.length + '%' }}
          />
        </div>
        <IconButton label="Previous layer" onClick={() => p.goLayer(current - 1)} disabled={!current}>
          <ChevronDown />
        </IconButton>
      </div>
      <div className="timeline popover">
        <div className="time-row">
          <strong>
            Layer {current + 1} <span>/ {m.layers.length}</span>
          </strong>
          <span>Z {+layer.z.toFixed(3)} mm</span>
          <span className="time-counter" title="Model motion only, excluding printer routines">
            {clock(p.seconds)} <span>/ {clock(p.duration)}</span>
          </span>
        </div>
        <div className="time-controls">
          <IconButton label="Start of print" onClick={() => p.seek(0)}>
            <SkipBack />
          </IconButton>
          <IconButton
            label={p.playing ? 'Pause simulation' : 'Play simulation'}
            className="play"
            onClick={p.toggle}
          >
            {p.playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </IconButton>
          <IconButton label="End of print" onClick={() => p.seek(p.duration)}>
            <SkipForward />
          </IconButton>
          <input
            type="range"
            className="range"
            aria-label="Simulation progress"
            min={0}
            max={p.duration}
            value={p.seconds}
            step="any"
            style={{ backgroundSize: (100 * p.seconds) / p.duration + '% 100%' }}
            onChange={(e) => p.seek(Number(e.target.value))}
          />
          <Select label="Playback speed" value={String(p.rate)} onChange={(v) => p.setRate(Number(v))}>
            {rates.map((r) => (
              <option value={r} key={r}>
                {r}×
              </option>
            ))}
          </Select>
        </div>
      </div>
    </>
  )
}

function summary(m: Motion) {
  const used = new Set(m.roles)
  let max = 0
  for (let i = 0; i < m.speeds.length; i++) if (m.roles[i]) max = Math.max(max, m.speeds[i])
  return { used, max }
}
export function Summary({ w, open, p }: { p: Player } & Pick<Common, 'w' | 'open'>) {
  const { job, printer, settings } = w
  const info = useMemo(() => job && summary(job.motion), [job])
  if (!job || !printer || !settings || !info) return null
  const { stats, motion: m } = job
  const weight = stats?.filamentG != null && stats.filamentG > 0 ? stats.filamentG : null
  const time = stats?.printTimeText || clock(m.duration)
  function toggle(i: number) {
    p.setHidden((h) => (h.includes(i) ? h.filter((x) => x !== i) : [...h, i]))
  }
  return (
    <>
      <section className="print-summary">
        <button className="text-button" onClick={w.prepare}>
          <ArrowLeft />
          Back to settings
        </button>
        <h2>{stats ? 'Print summary' : 'G-code preview'}</h2>
        <div className="summary-data">
          <div>
            <Clock3 />
            <span>Est. print time</span>
            <strong>{time}</strong>
          </div>
          <div>
            <Spool />
            <span>Filament</span>
            <strong>
              {weight != null ? +weight.toFixed(2) + ' g · ' : ''}
              {+((stats?.filamentMm ?? m.filament) / 1000).toFixed(2)} m
            </strong>
          </div>
          <div>
            <Layers3 />
            <span>Layers</span>
            <strong>{m.layers.length}</strong>
          </div>
          {typeof settings.overrides.filament_cost === 'number' && weight != null && (
            <div title="Based on your spool cost per kilogram">
              <Tag />
              <span>Filament cost</span>
              <strong>{((weight * settings.overrides.filament_cost) / 1000).toFixed(2)}</strong>
            </div>
          )}
        </div>
        <div className="job-meta">
          {stats ? (
            <>
              {printer.ref.image && <img alt="" src={printer.ref.image} />}
              <div>
                <strong>{printer.ref.model}</strong>
                <span>
                  {printer.ref.nozzle} mm · {alias(settings.material)}
                </span>
              </div>
            </>
          ) : (
            <div>
              <strong>Imported G-code</strong>
              <span>Preview checked against the selected printer's build volume</span>
            </div>
          )}
        </div>
        <button
          className="button code-button"
          onClick={() => {
            p.seek(p.seconds)
            open('code')
          }}
        >
          <CodeXml />
          View G-code<span>{m.lineCount.toLocaleString()} lines</span>
        </button>
        {w.canPackage && stats && (
          <button className="text-button package-link" onClick={() => w.exportFile('bambu')}>
            <Download />
            Download Bambu .gcode.3mf
          </button>
        )}
        {job.warnings.length > 0 && (
          <details className="warnings">
            <summary>
              <AlertTriangle />
              {job.warnings.length} slicer {job.warnings.length === 1 ? 'warning' : 'warnings'}
              <ChevronDown />
            </summary>
            {job.warnings.map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </details>
        )}
      </section>
      <section className="preview-controls">
        <SectionTitle title="Toolpath">
          <IconButton
            label="Reset preview filters"
            onClick={() => {
              p.setMode('feature')
              p.setSingle(false)
              p.setHidden([0])
              p.setShowNozzle(true)
            }}
          >
            <RotateCcw />
          </IconButton>
        </SectionTitle>
        <Select label="Color toolpath by" value={p.mode} onChange={(v) => p.setMode(v as Player['mode'])}>
          <option value="feature">Line type</option>
          <option value="material">Filament color</option>
          <option value="speed">Print speed</option>
        </Select>
        {p.mode === 'speed' && (
          <div className="speed-bar">
            <span>0</span>
            <i />
            <span>{Math.ceil(info.max)} mm/s</span>
          </div>
        )}
        <div className="role-legend">
          {roles.map(
            ({ name, color }, i) =>
              info.used.has(i) && (
                <button key={name} aria-pressed={!p.hidden.includes(i)} onClick={() => toggle(i)}>
                  <i
                    style={{
                      backgroundColor:
                        i === 0 || p.mode === 'feature'
                          ? color
                          : p.mode === 'speed'
                            ? '#97a2b8'
                            : settings.color,
                    }}
                  />
                  {name}
                  {p.hidden.includes(i) ? <EyeOff /> : <Eye />}
                </button>
              ),
          )}
        </div>
        <div className="setting-row">
          Current layer only
          <Toggle label="Current layer only" checked={p.single} onChange={p.setSingle} />
        </div>
        <div className="setting-row">
          Show nozzle
          <Toggle label="Show nozzle" checked={p.showNozzle} onChange={p.setShowNozzle} />
        </div>
        <p>
          Playback follows print moves. Setup, shutdown and printer routines are excluded. Times are
          estimates.
        </p>
        <p>Before printing, verify the machine, nozzle, material and start commands.</p>
      </section>
    </>
  )
}

export function CodeViewer({
  job,
  p,
  close,
  download,
}: {
  job: Job
  p: Player
  close: () => void
  download: () => void
}) {
  const { motion: m, code } = job
  const line = m.lines[p.move]
  const [position, setPosition] = useState(0)
  const [jump, setJump] = useState('')
  const [copied, setCopied] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const [viewHeight, setViewHeight] = useState(600)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const resize = new ResizeObserver(() => setViewHeight(el.clientHeight))
    resize.observe(el)
    return () => resize.disconnect()
  }, [])
  function scroll(n: number) {
    const el = ref.current
    if (!el) return
    el.scrollTop = scrollToLine(m.lineCount, el.clientHeight, n)
    setPosition(el.scrollTop)
  }
  const { height, top, first: firstLine, count } = codeWindow(m.lineCount, viewHeight, position)
  const rows = getCodeLines(m, code, firstLine, count)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied('Copied')
    } catch {
      setCopied('Use download')
    }
  }
  return (
    <Dialog className="code-dialog" title="G-code" close={close}>
      <div className="code-toolbar">
        <button onClick={() => scroll(line)}>Current move · {line.toLocaleString()}</button>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            scroll(Math.min(m.lineCount, Number(jump) || 1))
          }}
        >
          <input
            type="number"
            aria-label="Go to line"
            placeholder="Go to line"
            min={1}
            max={m.lineCount}
            value={jump}
            onChange={(e) => setJump(e.target.value)}
          />
        </form>
        <button onClick={copy}>
          <Copy />
          {copied || 'Copy'}
        </button>
        <button onClick={download}>
          <Download />
          Download
        </button>
      </div>
      <div
        ref={ref}
        className="code-window"
        tabIndex={0}
        onScroll={(e) => setPosition(e.currentTarget.scrollTop)}
      >
        <div style={{ height }}>
          <div style={{ transform: 'translateY(' + top + 'px)' }}>
            {rows.map((s, i) => (
              <div
                key={firstLine + i}
                className={firstLine + i === line ? 'active' : s.startsWith(';') ? 'comment' : ''}
              >
                <span>{firstLine + i}</span>
                <code>{s}</code>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Dialog>
  )
}
