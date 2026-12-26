import { describe, expect, it } from 'vitest'
import {
  getCodeLines,
  layerAtMove,
  motionBuffers,
  moveAtTime,
  parseMotion,
  parseOrcaMotion,
  Role,
} from '../../src/motion/index.ts'

const bounds = { minX: 0, minY: 0, maxX: 180, maxY: 180, maxZ: 180 }
const lines = (...rows: string[]) => rows.join('\n')
const simple = lines(
  'G90',
  'M83',
  'G1 X10 Y10 Z0.2 F600',
  ';TYPE:Outer wall',
  'G1 X20 E1',
  'G1 Y20 E0.4',
  'G1 X10 F1200',
)
const orca = lines(
  '; HEADER_BLOCK_START',
  '; layer_change_gcode = ;LAYER_CHANGE',
  ';TYPE:Custom',
  'PRINT_START EXTRUDER=210 BED=60',
  'G1 X-10 Y210 E4',
  'G90',
  'M83 ; use relative distances for extrusion',
  ';LAYER_CHANGE',
  ';Z:0.2',
  ';HEIGHT:0.2',
  'G92 E0',
  'SET_VELOCITY_LIMIT ACCEL=2000 ACCEL_TO_DECEL=1000',
  'G1 E-.5 F1800',
  'EXCLUDE_OBJECT_START NAME=Part_0',
  'G1 Z.6 F3600',
  'G1 X40 Y60',
  'G1 Z.2',
  'G1 E.5 F1800',
  ';TYPE:Inner wall',
  ';WIDTH:0.48',
  'G1 F1200',
  'G1 X50 E.45',
  'G1 Y55 E.25',
  'G1 E-.5 F1800',
  'G1 Z.6',
  'G1 Y60 F6000',
  'G1 Z.2',
  'G1 E.5 F1800',
  ';TYPE:Sparse infill',
  ';WIDTH:0.42',
  'G1 X44 E.25 F600',
  'EXCLUDE_OBJECT_END NAME=Part_0',
  ';LAYER_CHANGE',
  ';Z:0.36',
  ';HEIGHT:0.16',
  'G92 E0',
  'M73 P50 R1',
  'G1 Z.36 F6000',
  ';TYPE:Top surface',
  'G1 Y74 E.55 F1200',
  ';TYPE:Custom',
  'G1 X-20 Y300',
  'PRINT_END',
  '; estimated printing time (normal mode) = 1h 2m 3s',
)

