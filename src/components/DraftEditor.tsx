import { useState } from 'react'
import { db, upsert, type Category } from '../db'
import type { Draft, EventDraft, TxnDraft } from '../lib/parser'
import { validateDraft } from '../lib/proposals'
import { toInt, WEEKDAY_SHORT } from '../lib/util'
import { COLOR_CHOICES, Sheet } from './Sheet'

export function DraftEditor({ draft, cats, onSave, onClose }: { draft: Draft; cats: Category[]; onSave: (d: Draft) => void; onClose: () => void }) {
  return (
    <Sheet title="Sửa thẻ đề xuất" onClose={onClose}>
      {draft.type === 'txn'
        ? <TxnEditor d={draft} cats={cats} onSave={onSave} />
        : <EventEditor d={draft} cats={cats} onSave={onSave} />}
    </Sheet>
  )
}

function TxnEditor({ d, cats, onSave }: { d: TxnDraft; cats: Category[]; onSave: (d: Draft) => void }) {
  const [kind, setKind] = useState(d.kind)
  const [amount, setAmount] = useState(String(d.amount))
  const [categoryId, setCategoryId] = useState(d.categoryId)
  const [date, setDate] = useState(d.date)
  const [note, setNote] = useState(d.note)
  const [split, setSplit] = useState(Object.keys(d.shares ?? {}).some((k) => k !== 'me'))
  const [rows, setRows] = useState<{ name: string; amount: string }[]>(
    Object.entries(d.shares ?? {}).map(([name, a]) => ({ name, amount: String(a) })),
  )
  const [paidBy, setPaidBy] = useState(d.paidBy)
  const [error, setError] = useState('')

  const total = toInt(amount)
  const kindCats = cats.filter((c) => c.kind === kind)
  const label = (n: string) => (n === 'me' ? 'Tôi' : n)

  const equal = () => {
    if (!rows.length || !total) return
    const base = Math.floor(total / rows.length)
    let extra = total - base * rows.length
    setRows(rows.map((r) => ({ ...r, amount: String(base + (extra-- > 0 ? 1 : 0)) })))
  }

  const save = () => {
    let shares: Record<string, number> = {}
    let pb = 'me'
    if (kind === 'expense') {
      if (split) {
        for (const r of rows) {
          const nm = r.name.trim() || 'Bạn'
          shares[nm === 'Tôi' ? 'me' : nm] = (shares[nm === 'Tôi' ? 'me' : nm] ?? 0) + toInt(r.amount)
        }
        pb = paidBy === 'Tôi' ? 'me' : paidBy
      } else shares = { me: total }
    }
    const out: TxnDraft = { ...d, kind, amount: total, categoryId, date, note: note.trim(), shares, paidBy: pb }
    const err = validateDraft(out)
    if (err) return setError(err)
    onSave(out)
  }

  return (
    <>
      <div className="flex gap-2">
        <button className={`chip ${kind === 'expense' ? 'on' : ''}`} onClick={() => { setKind('expense'); setCategoryId('') }}>Chi tiêu</button>
        <button className={`chip ${kind === 'income' ? 'on' : ''}`} onClick={() => { setKind('income'); setCategoryId(''); setSplit(false) }}>Thu nhập</button>
      </div>
      <label className="label">Số tiền (¥)</label>
      <input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <label className="label">Danh mục</label>
      <div className="flex flex-wrap gap-2">
        {kindCats.map((c) => <button key={c.id} className={`chip ${categoryId === c.id ? 'on' : ''}`} onClick={() => setCategoryId(c.id)}>{c.icon} {c.name}</button>)}
      </div>
      <label className="label">Ngày</label>
      <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      <label className="label">Ghi chú</label>
      <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />

      {kind === 'expense' && (
        <div className="card p-3 mt-4">
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" checked={split} onChange={(e) => {
              setSplit(e.target.checked)
              if (e.target.checked && rows.length < 2) setRows([{ name: 'me', amount: '0' }, { name: 'Bạn', amount: '0' }])
            }} /> Chia tiền với bạn bè
          </label>
          {split && (
            <>
              {rows.map((r, i) => (
                <div key={i} className="flex gap-2 mt-2 items-center">
                  <input className="input" style={{ flex: 1.2 }} value={label(r.name)} disabled={r.name === 'me'}
                    onChange={(e) => { const n = [...rows]; n[i] = { ...r, name: e.target.value }; setRows(n) }} />
                  <input className="input" style={{ flex: 1 }} inputMode="numeric" value={r.amount}
                    onChange={(e) => { const n = [...rows]; n[i] = { ...r, amount: e.target.value }; setRows(n) }} />
                  {r.name !== 'me' && <button className="btn ghost small" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>}
                </div>
              ))}
              <div className="flex gap-2 mt-3">
                <button className="btn ghost small" onClick={() => setRows([...rows, { name: '', amount: '0' }])}>+ Thêm người</button>
                <button className="btn ghost small" onClick={equal}>Chia đều</button>
              </div>
              <label className="label">Ai trả tiền?</label>
              <div className="flex flex-wrap gap-2">
                {rows.map((r) => {
                  const key = r.name
                  return <button key={key} className={`chip ${paidBy === key ? 'on' : ''}`} onClick={() => setPaidBy(key)}>{label(key) || '...'}</button>
                })}
              </div>
            </>
          )}
        </div>
      )}
      {error && <div className="bad mt-3 text-sm">{error}</div>}
      <button className="btn w-full mt-5" onClick={save}>Xong</button>
    </>
  )
}

