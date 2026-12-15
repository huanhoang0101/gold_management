import type { ReactNode } from 'react'

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-lg font-bold m-0">{title}</h2>
          <button className="btn ghost small" onClick={onClose}>Đóng</button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function MonthNav({ label, onPrev, onNext }: { label: string; onPrev: () => void; onNext: () => void }) {
  return (
    <div className="flex items-center justify-between my-2">
      <button className="btn ghost small" onClick={onPrev} aria-label="Tháng trước">‹</button>
      <div className="font-bold">{label}</div>
      <button className="btn ghost small" onClick={onNext} aria-label="Tháng sau">›</button>
    </div>
  )
}

export const COLOR_CHOICES = [
  '#4f46e5', '#0ea5e9', '#14b8a6', '#0f9d74', '#84cc16', '#f59e0b',
  '#f97316', '#e5484d', '#ec4899', '#8b5cf6', '#64748b',
]

export function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {COLOR_CHOICES.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={c}
          onClick={() => onChange(c)}
          style={{
            width: 30, height: 30, borderRadius: '50%', background: c, cursor: 'pointer',
            border: value === c ? '3px solid var(--fg)' : '2px solid transparent',
          }}
        />
      ))}
    </div>
  )
}
