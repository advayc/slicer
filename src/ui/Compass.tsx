import type { Basis, ViewSide } from '../scene/viewport'
import type { XYZ } from '../model/plate'

type Props = { basis: Basis; look: (side: ViewSide) => void }
const faces: [ViewSide, number, number, number, number][] = [
  ['top', 3, 1, 2, 1],
  ['front', -2, 1, 3, 0.92],
  ['right', 1, 2, 3, 0.85],
  ['back', 2, -1, 3, 0.89],
  ['left', -1, -2, 3, 0.85],
  ['bottom', -3, 1, -2, 0.8],
]

export function Cube({ basis, look }: Props) {
  const axis = (n: number) => basis[Math.abs(n) - 1].map((v) => Math.sign(n) * v) as XYZ
  return (
    <div className="view-cube">
      <svg viewBox="-47 -47 94 94" aria-label="View orientation" role="group">
        {faces.map(([side, n, axisX, axisY, tint]) => {
          const [x, y, z] = axis(n)
          if (z < 0.001) return null
          const [a, b] = axis(axisX),
            [c, d] = axis(axisY)
          const transform = 'matrix(' + [a, -b, -c, d, x * 22, -y * 22].join(' ') + ')'
          const v = Math.round(tint * 249)
          return (
            <g
              key={side}
              role="button"
              tabIndex={0}
              aria-label={'View ' + side}
              onClick={() => look(side)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  look(side)
                }
              }}
              transform={transform}
            >
              <rect
                x="-22"
                y="-22"
                width="44"
                height="44"
                rx="2"
                stroke="#97a5b8"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                fill={'rgb(' + v + ',' + (v + 3) + ',' + (v + 6) + ')'}
              />
              <text x="0" y="3" textAnchor="middle">
                {side.toUpperCase()}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export function Axes({ basis, look }: Props) {
  const axes: { vec: XYZ; label: string; side: ViewSide; color: string }[] = [
    { vec: basis[0], label: 'X', side: 'right', color: '#df5254' },
    { vec: basis[1], label: 'Y', side: 'back', color: '#2a9f75' },
    { vec: basis[2], label: 'Z', side: 'top', color: '#3474e6' },
  ]
  return (
    <svg className="axis-widget" viewBox="-49 -49 98 98" aria-hidden>
      {axes
        .sort((a, b) => a.vec[2] - b.vec[2])
        .map(({ vec: [x, y, z], label, side, color }) => {
          if (Math.abs(z) > 0.98) return null
          return (
            <g key={label} onClick={() => look(side)} stroke={color} fill={color}>
              <path d={'M0 0 L' + 30 * x + ' ' + -30 * y} strokeWidth="2" strokeLinecap="round" />
              <circle cx={30 * x} cy={-30 * y} r="2.5" stroke="none" />
              <text
                x={42 * x}
                y={-42 * y + 4}
                stroke="none"
                fontSize="11"
                textAnchor="middle"
                fontWeight="650"
              >
                {label}
              </text>
            </g>
          )
        })}
      <circle r="3" fill="#64728b" />
    </svg>
  )
}
