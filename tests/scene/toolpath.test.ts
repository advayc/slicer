import { Group, InstancedBufferGeometry, Mesh, ShaderMaterial } from 'three'
import { describe, expect, it } from 'vitest'
import { parseMotion, Role, type Motion } from '../../src/motion'
import { buildPaths, type PathDisplay, type Paths } from '../../src/scene/toolpath'

function display(start: number, end: number, fraction = 1): PathDisplay {
  return { start, end, fraction, mode: 'feature', hidden: [Role.Travel], nozzle: true }
}

function visible(paths: Paths) {
  return paths.root.children.filter(
    (mesh): mesh is Mesh<InstancedBufferGeometry, ShaderMaterial> =>
      mesh.visible && mesh instanceof Mesh && mesh.geometry instanceof InstancedBufferGeometry,
  )
}

function nozzle(paths: Paths) {
  return paths.root.children.find((child) => child instanceof Group)!
}

// Number each move by its starting X coordinate to detect dropped or repeated moves.
function job(...ends: number[]): Motion {
  const count = ends.at(-1) ?? 0
  const positions = new Float32Array(count * 6)
  for (let i = 0; i < count; i++) {
    positions[6 * i] = i
    positions[6 * i + 3] = i + 1
  }
  return {
    positions,
    roles: new Uint8Array(count).fill(Role.Wall),
    widths: new Float32Array(count).fill(0.4),
    heights: new Float32Array(count).fill(0.2),
    speeds: new Float32Array(count).fill(40),
    lines: new Uint32Array(count),
    times: new Float64Array(count + 1),
    layers: ends.map((end, i) => ({ start: ends[i - 1] ?? 0, end, z: i + 1, line: i + 1 })),
    duration: count,
    filament: count,
    skippedBlocks: 0,
    lineCount: count,
    lineOffsets: new Uint32Array(1),
  }
}

