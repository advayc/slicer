import { expect, test as base, type Locator, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { unzipSync, strFromU8 } from 'fflate'
import { allExports, cadSamples } from './cad-samples'

const path = (file: string) => fileURLToPath(new URL('../tests/import/fixtures/' + file, import.meta.url))
const test = base.extend<{ workspace: Page }>({
  workspace: async ({ page, baseURL }, use) => {
    const problems: string[] = []
    page.on('pageerror', (e) => problems.push(e.message))
    page.on('console', (e) => {
      if (e.type() === 'error') problems.push(e.text().slice(0, 200))
    })
    page.context().on('request', (request) => {
      if (
        /^https?:/.test(request.url()) &&
        (new URL(request.url()).origin !== new URL(baseURL!).origin || request.method() !== 'GET')
      )
        problems.push(request.method() + ' ' + request.url())
    })
    await page.goto('./')
    await expect(button(page, 'Import model')).toBeEnabled({ timeout: 30000 })
    await expect(page.getByRole('heading', { name: 'Drop a model here' })).toBeVisible()
    await expect(page.getByText(/3D view unavailable/)).toHaveCount(0)
    await use(page)
    expect(problems).toEqual([])
  },
})
function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true })
}
async function enter(input: Locator, value: string) {
  await input.fill(value)
  await input.press('Enter')
}
async function download(page: Page, action: Locator) {
  const [file] = await Promise.all([page.waitForEvent('download'), action.click()])
  expect(await file.failure()).toBeNull()
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
}
async function example(page: Page, name = 'Calibration cube') {
  await button(page, 'Try example').click()
  await page.getByRole('dialog').getByText(name, { exact: true }).click()
  await expect(button(page, 'Objects on plate')).toContainText(name)
}
async function slice(page: Page) {
  await page.locator('.slice').click()
  await expect(page.locator('.timeline,.notice.error').first()).toBeVisible({ timeout: 90000 })
  expect(await page.locator('.notice.error').allTextContents()).toEqual([])
  await expect(page.locator('.timeline')).toBeVisible()
}
async function noOverflow(page: Page) {
  const result = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '.app-header,.work-area,.stage,.inspector,.action-bar,.timeline,.dialog-shell,.inspector-scroll,.picker-list',
      ),
    )
      .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)
      .map((e) => [e.className, e.clientWidth, e.scrollWidth]),
  )
  expect(result).toEqual([])
}

test('uploads G-code and previews the toolpath', async ({ workspace: page }) => {
  const code = ['G90', 'M83', 'G1 X10 Y10 Z0.2 F600', 'G1 X20 E1', ';LAYER:1', 'G1 Z0.4', 'G1 X30 E1'].join(
    '\n',
  )
  await page.getByLabel('Import models or G-code').setInputFiles({
    name: 'uploaded.gcode',
    mimeType: 'text/plain',
    buffer: Buffer.from(code),
  })
  await expect(page.getByRole('heading', { name: 'G-code preview' })).toBeVisible({ timeout: 30000 })
  await expect(page.locator('.timeline')).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Layer', exact: true })).toHaveAttribute('max', '2')
  await page.getByRole('button', { name: /View G-code/ }).click()
  await expect(page.getByRole('dialog')).toContainText('G1 X30 E1')
})

