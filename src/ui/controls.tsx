import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { ChevronDown, Minus, Plus, X } from 'lucide-react'

export function IconButton({
  label,
  children,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label} className={'icon-btn ' + className} {...props}>
      {children}
    </button>
  )
}
export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      className="toggle"
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  )
}

export function Dialog({
  title,
  children,
  close,
  className = '',
}: {
  title: string
  children: ReactNode
  close: () => void
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    const field = el.querySelector<HTMLElement>('[data-autofocus]')
    field?.focus()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={className}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="dialog-shell">
        <div className="dialog-head">
          <h2 id={titleId}>{title}</h2>
          <IconButton label="Close" onClick={close}>
            <X />
          </IconButton>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function Select({
  label,
  value,
  onChange,
  children,
  icon,
  className = '',
}: {
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
  icon?: ReactNode
  className?: string
}) {
  return (
    <div className={'select-control ' + className + (icon ? ' with-icon' : '')}>
      {icon && <span className="select-icon">{icon}</span>}
      <select value={value} aria-label={label} title={label} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
      <ChevronDown size={15} aria-hidden />
    </div>
  )
}
export function NumberField({
  label,
  value,
  onChange,
  min = -10000,
  max = 10000,
  unit = '',
  step = 1,
  decimals,
  stepper = false,
  className = '',
}: {
  label: string
  value: number
  onChange: (n: number) => void
  min?: number
  max?: number
  unit?: string
  step?: number
  decimals?: number
  stepper?: boolean
  className?: string
}) {
  const show = (n: number) =>
    Number.isFinite(n) ? (decimals != null ? n.toFixed(decimals) : String(+n.toFixed(4))) : ''
  const [draft, setDraft] = useState<string>()
  const [bad, setBad] = useState(false)
  const normalize = (raw: number) => {
    const n = step === 1 ? Math.round(raw) : +raw.toFixed(5)
    return Math.max(min, Math.min(max, n))
  }
  function commit() {
    if (draft == null) return
    const raw = Number(draft)
    if (draft.trim() && Number.isFinite(raw)) {
      const n = normalize(raw)
      if (n !== value) onChange(n)
    }
    setDraft(undefined)
    setBad(false)
  }
  const minus = () => onChange(normalize(value - step))
  const plus = () => onChange(normalize(value + step))
  return (
    <div className={'number-control ' + className + (stepper ? ' stepper' : '') + (bad ? ' invalid' : '')}>
      {stepper && (
        <button type="button" aria-label={'Decrease ' + label} disabled={value <= min} onClick={minus}>
          <Minus />
        </button>
      )}
      <input
        aria-label={label}
        aria-invalid={bad}
        type="number"
        step={step}
        min={min}
        max={max}
        inputMode="decimal"
        title={label + ' (' + min + '–' + max + (unit ? ' ' + unit : '') + ')'}
        value={draft ?? show(value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={commit}
        onChange={(e) => {
          const v = e.target.value
          setDraft(v)
          setBad(!v || Number(v) < min || Number(v) > max)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          }
          if (e.key === 'Escape') {
            const field = e.currentTarget
            e.preventDefault()
            e.stopPropagation()
            setDraft(undefined)
            setBad(false)
            requestAnimationFrame(() => {
              if (document.activeElement === field) field.blur()
            })
          }
        }}
      />
      {unit && <span>{unit}</span>}
      {stepper && (
        <button type="button" aria-label={'Increase ' + label} disabled={value >= max} onClick={plus}>
          <Plus />
        </button>
      )}
      {bad && (
        <span className="range-hint" role="status">
          {min}–{max} {unit}
        </span>
      )}
    </div>
  )
}

export function Menu({
  button,
  children,
  className = '',
  label,
  disabled = false,
}: {
  button: ReactNode
  children: ReactNode
  className?: string
  label: string
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  return (
    <div
      ref={root}
      className={'menu ' + className}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          setOpen(false)
          trigger.current?.focus()
        }
        if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
          e.preventDefault()
          setOpen(true)
          const delta = e.key === 'ArrowDown' ? 1 : -1
          requestAnimationFrame(() => {
            const options = Array.from(
              root.current?.querySelectorAll<HTMLButtonElement>('.menu-options button:enabled') ?? [],
            )
            const i = options.indexOf(document.activeElement as HTMLButtonElement)
            options[
              i === -1 ? (delta > 0 ? 0 : options.length - 1) : (i + delta + options.length) % options.length
            ]?.focus()
          })
        }
      }}
    >
      <button
        type="button"
        className="menu-trigger"
        ref={trigger}
        aria-label={label}
        aria-expanded={open}
        disabled={disabled}
        onClick={(event) => {
          // WebKit does not focus buttons on pointer activation. Keep Escape
          // and the arrow keys scoped to the menu on every platform.
          if (!open) event.currentTarget.focus({ preventScroll: true })
          setOpen(!open)
        }}
      >
        {button}
      </button>
      {open && (
        <div
          className="menu-options"
          onClick={(e) => {
            if ((e.target as Element).closest('button')) setOpen(false)
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}

export function DownloadLink({ path, children }: { path: string; children: ReactNode }) {
  return (
    <a href={import.meta.env.BASE_URL + path} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}
