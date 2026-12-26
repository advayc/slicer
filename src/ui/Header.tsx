import {
  Box,
  ChevronDown,
  CircleHelp,
  Download,
  FilePlus2,
  FolderOpen,
  Layers3,
  Pencil,
  Plus,
  Redo2,
  Save,
  Undo2,
  Upload,
} from 'lucide-react'
import { useState } from 'react'
import type { Workspace } from '../useWorkspace'
import { IconButton, Menu } from './controls'
import { Mark } from './marks'

export type Panel =
  'printers' | 'filaments' | 'examples' | 'help' | 'machine' | 'formats' | 'code' | 'settings' | 'objects'
export type Common = { w: Workspace; open: (panel: Panel) => void; importFile: () => void }

export function Header({ w, open, importFile, openProject }: Common & { openProject: () => void }) {
  const [edit, setEdit] = useState(false)
  const name = w.project?.title || 'Untitled project'
  const locked = !!w.busy || !w.project
  const hasParts = !!w.items.length
  return (
    <header className="app-header">
      <div className="header-start">
        <div className="brand">
          <Mark />
          <span>Slicer</span>
        </div>
        <span className="divider" />
        {edit ? (
          <input
            autoFocus
            aria-label="Project name"
            className="project-name-field"
            defaultValue={name}
            maxLength={120}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                e.currentTarget.value = name
                setEdit(false)
              }
            }}
            onBlur={(e) => {
              w.rename(e.currentTarget.value)
              setEdit(false)
            }}
          />
        ) : (
          <Menu
            label="Project menu"
            className="project-menu"
            disabled={locked}
            button={
              <>
                <span className="ellipsis">{name}</span>
                <ChevronDown size={15} />
              </>
            }
          >
            <button onClick={() => setEdit(true)}>
              <Pencil />
              Rename project
            </button>
            <button onClick={w.newPlate} disabled={!hasParts}>
              <FilePlus2 />
              Clear plate
            </button>
            <hr />
            <button onClick={openProject}>
              <FolderOpen />
              Open project
            </button>
            <button onClick={() => w.exportFile('project')}>
              <Save />
              Save project<kbd>⌘ S</kbd>
            </button>
            <button disabled={!hasParts} onClick={() => w.exportFile('stl')}>
              <Download />
              Export plate as STL
            </button>
          </Menu>
        )}
      </div>
      <nav className="mode-tabs" aria-label="Workspace mode">
        <button
          className={!w.preview ? 'active' : ''}
          aria-pressed={!w.preview}
          onClick={w.prepare}
          disabled={!!w.busy}
        >
          <Box />
          Prepare
        </button>
        <button
          className={w.preview ? 'active' : ''}
          aria-pressed={w.preview}
          disabled={!hasParts || locked}
          onClick={w.slice}
          title={
            !hasParts
              ? 'Import a model to preview a print'
              : w.job
                ? 'Preview print'
                : 'Slice and preview the plate'
          }
        >
          <Layers3 />
          Preview
        </button>
      </nav>
      <div className="header-end">
        <div className="history">
          <IconButton label="Undo" disabled={locked || !w.canUndo} onClick={w.undo}>
            <Undo2 />
          </IconButton>
          <IconButton label="Redo" disabled={locked || !w.canRedo} onClick={w.redo}>
            <Redo2 />
          </IconButton>
        </div>
        <span className="divider" />
        <IconButton className="help-button" label="Help and shortcuts" onClick={() => open('help')}>
          <CircleHelp />
        </IconButton>
        <button
          className="button import-button"
          disabled={locked}
          onClick={importFile}
          aria-label="Import model"
        >
          <Upload />
          <span>Import model</span>
          <Plus className="mobile-add" />
        </button>
      </div>
    </header>
  )
}