test('slice a STEP file, scrub the exact moves, read G-code and export both formats', async ({
  workspace: page,
  browserName,
}) => {
  await expect(page.locator('.slice')).toBeDisabled()
  await page.getByLabel('Import models or G-code').setInputFiles(path('box.step'))
  await expect(button(page, 'Objects on plate')).toContainText('12 × 16 × 5 mm', { timeout: 45000 })
  await enter(page.getByLabel('Layer height', { exact: true }), '0.12')
  await button(page, 'Increase Wall loops').click()
  await page.getByLabel('Infill pattern', { exact: true }).selectOption('gyroid')
  await enter(page.getByRole('spinbutton', { name: 'Infill density', exact: true }), '27')
  await page.getByRole('switch', { name: 'Advanced settings' }).click()
  await page.getByLabel('Search print settings').fill('nozzle')
  await enter(page.getByRole('spinbutton', { name: 'Nozzle', exact: true }), '215')
  await page.getByRole('switch', { name: 'Advanced settings' }).click()
  const engine = page.waitForResponse(/\/engine-(?:st|mt)\.wasm$/, { timeout: 60000 })
  await slice(page)
  const runtime = await engine
  expect(runtime.ok()).toBe(true)
  if (browserName === 'webkit' || !(await page.evaluate(() => window.crossOriginIsolated)))
    expect(runtime.url()).toMatch(/engine-st\.wasm$/)
  const layer = page.getByRole('slider', { name: 'Layer', exact: true })
  const total = Number(await layer.getAttribute('max'))
  expect(total).toBeGreaterThan(35)
  await button(page, 'Previous layer').click()
  await expect(layer).toHaveValue(String(total - 1))
  const track = await layer.boundingBox()
  if (!track) throw new Error('No layer track')
  await page.mouse.click(track.x + track.width / 2, track.y + track.height * 0.65)
  expect(Number(await layer.inputValue())).toBeGreaterThan(1)
  expect(Number(await layer.inputValue())).toBeLessThan(total / 2)
  await button(page, 'Start of print').click()
  await expect(layer).toHaveValue('1')
  await page.getByLabel('Playback speed').selectOption('5')
  await button(page, 'Play simulation').click()
  await expect
    .poll(async () => Number(await page.getByLabel('Simulation progress').inputValue()))
    .toBeGreaterThan(0)
  await button(page, 'Pause simulation').click()
  const current = await page.getByLabel('Simulation progress').inputValue()
  await button(page, 'Next layer').click()
  expect(Number(await page.getByLabel('Simulation progress').inputValue())).toBeGreaterThan(Number(current))
  await page.getByRole('switch', { name: 'Current layer only' }).click()
  await page.getByLabel('Color toolpath by').selectOption('speed')
  await button(page, 'Travel').click()
  await expect(button(page, 'Travel')).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Reset preview filters').click()
  await page.getByRole('button', { name: /View G-code/ }).click()
  await expect(page.getByRole('dialog')).toContainText('HEADER_BLOCK_START')
  await page.getByRole('button', { name: /Current move/ }).click()
  await expect(page.locator('.code-window .active')).toBeVisible()
  await enter(page.getByLabel('Go to line'), '100')
  await expect(page.locator('.code-window span').getByText(/^100$/)).toBeVisible()
  const last = await page.getByLabel('Go to line').getAttribute('max')
  await enter(page.getByLabel('Go to line'), last!)
  await expect(page.locator('.code-window span').getByText(new RegExp('^' + last + '$'))).toBeInViewport()
  await button(page, 'Close').click()
  const gcode = await download(page, button(page, 'Export G-code'))
  expect(gcode.name).toBe('box.gcode')
  const text = gcode.bytes.toString('utf8')
  for (const re of [
    /; EXECUTABLE_BLOCK_END/,
    /; CONFIG_BLOCK_END/,
    /; layer_height = 0.12\b/,
    /; wall_loops = 3\b/,
    /; sparse_infill_density = 27%/,
    /; sparse_infill_pattern = gyroid/,
    /; nozzle_temperature = 215\b/,
    /^G28\b/m,
    /^G1 X[\d.]+ Y[\d.]+ E[\d.]+/m,
  ])
    expect(re.test(text), String(re)).toBe(true)
  expect(text.match(/^; (?:LAYER_CHANGE|CHANGE_LAYER)$/gm)?.length).toBe(total)
  await button(page, 'More export options').click()
  const bambu = await download(page, button(page, 'Bambu .gcode.3mf'))
  expect(bambu.name).toBe('box.gcode.3mf')
  const entries = unzipSync(bambu.bytes)
  expect(strFromU8(entries['Metadata/plate_1.gcode']) === text).toBe(true)
  expect(entries['Metadata/plate_1.png']?.length).toBeGreaterThan(100)
  await button(page, 'Back to settings').click()
  await expect(page.locator('.slice')).toContainText('Show preview')
  await button(page, 'Increase Wall loops').click()
  await expect(page.locator('.slice')).toContainText('Slice plate')
  await noOverflow(page)
})