describe('OrcaSlicer print body', () => {
  it('keeps short deposits after a negative restart adjustment and a retraction wipe', () => {
    const code = lines(
      'M83',
      ';LAYER_CHANGE',
      ';Z:0.2',
      'G1 X1 Y1 Z0.2 F600',
      'G1 E-.8',
      'G1 X2 E-.2',
      'G1 X10',
      'G1 E.95',
      ';TYPE:Internal solid infill',
      'G1 X10.075 E.00282',
      'G1 Y1.035 E.00284',
      ';TYPE:Custom',
    )
    const m = parseOrcaMotion(code, { bounds })
    expect([...m.roles]).toEqual([Role.Travel, Role.Travel, Role.Solid, Role.Solid])
    expect([...m.lines]).toEqual([6, 7, 10, 11])
    expect(m.filament).toBeCloseTo(0.00566, 6)
    expect(m.layers).toHaveLength(1)
  })
  it('reads only the generated layers, honors role tags, and maps to the original code', () => {
    const m = parseOrcaMotion(orca, { bounds })
    expect(m.lineCount).toBe(44)
    expect(m.layers).toEqual([
      { start: 0, end: 7, z: 0.2, line: 8 },
      { start: 7, end: 9, z: 0.36, line: 33 },
    ])
    expect(m.lines).toEqual(Uint32Array.of(17, 22, 23, 25, 26, 27, 31, 38, 40))
    expect([...m.roles]).toEqual([0, Role.Wall, Role.Wall, 0, 0, 0, Role.Infill, 0, Role.Solid])
    expect(m.positions.length).toBe(6 * m.roles.length)
    expect(m.positions.slice(6, 12)).toEqual(Float32Array.of(40, 60, 0.2, 50, 60, 0.2))
    expect(m.widths).toEqual(Float32Array.of(0, 0.48, 0.48, 0, 0, 0, 0.42, 0, 0.42))
    expect(m.heights).toEqual(Float32Array.of(0, 0.2, 0.2, 0, 0, 0, 0.2, 0, 0.16))
    expect(m.speeds[1]).toBe(20)
    expect(m.speeds[6]).toBe(10)
    expect(m.filament).toBeCloseTo(1.5)
    expect(m.duration).toBe(3723)
    expect(getCodeLines(m, orca, m.lines[1], 2)).toEqual(['G1 X50 E.45', 'G1 Y55 E.25'])
  })

  it('understands Bambu markers and skips machine routines, not ordinary off-bed moves', () => {
    const g = lines(
      '; model printing time: 2m 57s; total estimated time: 9m 12s',
      '; use_relative_e_distances = 1',
      '; FEATURE: Custom',
      'G380 S2 Z-5',
      '; CHANGE_LAYER',
      '; Z_HEIGHT: 0.28',
      '; LAYER_HEIGHT: 0.28',
      'M991 S0 P0',
      'M624 AQAAAAAAAAA=',
      'G1 X20 Y10 Z0.28 F1000',
      '; FEATURE: Outer wall',
      '; LINE_WIDTH: 0.54',
      'G1 X40 E1',
      '; SKIPPABLE_START',
      '; SKIPTYPE: timelapse',
      'M622.1 S1',
      'G1 X-48.2 F3000',
      'G39.3 S1',
      '; SKIPPABLE_END',
      '; FEATURE: Support interface',
      'G1 Y40 E1',
      'M625',
      '; FEATURE: Custom',
      'M981 S0',
    )
    const m = parseOrcaMotion(g, { bounds })
    expect(m.duration).toBe(177)
    expect(m.skippedBlocks).toBe(1)
    expect(m.filament).toBe(2)
    expect(m.roles).toEqual(Uint8Array.of(Role.Wall, Role.Support))
    expect(m.widths).toEqual(Float32Array.of(0.54, 0.54))
    expect(m.positions.slice(-6)).toEqual(Float32Array.of(40, 10, 0.28, 40, 40, 0.28))
    expect(() => parseOrcaMotion(g.replace('; SKIPPABLE_END', ''), { bounds })).toThrow(/unclosed/i)
    expect(() => parseOrcaMotion(g.replace('G1 Y40', 'G1 Y200'), { bounds })).toThrow(/line 21.*outside/i)
  })

  it('keeps explicit layers authoritative through sloped extrusion, overlapping metadata and printer hooks', () => {
    const actual = lines(
      'G90',
      'M83',
      ';LAYER_CHANGE',
      ';Z:0.2',
      ';LAYER:1',
      '_ON_LAYER_CHANGE LAYER=1',
      'TIMELAPSE_TAKE_FRAME',
      'G1 X10 Y10 Z.2 F600',
      ';TYPE:Brim',
      'G3 X20 Y10 Z.3 I5 J0 E2',
      ';TYPE:Support material',
      'G1 X15 Z.4 E1',
      ';TYPE:Custom',
    )
    const m = parseOrcaMotion(actual, { bounds })
    expect(m.layers).toEqual([{ start: 0, end: m.lines.length, line: 3, z: 0.2 }])
    expect(m.roles[0]).toBe(Role.Adhesion)
    expect(m.roles.at(-1)).toBe(Role.Support)
    expect(m.skippedBlocks).toBe(2)
    expect(() =>
      parseOrcaMotion(actual.replace('TIMELAPSE_TAKE_FRAME', 'MOVE_ANYWHERE'), { bounds }),
    ).toThrow(/MOVE_ANYWHERE/)
    expect(() => parseOrcaMotion(actual.replace('TIMELAPSE_TAKE_FRAME', '0 @ 0.2mm'), { bounds })).toThrow(
      /Unsupported/,
    )
  })

  it('accepts known P2S fan gates, M202, firmware retractions and Creality camera blocks', () => {
    const job = lines(
      'M83',
      ';LAYER_CHANGE',
      ';Z:0.2',
      'M202 X1000 Y1000',
      'G10 ; retract',
      'G1 X20 Y20 F1200',
      'G11 ; recover',
      ';TYPE:Outer wall',
      'G1 X21 E0.08',
      'M622.1 S0',
      'M1002 judge_flag ventobox_replace_aux1_fan_flag',
      'M622 J0',
      'M106 P10 S40',
      'M623',
      ';time lapse begin',
      'M5001 G92 E0',
      'M5001 G1 X0 Y180 F24000',
      'M5001 P15',
      ';time lapse end',
      'G1 X22 E0.08',
      ';TYPE:Custom',
    )
    const m = parseOrcaMotion(job, { bounds })
    expect(m.skippedBlocks).toBe(1)
    expect(m.lines).toEqual(Uint32Array.of(9, 20))
    expect(m.filament).toBeCloseTo(0.16)
    for (const replacement of ['G10 L2 X100', 'M1002 unknown', 'M5001 G1 X-200']) {
      expect(() => parseOrcaMotion(job.replace('G10 ; retract', replacement), { bounds })).toThrow(
        /Unsupported/,
      )
    }
    expect(() => parseOrcaMotion(job.replace(';time lapse end', ''), { bounds })).toThrow(/Unclosed/)
    expect(() => parseOrcaMotion(job.replace('M5001 P15', 'G1 X200'), { bounds })).toThrow(/outside/)
  })

  it('does not invent a first Z hop before the print actually establishes its Z coordinate', () => {
    const g = lines(
      'M83',
      ';LAYER_CHANGE',
      ';Z:0.2',
      'G1 X50 Y30 F1000',
      'G1 Z0.6',
      'G1 Z0.2',
      ';TYPE:Outer wall',
      'G1 X55 E.25',
      ';TYPE:Custom',
    )
    const m = parseOrcaMotion(g, { bounds })
    expect(m.lines).toEqual(Uint32Array.of(6, 8))
    expect(m.positions.slice(0, 6)).toEqual(Float32Array.of(50, 30, 0.6, 50, 30, 0.2))
  })

  it('uses the layer Z annotation on the first extrusion after XY positioning', () => {
    const g = lines(
      'G90',
      'M83',
      ';LAYER_CHANGE',
      ';Z:0.2',
      'G1 X5 Y5 F600',
      ';TYPE:Outer wall',
      'G1 X10 Y5 E.4',
      ';TYPE:Custom',
    )
    const m = parseOrcaMotion(g, { bounds })
    expect(m.lines).toEqual(Uint32Array.of(7))
    expect(m.positions).toEqual(Float32Array.of(5, 5, 0.2, 10, 5, 0.2))
    expect(m.filament).toBeCloseTo(0.4)
    expect(m.layers.map(({ z }) => z)).toEqual([0.2])
  })

  it('rejects an off-plate purge when a printer puts it inside the print body', () => {
    const g = lines(
      'M83',
      ';LAYER_CHANGE',
      ';Z:0.2',
      '; PURGE LINE',
      'G1 Z0.75 F900',
      'G1 X135 Y352 F18000',
      'G1 Z.25',
      'G1 X205 Y352 E3.72454',
      ';TYPE:Custom',
    )
    expect(() => parseOrcaMotion(g, { bounds: { ...bounds, maxX: 350, maxY: 350 } })).toThrow(
      /line 6.*outside/,
    )
  })

  it('rejects missing or out-of-order delimiters and an empty layer', () => {
    expect(() => parseOrcaMotion(orca.slice(0, orca.lastIndexOf(';TYPE:Custom')), { bounds })).toThrow(
      /markers/,
    )
    expect(() => parseOrcaMotion(lines(';TYPE:Custom', ';LAYER_CHANGE', 'M104 S200'), { bounds })).toThrow(
      /markers/,
    )
    expect(() => parseOrcaMotion(lines(';LAYER_CHANGE', 'G1 X1 Y1 Z.2', ';TYPE:Custom'), { bounds })).toThrow(
      /extrusion/,
    )
  })
})

