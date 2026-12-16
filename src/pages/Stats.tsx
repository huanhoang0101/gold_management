import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { db, myShare } from '../db'
import { MonthNav } from '../components/Sheet'
import { addMonths, monthKey, monthLabel, today, yen } from '../lib/util'

export default function Stats() {
  const [range, setRange] = useState<6 | 12>(6)
  const [sel, setSel] = useState(monthKey(today()))
  const [view, setView] = useState<'expense' | 'income'>('expense')

  const txns = (useLiveQuery(() => db.txns.toArray(), []) ?? []).filter((t) => !t.deleted)
  const cats = useLiveQuery(() => db.categories.toArray(), []) ?? []
  const catMap = useMemo(() => new Map(cats.map((c) => [c.id, c])), [cats])

  const cur = monthKey(today())
  const months = Array.from({ length: range }, (_, i) => addMonths(cur, i - (range - 1)))
  const total = (m: string, k: 'income' | 'expense') =>
    txns.filter((t) => t.kind === k && monthKey(t.date) === m).reduce((a, t) => a + myShare(t), 0)

  const rows = months.map((m) => ({ m, name: `T${Number(m.slice(5))}`, full: monthLabel(m), Thu: total(m, 'income'), Chi: total(m, 'expense') }))
  const sumIn = rows.reduce((a, r) => a + r.Thu, 0)
  const sumOut = rows.reduce((a, r) => a + r.Chi, 0)

  const byCat = new Map<string, number>()
  for (const t of txns) if (t.kind === view && monthKey(t.date) === sel) byCat.set(t.categoryId, (byCat.get(t.categoryId) ?? 0) + myShare(t))
  const list = [...byCat.entries()].sort((a, b) => b[1] - a[1])
  const listTotal = list.reduce((a, [, v]) => a + v, 0)

  return (
    <div className="p-4 pb-28">
      <h1 className="text-xl font-bold m-0">Thống kê</h1>
      <div className="muted text-xs">Chỉ tính phần của riêng bạn (khoản chia tiền chỉ tính phần bạn chịu).</div>

      <div className="flex gap-2 mt-3">
        {([6, 12] as const).map((r) => <button key={r} className={`chip ${range === r ? 'on' : ''}`} onClick={() => setRange(r)}>{r} tháng</button>)}
      </div>

      <div className="card p-3 mt-3">
        <div style={{ height: 220 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ left: -10, right: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
              <Tooltip labelFormatter={(_, p) => p?.[0]?.payload?.full ?? ''} formatter={(v) => yen(Number(v))} contentStyle={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 10 }} />
              <Legend />
              <Bar dataKey="Thu" fill="#0f9d74" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Chi" fill="#f97316" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="card mt-3" style={{ overflow: 'hidden' }}>
        <div className="flex p-3 text-xs muted" style={{ borderBottom: '1px solid var(--line)' }}>
          <div style={{ flex: 1.3 }}>Tháng</div><div style={{ flex: 1, textAlign: 'right' }}>Thu</div>
          <div style={{ flex: 1, textAlign: 'right' }}>Chi</div><div style={{ flex: 1, textAlign: 'right' }}>Còn lại</div>
        </div>
        {[...rows].reverse().map((r) => (
          <button key={r.m} onClick={() => setSel(r.m)} className="w-full flex p-3 text-sm bg-transparent border-0 cursor-pointer text-left"
            style={{ color: 'inherit', borderBottom: '1px solid var(--line)', background: sel === r.m ? 'color-mix(in srgb, var(--accent) 12%, transparent)' : 'transparent' }}>
            <div style={{ flex: 1.3 }}>{r.full}</div>
            <div style={{ flex: 1, textAlign: 'right' }} className="good">{yen(r.Thu)}</div>
            <div style={{ flex: 1, textAlign: 'right' }}>{yen(r.Chi)}</div>
            <div style={{ flex: 1, textAlign: 'right' }} className={r.Thu - r.Chi < 0 ? 'bad' : ''}><b>{yen(r.Thu - r.Chi)}</b></div>
          </button>
        ))}
        <div className="flex p-3 text-sm font-bold">
          <div style={{ flex: 1.3 }}>Tổng</div><div style={{ flex: 1, textAlign: 'right' }}>{yen(sumIn)}</div>
          <div style={{ flex: 1, textAlign: 'right' }}>{yen(sumOut)}</div><div style={{ flex: 1, textAlign: 'right' }}>{yen(sumIn - sumOut)}</div>
        </div>
      </div>

      <MonthNav label={monthLabel(sel)} onPrev={() => setSel(addMonths(sel, -1))} onNext={() => setSel(addMonths(sel, 1))} />
      <div className="flex gap-2 mb-2">
        <button className={`chip ${view === 'expense' ? 'on' : ''}`} onClick={() => setView('expense')}>Chi theo danh mục</button>
        <button className={`chip ${view === 'income' ? 'on' : ''}`} onClick={() => setView('income')}>Thu theo danh mục</button>
      </div>
      <div className="card p-3">
        {list.length === 0 && <div className="muted text-sm">Không có dữ liệu trong tháng này.</div>}
        {list.map(([id, v]) => (
          <div key={id} className="py-2">
            <div className="flex justify-between text-sm">
              <span>{catMap.get(id)?.icon} {catMap.get(id)?.name ?? 'Đã xóa'}</span>
              <span><b>{yen(v)}</b> <span className="muted">({Math.round((v / listTotal) * 100)}%)</span></span>
            </div>
            <div style={{ height: 8, borderRadius: 4, background: 'var(--line)', marginTop: 4 }}>
              <div style={{ width: `${(v / list[0][1]) * 100}%`, height: 8, borderRadius: 4, background: catMap.get(id)?.color ?? '#64748b' }} />
            </div>
          </div>
        ))}
        {list.length > 0 && <div className="flex justify-between pt-2 text-sm font-bold" style={{ borderTop: '1px solid var(--line)' }}><span>Tổng</span><span>{yen(listTotal)}</span></div>}
      </div>
    </div>
  )
}
