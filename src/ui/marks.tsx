import { useId } from 'react'

export function Mark() {
  return (
    <svg width="34" height="34" viewBox="0 0 34 34" fill="none" aria-hidden className="brand-mark">
      <path
        d="M2.5 21.2 17 28.7 31.5 21.2"
        stroke="#183FAE"
        strokeWidth="4.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2.5 14.6 17 22.1 31.5 14.6"
        stroke="#245BEC"
        strokeWidth="4.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2.4 8.6a1.3 1.3 0 0 0 0 2.3l13.4 6.8a2.6 2.6 0 0 0 2.4 0l13.4-6.8a1.3 1.3 0 0 0 0-2.3L18.2 1.9a2.7 2.7 0 0 0-2.4 0Z"
        fill="#397BFF"
      />
    </svg>
  )
}

export function ImportMark() {
  return (
    <svg className="import-mark" width="82" height="82" viewBox="0 0 88 88" fill="none" aria-hidden>
      <path d="m10 60 34 17 34-17-34-17Z" fill="#4483FF" opacity=".13" />
      <path
        d="M13 54 44 69.5 75 54M44 70v6"
        stroke="#729EFF"
        strokeWidth="1.6"
        strokeDasharray="3 4"
        strokeLinecap="round"
      />
      <path d="m44 7 27 14v31L44 66 17 52V21Z" fill="#BFD9FF" />
      <path d="M44 7 17 21l27 14 27-14Z" fill="#F2F8FF" />
      <path d="M44 35 17 21v31l27 14Z" fill="#DCEAFF" />
      <path
        d="m44 7 27 14v31L44 66 17 52V21Zm0 59V35M17.5 21.5 44 35l26.5-13.5"
        stroke="#326EF1"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <circle cx="64" cy="56" r="16" fill="#2866EE" stroke="#F1F6FF" strokeWidth="3" />
      <path
        d="M64 63V49m-6 6 6-6 6 6"
        stroke="white"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function Spool({ color }: { color: string }) {
  const id = useId()
  return (
    <svg viewBox="0 0 54 54" width="46" height="46" aria-hidden className="spool">
      <defs>
        <linearGradient id={id + 'coil'} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#181828" stopOpacity=".17" />
          <stop offset=".25" stopColor="#fff" stopOpacity=".32" />
          <stop offset=".5" stopColor="#fff" stopOpacity="0" />
          <stop offset=".83" stopColor="#151522" stopOpacity=".28" />
          <stop offset="1" stopColor="#151522" stopOpacity=".5" />
        </linearGradient>
        <linearGradient id={id + 'rim'} x1="0" x2=".6" y1="0" y2="1">
          <stop offset="0" stopColor="#828B97" />
          <stop offset=".46" stopColor="#3C424B" />
          <stop offset="1" stopColor="#171B23" />
        </linearGradient>
      </defs>
      <g transform="rotate(-20 27 27)">
        <ellipse cx="15" cy="27" rx="10" ry="21" fill={'url(#' + id + 'rim)'} />
        <ellipse cx="16.5" cy="27" rx="10" ry="21" fill="#262A31" />
        <path d="M16 10H37V44H16C4 44 4 10 16 10" fill={color} />
        <path d="M16 10H37V44H16C4 44 4 10 16 10" fill={'url(#' + id + 'coil)'} />
        {Array.from({ length: 16 }, (_, i) => (
          <path
            key={i}
            d={'M' + (16 + 1.42 * i) + ' 10c-11 0-11 34 0 34'}
            fill="none"
            stroke="#1a1e28"
            strokeOpacity=".22"
            strokeWidth=".55"
          />
        ))}
        <ellipse cx="37" cy="27" rx="10.5" ry="21" fill="#202630" />
        <ellipse
          cx="39"
          cy="27"
          rx="10.5"
          ry="21"
          fill={'url(#' + id + 'rim)'}
          stroke="#343A45"
          strokeWidth=".7"
        />
        <ellipse cx="39" cy="27" rx="7.3" ry="15" fill="none" stroke="#939BA8" strokeOpacity=".35" />
        <ellipse cx="39" cy="27" rx="4" ry="8" fill="#181B22" stroke="#818798" strokeWidth="1" />
        <ellipse cx="40" cy="27" rx="2.65" ry="6.5" fill="#E0E5EC" />
      </g>
    </svg>
  )
}

export function InfillIcon({ type }: { type: string }) {
  const id = useId()
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      aria-hidden
    >
      <defs>
        <clipPath id={id}>
          <rect x="2" y="2" width="16" height="16" rx="2" />
        </clipPath>
      </defs>
      <rect x="2" y="2" width="16" height="16" rx="2" />
      <g clipPath={'url(#' + id + ')'}>
        {type === 'gyroid' ? (
          [4, 10, 16].map((y) => <path key={y} d={'M0 ' + y + 'q3 -5 6 0t6 0t6 0t6 0'} />)
        ) : type === 'concentric' ? (
          <>
            <rect x="5.5" y="5.5" width="9" height="9" rx="1" />
            <rect x="9" y="9" width="2" height="2" />
          </>
        ) : (
          <g transform={'rotate(' + (type === 'grid' ? 0 : 45) + ' 10 10)'}>
            <path d="M-4 4h28M-4 10h28M-4 16h28" />
            {!['rectilinear', 'line'].includes(type) && <path d="M4 -4v28M10 -4v28M16 -4v28" />}
          </g>
        )}
      </g>
    </svg>
  )
}
