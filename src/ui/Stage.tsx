import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  Box,
  ChevronDown,
  Copy,
  Focus,
  Grid2X2,
  Hand,
  Home,
  Link2,
  Minus,
  Mouse,
  MousePointer2,
  Move3D,
  Plus,
  Rotate3D,
  RotateCcw,
  Scaling,
  Scan,
  SquareStack,
  Trash2,
  Unlink2,
  Upload,
  X,
} from 'lucide-react'
import { createViewport, type Basis, type ViewSide, type Viewport } from '../scene/viewport'
import { createPlanView } from '../scene/planView'
import type { PathDisplay } from '../scene/toolpath'
import { formatSize, type XYZ } from '../model/plate'
import type { Tool, Workspace } from '../useWorkspace'
import { IconButton, Menu, NumberField } from './controls'
import { Axes, Cube } from './Compass'
import { ImportMark } from './marks'
import { alias } from '../slicer/profiles'
import type { Common } from './Header'

const tools = [
  ['select', 'Select object', MousePointer2],
  ['move', 'Move', Move3D],
  ['rotate', 'Rotate', Rotate3D],
  ['scale', 'Scale', Scaling],
  ['face', 'Lay flat on a face', SquareStack],
  ['pan', 'Pan', Hand],
] as const

function TransformEditor({ w }: { w: Workspace }) {
  const [linked, setLinked] = useState(true)
  if (w.busy || !w.selected || !['move', 'rotate', 'scale', 'face'].includes(w.tool)) return null
  const { part, size } = w.selected
  const tool = w.tool as Exclude<Tool, 'select' | 'pan'>
  function setAxis(i: number, n: number) {
    if (tool === 'move') w.updatePart(i === 0 ? { x: n } : { y: n }, 'xy' + i)
    if (tool === 'rotate') {
      const rotation = [...part.rotation] as XYZ
      rotation[i] = n
      w.updatePart({ rotation }, 'rotation' + i)
    }
    if (tool === 'scale') {
      const scale = part.scale.map((s, j) =>
        linked ? Math.max(0.001, Math.min(100000, (s * n) / part.scale[i])) : j === i ? n : s,
      ) as XYZ
      w.updatePart({ scale }, 'scale' + i)
    }
  }
  return (
    <div className="transform popover">
      <div className="popover-heading">
        <strong>{{ move: 'Move', rotate: 'Rotate', scale: 'Scale', face: 'Lay flat' }[tool]}</strong>
        <IconButton label="Reset transforms" onClick={w.restore}>
          <RotateCcw />
        </IconButton>
        <IconButton label="Done editing" onClick={() => w.setTool('select')}>
          <X />
        </IconButton>
      </div>
      {tool === 'face' ? (
        <p>Click the face you want to place on the bed. Drag the empty space to orbit.</p>
      ) : (
        <>
          {tool === 'move' && <p>Offset from the plate center</p>}
          {tool === 'scale' && (
            <button className="lock" aria-pressed={linked} onClick={() => setLinked(!linked)}>
              {linked ? <Link2 /> : <Unlink2 />}Uniform scaling
            </button>
          )}
          {['X', 'Y', 'Z'].slice(0, tool === 'move' ? 2 : 3).map((axis, i) => (
            <div key={axis} className="tf-row">
              <span>{axis}</span>
              <NumberField
                label={tool + ' ' + axis}
                value={
                  tool === 'rotate'
                    ? part.rotation[i]
                    : tool === 'scale'
                      ? part.scale[i]
                      : i === 0
                        ? part.x
                        : part.y
                }
                step={tool === 'rotate' ? 0.1 : 0.01}
                unit={tool === 'rotate' ? '°' : tool === 'scale' ? '%' : 'mm'}
                onChange={(n) => setAxis(i, n)}
                min={tool === 'scale' ? 0.001 : tool === 'rotate' ? -36000 : -100000}
                max={tool === 'rotate' ? 36000 : 100000}
              />
              {tool === 'rotate' && (
                <button
                  className="quarter-turn"
                  aria-label={'Rotate ' + axis + ' by 90 degrees'}
                  onClick={() => setAxis(i, (part.rotation[i] + 90) % 360)}
                >
                  +90°
                </button>
              )}
            </div>
          ))}
          {tool === 'scale' && (
            <>
              <p>{formatSize(size)}</p>
              <button className="button" onClick={w.fit}>
                Fit to plate
              </button>
              <button className="text-button" onClick={() => w.updatePart({ scale: [2540, 2540, 2540] })}>
                Convert inches to mm
              </button>
            </>
          )}
          {tool === 'move' && (
            <button className="button" onClick={w.center}>
              Center on plate
            </button>
          )}
        </>
      )}
    </div>
  )
}

