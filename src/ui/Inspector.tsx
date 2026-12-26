import { useState, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  FileCode2,
  Heater,
  Layers3,
  Printer,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Thermometer,
  X,
} from 'lucide-react'
import type { Workspace } from '../useWorkspace'
import { alias, first } from '../slicer/profiles'
import {
  customKeys,
  fields,
  groups,
  plateMismatch,
  valueFor,
  vaseSettings,
  type Field,
  type Value,
} from '../slicer/settings'
import { IconButton, Menu, NumberField, Select, Toggle } from './controls'
import { InfillIcon, Spool } from './marks'
import type { Common } from './Header'

export function SectionTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="section-title">
      <h2>{title}</h2>
      {children}
    </div>
  )
}

const colors = [
  '#FF753F',
  '#E34655',
  '#F7C33A',
  '#61B955',
  '#20B4A5',
  '#2F68EE',
  '#9062E2',
  '#F38BB7',
  '#FFFFFF',
  '#B6BCC6',
  '#535962',
  '#202329',
]

function Machine({ w, open }: Pick<Common, 'w' | 'open'>) {
  const { printer, bed, configs, settings } = w
  const loaded = printer && settings && configs
  const [swatches, setSwatches] = useState(false)
  const filament = configs?.filaments[0]
  return (
    <section className="machine">
      <SectionTitle title="Printer">
        <IconButton
          label="Machine settings"
          className="machine-settings"
          onClick={() => open('machine')}
          disabled={!loaded}
        >
          <Settings2 />
        </IconButton>
      </SectionTitle>
      <button
        aria-label={'Select printer' + (printer ? ', ' + printer.ref.name : '')}
        className="selection-row printer-choice"
        onClick={() => open('printers')}
        disabled={!loaded}
      >
        {printer?.ref.image ? (
          <img className="printer-image" src={printer.ref.image} alt="" />
        ) : (
          <Printer className="printer-image" />
        )}
        <span className="selection-copy">
          <strong>{printer?.ref.model ?? 'Loading printers…'}</strong>
          <span className="machine-details">
            {printer ? printer.ref.nozzle + ' mm nozzle' : ''}
            <i />
            {[bed.width, bed.depth, bed.maxZ].map((n) => +n.toFixed(1)).join('×')} mm
          </span>
        </span>
        <ChevronDown size={16} />
      </button>
      <SectionTitle title="Filament">
        {loaded && (
          <button
            className="color-choice"
            onClick={() => setSwatches(!swatches)}
            aria-expanded={swatches}
            aria-label="Filament color"
            title="Filament color"
          >
            <span style={{ backgroundColor: settings.color }} />
            <ChevronDown size={13} />
          </button>
        )}
      </SectionTitle>
      {loaded && swatches && (
        <div className="color-grid">
          {colors.map((value) => (
            <button
              type="button"
              key={value}
              aria-label={'Set color ' + value}
              title={value}
              style={{ backgroundColor: value }}
              onClick={() => {
                w.updateSettings((s) => ({ ...s, color: value }))
                setSwatches(false)
              }}
            >
              {settings.color.toUpperCase() === value && <Check size={14} />}
            </button>
          ))}
          <label title="Custom color">
            <span>+</span>
            <input
              type="color"
              value={settings.color}
              aria-label="Custom color"
              onChange={(e) => {
                const color = e.target.value
                w.updateSettings((s) => ({ ...s, color }), 'color')
              }}
            />
          </label>
        </div>
      )}
      <button
        className="selection-row filament-choice"
        aria-label={'Select filament' + (settings ? ', ' + settings.material : '')}
        onClick={() => open('filaments')}
        disabled={!loaded}
      >
        <Spool color={settings?.color ?? colors[0]} />
        <span className="selection-copy">
          <strong>{settings ? alias(settings.material) : 'Loading material…'}</strong>
          {filament && (
            <span className="temperatures">
              <Thermometer />
              {first(filament, 'nozzle_temperature')} °C
              <Heater />
              {valueFor(configs, fields.get('bed')!)} °C
            </span>
          )}
        </span>
        <ChevronDown size={16} />
      </button>
    </section>
  )
}