test('slices native saved solids and 3D interchange meshes on one plate', async ({ workspace: page }) => {
  const files = await cadSamples()
  for (const file of files) {
    await page.getByLabel('Import models or G-code').setInputFiles(file)
    await button(page, 'Objects on plate')
      .filter({ hasText: file.name })
      .or(page.locator('.notice.error'))
      .first()
      .waitFor({ timeout: 45000 })
    expect(await page.locator('.notice.error').allTextContents()).toEqual([])
    await expect(button(page, 'Objects on plate')).toContainText(file.name)
    await expect(button(page, 'Objects on plate')).toContainText('12 × 16 × 5 mm')
  }
  await button(page, 'Objects on plate').click()
  await expect(page.locator('.part-menu .menu-options button')).toHaveCount(4)
  await page.keyboard.press('Escape')
  await slice(page)
  const code = await download(page, button(page, 'Export G-code'))
  const text = code.bytes.toString()
  for (const { name } of files) expect(text.includes(name), name).toBe(true)
})

test('keyboard controls close a pointer-opened menu and keep focus on its trigger', async ({
  workspace: page,
}) => {
  const trigger = button(page, 'Project menu')
  await trigger.click()
  await page.keyboard.press('Escape')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(trigger).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(button(page, 'Rename project')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})

test('transform parts, undo, arrange, and round-trip a project and STL', async ({ workspace: page }) => {
  await example(page)
  await button(page, 'Scale').click()
  await enter(page.getByLabel('scale X'), '125')
  await expect(button(page, 'Objects on plate')).toContainText('25 × 25 × 25 mm')
  await button(page, 'Rotate').click()
  await button(page, 'Rotate Z by 90 degrees').click()
  await expect(page.getByLabel('rotate Z', { exact: true })).toHaveValue('90')
  await button(page, 'Move').click()
  await enter(page.getByLabel('move X', { exact: true }), '500')
  await expect(page.locator('.slice')).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('outside')
  await button(page, 'Center on plate').click()
  await expect(page.locator('.slice')).toBeEnabled()
  await button(page, 'Done editing').click()
  await button(page, 'Duplicate').click()
  await button(page, 'Arrange all').click()
  await button(page, 'Delete').click()
  await button(page, 'Undo').click()
  await button(page, 'Objects on plate').click()
  await expect(page.locator('.part-menu .menu-options button')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await button(page, 'Project menu').click()
  await button(page, 'Rename project').click()
  await enter(page.getByLabel('Project name'), 'Two cubes')
  await button(page, 'Project menu').click()
  const project = await download(page, page.getByRole('button', { name: /Save project/ }))
  expect(project.name).toBe('Two_cubes.slicer')
  await button(page, 'Project menu').click()
  const stl = await download(page, button(page, 'Export plate as STL'))
  expect(stl.bytes.readUInt32LE(80)).toBe(24)
  await button(page, 'Project menu').click()
  await button(page, 'Clear plate').click()
  await expect(page.getByText('Drop a model here')).toBeVisible()
  await page
    .getByLabel('Open slicer project')
    .setInputFiles({ name: project.name, mimeType: 'application/octet-stream', buffer: project.bytes })
  await expect(button(page, 'Project menu')).toContainText('Two cubes')
  await expect(button(page, 'Objects on plate')).toContainText('25 × 25 × 25 mm')
  await slice(page)
  const code = await download(page, button(page, 'Export G-code'))
  const lines = code.bytes.toString('utf-8').split('\n')
  expect(lines.some((l) => l.includes('1_Calibration_cube.stl'))).toBe(true)
  expect(lines.some((l) => l.includes('2_Calibration_cube.stl'))).toBe(true)
  await button(page, 'Prepare').click()
  await button(page, 'Project menu').click()
  await button(page, 'Clear plate').click()
  await page
    .getByLabel('Import models or G-code')
    .setInputFiles({ name: stl.name, mimeType: 'model/stl', buffer: stl.bytes })
  await expect(button(page, 'Objects on plate')).toContainText(stl.name)
})

test('custom printer, center origin, overrides and compatibility search', async ({ workspace: page }) => {
  await example(page, 'Spur gear')
  await page.locator('.printer-choice').click()
  const filter = page.getByLabel('Find a printer or nozzle')
  await filter.fill('Kobra S1 max')
  await expect(page.getByRole('dialog')).toContainText('outside its build volume')
  await filter.fill('Generic Marlin')
  await button(page, 'Choose Generic Marlin Printer').click()
  await expect(page.locator('.printer-choice')).toContainText('Generic Marlin Printer')
  await button(page, 'Machine settings').click()
  await enter(page.getByRole('spinbutton', { name: 'Width', exact: true }), '174')
  await enter(page.getByRole('spinbutton', { name: 'Depth', exact: true }), '160')
  await enter(page.getByRole('spinbutton', { name: 'Height', exact: true }), '220')
  await page.getByRole('combobox', { name: 'Origin', exact: true }).selectOption('center')
  await page.getByRole('combobox', { name: 'Filament diameter', exact: true }).selectOption('2.85')
  await button(page, 'Done').click()
  await page.getByRole('switch', { name: 'Supports' }).click()
  await page.getByRole('combobox', { name: 'Structure' }).selectOption('tree(auto)')
  await button(page, 'Reset print settings').click()
  await expect(page.locator('.printer-choice')).toContainText('174×160×220')
  await expect(page.getByRole('switch', { name: 'Supports' })).toHaveAttribute('aria-checked', 'false')
  await enter(page.getByLabel('Layer height', { exact: true }), '1')
  await expect(page.getByRole('alert')).toContainText('Layer height')
  await expect(page.locator('.slice')).toBeDisabled()
  await button(page, 'Reset Layer height').click()
  await page.locator('.filament-choice').click()
  await page.getByLabel('Search filament presets').fill('Generic PETG')
  await page.getByRole('dialog').getByText('Generic PETG', { exact: true }).first().click()
  await expect(page.locator('.filament-choice')).toContainText('PETG')
  await slice(page)
  await expect(page.getByText(/Download Bambu/)).toHaveCount(0)
  const { bytes } = await download(page, button(page, 'Export G-code'))
  const text = bytes.toString()
  for (const re of [
    /; printable_area = -87x-80,87x-80,87x80,-87x80/,
    /; printable_height = 220\b/,
    /; filament_diameter = 2\.85\b/,
    /; filament_type = PETG\b/,
    /^G1 X-84 Y-78 F2400/m,
    /^G1 X-9 E[\d.]+ F\d+ ; prime line/m,
    /^G1 X-84 Y77 F2400 ; park/m,
    /^M104 S0/m,
    /^M140 S0/m,
  ])
    expect(re.test(text), String(re)).toBe(true)
  await page.reload()
  await expect(page.locator('.printer-choice')).toContainText('174×160×220')
  await expect(page.getByText('Drop a model here')).toBeVisible()
  await button(page, 'Machine settings').click()
  await expect(page.getByRole('combobox', { name: 'Origin', exact: true })).toHaveValue('center')
  await expect(page.getByRole('combobox', { name: 'Filament diameter', exact: true })).toHaveValue('2.85')
  await button(page, 'Done').click()
  await example(page)
  await slice(page)
  const repeated = await download(page, button(page, 'Export G-code'))
  expect(repeated.bytes.toString().includes('G1 X-84 Y77 F2400 ; park')).toBe(true)
})

test('filters real material types and flags incompatible build plates before slicing', async ({
  workspace: page,
}) => {
  await example(page)
  await button(page, 'Machine settings').click()
  await page.getByLabel('Build plate type').selectOption('Cool Plate')
  await button(page, 'Done').click()
  await page.locator('.filament-choice').click()
  await page.getByLabel('Material type').selectOption('PLA')
  await expect(page.getByRole('dialog').getByText('Bambu PLA Basic', { exact: true })).toBeVisible()
  await expect(page.getByRole('dialog').getByText(/FDplast ABS|FilAr PETG Gris Plata/)).toHaveCount(0)
  await page.getByLabel('Material type').selectOption('ABS')
  await page.getByRole('dialog').getByText('Generic ABS', { exact: true }).first().click()
  await expect(page.getByRole('alert')).toContainText('plate')
  await expect(page.locator('.slice')).toBeDisabled()
  await button(page, 'Change plate').click()
  await page.getByLabel('Build plate type').selectOption('High Temp Plate')
  await button(page, 'Done').click()
  await expect(page.locator('.slice')).toBeEnabled()
  await page.getByRole('switch', { name: 'Advanced settings' }).click()
  const filter = page.getByLabel('Search print settings')
  await filter.fill('bed temperature')
  await expect(page.getByRole('spinbutton', { name: 'First layer bed' })).toBeVisible()
  await filter.fill('vase')
  await page.getByRole('switch', { name: 'Spiral vase mode' }).click()
  await page.getByRole('switch', { name: 'Advanced settings' }).click()
  await expect(page.getByText('1 · Vase mode', { exact: true })).toBeVisible()
  await button(page, 'Duplicate').click()
  await expect(page.locator('.slice')).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('single object')
  await button(page, 'Undo').click()
  await expect(page.locator('.slice')).toBeEnabled()
  await page.locator('.filament-choice').click()
  await page.getByRole('dialog').getByText('Bambu Support For PLA/PETG', { exact: true }).first().click()
  await button(page, 'Machine settings').click()
  const options = page.getByLabel('Build plate type').locator('option')
  await expect(options.filter({ hasText: 'Supertack Plate' })).toBeDisabled()
  await expect(options.filter({ hasText: 'High Temp Plate' })).toBeEnabled()
  await button(page, 'Done').click()
})

test('only estimates weight and cost when the selected filament has a density', async ({
  workspace: page,
}) => {
  await page.locator('.printer-choice').click()
  await page.getByLabel('Find a printer or nozzle').fill('Generic Marlin')
  await button(page, 'Choose Generic Marlin Printer').click()
  await expect(page.locator('.printer-choice')).toContainText('Generic Marlin Printer')
  await example(page)
  await page.locator('.filament-choice').click()
  await page.getByLabel('Material type').selectOption('EVA')
  await page.getByRole('dialog').getByText('Generic EVA', { exact: true }).first().click()
  await expect(page.getByText(/Enter the filament density/)).toBeVisible()
  await page.getByRole('switch', { name: 'Advanced settings' }).click()
  const filter = page.getByLabel('Search print settings')
  await filter.fill('Spool cost')
  await enter(page.getByRole('spinbutton', { name: 'Spool cost' }), '46')
  await slice(page)
  const summary = page.locator('.summary-data')
  await expect(summary).toContainText(/Filament[\d.]+ m/)
  await expect(summary).not.toContainText(' g · ')
  await expect(summary).not.toContainText('Filament cost')
  await button(page, 'Back to settings').click()
  await filter.fill('Density')
  await enter(page.getByRole('spinbutton', { name: 'Density', exact: true }), '0.94')
  await expect(page.getByText(/Enter the filament density/)).toHaveCount(0)
  await slice(page)
  await expect(summary).toContainText(/Filament[\d.]+ g · [\d.]+ m/)
  await expect(summary).toContainText('Filament cost')
})

test('exports a Bambu package with length alone when the slicer omits mass', async ({ workspace: page }) => {
  await button(page, 'Machine settings').click()
  await page.getByLabel('Nozzle preset').selectOption('Bambu Lab A1 0.2 nozzle')
  await expect(page.locator('.printer-choice')).toContainText('0.2 mm nozzle')
  await page.locator('.filament-choice').click()
  await page.getByLabel('Search filament presets').fill('Generic EVA @System')
  await page.getByRole('dialog').getByText('Generic EVA', { exact: true }).click()
  await expect(page.getByText(/Enter the filament density/)).toBeVisible()
  await page.getByLabel('Import models or G-code').setInputFiles(path('box.step'))
  await expect(button(page, 'Objects on plate')).toContainText('box.step', { timeout: 45000 })
  await slice(page)
  await expect(page.locator('.warnings')).toContainText('No filament density is set')
  const raw = await download(page, button(page, 'Export G-code'))
  const packed = await download(page, button(page, 'Download Bambu .gcode.3mf'))
  const archive = unzipSync(packed.bytes)
  expect(raw.bytes.equals(archive['Metadata/plate_1.gcode'])).toBe(true)
  const info = strFromU8(archive['Metadata/slice_info.config'])
  expect(info).toContain('used_m="')
  expect(info).not.toMatch(/used_g=|key="weight"/)
})

test('cancels a slow change of printer without applying late results', async ({ workspace: page }) => {
  let release!: () => void
  const gate = new Promise<void>((done) => {
    release = done
  })
  await page.route(
    '**/profiles/vendors/Prusa.*',
    async (route) => {
      await gate
      await route.continue()
    },
    { times: 1 },
  )
  try {
    await page.locator('.printer-choice').click()
    await page.getByLabel('Find a printer or nozzle').fill('Prusa MK4S')
    await button(page, 'Choose Prusa MK4S').click()
    await button(page, 'Cancel').click()
    await expect(page.locator('.printer-choice')).toBeEnabled({ timeout: 2500 })
  } finally {
    release()
  }
  await expect(page.locator('.printer-choice')).toContainText('Bambu Lab A1')
  await example(page)
  await expect(page.locator('.printer-choice')).toContainText('Bambu Lab A1')
  await page.locator('.printer-choice').click()
  await button(page, 'Choose Prusa MK4S').click()
  await expect(page.locator('.printer-choice')).toContainText('Prusa MK4S')
})

test('invalid imports preserve a loaded model, drag and drop works, and cancellation permits retry', async ({
  workspace: page,
}) => {
  await example(page)
  const files = page.getByLabel('Import models or G-code')
  await files.setInputFiles({
    name: 'truncated.stl',
    mimeType: 'model/stl',
    buffer: Buffer.from('incorrect'),
  })
  await expect(page.getByRole('alert')).toContainText(/STL/)
  await expect(button(page, 'Objects on plate')).toContainText('Calibration cube')
  await button(page, 'Dismiss message').click()
  const bytes = await readFile(path('box.brep'))
  const dataTransfer = await page.evaluateHandle((encoded) => {
    const t = new DataTransfer()
    t.items.add(new File([Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))], 'Data.brep'))
    return t
  }, bytes.toString('base64'))
  await page.locator('main').dispatchEvent('dragenter', { dataTransfer })
  await expect(page.getByText('Drop to import')).toBeVisible()
  await page.locator('main').dispatchEvent('drop', { dataTransfer })
  await dataTransfer.dispose()
  await expect(button(page, 'Objects on plate')).toContainText('Data.brep', { timeout: 45000 })
  let release!: () => void
  const gate = new Promise<void>((done) => {
    release = done
  })
  await page.route(
    '**/engine/manifest.json',
    async (route) => {
      await gate
      await route.continue()
    },
    { times: 1 },
  )
  await page.locator('.slice').click()
  await button(page, 'Cancel slice').click()
  release()
  await expect(page.locator('.slice')).toBeEnabled()
  await expect(page.locator('.notice.error')).toHaveCount(0)
  await slice(page)
  await expect(page.locator('.timeline')).toContainText('Layer')
  await noOverflow(page)
})