function Tools({ w, flat }: { w: Workspace; flat: boolean }) {
  const inactive = !w.items.length || !!w.busy
  return (
    <div className="edit-tools">
      <div className="tool-rail popover" role="toolbar" aria-label="Model tools">
        {tools
          .filter(([id]) => !flat || id !== 'face')
          .map(([id, label, Icon]) => (
            <IconButton
              key={id}
              label={label}
              disabled={id !== 'pan' && id !== 'select' && inactive}
              aria-pressed={w.tool === id}
              onClick={() => w.setTool(w.tool === id ? 'select' : id)}
            >
              <Icon />
            </IconButton>
          ))}
        <hr />
        <IconButton label="Arrange all" onClick={w.arrange} disabled={inactive}>
          <Grid2X2 />
        </IconButton>
        <IconButton label="Duplicate" onClick={w.duplicate} disabled={inactive}>
          <Copy />
        </IconButton>
        <IconButton label="Delete" className="delete" onClick={w.remove} disabled={inactive}>
          <Trash2 />
        </IconButton>
      </div>
      <TransformEditor key={w.selected?.part.id} w={w} />
    </div>
  )
}

function Selected({ w }: { w: Workspace }) {
  const item = w.selected
  if (!item || w.preview) return null
  return (
    <Menu
      className="part-menu"
      label="Objects on plate"
      button={
        <>
          <Box size={18} />
          <span>
            <strong className="ellipsis">{item.part.name}</strong>
            <small>{formatSize(item.size)}</small>
          </span>
          <ChevronDown size={15} />
        </>
      }
    >
      {w.items.map((p) => (
        <button
          key={p.part.id}
          className={item.part === p.part ? 'active' : ''}
          onClick={() => w.select(p.part.id)}
        >
          <Box />
          <span className="ellipsis">{p.part.name}</span>
        </button>
      ))}
      {item.part.warnings.map((warning, i) => (
        <p key={i}>{warning}</p>
      ))}
    </Menu>
  )
}

function Empty({ w, open, importFile }: Common) {
  return (
    <>
      {w.printer && w.settings && (
        <button className="mobile-preset" onClick={() => open('printers')} aria-label="Choose printer">
          {w.printer.ref.image && <img alt="" src={w.printer.ref.image} />}
          <span>
            <strong className="ellipsis">{w.printer.ref.model}</strong>
            <small className="ellipsis">
              {w.printer.ref.nozzle} mm · {alias(w.settings.material)}
            </small>
          </span>
          <ChevronDown size={15} />
        </button>
      )}
      <div className="drop-cta">
        <ImportMark />
        <h1>Drop a model here</h1>
        <p>
          STL, STEP, 3MF, OBJ <button onClick={() => open('formats')}>and more</button>
        </p>
        <div className="drop-actions">
          <button className="button primary" onClick={importFile} disabled={!w.project}>
            <Upload />
            Choose file
          </button>
          <button className="button example-button" onClick={() => open('examples')} disabled={!w.project}>
            <Box />
            Try example
          </button>
        </div>
      </div>
    </>
  )
}