function EventEditor({ d, cats, onSave }: { d: EventDraft; cats: Category[]; onSave: (d: Draft) => void }) {
  const [v, setV] = useState(d)
  const [error, setError] = useState('')
  const set = <K extends keyof EventDraft>(k: K, val: EventDraft[K]) => setV((x) => ({ ...x, [k]: val }))
  const evCats = cats.filter((c) => c.kind === 'event')
  const toggleDay = (w: number) =>
    set('repeat', { ...v.repeat, weekdays: v.repeat.weekdays.includes(w) ? v.repeat.weekdays.filter((x) => x !== w) : [...v.repeat.weekdays, w] })

  const save = () => {
    const err = validateDraft(v)
    if (err) return setError(err)
    onSave(v)
  }

  return (
    <>
      <label className="label">Tên</label>
      <input className="input" value={v.title} onChange={(e) => set('title', e.target.value)} />
      <label className="label">Loại</label>
      <div className="flex flex-wrap gap-2">
        {evCats.map((c) => <button key={c.id} className={`chip ${v.categoryId === c.id ? 'on' : ''}`} onClick={() => set('categoryId', c.id)}>{c.icon} {c.name}</button>)}
        <button className="chip" onClick={async () => {
          const name = prompt('Tên loại lịch trình mới')?.trim()
          if (!name) return
          const color = COLOR_CHOICES[Math.floor(Math.random() * COLOR_CHOICES.length)]
          set('categoryId', await upsert(db.categories, { name, kind: 'event', color, icon: '📌' }))
        }}>+ Loại mới</button>
      </div>
      <label className="label">Ngày</label>
      <input className="input" type="date" value={v.date} onChange={(e) => set('date', e.target.value)} />
      <label className="flex items-center gap-2 mt-3"><input type="checkbox" checked={v.allDay} onChange={(e) => set('allDay', e.target.checked)} /> Cả ngày</label>
      {!v.allDay && (
        <div className="flex gap-2">
          <div className="flex-1"><label className="label">Bắt đầu</label><input className="input" type="time" value={v.startTime} onChange={(e) => set('startTime', e.target.value)} /></div>
          <div className="flex-1"><label className="label">Kết thúc</label><input className="input" type="time" value={v.endTime} onChange={(e) => set('endTime', e.target.value)} /></div>
        </div>
      )}
      <label className="label">Địa điểm</label>
      <input className="input" value={v.location} onChange={(e) => set('location', e.target.value)} />
      <label className="label">Ghi chú</label>
      <input className="input" value={v.note} onChange={(e) => set('note', e.target.value)} />
      <label className="label">Lặp lại</label>
      <div className="flex gap-2">
        {([['none', 'Không lặp'], ['daily', 'Hàng ngày'], ['weekly', 'Hàng tuần']] as const).map(([k, n]) => (
          <button key={k} className={`chip ${v.repeat.freq === k ? 'on' : ''}`} onClick={() => set('repeat', { ...v.repeat, freq: k })}>{n}</button>
        ))}
      </div>
      {v.repeat.freq === 'weekly' && (
        <div className="flex gap-1 mt-2">
          {[1, 2, 3, 4, 5, 6, 0].map((w) => (
            <button key={w} className={`chip ${v.repeat.weekdays.includes(w) ? 'on' : ''}`} style={{ padding: '6px 9px' }} onClick={() => toggleDay(w)}>{WEEKDAY_SHORT[w]}</button>
          ))}
        </div>
      )}
      {error && <div className="bad mt-3 text-sm">{error}</div>}
      <button className="btn w-full mt-5" onClick={save}>Xong</button>
    </>
  )
}
