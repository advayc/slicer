import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  ShaderMaterial,
  Vector3,
} from 'three'
import { layerAtMove, type Motion } from '../motion'

export const roles = [
  { name: 'Travel', color: '#76a0d4' },
  { name: 'Walls', color: '#f27639' },
  { name: 'Infill', color: '#6283ed' },
  { name: 'Solid layers', color: '#e5aa36' },
  { name: 'Supports', color: '#27b791' },
  { name: 'Adhesion', color: '#ae79dc' },
  { name: 'Other', color: '#9ba1ad' },
]

export type PathDisplay = {
  start: number
  end: number
  fraction: number
  mode: 'feature' | 'material' | 'speed'
  hidden: number[]
  nozzle: boolean
}
export type Paths = ReturnType<typeof buildPaths>

// Bound the unused tail of an uploaded batch to about 2.3 MiB.
const batchSize = 65_536

// One instanced, hexagonal bead per movement, in the exact G-code order.
export function buildPaths(motion: Motion, color: string) {
  const root = new Group()
  const count = motion.roles.length
  const base: number[] = [],
    normals: number[] = [],
    faces: number[] = []
  const sides = 6
  for (let i = 0; i <= 1; i++) {
    for (let j = 0; j < sides; j++) {
      const angle = ((j + 0.5) * Math.PI * 2) / sides
      base.push(i, Math.cos(angle), Math.sin(angle))
      normals.push(0, Math.cos(angle), Math.sin(angle))
      if (i === 0) {
        const next = (j + 1) % sides
        faces.push(j, next, j + sides, next, next + sides, j + sides)
      }
    }
  }
  for (let j = 1; j < sides - 1; j++) faces.push(0, j + 1, j, sides, sides + j, sides + j + 1)
  function bead() {
    // Three deletes all attributes on geometry disposal. Give each batch its own.
    const geo = new InstancedBufferGeometry()
    geo.setIndex(faces)
    geo.setAttribute('position', new Float32BufferAttribute(base, 3))
    geo.setAttribute('normal', new Float32BufferAttribute(normals, 3))
    return geo
  }
  let maxSpeed = 1
  for (let i = 0; i < count; i++) {
    if (motion.roles[i] !== 0) maxSpeed = Math.max(maxSpeed, motion.speeds[i])
  }
  const uniforms = {
    uPalette: { value: roles.map((r) => new Color(r.color)) },
    uVisible: { value: roles.map((_, i) => (i === 0 ? 0 : 1)) },
    uMaterial: { value: new Color(color) },
    uColorMode: { value: 0 },
    uMaxSpeed: { value: maxSpeed },
  }
  const shader = new ShaderMaterial({
    uniforms,
    vertexShader: `
      attribute vec3 p0;
      attribute vec4 p1;
      attribute float role, width, height, speed;
      uniform vec3 uPalette[7];
      uniform float uVisible[7];
      uniform vec3 uMaterial;
      uniform float uColorMode, uMaxSpeed;
      varying vec3 vColor;
      void main(){
        int r = int(role + 0.5);
        if(uVisible[r] < 0.5){
          gl_Position=vec4(2.,2.,2.,1.);
          return;
        }
        vec3 dir=normalize(p1.xyz-p0);
        vec3 side=abs(dir.z)>.9999 ? vec3(1.,0.,0.) : normalize(vec3(-dir.y,dir.x,0.));
        vec3 up=cross(dir,side);
        float along=position.x*p1.w;
        float w=r==0?.12:max(.08,width);
        float h=r==0?.12:max(.04,height);
        vec3 point=mix(p0,p1.xyz,along) + (side*w*position.y*1.14 + up*h*position.z)*.5;
        if(r!=0)point.z-=h*.5;
        point+=dir*(position.x-.5)*min(.08,w*.2);
        vec3 n=normalize(side*normal.y+up*normal.z);
        vec3 rgb=uPalette[r];
        if(r!=0 && uColorMode==1.)rgb=uMaterial;
        if(r!=0 && uColorMode==2.)rgb=mix(vec3(.028,.2,.89),vec3(.99,.13,.03),speed/uMaxSpeed);
        float light=.68+.32*max(0.,dot(n,normalize(vec3(-.3,-.5,.9))));
        vColor=rgb*light;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(point,1.);
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      void main(){
        gl_FragColor=vec4(vColor,1.);
        #include <colorspace_fragment>
      }
    `,
  })
  function addBeads(geo: InstancedBufferGeometry) {
    const mesh = new Mesh(geo, shader)
    mesh.frustumCulled = false
    root.add(mesh)
    return mesh
  }
  function batch(from: number, to: number) {
    const geo = bead()
    const coord = new InstancedInterleavedBuffer(motion.positions.subarray(from * 6, to * 6), 6, 1)
    geo.setAttribute('p0', new InterleavedBufferAttribute(coord, 3, 0))
    // WebGL supplies w=1 for a three-component attribute read as vec4.
    geo.setAttribute('p1', new InterleavedBufferAttribute(coord, 3, 3))
    geo.setAttribute('role', new InstancedBufferAttribute(motion.roles.subarray(from, to), 1))
    geo.setAttribute('width', new InstancedBufferAttribute(motion.widths.subarray(from, to), 1))
    geo.setAttribute('height', new InstancedBufferAttribute(motion.heights.subarray(from, to), 1))
    geo.setAttribute('speed', new InstancedBufferAttribute(motion.speeds.subarray(from, to), 1))
    return addBeads(geo)
  }
  const batches: ReturnType<typeof batch>[] = []
  let origin = 0,
    limit = count
  function showCompleted(start: number, end: number) {
    // WebGL 1 has no base-instance offset. Anchor views at the selected layer
    // and reuse them as playback advances, changing only the instance count.
    const rebase = start !== origin || end > limit
    const needed = Math.ceil((end - start) / batchSize)
    while (batches.length > (rebase ? 0 : needed)) {
      const mesh = batches.pop()!
      mesh.removeFromParent()
      mesh.geometry.dispose()
    }
    if (rebase) {
      origin = start
      const layerEnd = motion.layers[layerAtMove(motion, start)]?.end ?? count
      limit = start > 0 && end <= layerEnd ? layerEnd : count
    }
    for (let i = 0; i < needed; i++) {
      const from = start + i * batchSize
      const mesh = (batches[i] ??= batch(from, Math.min(limit, from + batchSize)))
      mesh.geometry.instanceCount = Math.min(batchSize, end - from)
    }
  }
  showCompleted(0, count)

  // Only the active bead needs a fraction. Preserve the original endpoint
  // for its direction and thickness, even very close to the start of a move.
  const active = new InstancedInterleavedBuffer(new Float32Array(11), 11, 1).setUsage(DynamicDrawUsage)
  const partial = addBeads(bead())
  partial.renderOrder = 1 // Draw after completed batches, including ones recreated after a seek.
  partial.geometry.setAttribute('p0', new InterleavedBufferAttribute(active, 3, 0))
  partial.geometry.setAttribute('p1', new InterleavedBufferAttribute(active, 4, 3))
  partial.geometry.setAttribute('role', new InterleavedBufferAttribute(active, 1, 7))
  partial.geometry.setAttribute('width', new InterleavedBufferAttribute(active, 1, 8))
  partial.geometry.setAttribute('height', new InterleavedBufferAttribute(active, 1, 9))
  partial.geometry.setAttribute('speed', new InterleavedBufferAttribute(active, 1, 10))
  partial.geometry.instanceCount = 0
  partial.visible = false
  const nozzle = new Group()
  nozzle.visible = false
  const body = new Mesh(
    new ConeGeometry(2.1, 4.5, 6),
    new MeshStandardMaterial({ color: '#293446', roughness: 0.45, metalness: 0.3 }),
  )
  body.rotation.x = -Math.PI / 2
  body.position.z = 2.4
  const collar = new Mesh(
    new CylinderGeometry(2.2, 2.2, 1.9, 6),
    new MeshStandardMaterial({ color: '#f6bb58', metalness: 0.28 }),
  )
  collar.rotation.x = Math.PI / 2
  collar.position.z = 5.6
  const indicator = new Mesh(
    new CylinderGeometry(0.35, 0.35, 0.75, 12),
    new MeshBasicMaterial({ color: '#192745' }),
  )
  indicator.rotation.x = Math.PI / 2
  indicator.position.z = 0.42
  nozzle.add(body, collar, indicator)
  root.add(nozzle)
  const tip = new Vector3()
  function set(display: PathDisplay) {
    const { mode, hidden } = display
    const end = Math.max(0, Math.min(count, display.end))
    const start = Math.max(0, Math.min(end, display.start))
    const fraction = Math.max(0, Math.min(1, display.fraction))
    const last = Math.max(0, end - 1)
    uniforms.uColorMode.value = mode === 'feature' ? 0 : mode === 'material' ? 1 : 2
    for (let i = 0; i < roles.length; i++) uniforms.uVisible.value[i] = hidden.includes(i) ? 0 : 1
    showCompleted(start, end > start && fraction < 1 ? last : end)
    partial.visible = end > start && fraction > 0 && fraction < 1
    partial.geometry.instanceCount = partial.visible ? 1 : 0
    if (partial.visible) {
      const a = active.array
      for (let i = 0; i < 6; i++) a[i] = motion.positions[last * 6 + i]
      a[6] = fraction
      a[7] = motion.roles[last]
      a[8] = motion.widths[last]
      a[9] = motion.heights[last]
      a[10] = motion.speeds[last]
      active.needsUpdate = true
    }
    nozzle.visible = display.nozzle && count > 0
    if (count)
      nozzle.position
        .fromArray(motion.positions, last * 6)
        .lerp(tip.fromArray(motion.positions, last * 6 + 3), end ? fraction : 0)
  }
  return { root, set, maxSpeed }
}
