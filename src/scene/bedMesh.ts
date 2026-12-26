import {
  CanvasTexture,
  Color,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
} from 'three'
import type { Bed, Point } from '../slicer/bed'

function shapeFor(bed: Bed, inset = 0) {
  const shape = new Shape()
  const w = bed.width / 2 - inset,
    h = bed.depth / 2 - inset
  if (bed.shape === 'rect') {
    const r = Math.min(4, Math.min(w, h) / 12)
    shape.moveTo(-w + r, -h)
    shape.lineTo(w - r, -h)
    shape.quadraticCurveTo(w, -h, w, -h + r)
    shape.lineTo(w, h - r)
    shape.quadraticCurveTo(w, h, w - r, h)
    shape.lineTo(-w + r, h)
    shape.quadraticCurveTo(-w, h, -w, h - r)
    shape.lineTo(-w, -h + r)
    shape.quadraticCurveTo(-w, -h, -w + r, -h)
  } else {
    const scale = 1 - inset / Math.max(1, Math.min(bed.width, bed.depth) / 2)
    bed.outline.forEach(([x, y], i) =>
      shape[i ? 'lineTo' : 'moveTo']((x - bed.cx) * scale, (y - bed.cy) * scale),
    )
    shape.closePath()
  }
  return shape
}

function textureFor(bed: Bed, empty: boolean) {
  const canvas = document.createElement('canvas')
  const px = Math.min(16, 2048 / Math.max(bed.width, bed.depth))
  canvas.width = Math.round(bed.width * px)
  canvas.height = Math.round(bed.depth * px)
  const ctx = canvas.getContext('2d')!
  const { width: w, depth: h } = bed
  ctx.scale(canvas.width / w, canvas.height / h)
  const surface = ctx.createLinearGradient(w * 0.18, 0, w * 0.65, h)
  surface.addColorStop(0, '#dce2ea')
  surface.addColorStop(0.5, '#e6ebf2')
  surface.addColorStop(1, '#d6dee8')
  ctx.fillStyle = surface
  ctx.fillRect(0, 0, w, h)
  const step = Math.max(5, Math.round(Math.max(w, h) / 265) * 10)
  const stroke = (x: number, y: number, xx: number, yy: number, major: boolean) => {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(xx, yy)
    ctx.strokeStyle = major ? '#9baabd' : '#b9c5d3'
    ctx.lineWidth = (major ? 2.4 : 1.45) / px
    ctx.stroke()
  }
  for (let x = 0; x <= w; x += step) stroke(x, 0, x, h, x % (step * 5) === 0)
  for (let y = 0; y <= h; y += step) stroke(0, h - y, w, h - y, y % (step * 5) === 0)
  if (bed.shape === 'rect') {
    // Ticks refer to actual machine-space distances from the front-left edge.
    ctx.lineWidth = 2 / px
    ctx.strokeStyle = '#a2afbf'
    ctx.beginPath()
    ctx.roundRect(0.7, 0.7, w - 1.4, h - 1.4, 3.5)
    ctx.stroke()
    const label = (x: number, y: number, t: string) => {
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(0.86, 1)
      ctx.font = '500 ' + Math.max(step * 0.36, 18 / px) + 'px Inter, sans-serif'
      ctx.fillStyle = '#5b6a7d'
      ctx.textAlign = 'center'
      ctx.fillText(t, 0, 0)
      ctx.restore()
    }
    for (let x = step; x < w - 3; x += step) {
      const big = x % (5 * step) === 0
      stroke(x, h, x, h - (big ? 2.4 : 1.4), true)
      if (big) label(x + 4.5, h - 1.8, String(Number((x + bed.minX).toFixed(1))))
    }
    for (let y = step; y < h - 3; y += step) {
      const big = y % (5 * step) === 0
      stroke(0, h - y, big ? 2.4 : 1.4, h - y, true)
      if (big) label(5.25, h - y - 1.5, String(Number((y + bed.minY).toFixed(1))))
    }
    for (const [x, y, sx, sy] of [
      [0, 0, 1, 1],
      [w, 0, -1, 1],
      [w, h, -1, -1],
      [0, h, 1, -1],
    ]) {
      ctx.strokeStyle = '#8292a8'
      ctx.lineWidth = 0.65
      ctx.beginPath()
      ctx.moveTo(x + sx * 3, y + sy * 10)
      ctx.lineTo(x + sx * 3, y + sy * 3)
      ctx.lineTo(x + sx * 10, y + sy * 3)
      ctx.stroke()
    }
  }
  if (empty) {
    const radius = Math.min(w, h) * 0.44
    const wash = ctx.createRadialGradient(w / 2, h / 2, radius * 0.32, w / 2, h / 2, radius)
    wash.addColorStop(0, 'rgba(245,248,253,0.96)')
    wash.addColorStop(1, 'rgba(245,248,253,0)')
    ctx.fillStyle = wash
    ctx.fillRect(0, 0, w, h)
  }
  for (const region of bed.excluded) {
    ctx.save()
    ctx.beginPath()
    region.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x - bed.minX, bed.maxY - y))
    ctx.closePath()
    ctx.clip()
    ctx.fillStyle = 'rgba(201,102,52,.10)'
    ctx.fillRect(0, 0, w, h)
    for (let x = -h; x < w; x += step / 3) {
      ctx.strokeStyle = 'rgba(177,89,35,.5)'
      ctx.lineWidth = 2 / px
      ctx.beginPath()
      ctx.moveTo(x, h)
      ctx.lineTo(x + h, 0)
      ctx.stroke()
    }
    ctx.restore()
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

