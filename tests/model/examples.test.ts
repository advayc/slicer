import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { validate } from '../../src/import/geometry'
import { examples, sample } from '../../src/model/examples'
import { place } from '../../src/model/plate'
import { initialBed } from '../../src/slicer/bed'

describe('bundled examples', () => {
  it.each(examples.map(({ name }, i) => ({ name, i })))(
    'provides a closed outward-facing $name at the advertised size',
    ({ i, name }) => {
      const part = sample(i)
      const p = place(part, initialBed)
      expect(part.name).toBe(name + '.stl')
      expect(p.outside).toBe(false)
      expect(p.bounds.min.z).toBe(0)
      const warnings: string[] = []
      const mesh = validate(part.source.slice(), warnings)
      expect(warnings).toEqual([])

      // Every triangle edge needs one opposite partner, including the vase rim
      // and the inside of each gear hole. Bounds alone cannot tell us this.
      const edges = new Map<string, { count: number; balance: number }>()
      function edge(a: string, b: string) {
        const key = a < b ? a + ';' + b : b + ';' + a
        const value = edges.get(key) ?? { count: 0, balance: 0 }
        value.count++
        value.balance += a < b ? 1 : -1
        edges.set(key, value)
      }
      const a = new Vector3(),
        b = new Vector3(),
        c = new Vector3()
      let volume = 0
      for (let j = 0; j < mesh.length; j += 9) {
        const ka = a.fromArray(mesh, j).toArray().join(',')
        const kb = b
          .fromArray(mesh, j + 3)
          .toArray()
          .join(',')
        const kc = c
          .fromArray(mesh, j + 6)
          .toArray()
          .join(',')
        edge(ka, kb)
        edge(kb, kc)
        edge(kc, ka)
        volume += a.dot(b.cross(c)) / 6
      }
      expect([...edges.values()].every(({ count, balance }) => count === 2 && balance === 0)).toBe(true)
      expect(volume).toBeGreaterThan(0)
      if (name === 'Spiral vase') expect(p.size[2]).toBe(95)
      if (name === 'Spur gear') expect(Math.round(p.size[0])).toBe(73)
      if (name === 'Calibration cube') {
        expect(p.size).toEqual([20, 20, 20])
        expect(volume).toBeCloseTo(8000)
      }
    },
  )
})