test.describe('touch layout', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 })
  test('settings, printer choice, controls and layer playback remain reachable', async ({
    workspace: page,
  }) => {
    await noOverflow(page)
    await button(page, 'Choose printer').click()
    await page.getByLabel('Find a printer or nozzle').fill('Prusa MK4S')
    await button(page, 'Choose Prusa MK4S').click()
    await expect(button(page, 'Choose printer')).toContainText('Prusa MK4S')
    await example(page)
    await button(page, 'Print settings').click()
    await expect(page.locator('.printer-choice')).toContainText('Prusa MK4S')
    await page.getByRole('switch', { name: 'Supports' }).click()
    await page.getByRole('combobox', { name: 'Structure' }).selectOption('tree(auto)')
    await page.getByRole('combobox', { name: 'Brim', exact: true }).selectOption('outer_only')
    await noOverflow(page)
    await button(page, 'Print settings').click()
    await button(page, 'Scale').click()
    await enter(page.getByLabel('scale X'), '60')
    await button(page, 'Done editing').click()
    await slice(page)
    await noOverflow(page)
    await button(page, 'Previous layer').tap()
    await button(page, 'Play simulation').tap()
    await expect(page.locator('.timeline')).toBeVisible()
    await button(page, 'Print details').tap()
    await expect(page.getByRole('heading', { name: 'Print summary' })).toBeVisible()
    await expect(page.locator('.job-meta')).toContainText('Prusa MK4S')
    await page.getByRole('button', { name: /View G-code/ }).click()
    await expect(page.getByRole('dialog')).toContainText('HEADER_BLOCK_START')
    await noOverflow(page)
    await button(page, 'Close').click()
    await button(page, 'Back to settings').click()
    await expect(page.locator('.slice')).toBeVisible()
  })
})