function underlay(bed: Bed, thickness: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const ctx = canvas.getContext('2d')!
  const padding = 0.28
  const map = ([x, y]: Point): Point => [
    (0.5 + (x - bed.cx) / (bed.width * (1 + 2 * padding))) * 512,
    (0.5 - (y - bed.cy) / (bed.depth * (1 + 2 * padding))) * 512,
  ]
  for (const [blur, offset, alpha] of [
    [12, 5, 0.17],
    [33, 11, 0.16],
  ]) {
    ctx.save()
    ctx.beginPath()
    bed.outline.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...map(p)))
    ctx.closePath()
    ctx.shadowColor = 'rgba(26,49,81,' + alpha + ')'
    ctx.shadowOffsetY = offset
    ctx.shadowBlur = blur
    ctx.fillStyle = 'rgba(32,48,77,.85)'
    ctx.fill()
    ctx.restore()
  }
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = '#000'
  ctx.fill()
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  const shadow = new Mesh(
    new PlaneGeometry(bed.width * (1 + padding * 2), bed.depth * (1 + padding * 2)),
    new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
  )
  shadow.position.z = -thickness - 0.2
  shadow.renderOrder = -1
  return shadow
}

export function buildBed(bed: Bed, empty: boolean) {
  const group = new Group()
  group.position.set(bed.cx, bed.cy, 0)
  const thickness = Math.min(bed.width, bed.depth) * 0.019
  const band = (inset: number, depth: number, z: number, color: string) => {
    const geo = new ExtrudeGeometry(shapeFor(bed, inset), { depth, bevelEnabled: false, curveSegments: 8 })
    const base = new Mesh(geo, new MeshStandardMaterial({ color, roughness: 0.67, metalness: 0.14 }))
    base.position.z = z
    group.add(base)
  }
  band(0.65, thickness * 0.33, -thickness, '#758399')
  band(0, thickness * 0.61, -thickness * 0.67, '#c0cad9')
  band(0, thickness * 0.059, -thickness * 0.06, '#f6f9ff')
  const geo = new ShapeGeometry(shapeFor(bed))
  const verts = geo.getAttribute('position')
  const uv = geo.getAttribute('uv')
  for (let i = 0; i < verts.count; i++)
    uv.setXY(i, 0.5 + verts.getX(i) / bed.width, 0.5 + verts.getY(i) / bed.depth)
  const top = new Mesh(
    geo,
    new MeshBasicMaterial({ map: textureFor(bed, empty), side: DoubleSide, color: new Color(1, 1, 1) }),
  )
  group.add(top, underlay(bed, thickness))
  return group
}