describe('motion interpretation and checks', () => {
  it('applies the physical nozzle offset once to absolute axes, including bounds and relative moves', () => {
    const code = lines(
      'G90',
      'M83',
      'G1 X181 Y-2 Z0.2 F600',
      'G1 X182 E1',
      'G91',
      'G1 Y1 E1',
      'G90',
      'G1 X180 E1',
    )
    const m = parseMotion(code, { bounds, nozzleOffset: [-2, 2] })
    expect(Array.from(m.positions).map((n) => Number(n.toFixed(2)))).toEqual([
      179, 0, 0.2, 180, 0, 0.2, 180, 0, 0.2, 180, 1, 0.2, 180, 1, 0.2, 178, 1, 0.2,
    ])
    expect(() => parseMotion(code, { bounds, nozzleOffset: [-1, 2] })).toThrow(/outside/)
    expect(() => parseMotion(simple, { bounds, nozzleOffset: [0, NaN] })).toThrow(/nozzle offset/)
    expect(() => parseMotion(simple, { bounds, nozzleOffset: [162, 0] })).toThrow(/outside/)
    expect(() =>
      parseMotion(simple, { bounds, nozzleOffset: [4, 5], containsSegment: (x, y) => x !== 14 || y !== 15 }),
    ).toThrow(/excluded/)
  })
  it('distinguishes relative extrusion, G92 and retractions, including XY wipe', () => {
    const g = lines(
      'G21',
      'G28',
      'G90',
      'M82',
      'G92 E0.0',
      'G1 X1 Y2 Z0.2 F1800',
      'G1 X2 E1',
      'G1 X3 E1.5',
      'G1 X4 E1.4',
      'G92 E0',
      'G1 E.1',
      'M83',
      'G91',
      'G1 X1 Y0 E.5',
      'G90',
      'G92 E2',
      'G1 X6 E3',
    )
    const m = parseMotion(g, { bounds })
    expect(m.filament).toBeCloseTo(3)
    expect(m.roles).toEqual(Uint8Array.of(6, 6, 0, 6, 6))
    expect(m.positions.slice(-6)).toEqual(Float32Array.of(5, 2, 0.2, 6, 2, 0.2))
    expect(parseMotion(g, { bounds, dialect: 'klipper' }).filament).toBeCloseTo(5)
  })

  it('finds layers from deposition when no explicit markers exist, not Z hops', () => {
    const g = lines(simple, 'G1 Z2', 'G1 X1', 'G1 Z0.2', 'G1 X2 E.1', 'G1 Z.4', 'G1 X20 E.8')
    expect(parseMotion(g, { bounds }).layers.map((l) => l.z)).toEqual([0.2, 0.4])
  })

  it('supports negative bed coordinates, point and whole-segment constraints', () => {
    const g = 'G1 X-5 Y0 Z.2\nG1 X5 E.5'
    const b = { ...bounds, minX: -10, minY: -10 }
    expect(parseMotion(g, { bounds: b }).filament).toBe(0.5)
    expect(() => parseMotion(g, { bounds: b, containsXY: (x, y) => x * x + y * y < 25 })).toThrow(/volume/)
    expect(() => parseMotion(g, { bounds: b, containsSegment: (x0, _, x1) => x0 * x1 >= 0 })).toThrow(
      /excluded/,
    )
    expect(() => parseMotion(g, { bounds })).toThrow(/line 1.*outside/i)
  })

  it('handles a full circle and helical XY arcs with shared source lines', () => {
    const m = parseMotion(lines('G1 X10 Y5 Z.2', 'G3 X15 Y10 I0 J5 E1 F600', 'G2 Z.3 I-5 J0 E5'), { bounds })
    expect(m.filament).toBeCloseTo(5)
    expect(m.positions.slice(-3)).toEqual(Float32Array.of(15, 10, 0.3))
    expect(new Set(m.lines)).toEqual(new Set([2, 3]))
    expect(m.layers.map((l) => l.z)).toEqual([0.2, 0.3])
    expect(m.positions[3]).toBeGreaterThan(10)
    expect(m.positions[4]).toBeGreaterThan(5)
    expect(m.duration).toBeCloseTo((2 * Math.PI * 5 * 1.25) / 10, 2)
    expect(() => parseMotion('G1 X10 Y2 Z.2\nG3 I0 J-2 E1', { bounds })).toThrow(/outside/)
    expect(() => parseMotion('G1 X10 Y2 Z.2\nG3 I0 J5 E1 X50', { bounds })).toThrow(/arc/)
  })

  it.each([
    'G1 XNaN',
    'G1 ZInfinity',
    'G1 X10.4.3',
    'G1 F0',
    'G1 E-',
    'G1 X1 X2',
    ';WIDTH:1e123',
    ';HEIGHT:Infinity',
    'M104 SNaN',
    'G1 X1e309',
    'G1 X181',
    'G1 Y-1',
    'G1 Z181',
    'G92 X0',
    'G20',
    'G5',
    'G3 R8',
    'T1',
    'UNKNOWN_MOVE X1',
  ])('rejects malformed or unsupported output %s', (bad) => {
    expect(() => parseMotion(lines(simple, bad), { bounds })).toThrow(/G-code line 8/)
  })

  it('uses one estimate, giving model time precedence over a total that includes warmup', () => {
    const sample = '; model printing time: 44s; total estimated time: 2m\n' + orca
    expect(parseOrcaMotion(sample, { bounds }).duration).toBe(44)
    expect(parseOrcaMotion(sample, { bounds, timeEstimate: 72 }).duration).toBe(72)
  })

  it('rejects bogus limits and caps oversized jobs before transfer', () => {
    expect(() => parseMotion(simple, { bounds: { ...bounds, maxZ: NaN } })).toThrow(/volume/)
    expect(() => parseMotion(simple, { bounds, maxMoves: 2 })).toThrow(/too many moves/i)
    expect(() => parseMotion('G1 X2 Y2 Z.2 E1', { bounds })).toThrow(/starting position/)
    expect(() => parseMotion('G91\nG1 X2 E.1', { bounds })).toThrow(/starting position/)
  })
})

