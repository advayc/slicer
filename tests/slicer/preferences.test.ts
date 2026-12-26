import { afterEach, expect, it, vi } from 'vitest'
import { loadPrinter, defaultMachine } from '../../src/slicer/profiles'
import { startingSettings, remember, recentSelection, machineOverrides } from '../../src/slicer/preferences'
import { defaultSettings } from '../../src/slicer/settings'
import { localCatalog } from './library'

const catalog = localCatalog()
afterEach(() => vi.unstubAllGlobals())
it('remembers only the machine on this device, keeping hardware when a nozzle changes', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    setItem: (key: string, value: string) => storage.set(key, value),
    getItem: (key: string) => storage.get(key),
  })
  const printer = await loadPrinter(catalog, 'MyKlipper 0.4 nozzle')
  const replacement = await loadPrinter(catalog, 'MyKlipper 0.6 nozzle')
  const other = await loadPrinter(catalog, defaultMachine)
  const setup = { width: 174, depth: 160, height: 220, origin: 'center', diameter: '2.85', prime: false }
  const settings = {
    ...defaultSettings(printer, '#4422bb'),
    plate: 'Textured PEI Plate' as const,
    overrides: { ...setup, wall_loops: 8, nozzle_temperature: 218 },
  }
  remember(printer, settings)
  expect(recentSelection()).toEqual({ machine: printer.ref.name, color: '#4422bb' })
  expect(startingSettings(printer).overrides).toEqual(setup)
  expect(startingSettings(replacement).overrides).toEqual(setup)
  expect(startingSettings(replacement, settings.color, settings)).toMatchObject({
    plate: settings.plate,
    overrides: setup,
    process: replacement.defaults.process,
  })
  expect(startingSettings(other)).toEqual(defaultSettings(other))
  expect(Array.from(storage.values()).join('')).not.toMatch(/nozzle_temperature|wall_loops/)
  expect(machineOverrides(printer, { ...setup, machine_start_gcode: 'G1 X20' })).toEqual(setup)
  expect(() => machineOverrides(printer, { width: -5 })).toThrow('invalid')
  expect(() => machineOverrides(printer, { origin: 'not-valid' })).toThrow('invalid')
  expect(machineOverrides(other, setup)).toEqual({})
})
it('still starts normally when browser storage is disabled', async () => {
  vi.stubGlobal('localStorage', undefined)
  const p = await loadPrinter(catalog, defaultMachine)
  expect(recentSelection()).toBeUndefined()
  expect(startingSettings(p)).toEqual(defaultSettings(p))
  expect(() => remember(p, defaultSettings(p))).not.toThrow()
})