test('reuses the worker scripts when a second model is sliced, inspected and packaged', async ({
  workspace: page,
}) => {
  await page
    .getByLabel('Import models or G-code')
    .setInputFiles([path('box.brep'), path('box.iges'), path('box.step')])
  await expect(button(page, 'Objects on plate')).toContainText('box.step', { timeout: 45000 })
  await button(page, 'Objects on plate').click()
  await expect(page.locator('.part-menu .menu-options button')).toHaveCount(3)
  await page.keyboard.press('Escape')
  for (const loops of [2, 3]) {
    await slice(page)
    const zipped = await download(page, button(page, 'Download Bambu .gcode.3mf'))
    const body = strFromU8(unzipSync(zipped.bytes)['Metadata/plate_1.gcode'])
    expect(body.includes('; wall_loops = ' + loops + '\n')).toBe(true)
    await button(page, 'Prepare').click()
    await button(page, 'Increase Wall loops').click()
  }
})

test('without WebGL or shared memory, show a top-down simulation and slice locally', async ({
  workspace: page,
}) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value: function (name: string, ...args: unknown[]) {
        return name.startsWith('webgl') ? null : Reflect.apply(get, this, [name, ...args])
      },
    })
  })
  await page.route(/\/$/, async (route) => {
    const response = await route.fetch()
    const headers = response.headers()
    delete headers['cross-origin-opener-policy']
    delete headers['cross-origin-embedder-policy']
    await route.fulfill({ response, headers })
  })
  await page.reload()
  await expect(page.getByRole('button', { name: /Try 3D/ })).toBeVisible()
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(false)
  await example(page, 'Spur gear')
  await expect(button(page, 'Lay flat on a face')).toHaveCount(0)
  // Model and app have loaded. A static redeploy during slicing must not
  // strand the job waiting for another hashed JS bundle after the WASM runs.
  await page.route(/\/assets\/[^/]+\.js(?:\?.*)?$/, (route) => route.abort())
  const wasm = page.waitForResponse((r) => r.url().includes('engine-st.wasm'))
  await slice(page)
  expect((await wasm).ok()).toBe(true)
  await button(page, 'Previous layer').click()
  await page.getByRole('switch', { name: 'Current layer only' }).click()
  await expect
    .poll(() =>
      page.locator('canvas.scene').evaluate((el) => {
        const canvas = el as HTMLCanvasElement
        const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
        let count = 0
        for (let i = 0; i < pixels.length; i += 4)
          if (pixels[i] > 190 && pixels[i + 2] < 120 && pixels[i + 3] > 150) count++
        return count
      }),
    )
    .toBeGreaterThan(500)
  const code = await download(page, button(page, 'Export G-code'))
  expect(code.bytes.length).toBeGreaterThan(25000)
})