describe('timing, seeking, and transport', () => {
  it('uses feedrate and handles exact move/layer boundaries', () => {
    const m = parseMotion(simple, { bounds })
    expect(m.times).toEqual(Float64Array.of(0, 1, 2, 2.5))
    expect([-1, 0, 0.999, 1, 2, 2.5, 10].map((t) => moveAtTime(m, t))).toEqual([0, 0, 0, 1, 2, 2, 2])
    const calibrated = parseOrcaMotion(orca, { bounds, layerTimes: [20, 10] })
    expect(calibrated.duration).toBeCloseTo(30)
    expect(calibrated.times[7]).toBeCloseTo(20)
    expect(layerAtMove(calibrated, 6)).toBe(0)
    expect(layerAtMove(calibrated, 7)).toBe(1)
    expect(layerAtMove(calibrated, 999)).toBe(1)
    expect(moveAtTime(calibrated, calibrated.times[7])).toBe(7)
    expect(
      parseOrcaMotion(orca, { bounds, layerTimes: { '0': 1, '1': 2 }, timeEstimate: 300 }).times[7],
    ).toBeCloseTo(100)
  })

  it('slices a line window from CRLF with a trailing newline and preserves original line numbers', () => {
    const prefix = Array.from({ length: 300 }, (_, i) => `; metadata ${i + 1}`)
    const source = [...prefix, ...simple.split('\n'), 'END_PRINT', '']
    const g = source.join('\r\n')
    const m = parseMotion(g, { bounds, startLine: 301, endLine: 308 })
    expect(m.lineCount).toBe(308)
    expect(m.lines[0]).toBe(305)
    for (const first of [1, 127, 128, 129, 190, 256, 300, 305, 307, 308, 310]) {
      expect(getCodeLines(m, g, first, 6)).toEqual(source.slice(0, -1).slice(first - 1, first + 5))
    }
  })

  it('transfers every typed buffer to the UI without copies', () => {
    const m = parseMotion(simple, { bounds })
    const copy = structuredClone(m, { transfer: motionBuffers(m) })
    for (const buffer of motionBuffers(m)) expect(buffer.byteLength).toBe(0)
    expect(copy).toEqual(parseMotion(simple, { bounds }))
  })
})