export function Stage({
  w,
  open,
  importFile,
  children,
  display,
}: Common & { children?: ReactNode; display?: PathDisplay }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const engine = useRef<Viewport>(undefined)
  const latest = useRef(w)
  latest.current = w
  const [basis, setBasis] = useState<Basis>([
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ])
  const [failed, setFailed] = useState(false)
  const [flat, setFlat] = useState(false)
  useLayoutEffect(() => {
    const element = canvas.current!
    const useTopView = () => {
      if (latest.current.tool === 'face') latest.current.setTool('select')
      setFlat(true)
    }
    try {
      engine.current = (flat ? createPlanView : createViewport)(element, () => latest.current, setBasis)
      setFailed(false)
    } catch (e) {
      if (!flat) useTopView()
      else {
        console.error(e)
        setFailed(true)
      }
    }
    const lost = (e: Event) => {
      e.preventDefault()
      useTopView()
    }
    element.addEventListener('webglcontextlost', lost)
    return () => {
      element.removeEventListener('webglcontextlost', lost)
      engine.current?.dispose()
      engine.current = undefined
    }
  }, [flat])
  useLayoutEffect(() => {
    engine.current?.sync()
  }, [w.items, w.bed, w.settings?.color, w.tool, w.selected, w.frame, w.preview, w.job])
  useEffect(() => {
    if (display) engine.current?.display(display)
  }, [display, flat])
  function look(side: ViewSide) {
    engine.current?.focus(side)
  }
  function fit() {
    engine.current?.focus('home', true)
  }
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        (e.target as HTMLElement).closest('input,select,textarea,dialog') ||
        document.querySelector('dialog[open]')
      )
        return
      if (e.key === 'f' && !e.metaKey && !e.ctrlKey) fit()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [])

  return (
    <main
      className={'stage ' + (w.preview ? 'is-preview' : '') + (w.items.length ? ' has-model' : '')}
      aria-label="3D build plate"
    >
      <canvas
        key={flat ? 'plan' : 'orbit'}
        ref={canvas}
        className={'scene scene-' + w.tool}
        aria-label={
          flat
            ? 'Build plate. Top view. Drag empty space to pan, scroll to zoom.'
            : 'Build plate. Drag to orbit, right-drag to pan, scroll to zoom.'
        }
        onDoubleClick={fit}
      />
      {!w.preview && (
        <>
          <Selected w={w} />
          <Tools w={w} flat={flat} />
        </>
      )}
      {!w.items.length && !w.busy && !w.bootError && <Empty w={w} open={open} importFile={importFile} />}
      {w.bootError && (
        <div className="drop-cta alert-cta" role="alert">
          <h1>Couldn’t load printers</h1>
          <p>{w.bootError}</p>
          <button className="button primary" onClick={w.retry}>
            Retry
          </button>
        </div>
      )}
      {flat ? (
        <button
          className="plan-view popover"
          title="WebGL is unavailable. A 2D view is active."
          onClick={() => setFlat(false)}
        >
          Top view<span>Try 3D</span>
        </button>
      ) : (
        <Cube basis={basis} look={look} />
      )}
      <Axes basis={basis} look={look} />
      <div className="view-tools popover" role="toolbar" aria-label="Camera">
        <IconButton label="Reset view" onClick={() => look('home')}>
          <Home />
        </IconButton>
        <IconButton label="Fit view" onClick={fit}>
          {w.items.length ? <Focus /> : <Scan />}
        </IconButton>
        <hr />
        <IconButton label="Zoom out" onClick={() => engine.current?.zoom(0.8)}>
          <Minus />
        </IconButton>
        <IconButton label="Zoom in" onClick={() => engine.current?.zoom(1.25)}>
          <Plus />
        </IconButton>
      </div>
      {!w.preview && !w.items.length && (
        <div className="canvas-tips">
          {flat ? (
            <span>
              <Mouse />
              Drag to pan
            </span>
          ) : (
            <>
              <span>
                <Mouse />
                Drag to orbit
              </span>
              <i />
              <span>Right-drag to pan</span>
            </>
          )}
          <i />
          <span>Scroll to zoom</span>
        </div>
      )}
      {w.clash && !w.preview && (
        <button className="overlap-warning" onClick={w.arrange}>
          Objects may overlap. Arrange all
        </button>
      )}
      {failed && (
        <div className="webgl-error" role="alert">
          Drawing failed. Check your browser’s graphics settings.{' '}
          <button onClick={() => setFlat(false)}>Retry</button>
        </div>
      )}
      {children}
    </main>
  )
}