test('imports every advertised extension together and preserves all parts in STL and G-code', async ({
  workspace: page,
}) => {
  test.setTimeout(240000)
  const files = await allExports()
  const input = page.getByLabel('Import models or G-code')
  const types = (await input.getAttribute('accept'))!
    .split(',')
    .filter((ext) => ext !== '.slicer' && !['.gcode', '.gco', '.g'].includes(ext))
    .sort()
  expect(files.map((file) => file.name.slice(file.name.lastIndexOf('.')).toLowerCase()).sort()).toEqual(types)
  await input.setInputFiles(files)
  const objects = button(page, 'Objects on plate')
  await expect(objects.or(page.locator('.notice.error')).first()).toBeVisible({ timeout: 120000 })
  expect(await page.locator('.notice.error').allTextContents()).toEqual([])
  await objects.click()
  await expect(page.locator('.part-menu .menu-options button')).toHaveText(files.map((f) => f.name))
  await page.keyboard.press('Escape')
  await button(page, 'Project menu').click()
  const stl = await download(page, button(page, 'Export plate as STL'))
  // Each encoding has six rectangular faces. Check every part individually to
  // catch a unit or axis conversion error hidden by a plausible plate size.
  expect(stl.bytes.readUInt32LE(80)).toBe(12 * files.length)
  for (const [i, file] of files.entries()) {
    for (const [axis, size] of [12, 16, 5].entries()) {
      const coords = Array.from({ length: 36 }, (_, j) =>
        stl.bytes.readFloatLE(84 + 50 * (12 * i + Math.floor(j / 3)) + 12 + 12 * (j % 3) + 4 * axis),
      )
      expect(Math.max(...coords) - Math.min(...coords), file.name).toBeCloseTo(size, 3)
    }
  }
  await slice(page)
  const code = (await download(page, button(page, 'Export G-code'))).bytes.toString()
  for (const { name } of files) expect(code.includes(name), name).toBe(true)
})
