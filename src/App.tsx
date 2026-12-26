import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Info as InfoIcon, Upload, X } from 'lucide-react'
import { extensions } from './import'
import { useWorkspace, type Tool } from './useWorkspace'
import { Header, type Panel } from './ui/Header'
import { Inspector } from './ui/Inspector'
import { Stage } from './ui/Stage'
import { Filaments, Info, MachinePanel, Printers, Samples } from './ui/Panels'
import { CodeViewer, Summary, Timeline, usePlayback } from './ui/Playback'
import { IconButton } from './ui/controls'

export default function App() {
  const w = useWorkspace()
  const [panel, show] = useState<Panel>()
  const [sheet, setSheet] = useState(false)
  const [dropping, setDropping] = useState(false)
  const files = useRef<HTMLInputElement>(null)
  const projects = useRef<HTMLInputElement>(null)
  const player = usePlayback(w.preview ? w.job : undefined)
  const close = () => show(undefined)
  const open = (panel: Panel) => {
    show(panel)
  }
  const importFile = () => files.current?.click()
  const props = { w, open, close, importFile }
  const busy = w.busy
  const dragDepth = useRef(0)
  const current = useRef({ w, player, panel, sheet })
  current.current = { w, player, panel, sheet }
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const { w, player, panel, sheet } = current.current
      if (
        panel ||
        (event.target instanceof Element &&
          event.target.closest('input,select,textarea,[contenteditable=true],dialog'))
      )
        return
      const key = event.key.toLowerCase()
      if (key === 'escape') {
        if (w.busy) {
          if (w.busy.cancellable) w.cancel()
          return
        }
        if (sheet) setSheet(false)
        else if (w.notice) w.dismiss()
        else if (w.preview) w.prepare()
        else w.setTool('select')
        return
      }
      if (event.key === '?' && !w.busy) {
        event.preventDefault()
        show('help')
        return
      }
      if (w.busy || !w.project) return
      if (event.metaKey || event.ctrlKey) {
        if (!['s', 'o', 'd', 'z', 'y', 'e', 'enter'].includes(key)) return
        event.preventDefault()
        if (key === 's' && event.shiftKey) w.exportFile('stl')
        else if (key === 's') w.exportFile('project')
        else if (key === 'o') importFile()
        else if (key === 'd' && !w.preview) w.duplicate()
        else if (key === 'z') event.shiftKey ? w.redo() : w.undo()
        else if (key === 'y') w.redo()
        else if (key === 'e' && w.job) w.exportFile('gcode')
        else if (key === 'enter') w.slice()
        return
      }
      if (
        sheet ||
        event.altKey ||
        (key === ' ' &&
          event.target instanceof Element &&
          event.target.closest('button,summary,[role="button"]'))
      )
        return
      if (w.preview) {
        if (key === ' ') {
          event.preventDefault()
          player.toggle()
        }
        if (key === 'arrowright' || key === 'arrowleft' || key === '[' || key === ']') {
          event.preventDefault()
          player.goLayer(player.current + (key === 'arrowleft' || key === '[' ? -1 : 1))
        }
        if (key === 'home' || key === 'end') {
          event.preventDefault()
          player.goLayer(key === 'home' ? 0 : (player.motion?.layers.length ?? 1) - 1)
        }
        return
      }
      if (key === 'c' && !w.preview && w.items.length) {
        event.preventDefault()
        w.newPlate()
        return
      }
      if (!w.selected) return
      const mapping: Record<string, Tool> = { v: 'select', m: 'move', s: 'scale', r: 'rotate' }
      if (mapping[key]) w.setTool(mapping[key])
      if (key === 'backspace' || key === 'delete') {
        event.preventDefault()
        w.remove()
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [])
  useEffect(() => {
    setSheet(false)
  }, [w.preview])
  useEffect(() => {
    const media = window.matchMedia('(max-width: 780px), (max-width: 1024px) and (max-height: 540px)')
    const dismiss = () => {
      if (!media.matches) setSheet(false)
    }
    media.addEventListener('change', dismiss)
    return () => media.removeEventListener('change', dismiss)
  }, [])
  useEffect(() => {
    document.title = (w.project?.title || '3D print slicer') + ' · Slicer'
  }, [w.project?.title])
  const ready = !w.busy && !!w.project && !panel

  return (
    <div
      className="app"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        dragDepth.current++
        if (ready) setDropping(true)
      }}
      onDragOver={(e) => {
        e.preventDefault()
        e.dataTransfer.dropEffect = ready ? 'copy' : 'none'
      }}
      onDragLeave={(e) => {
        e.preventDefault()
        if (--dragDepth.current <= 0) {
          dragDepth.current = 0
          setDropping(false)
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        dragDepth.current = 0
        setDropping(false)
        if (ready) {
          w.openFiles(e.dataTransfer.files)
          setSheet(false)
        }
      }}
    >
      <input
        hidden
        multiple
        type="file"
        ref={files}
        aria-label="Import models or G-code"
        accept={extensions.map((k) => '.' + k).join(',') + ',.slicer,.gcode,.gco,.g'}
        onChange={(e) => {
          if (e.target.files) w.openFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <input
        hidden
        type="file"
        ref={projects}
        aria-label="Open slicer project"
        accept=".slicer"
        onChange={(e) => {
          if (e.target.files) w.openFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <Header {...props} openProject={() => projects.current?.click()} />
      <div className="work-area">
        <Stage {...props} display={player.display}>
          {w.preview && <Timeline p={player} />}
          {busy && (
            <div className="busy-cover">
              <div className="busy-panel popover" role="status">
                <div>
                  <strong className="ellipsis">{busy.message}</strong>
                  {busy.cancellable && (
                    <IconButton label="Cancel" onClick={w.cancel}>
                      <X />
                    </IconButton>
                  )}
                </div>
                <progress max="100" value={busy.percent || undefined} />
                <p>
                  {busy.kind === 'slice'
                    ? 'Slicing locally'
                    : busy.kind === 'profile'
                      ? 'Applying settings'
                      : 'Processing locally'}
                  {busy.percent ? ' · ' + Math.round(busy.percent) + '%' : ''}
                </p>
              </div>
            </div>
          )}
        </Stage>
        <Inspector
          {...props}
          previewChildren={<Summary {...props} p={player} />}
          sheet={sheet}
          toggleSheet={() => setSheet(!sheet)}
        />
      </div>
      {panel === 'printers' && <Printers {...props} />}
      {panel === 'filaments' && <Filaments {...props} />}
      {panel === 'machine' && <MachinePanel {...props} />}
      {panel === 'examples' && <Samples {...props} />}
      {(panel === 'formats' || panel === 'help') && <Info {...props} formats={panel === 'formats'} />}
      {panel === 'code' && w.job && (
        <CodeViewer job={w.job} p={player} close={close} download={() => w.exportFile('gcode')} />
      )}
      {dropping && (
        <div className="drag-overlay">
          <div>
            <Upload />
            <strong>Drop to import</strong>
          </div>
        </div>
      )}
      {w.notice && (
        <div className={'notice ' + w.notice.kind} role={w.notice.kind === 'error' ? 'alert' : 'status'}>
          {w.notice.kind === 'error' ? <AlertCircle /> : <InfoIcon />}
          <span>{w.notice.message}</span>
          <IconButton label="Dismiss message" onClick={w.dismiss}>
            <X />
          </IconButton>
        </div>
      )}
    </div>
  )
}
