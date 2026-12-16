import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { db, balances, myShare } from '../db'
import { eventsOn } from '../lib/recurrence'
import { addMonths, monthKey, monthLabel, today, yen } from '../lib/util'

export default function Home() {
  const txns = (useLiveQuery(() => db.txns.toArray(), []) ?? []).filter((t) => !t.deleted)
  const events = (useLiveQuery(() => db.events.toArray(), []) ?? []).filter((e) => !e.deleted)
  const cats = useLiveQuery(() => db.categories.toArray(), []) ?? []
  const people = (useLiveQuery(() => db.people.toArray(), []) ?? []).filter((p) => !p.deleted)
  const settlements = (useLiveQuery(() => db.settlements.toArray(), []) ?? []).filter((s) => !s.deleted)

  const cur = monthKey(today())
  const sum = (m: string, kind: 'income' | 'expense') =>
    txns.filter((t) => t.kind === kind && monthKey(t.date) === m).reduce((a, t) => a + myShare(t), 0)

  const income = sum(cur, 'income')
  const expense = sum(cur, 'expense')

  const series = useMemo(
    () =>
      Array.from({ length: 6 }, (_, i) => {
        const m = addMonths(cur, i - 5)
        return { name: `T${Number(m.slice(5))}`, full: monthLabel(m), Thu: sum(m, 'income'), Chi: sum(m, 'expense') }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [txns, cur],
  )

  const catMap = new Map(cats.map((c) => [c.id, c]))
  const todays = eventsOn(events, today())
  const bal = balances(txns, settlements)
  const debts = Object.entries(bal).filter(([id, v]) => v !== 0 && people.some((p) => p.id === id))

  // top danh mục chi tháng này
  const byCat = new Map<string, number>()
  for (const t of txns) if (t.kind === 'expense' && monthKey(t.date) === cur) byCat.set(t.categoryId, (byCat.get(t.categoryId) ?? 0) + myShare(t))
  const top = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)

  return (
    <div className="p-4 pb-28">
      <h1 className="text-xl font-bold m-0">Tổng quan</h1>

      <div className="card p-4 mt-3">
        <div className="muted text-xs">Còn lại tháng {Number(cur.slice(5))}</div>
        <div className={`text-3xl font-extrabold ${income - expense < 0 ? 'bad' : ''}`}>{yen(income - expense)}</div>
        <div className="flex gap-6 mt-2 text-sm">
          <div><span className="muted">Thu </span><b className="good">{yen(income)}</b></div>
          <div><span className="muted">Chi </span><b className="bad">{yen(expense)}</b></div>
        </div>
      </div>

      {debts.length > 0 && (
        <div className="card p-3 mt-3 text-sm">
          {debts.map(([id, v]) => {
            const name = people.find((p) => p.id === id)?.name
            return <div key={id}>{v > 0 ? <>{name} nợ bạn <b className="good">{yen(v)}</b></> : <>Bạn nợ {name} <b className="bad">{yen(-v)}</b></>}</div>
          })}
        </div>
      )}

      <div className="card p-3 mt-3">
        <div className="font-semibold mb-2">Lịch hôm nay</div>
        {todays.length === 0 && <div className="muted text-sm">Không có lịch trình.</div>}
        {todays.map((e) => (
          <div key={e.id} className="flex items-center gap-2 py-1">
            <span className="dot" style={{ background: e.color || catMap.get(e.categoryId)?.color || '#64748b' }} />
            <span className="muted text-xs w-20">{e.allDay ? 'Cả ngày' : e.startTime}</span>
            <span className="truncate">{e.title}</span>
          </div>
        ))}
      </div>

      <div className="card p-3 mt-3">
        <div className="font-semibold mb-2">Thu / Chi 6 tháng gần nhất</div>
        <div style={{ height: 200 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={series} margin={{ left: -10, right: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
              <Tooltip labelFormatter={(_, p) => p?.[0]?.payload?.full ?? ''} formatter={(v) => yen(Number(v))} contentStyle={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 10 }} />
              <Bar dataKey="Thu" fill="#0f9d74" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Chi" fill="#f97316" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {top.length > 0 && (
        <div className="card p-3 mt-3">
          <div className="font-semibold mb-2">Chi nhiều nhất tháng này</div>
          {top.map(([id, v]) => (
            <div key={id} className="py-1">
              <div className="flex justify-between text-sm">
                <span>{catMap.get(id)?.icon} {catMap.get(id)?.name}</span><b>{yen(v)}</b>
              </div>
              <div style={{ height: 6, borderRadius: 3, background: 'var(--line)', marginTop: 4 }}>
                <div style={{ width: `${(v / top[0][1]) * 100}%`, height: 6, borderRadius: 3, background: catMap.get(id)?.color }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
