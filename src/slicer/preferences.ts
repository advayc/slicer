import { plates, type Printer } from './profiles'
import { customFields, defaultSettings, isCustom, validateValue, type Settings, type Value } from './settings'

// One machine setup per printer model, shared by its nozzle variants. No
// geometry, user names, print profiles, temperatures or scripts are stored.
const selectionKey = 'strata.selection.v1'
const machineKey = (p: Printer) => 'strata.machine.v1.' + p.ref.vendor + '.' + p.ref.model

function read(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null')
  } catch {
    return null
  }
}

export function recentSelection() {
  const value = read(selectionKey)
  if (
    typeof value?.machine === 'string' &&
    typeof value.color === 'string' &&
    /^#[0-9A-Fa-f]{6}$/.test(value.color)
  ) {
    return { machine: value.machine as string, color: value.color as string }
  }
}

export function machineOverrides(printer: Printer, values: unknown) {
  const overrides: Record<string, Value> = {}
  if (isCustom(printer) && values && typeof values === 'object') {
    for (const field of customFields) {
      if (!Object.hasOwn(values, field.key)) continue
      const value = (values as Record<string, unknown>)[field.key]
      if (!validateValue(field, value))
        throw new Error(
          'The saved printer dimensions or hardware settings are invalid. Check Machine settings.',
        )
      overrides[field.key] = value as Value
    }
  }
  return overrides
}

export function startingSettings(printer: Printer, color?: string, current?: Settings): Settings {
  const settings = defaultSettings(printer, color)
  const saved = current ?? read(machineKey(printer))
  if (saved && typeof saved === 'object') {
    if (typeof saved.plate === 'string' && Object.hasOwn(plates, saved.plate)) settings.plate = saved.plate
    settings.overrides = machineOverrides(printer, saved.overrides)
  }
  return settings
}

export function remember(printer: Printer, settings: Settings) {
  try {
    localStorage.setItem(
      machineKey(printer),
      JSON.stringify({ plate: settings.plate, overrides: machineOverrides(printer, settings.overrides) }),
    )
    localStorage.setItem(selectionKey, JSON.stringify({ machine: printer.ref.name, color: settings.color }))
  } catch {
    /* The editor still works with browser storage disabled. */
  }
}
