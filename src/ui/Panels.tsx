import { useMemo, useState } from 'react'
import { Grid2X2, Hexagon, Star } from 'lucide-react'
import { Box, Check, ChevronRight, Cog, FileBox, Flower2, Printer, Search, ShieldCheck } from 'lucide-react'
import type { Workspace } from '../useWorkspace'
import { alias, first, plates, type Plate } from '../slicer/profiles'
import { customFields, isCustom, plateStatus } from '../slicer/settings'
import { examples } from '../model/examples'
import type { Panel } from './Header'
import { SettingRow } from './Inspector'
import { Dialog, DownloadLink, Select } from './controls'
import { Spool } from './marks'

type Props = { w: Workspace; close: () => void; open: (panel: Panel) => void }

function Filter({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (s: string) => void
  placeholder: string
}) {
  return (
    <div className="filter">
      <Search />
      <input
        type="search"
        data-autofocus
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}
const normalize = (n: string) => n.toLowerCase().replace(/[^a-z0-9]/g, '')
const popular = [
  'Bambu Lab A1',
  'Bambu Lab A1 mini',
  'Bambu Lab P1S',
  'Bambu Lab X1 Carbon',
  'Creality Ender-3 V2',
  'Prusa MK4S',
  'Elegoo Neptune 4',
  'Generic Marlin Printer',
  'Generic Klipper Printer',
]
export function Printers({ w, close }: Props) {
  const [search, setSearch] = useState('')
  const [brand, setBrand] = useState('')
  if (!w.catalog || !w.printer) return null
  const printer = w.printer,
    catalog = w.catalog
  const vendors = catalog.index.vendors.filter((v) => catalog.profiles.some((p) => p.vendor === v.id))
  const preferred = [printer.ref.model, ...popular]
  const grouped = new Map<string, typeof catalog.profiles>()
  const matches = (p: (typeof catalog.profiles)[number]) => {
    if (brand && p.vendor !== brand) return false
    const searchable = normalize(p.vendor + ' ' + p.model + ' ' + p.name + ' ' + p.nozzle + ' mm')
    return search.split(' ').every((part) => searchable.includes(normalize(part)))
  }
  for (const p of catalog.profiles) {
    if (!matches(p)) continue
    const list = grouped.get(p.model) ?? []
    list.push(p)
    grouped.set(p.model, list)
  }
  const priority = (name: string) => (preferred.includes(name) ? preferred.indexOf(name) : 100)
  const groups = [...grouped].sort(([a], [b]) => priority(a) - priority(b) || a.localeCompare(b))
  const unavailable = catalog.unavailable.find((p) => matches(p.ref))
  return (
    <Dialog title="Select printer" close={close} className="picker-dialog">
      <div className="picker-controls">
        <Filter value={search} onChange={setSearch} placeholder="Find a printer or nozzle" />
        <Select label="Manufacturer" value={brand} onChange={setBrand}>
          <option value="">All brands</option>
          {vendors.map((v) => (
            <option key={v.id} value={v.id}>
              {v.id === 'BBL' ? 'Bambu Lab' : v.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="picker-list" key={search + brand}>
        {!groups.length && (
          <p className="no-match">
            {unavailable
              ? unavailable.ref.model + ' is unavailable. ' + unavailable.reason
              : 'No matching printer.'}{' '}
            <button
              onClick={() => {
                setSearch('')
                setBrand('Custom')
              }}
            >
              See generic printers
            </button>
          </p>
        )}
        {groups.map(([name, group]) => {
          const main =
            group.find((p) => p.name === printer.ref.name) || group.find((p) => p.nozzle === 0.4) || group[0]
          return (
            <div key={name} className={'printer-option' + (printer.ref.name === main.name ? ' chosen' : '')}>
              <button
                onClick={() => {
                  w.choosePrinter(main.name)
                  close()
                }}
                aria-label={'Choose ' + name}
              >
                {main.image ? <img loading="lazy" src={main.image} alt="" /> : <Printer />}
                <div>
                  <strong>{name}</strong>
                  <span>
                    {group.length > 1 ? group.length + ' nozzle presets' : main.nozzle + ' mm nozzle'}
                  </span>
                </div>
              </button>
              <div className="nozzle-options">
                {group.map((p) => (
                  <button
                    key={p.name}
                    title={p.name}
                    aria-label={p.name}
                    aria-pressed={printer.ref.name === p.name}
                    onClick={() => {
                      w.choosePrinter(p.name)
                      close()
                    }}
                  >
                    {group.filter((other) => other.nozzle === p.nozzle).length > 1
                      ? p.name.replace(name, '').replace('nozzle', '').trim() || p.name
                      : p.nozzle}
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      <p className="picker-note">
        Nozzle sizes in mm. A printer change loads its material and print defaults.
      </p>
    </Dialog>
  )
}

export function Filaments({ w, close }: Props) {
  const [search, setSearch] = useState('')
  const [type, setType] = useState('')
  const materials = useMemo(() => {
    const p = w.printer,
      process = w.settings?.process
    return p && process
      ? p
          .materials(process)
          .map((name) => ({ name, type: first(p.filament(name), 'filament_type', 'Other') }))
      : []
  }, [w.printer, w.settings?.process])
  if (!w.printer || !w.settings) return null
  const p = w.printer,
    s = w.settings
  const types = [...new Set(materials.map((m) => m.type))].sort()
  const score = (n: string) =>
    n === s.material ? 0 : p.recommendedMaterials.includes(n) ? 1 : n.startsWith('Generic') ? 2 : 3
  const names = materials
    .filter((m) => (!type || m.type === type) && normalize(m.name).includes(normalize(search)))
    .map((m) => m.name)
    .sort((a, b) => score(a) - score(b) || a.localeCompare(b))
  return (
    <Dialog title="Select filament" close={close} className="picker-dialog">
      <div className="picker-controls">
        <Filter placeholder="Search filament presets" value={search} onChange={setSearch} />
        <Select label="Material type" value={type} onChange={setType}>
          <option value="">All materials</option>
          {types.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Select>
      </div>
      <div className="picker-list" key={search + type}>
        {!names.length && <p className="no-match">No matching filament for this printer and process.</p>}
        {names.map((n) => (
          <button
            key={n}
            className={'filament-option' + (n === s.material ? ' chosen' : '')}
            onClick={() => {
              w.changeMaterial(n)
              close()
            }}
          >
            <Spool color={n === s.material ? s.color : '#a7b1bd'} />
            <div>
              <strong>{alias(n)}</strong>
              <span>{n.split('@')[1] || 'System preset'}</span>
            </div>
            {s.material === n ? <Check /> : <ChevronRight />}
          </button>
        ))}
      </div>
      <p className="picker-note">
        Changing presets resets the filament settings. Always check the spool’s temperature range.
      </p>
    </Dialog>
  )
}

export function MachinePanel({ w, open, close }: Props) {
  const { printer, catalog, settings, configs, bed } = w
  if (!printer || !catalog || !settings || !configs) return null
  const choices = catalog.profiles.filter((p) => p.model === printer.ref.model)
  return (
    <Dialog title="Machine settings" close={close} className="machine-dialog">
      <div className="panel-body">
        <button className="pick-machine" onClick={() => open('printers')}>
          {printer.ref.model}
          <ChevronRight />
        </button>
        <div className="setting-row">
          Nozzle preset
          <Select
            label="Nozzle preset"
            value={printer.ref.name}
            onChange={(v) => {
              w.choosePrinter(v)
              close()
            }}
          >
            {choices.map((ref) => (
              <option value={ref.name} key={ref.name}>
                {choices.filter((c) => c.nozzle === ref.nozzle).length > 1 ? ref.name : ref.nozzle + ' mm'}
              </option>
            ))}
          </Select>
        </div>
        <div className="setting-row">
          Build plate
          <Select
            label="Build plate type"
            value={settings.plate}
            onChange={(v) =>
              w.updateSettings((s) => {
                const overrides = { ...s.overrides }
                delete overrides.bed
                delete overrides.bed_initial
                return { ...s, overrides, plate: v as Plate }
              })
            }
          >
            {Object.keys(plates).map((name) => (
              <option key={name} disabled={plateStatus(configs, name as Plate) !== 'heated'}>
                {name}
              </option>
            ))}
          </Select>
        </div>
        <div className="setting-row">
          G-code flavor<strong>{first(printer.machine, 'gcode_flavor')}</strong>
        </div>
        {isCustom(printer) ? (
          customFields.map((field) => <SettingRow w={w} key={field.key} field={field} />)
        ) : (
          <>
            <div className="setting-row">
              Build volume
              <strong>{[bed.width, bed.depth, bed.maxZ].map((n) => +n.toFixed(1)).join(' × ')} mm</strong>
            </div>
            <div className="setting-row">
              Filament diameter<strong>{first(configs.filaments[0], 'filament_diameter')} mm</strong>
            </div>
          </>
        )}
        <p>
          {isCustom(printer)
            ? 'Generic profiles use a basic homing, heating and parking sequence. The optional prime line reserves 4 mm at the front. Check these commands against your printer before use.'
            : 'To change bed dimensions, choose a generic printer. Changing nozzles loads defaults for that preset.'}
        </p>
        {printer.machine.nozzle_diameter.length > 1 && (
          <p>
            One filament per plate. The slicer assigns the nozzle. Your printer’s start sequence may heat more
            than one tool.
          </p>
        )}
        {printer.changes.map((msg) => (
          <p key={msg}>{msg}</p>
        ))}
        <button className="button primary" onClick={close}>
          Done
        </button>
      </div>
    </Dialog>
  )
}

export function Samples({ w, close }: Props) {
  return (
    <Dialog title="Try an example" close={close} className="sample-dialog">
      <div className="examples">
        {examples.map(({ name, detail }, i) => {
          const Icon = [Flower2, Cog, Box, Grid2X2, Star, Hexagon][i]
          return (
            <button
              key={name}
              onClick={() => {
                close()
                w.example(i)
              }}
            >
              <span>
                <Icon />
              </span>
              <div>
                <strong>{name}</strong>
                <small>{detail}</small>
              </div>
              <ChevronRight />
            </button>
          )
        })}
      </div>
    </Dialog>
  )
}

export function Info({ w, formats, close }: Props & { formats: boolean }) {
  const { source } = w.catalog?.index ?? {}
  return (
    <Dialog title={formats ? 'Supported files' : 'Using slicer'} close={close} className="help-dialog">
      <div className="panel-body">
        {!formats && (
          <>
            <h3>From model to print</h3>
            <p>
              Drop a model on the plate or try an example. You can also open G-code to preview its toolpath.
              Choose your printer, nozzle, filament and process to slice a plate, then play the toolpath or
              scrub through individual layers.
            </p>
            <p>
              Verify the exact machine, build surface, temperatures and start and end commands before
              printing. Single-filament FDM only. Playback shows model paths, excluding machine routines. It
              cannot predict adhesion, warping or collisions.
            </p>
            <h3>Files and controls</h3>
            <p>
              Open the project menu to save or reopen a .slicer file, or export your layout as STL. Download
              G-code from Preview. Eligible Bambu profiles also offer a .gcode.3mf package.
            </p>
            <div className="shortcut-list">
              {[
                ['Orbit / pan / zoom', 'Drag / right-drag / scroll'],
                ['Fit view', 'F'],
                ['Select / move / rotate / scale', 'V / M / R / S'],
                ['Duplicate / delete', 'Ctrl/⌘ D / Del'],
                ['Clear plate', 'C'],
                ['Undo / redo', 'Ctrl/⌘ Z / ⇧Z'],
                ['Import / save project', 'Ctrl/⌘ O / S'],
                ['Export G-code / STL', 'Ctrl/⌘ E / ⇧S'],
                ['Slice / preview', 'Ctrl/⌘ Enter'],
                ['Play / pause', 'Space'],
                ['Prev / next layer', '← → or [ ]'],
                ['First / last layer', 'Home / End'],
                ['Show shortcuts', '?'],
              ].map(([label, combo]) => (
                <div key={label}>
                  {label}
                  <kbd>{combo}</kbd>
                </div>
              ))}
            </div>
          </>
        )}
        <h3>
          <FileBox />
          CAD and mesh formats
        </h3>
        <p>
          STEP (.step, .stp, .p21, .stpz, .stepz), IGES (.iges, .igs, .igz), BREP (.brep, .brp), STL, OBJ,
          3MF, AMF, PLY, OFF, GLB and self-contained glTF.
        </p>
        <p>
          Also supported are FreeCAD (.FCStd) with one saved solid, Rhino (.3dm) with saved render meshes,
          static COLLADA (.dae) and ASCII DXF files with 3D mesh faces.
        </p>
        <p>
          For other CAD files, export STEP or a mesh. Each file becomes one object. For 3MF, export one plate
          without negative volumes. Reapply print settings here.
        </p>
        <h3>G-code previews</h3>
        <p>
          G-code (.gcode, .gco, .g) is parsed locally for toolpath playback. It is not executed or re-sliced.
        </p>
        <p>
          Unitless meshes use millimeters. Use Scale to convert inches. Models and G-code files are limited to
          100 MiB; plates are limited to two million triangles.
        </p>
        <h3>
          <ShieldCheck />
          Local processing
        </h3>
        <p>
          Models and G-code stay in your browser. This device remembers the last printer and color, each
          printer’s build plate and your generic machine settings. Save a project to keep models and print
          settings.
        </p>
        <h3>Engine and licenses</h3>
        <p>
          Slicer uses the Muon3D Slicer Engine based on OrcaSlicer and its vendor profiles. The engine runs in
          a separate worker under the GNU AGPL v3. <DownloadLink path="engine/NOTICE">Notice</DownloadLink> ·{' '}
          <DownloadLink path="engine/LICENSE">License</DownloadLink> ·{' '}
          <DownloadLink path="engine/THIRD-PARTY-NOTICES.md">Third parties</DownloadLink> ·{' '}
          <DownloadLink path="engine/SOURCE.md">Source guide</DownloadLink>
          {source && (
            <>
              {' '}
              ·{' '}
              <a
                href={source.repository + '/releases/tag/v' + w.catalog!.index.set}
                target="_blank"
                rel="noreferrer"
              >
                Download corresponding source
              </a>
            </>
          )}
        </p>
        <p>
          CAD import uses Open CASCADE Technology through occt-import-js and openNURBS through rhino3dm.{' '}
          <DownloadLink path="THIRD-PARTY-NOTICES.txt">Library sources and licenses</DownloadLink> ·{' '}
          <DownloadLink path="profiles/SOURCE.json">Printer profile sources</DownloadLink>
        </p>
      </div>
    </Dialog>
  )
}