function fieldByKey(k: string) {
  return fields.get(k)!
}
export function SettingRow({ w, field, basic = false }: { w: Workspace; field: Field; basic?: boolean }) {
  const { configs, settings } = w
  if (!configs || !settings) return null
  const { key, label, options, kind } = field
  if (field.onlyIf && !valueFor(configs, fieldByKey(field.onlyIf))) return null
  const active = Object.hasOwn(settings.overrides, key)
  const value = valueFor(configs, field)
  const update = (v: Value) => w.override(key, v)
  const isInfill = key === 'sparse_infill_density'
  const stepper = key === 'wall_loops'
  const firmware =
    first(configs.machine, 'use_firmware_retraction') === '1' &&
    (key === 'filament_retraction_length' || key === 'filament_retraction_speed')
  const unheated = first(configs.machine, 'name') === 'M3D Enabler D8500 0.4 nozzle' && key === 'bed_initial'
  const vase = first(configs.process, 'spiral_mode') === '1' && Object.hasOwn(vaseSettings, key)
  if (vase || unheated || firmware)
    return (
      <div className="setting-row">
        <span>{label}</span>
        <span className="setting-fixed">
          {vase
            ? (typeof value === 'boolean' ? 'Off' : String(value) + (field.unit || '')) + ' · Vase mode'
            : firmware
              ? 'Printer firmware'
              : 'Off at startup'}
        </span>
      </div>
    )
  const reset = active ? (
    <IconButton label={'Reset ' + label} className="reset-field" onClick={() => w.override(key, undefined)}>
      <RotateCcw />
    </IconButton>
  ) : null
  return (
    <div className={'setting-row ' + (isInfill ? 'infill-row' : '') + (active ? ' changed' : '')}>
      <div className="setting-label">
        <span>{label}</span>
        {reset}
      </div>
      {kind === 'boolean' ? (
        <Toggle label={label} checked={!!value} onChange={update} />
      ) : kind === 'enum' && options ? (
        <Select
          label={label}
          value={String(value)}
          onChange={update}
          icon={key === 'sparse_infill_pattern' ? <InfillIcon type={String(value)} /> : undefined}
        >
          {!Object.hasOwn(options, String(value)) && <option value={String(value)}>{String(value)}</option>}
          {Object.entries(options).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
      ) : (
        <NumberField
          label={label}
          min={field.min}
          max={w.temperatureLimits?.[key] ?? field.max}
          step={field.step}
          unit={field.unit}
          decimals={key === 'layer_height' && Number.isInteger(Number(value) * 100) ? 2 : undefined}
          value={Number(value)}
          onChange={update}
          stepper={stepper}
        />
      )}
      {isInfill && basic && (
        <input
          className="range"
          aria-label="Infill density slider"
          type="range"
          min={0}
          max={100}
          step={1}
          value={Number(value)}
          style={{ backgroundSize: value + '% 100%' }}
          onChange={(e) => update(Number(e.target.value))}
        />
      )}
    </div>
  )
}

const basicKeys = [
  'layer_height',
  'wall_loops',
  'sparse_infill_density',
  'sparse_infill_pattern',
  'enable_support',
  'brim_type',
]
function printProfileLabel(name: string) {
  return alias(name).replace(/(\d)mm/i, '$1 mm')
}
function matchingFields(query: string) {
  const terms = query.split(/[\s_-]+/)
  return groups
    .map((g) => ({
      ...g,
      fields: g.fields.filter((f) => {
        const extra =
          f.unit === '°C'
            ? 'temperature heat'
            : f.key === 'wall_loops'
              ? 'perimeters shells'
              : f.key === 'support_type'
                ? 'normal tree'
                : ''
        const keywords = [f.label, f.key.replaceAll('_', ' '), g.title, extra].join(' ').toLowerCase()
        return terms.every((term) => keywords.includes(term))
      }),
    }))
    .filter((g) => g.fields.length)
}
function PrintSettings({
  w,
  advanced,
  setAdvanced,
}: {
  w: Workspace
  advanced: boolean
  setAdvanced: (v: boolean) => void
}) {
  const { printer, settings } = w
  const [filter, setFilter] = useState('')
  if (!printer || !settings || !w.configs)
    return (
      <div className="loading-lines">
        <i />
        <i />
        <i />
        <i />
      </div>
    )
  const changed =
    Object.keys(settings.overrides).some((k) => !customKeys.has(k)) ||
    settings.process !== printer.defaults.process ||
    settings.material !== printer.defaults.material
  const query = filter.trim().toLowerCase()
  const matches = advanced ? matchingFields(query) : []
  return (
    <section className="print-settings">
      <SectionTitle title="Print settings">
        <div className="advanced-toggle">
          {changed && (
            <IconButton className="reset-settings" label="Reset print settings" onClick={w.reset}>
              <RotateCcw />
            </IconButton>
          )}
          <span>Advanced</span>
          <Toggle label="Advanced settings" checked={advanced} onChange={setAdvanced} />
        </div>
      </SectionTitle>
      <Select
        label="Print profile"
        className="profile-choice"
        value={settings.process}
        onChange={w.changeProcess}
        icon={<Layers3 size={18} />}
      >
        {printer.processes.map((p) => (
          <option key={p} value={p}>
            {printer.processes.some((n) => n !== p && alias(n) === alias(p)) ? p : printProfileLabel(p)}
          </option>
        ))}
      </Select>
      {w.notes.length > 0 && <p className="preset-note">{w.notes.join(' ')}</p>}
      {!advanced ? (
        <div className="basic-fields">
          {basicKeys.map((k) => (
            <SettingRow key={k} w={w} field={fieldByKey(k)} basic />
          ))}
          {first(w.configs.process, 'enable_support') === '1' && (
            <SettingRow w={w} field={fieldByKey('support_type')} />
          )}
          {['outer_only', 'outer_and_inner', 'inner_only', 'brim_ears'].includes(
            first(w.configs.process, 'brim_type'),
          ) && <SettingRow w={w} field={fieldByKey('brim_width')} />}
        </div>
      ) : (
        <div className="advanced-fields">
          <input
            type="search"
            className="input"
            aria-label="Search print settings"
            placeholder="Search settings"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {matches.map((g, i) => {
            return (
              <details key={g.title + !!query} open={query ? true : i === 0}>
                <summary>
                  <ChevronRight />
                  {g.title}
                  {g.fields.some((f) => Object.hasOwn(settings.overrides, f.key)) && <i />}
                </summary>
                {g.title === 'Line width' && (
                  <p className="preset-note">
                    Widths are in millimeters. Set a width to 0 to let the slicer choose.
                  </p>
                )}
                {g.title === 'Acceleration' && (
                  <p className="preset-note">
                    Individual move settings take priority over the default. Check your machine limits.
                  </p>
                )}
                {g.fields.map((f) => (
                  <SettingRow w={w} field={f} key={f.key} />
                ))}
                {g.fields.every((f) => f.onlyIf) && first(w.configs!.process, 'enable_support') !== '1' && (
                  <SettingRow w={w} field={fieldByKey('enable_support')} />
                )}
              </details>
            )
          })}
          {!matches.length && <p>No settings match.</p>}
        </div>
      )}
    </section>
  )
}

export function Actions({
  w,
  toggleSheet,
  sheet,
}: {
  w: Workspace
  toggleSheet: () => void
  sheet: boolean
}) {
  return (
    <div className="action-bar">
      <button
        className="button mobile-settings"
        onClick={toggleSheet}
        aria-expanded={sheet}
        aria-label={w.preview ? 'Print details' : 'Print settings'}
      >
        {sheet ? <X /> : <SlidersHorizontal />}
        {w.preview ? 'Details' : 'Settings'}
      </button>
      {w.busy?.kind === 'slice' ? (
        <button className="button primary" onClick={w.cancel}>
          <X />
          Cancel slice
        </button>
      ) : w.preview && w.job ? (
        <div className="export-group">
          <button className="button primary" onClick={() => w.exportFile('gcode')} disabled={!!w.busy}>
            <Download />
            Export G-code
          </button>
          <Menu
            label="More export options"
            className="export-menu"
            disabled={!!w.busy}
            button={<ChevronUp />}
          >
            {w.canPackage && (
              <button onClick={() => w.exportFile('bambu')}>
                <Download />
                Bambu .gcode.3mf
              </button>
            )}
            <button onClick={() => w.exportFile('stl')}>
              <Download />
              Plate .stl
            </button>
            <button onClick={() => w.exportFile('project')}>
              <FileCode2 />
              Project .strata
            </button>
          </Menu>
        </div>
      ) : (
        <button
          className="button primary slice"
          disabled={!w.items.length || !!w.busy || !!w.issue}
          title={
            w.issue ||
            (!w.items.length ? 'Import a model to slice the plate' : 'Slice plate (Ctrl/⌘ + Enter)')
          }
          onClick={w.slice}
        >
          <Layers3 />
          {w.job ? 'Show preview' : 'Slice plate'}
          <kbd>⌘ ↵</kbd>
        </button>
      )}
    </div>
  )
}

export function Inspector({
  w,
  open,
  previewChildren,
  sheet,
  toggleSheet,
}: Pick<Common, 'w' | 'open'> & { previewChildren?: ReactNode; sheet: boolean; toggleSheet: () => void }) {
  const [advanced, setAdvanced] = useState(false)
  return (
    <aside
      className={'inspector' + (sheet ? ' sheet-open' : '')}
      aria-label={w.preview ? 'Print details' : 'Setup'}
    >
      {sheet && <button className="sheet-backdrop" onClick={toggleSheet} aria-label="Close settings" />}
      <div className="inspector-scroll" key={w.preview ? 'summary' : 'setup'}>
        <fieldset className="settings-body" disabled={!!w.busy}>
          {w.preview ? (
            previewChildren
          ) : (
            <>
              <Machine w={w} open={open} />
              <PrintSettings w={w} advanced={advanced} setAdvanced={setAdvanced} />
            </>
          )}
        </fieldset>
      </div>
      {w.issue && (
        <div className="issue" role="alert">
          {w.issue}
          {w.issue === plateMismatch && <button onClick={() => open('machine')}>Change plate</button>}
          {w.selected?.outside ? (
            <button onClick={w.fit}>Fit to plate</button>
          ) : (
            w.items.some((p) => p.outside) && (
              <button onClick={() => w.select(w.items.find((p) => p.outside)?.part.id)}>Select object</button>
            )
          )}
        </div>
      )}
      <Actions w={w} sheet={sheet} toggleSheet={toggleSheet} />
    </aside>
  )
}
