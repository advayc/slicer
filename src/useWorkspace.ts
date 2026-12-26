import { cancellable } from './task'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { importModel, maxBytes } from './import'
import {
  arrange,
  checkCapacity,
  copyPart,
  fitPart,
  identity,
  maxParts,
  overlap,
  partFrom,
  place,
  plateIssue,
  printObjects,
  safeName,
  type Part,
  type Transform,
} from './model/plate'
import { decodeProject, download, encodeProject, plateSTL, type Project } from './model/project'
import { sample } from './model/examples'
import { canPackageBambu, packageBambu } from './package3mf'
import { defaultMachine, first, loadCatalog, loadPrinter, type Catalog } from './slicer/profiles'
import { bedFromConfig, initialBed } from './slicer/bed'
import {
  resolveSettings,
  defaultSettings,
  customKeys,
  isCustom,
  settingsIssue,
  switchMaterial,
  switchProcess,
  type Settings,
  type Value,
} from './slicer/settings'
import { analyzeImportedJob, runSlice, type Job, type Progress } from './slicer/run'
import { recentSelection, remember, startingSettings } from './slicer/preferences'

type Snapshot = { project: Project; selectedId?: number }
type History = { past: Snapshot[]; current: Project; future: Snapshot[] }
type Activity = Progress & { kind: 'import' | 'slice' | 'package' | 'profile'; cancellable: boolean }
type Notice = { message: string; kind: 'error' | 'info' | 'success' }
export type Tool = 'select' | 'move' | 'rotate' | 'scale' | 'face' | 'pan'
export type Workspace = ReturnType<typeof useWorkspace>
const emptyName = 'Untitled project'

function trim(list: Snapshot[]) {
  const seen = new Set<Float32Array>()
  let bytes = 0
  for (let i = 0; i < list.length; i++) {
    for (const part of list[i].project.parts) {
      if (!seen.has(part.source)) {
        seen.add(part.source)
        bytes += part.source.byteLength
      }
    }
    if (i >= 40 || bytes > 120 * 1024 * 1024) return list.slice(0, i)
  }
  return list
}