describe('instanced toolpaths', () => {
  it('starts with all moves in order, sharing the original arrays and one material', () => {
    const motion = job(150_000)
    const paths = buildPaths(motion, '#ff9966')
    const meshes = visible(paths)
    expect(meshes.length).toBeGreaterThan(1)
    expect(nozzle(paths).visible).toBe(false)
    let offset = 0
    for (const { geometry, material } of meshes) {
      expect(material).toBe(meshes[0].material)
      expect(geometry.getAttribute('p0').getX(0)).toBe(offset)
      expect(geometry.getAttribute('p0').array.buffer).toBe(motion.positions.buffer)
      expect(geometry.getAttribute('p1').itemSize).toBe(3)
      expect(geometry.getAttribute('role').array.buffer).toBe(motion.roles.buffer)
      expect(geometry.getAttribute('width').array.buffer).toBe(motion.widths.buffer)
      expect(geometry.getAttribute('height').array.buffer).toBe(motion.heights.buffer)
      expect(geometry.getAttribute('speed').array.buffer).toBe(motion.speeds.buffer)
      expect(geometry.getAttribute('p0').count).toBe(geometry.instanceCount)
      offset += geometry.instanceCount
    }
    expect(offset).toBe(motion.roles.length)
  })

  it('releases unneeded batches and resumes at the exact exclusive boundary', () => {
    const paths = buildPaths(job(150_000), '#ff9966')
    const [first, ...rest] = visible(paths)
    const boundary = first.geometry.instanceCount
    let disposed = 0
    for (const mesh of rest) mesh.geometry.addEventListener('dispose', () => disposed++)
    paths.set(display(0, boundary))
    expect(disposed).toBe(rest.length)
    expect(visible(paths)).toEqual([first])
    paths.set(display(0, boundary + 1, 0))
    expect(visible(paths)).toEqual([first])
    expect(nozzle(paths).position.x).toBe(boundary)
    paths.set(display(0, boundary + 1))
    const [retained, next] = visible(paths)
    expect(retained).toBe(first)
    expect(retained.geometry.instanceCount).toBe(boundary)
    expect(next.geometry.instanceCount).toBe(1)
    expect(next.geometry.getAttribute('p0').getX(0)).toBe(boundary)
  })

  it('submits only a late selected layer, reuses its views, and restores cumulative playback', () => {
    const start = 131_071
    const motion = job(start, start + 8, start + 40_000)
    const paths = buildPaths(motion, '#ff9966')
    const original = visible(paths)
    let disposed = 0
    for (const mesh of original) mesh.geometry.addEventListener('dispose', () => disposed++)
    paths.set(display(start, start + 3))
    const [layer] = visible(paths)
    expect(disposed).toBe(original.length)
    expect(visible(paths)).toHaveLength(1)
    expect(layer.geometry.instanceCount).toBe(3)
    expect(layer.geometry.getAttribute('p0').getX(0)).toBe(start)
    expect(layer.geometry.getAttribute('p0').count).toBe(8)
    paths.set(display(start, start + 8, 0.25))
    const draws = visible(paths)
    expect(draws).toContain(layer)
    expect(layer.geometry.instanceCount).toBe(7)
    const active = draws.find((mesh) => mesh !== layer)!.geometry
    expect(active.instanceCount).toBe(1)
    expect(active.getAttribute('p0').getX(0)).toBe(start + 7)
    expect(active.getAttribute('p1').getW(0)).toBe(0.25)
    expect(nozzle(paths).position.x).toBe(start + 7.25)
    paths.set(display(start, start + 8))
    expect(visible(paths)).toEqual([layer])
    expect(layer.geometry.instanceCount).toBe(8)
    paths.set(display(0, start + 8))
    expect(visible(paths).reduce((sum, mesh) => sum + mesh.geometry.instanceCount, 0)).toBe(start + 8)
    expect(visible(paths)[0].geometry.getAttribute('p0').getX(0)).toBe(0)
  })

  it('preserves colors, source data, and the full direction of a fractional move', () => {
    const motion = parseMotion('G1 X10 Y10 Z1 F6000\nG1 Y20\n;TYPE:Infill\nG1 X30 Y40 Z3 E1 F1200', {
      bounds: { minX: 0, minY: 0, maxX: 50, maxY: 50, maxZ: 50 },
    })
    const original = structuredClone(motion)
    const paths = buildPaths(motion, '#ff9966')
    paths.set({ ...display(1, 2, 0.25), mode: 'speed', hidden: [Role.Wall, Role.Other] })
    const [{ geometry, material }] = visible(paths)
    expect(paths.maxSpeed).toBe(20)
    expect(material.uniforms.uColorMode.value).toBe(2)
    expect(material.uniforms.uVisible.value).toEqual([1, 0, 1, 1, 1, 1, 0])
    expect(geometry.getAttribute('role').getX(0)).toBe(Role.Infill)
    expect(geometry.getAttribute('speed').getX(0)).toBe(20)
    expect(geometry.getAttribute('p1').getX(0)).toBe(30)
    expect(nozzle(paths).position.toArray()).toEqual([15, 25, 1.5])
    paths.set({ ...display(1, 2, 0.75), mode: 'material', nozzle: false })
    expect(visible(paths)[0].geometry).toBe(geometry)
    expect(geometry.getAttribute('p1').getW(0)).toBe(0.75)
    expect(material.uniforms.uColorMode.value).toBe(1)
    expect(material.uniforms.uMaterial.value.getHexString()).toBe('ff9966')
    expect(nozzle(paths).visible).toBe(false)
    expect(motion).toEqual(original)
  })

  it('submits no instances at zero progress, for an empty layer window or an empty job', () => {
    const paths = buildPaths(job(3, 8), '#ff9966')
    for (const state of [display(0, 0), display(0, 1, 0), display(3, 3), display(3, 4, 0)]) {
      paths.set(state)
      expect(visible(paths)).toHaveLength(0)
      expect(nozzle(paths).position.x).toBe(state.start)
    }
    const empty = buildPaths(job(), '#ff9966')
    empty.set(display(0, 0))
    expect(visible(empty)).toHaveLength(0)
    expect(nozzle(empty).visible).toBe(false)
    expect(nozzle(empty).position.toArray()).toEqual([0, 0, 0])
  })
})
