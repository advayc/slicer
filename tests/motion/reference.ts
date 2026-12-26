import type { Toolpaths } from '@muon3d/slicer-engine-protocol'
import { Role, type Motion } from '../../src/motion/model.ts'

// The D8500 probes the bed between its last commanded Z and G92. Orca's
// GCodeProcessor cannot observe the probe, so it keeps the *pre-probe*
// Z as the physical reference of the reset. Its first segment starts at
// the layer marker, then all endpoints use that old reference. Only the
// stock probe sequence warrants a coordinate change in the comparison.
function probeDatum(code: string) {
  if (!/^; printer_settings_id = M3D Enabler D8500 0\.4 nozzle\r?$/m.test(code)) return 0
  const body = code.slice(code.indexOf('; EXECUTABLE_BLOCK_START'), code.indexOf(';LAYER_CHANGE'))
  const start = body
    .split('\n')
    .map((s) => s.split(';', 1)[0].trim())
    .filter((s) => s && !s.startsWith('M73 ')) // Progress reports vary with the job.
    .join('\n')
  const probe = /^G1 Z(0\.25) F1000\nG30\nM420 S1\nG92 Z(-0\.25)$/m.exec(start)
  if (!probe) throw new Error('Recheck the D8500 probe sequence before comparing Z coordinates.')
  return Number(probe[1]) - Number(probe[2])
}

// Orca's internal GCodeProcessor includes startup purges and calibration
// under Custom. The web preview covers deposited print paths and travels
// between them. Compare only ordered deposition, including both XYZ endpoints.
export function checkExtrusions(motion: Motion, paths: Toolpaths | null, code: string) {
  if (!paths) throw new Error('The engine did not return reference toolpaths.')
  const datum = probeDatum(code)
  const { positions, roleIndex, count } = paths.extrusions
  let move = 0
  let matched = 0
  let maxError = 0
  for (let j = 0; j < count; j++) {
    if (paths.roles[roleIndex[j]].name === 'Custom') continue
    while (motion.roles[move] === Role.Travel) move++
    if (move >= motion.roles.length) throw new Error('Playback omitted extrusion ' + (matched + 1))
    for (let k = 0; k < 6; k++) {
      const shift = k === 5 || (k === 2 && matched > 0) ? datum : 0
      const error = Math.abs(positions[j * 6 + k] - shift - motion.positions[move * 6 + k])
      // The buffers are float32 and may round differently on large beds.
      if (!Number.isFinite(error) || error > 0.0002)
        throw new Error(
          'Extrusion differs from Orca by ' + error + ' mm at G-code line ' + motion.lines[move],
        )
      maxError = Math.max(maxError, error)
    }
    move++
    matched++
  }
  while (motion.roles[move] === Role.Travel) move++
  if (move !== motion.roles.length)
    throw new Error('Unexpected extrusion at G-code line ' + motion.lines[move])
  if (!matched) throw new Error('No reference print extrusions.')
  return { matched, maxError, datum }
}