export function useWorkspace() {
  const [catalog, setCatalog] = useState<Catalog>()
  const [bootError, setBootError] = useState('')
  const [retry, setRetry] = useState(0)
  const [history, setHistory] = useState<History>()
  const project = history?.current
  const [selectedId, selectId] = useState<number>()
  const [tool, setTool] = useState<Tool>('select')
  const [job, setJob] = useState<Job>()
  const [preview, setPreview] = useState(false)
  const [notice, setNotice] = useState<Notice>()
  const [busy, setBusy] = useState<Activity>()
  const task = useRef<AbortController | null>(null)
  const lastEdit = useRef({ key: '', time: 0 })
  const [frame, setFrame] = useState(0)

  const printer = project?.printer,
    settings = project?.settings
  const resolved = useMemo(
    () => (printer && settings ? resolveSettings(printer, settings) : undefined),
    [printer, settings],
  )
  const configs = resolved?.configs
  // Repositioning every vertex is expensive. Cosmetic, material and process
  // edits must not rebuild a generic machine's bed or reset its camera.
  const dimensions =
    printer && isCustom(printer)
      ? JSON.stringify([
          configs?.machine.printable_area,
          configs?.machine.printable_height,
          configs?.machine.bed_exclude_area,
        ])
      : ''
  const bed = useMemo(
    () => (dimensions && configs ? bedFromConfig(configs.machine) : (printer?.bed ?? initialBed)),
    [dimensions, printer],
  )
  const items = useMemo(() => project?.parts.map((p) => place(p, bed)) ?? [], [project?.parts, bed])
  const selected = items.find((p) => p.part.id === selectedId) ?? items[0]
  const issue = plateIssue(items) || (configs ? settingsIssue(configs, items.length) : null)
  const clash = items.some((a, i) => items.slice(i + 1).some((b) => overlap(a, b)))
  const notify = useCallback(
    (message: string, kind: Notice['kind'] = 'info') => setNotice({ message, kind }),
    [],
  )
  const fail = useCallback(
    (error: unknown) =>
      notify(error instanceof Error ? error.message : 'An unexpected error occurred. Please retry.', 'error'),
    [notify],
  )

  useEffect(() => {
    let active = true
    setBootError('')
    async function init() {
      const catalog = await loadCatalog()
      const recent = recentSelection()
      const printer = await loadPrinter(catalog, recent?.machine || defaultMachine).catch(() =>
        loadPrinter(catalog, defaultMachine),
      )
      if (!active) return
      let settings
      try {
        settings = startingSettings(printer, recent?.color)
      } catch (e) {
        settings = defaultSettings(printer, recent?.color)
        fail(e)
      }
      if (recent && recent.machine !== printer.ref.name)
        notify('Your saved printer could not be loaded. Choose a printer before slicing.', 'error')
      setCatalog(catalog)
      setHistory({ past: [], future: [], current: { printer, settings, parts: [], title: emptyName } })
    }
    void init().catch((err) => {
      if (active) setBootError(err.message || 'Printer profiles are unavailable.')
    })
    return () => {
      active = false
      task.current?.abort()
    }
  }, [retry, notify, fail])
  useEffect(() => {
    if (!notice || notice.kind === 'error') return
    const id = window.setTimeout(() => setNotice(undefined), 4800)
    return () => clearTimeout(id)
  }, [notice])
  useEffect(() => {
    if (!printer || !settings) return
    remember(printer, settings)
  }, [printer, settings])
  const resetJob = useCallback(() => {
    setPreview(false)
    setJob(undefined)
    setNotice(undefined)
  }, [])
  const change = useCallback(
    (edit: (p: Project) => Project, key = '') => {
      if (key !== 'title') resetJob()
      const now = performance.now()
      const merge = key && lastEdit.current.key === key && now - lastEdit.current.time < 700
      lastEdit.current = { key, time: now }
      setHistory(
        (h) =>
          h && {
            current: edit(h.current),
            past: merge ? h.past : trim([{ project: h.current, selectedId }, ...h.past]),
            future: [],
          },
      )
    },
    [resetJob, selectedId],
  )
  function undo(redo = false) {
    if (task.current || !history) return
    const from = redo ? 'future' : 'past',
      to = redo ? 'past' : 'future'
    const [snapshot, ...rest] = history[from]
    if (!snapshot) return
    const current = snapshot.project
    lastEdit.current.key = ''
    setHistory({
      current,
      [from]: rest,
      [to]: trim([{ project: history.current, selectedId }, ...history[to]]),
    } as History)
    selectId(snapshot.selectedId)
    if (
      current.parts === history.current.parts &&
      current.settings === history.current.settings &&
      current.printer === history.current.printer
    )
      return
    if (!current.parts.length || !history.current.parts.length || current.printer !== history.current.printer)
      setFrame((n) => n + 1)
    setTool('select')
    resetJob()
  }
  const updateSettings = (edit: (s: Settings) => Settings, key = '') =>
    change((p) => ({ ...p, settings: edit(p.settings) }), key)
  function changePreset(value: string, kind: 'process' | 'material') {
    if (!printer || !settings || settings[kind] === value) return
    const next =
      kind === 'material' ? switchMaterial(settings, value) : switchProcess(printer, settings, value)
    const removed = Object.keys(settings.overrides).filter((k) => !Object.hasOwn(next.overrides, k))
    updateSettings(() => next)
    if (kind === 'process' && next.material !== settings.material)
      notify('Loaded a compatible filament and the new print settings. Undo to restore your previous setup.')
    else if (removed.length)
      notify(
        'Loaded the new ' +
          (kind === 'process' ? 'print' : 'filament') +
          ' preset. Undo to restore your previous settings.',
      )
  }
  function override(key: string, value: Value | undefined) {
    updateSettings((s) => {
      const overrides = { ...s.overrides }
      if (value == null) delete overrides[key]
      else overrides[key] = value
      return { ...s, overrides }
    }, key)
  }
  async function run(
    kind: Activity['kind'],
    message: string,
    work: (signal: AbortSignal, progress: (p: Progress) => void) => Promise<void>,
  ) {
    if (task.current || !project || !catalog) return
    const controller = new AbortController()
    task.current = controller
    const progress = (p: Progress) => {
      if (task.current === controller && !controller.signal.aborted)
        setBusy({ ...p, kind, cancellable: true })
    }
    setNotice(undefined)
    progress({ message, percent: 0 })
    try {
      await work(controller.signal, progress)
    } catch (e) {
      if (!controller.signal.aborted) fail(e)
    } finally {
      if (task.current === controller) {
        setBusy(undefined)
        task.current = null
      }
    }
  }

  function choosePrinter(name: string) {
    if (name === printer?.ref.name) return
    void run('profile', 'Loading printer', async (signal) => {
      const next = await cancellable(loadPrinter(catalog!, name), signal)
      signal.throwIfAborted()
      const sameModel = printer?.ref.model === next.ref.model && printer.ref.vendor === next.ref.vendor
      const nextSettings = startingSettings(next, settings?.color, sameModel ? settings : undefined)
      resolveSettings(next, nextSettings)
      change((p) => ({ ...p, printer: next, settings: nextSettings }))
      setFrame((v) => v + 1)
      if (next.changes.length) notify(next.changes.join(' '))
    })
  }
  function select(id: number | undefined) {
    selectId(id)
  }
  function updatePart(patch: Partial<Transform>, key = '') {
    if (!selected || task.current) return
    const id = selected.part.id
    change(
      (p) => ({ ...p, parts: p.parts.map((part) => (part.id === id ? { ...part, ...patch } : part)) }),
      key && id + '-' + key,
    )
  }
  function setParts(parts: Part[], selected?: Part, title?: string) {
    change((p) => ({ ...p, parts, title: title ?? p.title }))
    selectId(selected?.id ?? parts.at(-1)?.id)
    if (!parts.length) setTool('select')
  }
  function addParts(newParts: Part[]) {
    if (!project) return
    const parts = [...project.parts, ...newParts]
    checkCapacity(parts)
    for (const part of newParts) place(part, bed)
    const packed = parts.length > 1 ? arrange(parts, bed) : parts
    const name =
      project.parts.length === 0 && project.title === emptyName
        ? newParts[0].name.replace(/\.[^.]+$/, '').slice(0, 100)
        : project.title
    setParts(packed ?? parts, newParts.at(-1), name)
    setTool('select')
    setFrame((v) => v + 1)
    if (!packed)
      notify('Could not arrange every object. Move them apart or choose a larger printer.', 'error')
    else if (newParts.some((p) => p.warnings.length))
      notify(newParts.flatMap((p) => p.warnings).join(' '), 'info')
  }
  function openFiles(incoming: FileList | File[]) {
    const files = Array.from(incoming)
    if (!files.length) return
    if (!project) {
      notify('Wait for the printer profiles to finish loading, then try again.')
      return
    }
    const gcodeFiles = files.filter((file) => /\.(?:gcode|gco|g)$/i.test(file.name))
    if (gcodeFiles.length) {
      void run('import', 'Reading G-code', async (signal, progress) => {
        if (files.length !== 1) throw new Error('Import one G-code file at a time.')
        const [file] = gcodeFiles
        if (!file.size) throw new Error('This G-code file is empty.')
        if (file.size > maxBytes) throw new Error('This G-code file exceeds 100 MiB.')
        if (!configs) throw new Error('Printer settings are not ready. Try again.')
        progress({ message: 'Reading ' + file.name, percent: 10 })
        const bytes = new Uint8Array(await file.arrayBuffer())
        signal.throwIfAborted()
        const result = await analyzeImportedJob(
          {
            bytes,
            bed,
            nozzle: Number(first(configs.machine, 'nozzle_diameter')),
            layerHeight: Number(configs.process.layer_height),
            flavor: first(configs.machine, 'gcode_flavor'),
          },
          signal,
        )
        signal.throwIfAborted()
        setJob({ ...result, warnings: [] })
        setPreview(true)
        setTool('select')
      })
      return
    }
    void run('import', 'Reading model', async (signal, progress) => {
      if (files.some((file) => /\.slicer$/i.test(file.name))) {
        if (files.length !== 1) throw new Error('Open one slicer project at a time.')
        const decoded = await decodeProject(files[0], catalog!, signal)
        signal.throwIfAborted()
        change(() => decoded)
        selectId(decoded.parts.at(-1)?.id)
        setTool('select')
        setFrame((v) => v + 1)
        return
      }
      if (files.length + project.parts.length > maxParts)
        throw new Error('A plate can hold up to ' + maxParts + ' objects.')
      const newParts: Part[] = []
      for (const file of files) {
        progress({ message: 'Importing ' + file.name, percent: (100 * newParts.length) / files.length })
        const { positions, warnings } = await importModel(file, signal)
        signal.throwIfAborted()
        newParts.push(partFrom(file.name, positions, warnings))
        checkCapacity([...project.parts, ...newParts])
      }
      addParts(newParts)
    })
  }

  function arrangeParts() {
    if (!project) return
    const next = arrange(project.parts, bed)
    if (!next)
      return notify(
        'Could not fit the objects with 6 mm of space between them. Try scaling them down.',
        'error',
      )
    setParts(next, selected?.part)
  }
  function slice() {
    if (!project || !items.length || !configs || !catalog || task.current) return
    if (issue) return notify(issue, 'error')
    if (job) {
      setPreview(true)
      return
    }
    void run('slice', 'Preparing slice', async (signal, progress) => {
      const output = await runSlice(catalog, configs, bed, items, progress, signal)
      signal.throwIfAborted()
      setJob(output)
      setPreview(true)
      setTool('select')
    })
  }

  const fileBase = safeName(project?.title || 'print')
  const canPackage = !!(configs && canPackageBambu(configs, printer?.modelId))
  function exportFile(type: 'project' | 'stl' | 'gcode' | 'bambu') {
    if (!project || task.current) return
    const currentJob = job
    try {
      if (type === 'project') download(fileBase + '.slicer', encodeProject(project))
      else if (type === 'stl' && items.length) download(fileBase + '.stl', plateSTL(items))
      else if (currentJob && type === 'gcode')
        download(fileBase + '.gcode', new Blob([currentJob.code], { type: 'text/plain' }))
      else if (currentJob?.stats && canPackage && configs && printer?.modelId && type === 'bambu') {
        const stats = currentJob.stats
        const modelId = printer.modelId
        void run('package', 'Creating Bambu package', async (signal) => {
          const data = await packageBambu(
            {
              configs,
              modelId,
              stats,
              gcode: new TextEncoder().encode(currentJob.code),
              objects: printObjects(items),
            },
            signal,
          )
          download(fileBase + '.gcode.3mf', new Blob([data], { type: 'application/zip' }))
        })
      }
    } catch (e) {
      fail(e)
    }
  }

  return {
    catalog,
    project,
    printer,
    bed,
    settings,
    items,
    selected,
    select,
    notice,
    busy,
    configs,
    job,
    preview,
    canPackage,
    tool,
    setTool,
    frame,
    issue,
    clash,
    notes: resolved?.notes ?? [],
    temperatureLimits: resolved?.temperatureLimits,
    bootError,
    retry: () => setRetry((n) => n + 1),
    notify,
    dismiss: () => setNotice(undefined),
    cancel: () => task.current?.abort(),
    exportFile,
    choosePrinter,
    updateSettings,
    override,
    reset: () =>
      printer &&
      updateSettings((s) => ({
        ...defaultSettings(printer, s.color),
        plate: s.plate,
        overrides: Object.fromEntries(Object.entries(s.overrides).filter(([key]) => customKeys.has(key))),
      })),
    changeProcess: (name: string) => changePreset(name, 'process'),
    changeMaterial: (name: string) => changePreset(name, 'material'),
    updatePart,
    center: () => updatePart({ x: 0, y: 0 }),
    restore: () => updatePart(identity()),
    fit: () => {
      try {
        if (selected) updatePart(fitPart(selected, bed))
      } catch (e) {
        fail(e)
      }
    },
    remove: () => {
      if (!selected || !project) return
      const index = project.parts.indexOf(selected.part)
      const remaining = project.parts.filter((p) => p.id !== selected.part.id)
      setParts(remaining, remaining[index] ?? remaining.at(-1))
    },
    duplicate: () => {
      try {
        if (selected) addParts([copyPart(selected.part)])
      } catch (e) {
        fail(e)
      }
    },
    arrange: arrangeParts,
    openFiles,
    example: (i: number) => {
      try {
        addParts([sample(i)])
      } catch (e) {
        fail(e)
      }
    },
    rename: (title: string) => {
      if (project && title.trim() && title.trim() !== project.title)
        change((p) => ({ ...p, title: title.trim().slice(0, 120) }), 'title')
    },
    newPlate: () => {
      setParts([], undefined, emptyName)
      setFrame((n) => n + 1)
    },
    canUndo: !!history?.past.length,
    canRedo: !!history?.future.length,
    undo: () => undo(),
    redo: () => undo(true),
    slice,
    prepare: () => setPreview(false),
  }
}
