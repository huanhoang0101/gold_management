import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, upsert, softDelete, type EventItem, type Category } from '../db'
import { Sheet, MonthNav, ColorPicker, COLOR_CHOICES } from '../components/Sheet'
import { eventsOn } from '../lib/recurrence'
import { LEAD_CHOICES } from '../lib/notify'
import { addDays, addMonths, dayLabel, monthKey, monthLabel, parseYmd, today, ymd, WEEKDAY_SHORT } from '../lib/util'

export default function CalendarPage() {
  const [month, setMonth] = useState(monthKey(today()))
  const [selected, setSelected] = useState(today())
  const [editing, setEditing] = useState<EventItem | 'new' | null>(null)
  const [choose, setChoose] = useState<EventItem | null>(null) // sự kiện lặp: hỏi sửa một lần hay cả chuỗi
  const [occ, setOcc] = useState<EventItem | null>(null)

  const cats = useLiveQuery(() => db.categories.toArray(), []) ?? []
  const events = (useLiveQuery(() => db.events.toArray(), []) ?? []).filter((e) => !e.deleted)
  const catMap = useMemo(() => new Map(cats.map((c) => [c.id, c])), [cats])
  const colorOf = (e: EventItem) => e.color || catMap.get(e.categoryId)?.color || '#64748b'

  // lưới tháng, tuần bắt đầu từ Thứ Hai
  const first = `${month}-01`
  const start = addDays(first, -((parseYmd(first).getDay() + 6) % 7))
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i))
  const rows = cells.slice(35).every((d) => monthKey(d) !== month) ? 5 : 6
  const shown = cells.slice(0, rows * 7)

  const dayEvents = eventsOn(events, selected)

  return (
    <div className="p-4 pb-32">
      <h1 className="text-xl font-bold m-0">Lịch</h1>
      <MonthNav label={monthLabel(month)} onPrev={() => setMonth(addMonths(month, -1))} onNext={() => setMonth(addMonths(month, 1))} />

      <div className="card p-2">
        <div className="grid grid-cols-7 text-center muted text-xs mb-1">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => <div key={d}>{WEEKDAY_SHORT[d]}</div>)}
        </div>
        <div className="grid grid-cols-7">
          {shown.map((d) => {
            const inMonth = monthKey(d) === month
            const evs = eventsOn(events, d)
            const isSel = d === selected
            return (
              <button
                key={d}
                onClick={() => { setSelected(d); if (!inMonth) setMonth(monthKey(d)) }}
                style={{
                  background: isSel ? 'color-mix(in srgb, var(--accent) 16%, transparent)' : 'transparent',
                  border: d === today() ? '1.5px solid var(--accent)' : '1.5px solid transparent',
                  borderRadius: 10, minHeight: 52, padding: '4px 0', color: 'inherit', opacity: inMonth ? 1 : 0.35, cursor: 'pointer',
                }}
              >
                <div className="text-sm">{parseYmd(d).getDate()}</div>
                <div className="flex justify-center gap-0.5 mt-1 flex-wrap px-1">
                  {evs.slice(0, 3).map((e) => <span key={e.id} className="dot" style={{ background: colorOf(e), width: 7, height: 7 }} />)}
                </div>
              </button>
            )
          })}
        </div>
      </div>

      <div className="muted text-xs mt-4 mb-1">{dayLabel(selected)}</div>
      {dayEvents.length === 0 && <div className="muted py-4">Không có lịch trình.</div>}
      <div className="flex flex-col gap-2">
        {dayEvents.map((e) => (
          <button
            key={e.id}
            onClick={() => (e.repeat.freq !== 'none' ? setChoose(e) : setEditing(e))}
            className="card text-left p-3 cursor-pointer"
            style={{ color: 'inherit', borderLeft: `6px solid ${colorOf(e)}` }}
          >
            <div className="font-semibold">{e.title}</div>
            <div className="muted text-xs">
              {e.allDay ? 'Cả ngày' : `${e.startTime} – ${e.endTime}`}
              {e.location && ` · 📍 ${e.location}`}
              {e.repeat.freq !== 'none' && ' · 🔁'}
            </div>
            {e.note && <div className="text-sm mt-1">{e.note}</div>}
          </button>
        ))}
      </div>

      <button className="fab" onClick={() => setEditing('new')} aria-label="Thêm lịch trình">+</button>
      {choose && (
        <Sheet title={choose.title} onClose={() => setChoose(null)}>
          <div className="muted text-sm mb-3">Lịch này lặp lại. Bạn muốn sửa phần nào?</div>
          <button className="btn w-full" onClick={() => { setOcc(choose); setChoose(null) }}>Chỉ lần này ({dayLabel(selected)})</button>
          <button className="btn ghost w-full mt-2" onClick={() => { setEditing(events.find((x) => x.id === choose.id) ?? choose); setChoose(null) }}>Cả chuỗi lặp</button>
        </Sheet>
      )}
      {occ && <OccForm ev={events.find((x) => x.id === occ.id) ?? occ} date={selected} onClose={() => setOcc(null)} />}
      {editing && (
        <EventForm
          ev={editing === 'new' ? null : editing}
          date={selected}
          cats={cats.filter((c) => !c.deleted && c.kind === 'event')}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}

/** Sửa riêng một lần của lịch lặp: không đụng tới các lần khác. */
function OccForm({ ev, date, onClose }: { ev: EventItem; date: string; onClose: () => void }) {
  const cur = { ...ev, ...(ev.overrides?.[date] ?? {}) }
  const [title, setTitle] = useState(cur.title)
  const [allDay, setAllDay] = useState(cur.allDay)
  const [startTime, setStartTime] = useState(cur.startTime)
  const [endTime, setEndTime] = useState(cur.endTime)
  const [location, setLocation] = useState(cur.location)
  const [note, setNote] = useState(cur.note)
  const [error, setError] = useState('')
  const hasOverride = !!ev.overrides?.[date]

  const setOverrides = async (o: EventItem['overrides']) => { await upsert(db.events, { ...ev, overrides: o }); onClose() }
  const save = async () => {
    if (!title.trim()) return setError('Nhập tên lịch trình.')
    if (!allDay && endTime < startTime) return setError('Giờ kết thúc phải sau giờ bắt đầu.')
    await setOverrides({ ...(ev.overrides ?? {}), [date]: { title: title.trim(), allDay, startTime, endTime, location: location.trim(), note: note.trim() } })
  }
  const restore = async () => {
    const { [date]: _drop, ...rest } = ev.overrides ?? {}
    await setOverrides(Object.keys(rest).length ? rest : undefined)
  }
  const removeOne = async () => {
    if (!confirm(`Chỉ xóa lần ngày ${dayLabel(date)}?`)) return
    const { [date]: _drop, ...rest } = ev.overrides ?? {}
    await upsert(db.events, { ...ev, exceptions: [...ev.exceptions, date], overrides: Object.keys(rest).length ? rest : undefined })
    onClose()
  }

  return (
    <Sheet title={`Chỉ lần ${dayLabel(date)}`} onClose={onClose}>
      <div className="muted text-xs mb-1">Các lần khác của chuỗi giữ nguyên.</div>
      <label className="label">Tên</label>
      <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
      <label className="flex items-center gap-2 mt-3"><input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> Cả ngày</label>
      {!allDay && (
        <div className="flex gap-2">
          <div className="flex-1"><label className="label">Bắt đầu</label><input className="input" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></div>
          <div className="flex-1"><label className="label">Kết thúc</label><input className="input" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} /></div>
        </div>
      )}
      <label className="label">Địa điểm</label>
      <input className="input" value={location} onChange={(e) => setLocation(e.target.value)} />
      <label className="label">Ghi chú</label>
      <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      {error && <div className="bad text-sm mt-2">{error}</div>}
      <div className="flex gap-2 mt-4 flex-wrap">
        <button className="btn ghost" onClick={removeOne}>Xóa lần này</button>
        {hasOverride && <button className="btn ghost" onClick={restore}>Về như cả chuỗi</button>}
        <button className="btn flex-1" onClick={save}>Lưu</button>
      </div>
    </Sheet>
  )
}

function EventForm({ ev, date, cats, onClose }: { ev: EventItem | null; date: string; cats: Category[]; onClose: () => void }) {
  const [title, setTitle] = useState(ev?.title ?? '')
  const [categoryId, setCategoryId] = useState(ev?.categoryId ?? cats[0]?.id ?? '')
  const [color, setColor] = useState(ev?.color ?? '')
  const [d, setD] = useState(ev?.date ?? date)
  const [allDay, setAllDay] = useState(ev?.allDay ?? false)
  const [startTime, setStartTime] = useState(ev?.startTime ?? '09:00')
  const [endTime, setEndTime] = useState(ev?.endTime ?? '10:00')
  const [location, setLocation] = useState(ev?.location ?? '')
  const [note, setNote] = useState(ev?.note ?? '')
  const [freq, setFreq] = useState<'none' | 'daily' | 'weekly'>(ev?.repeat.freq ?? 'none')
  const [interval, setIntervalN] = useState(ev?.repeat.interval ?? 1)
  const [weekdays, setWeekdays] = useState<number[]>(ev?.repeat.weekdays ?? [])
  const [until, setUntil] = useState(ev?.repeat.until ?? '')
  // 'default' = theo Cài đặt, 'off' = không nhắc, còn lại là số phút
  const [remind, setRemind] = useState<string>(ev?.remind == null ? 'default' : ev.remind < 0 ? 'off' : String(ev.remind))
  const [error, setError] = useState('')

  const cat = cats.find((c) => c.id === categoryId)

  const addType = async () => {
    const name = prompt('Tên loại lịch trình mới (ví dụ: Gym, Học thêm, Khám bệnh)')?.trim()
    if (!name) return
    const color = COLOR_CHOICES[Math.floor(Math.random() * COLOR_CHOICES.length)]
    setCategoryId(await upsert(db.categories, { name, kind: 'event', color, icon: '📌' }))
  }

  const save = async () => {
    if (!title.trim()) return setError('Nhập tên lịch trình.')
    if (!allDay && endTime < startTime) return setError('Giờ kết thúc phải sau giờ bắt đầu.')
    await upsert(db.events, {
      id: ev?.id, title: title.trim(), categoryId, color: color || undefined, date: d, allDay,
      startTime, endTime, location: location.trim(), note: note.trim(),
      repeat: { freq, interval: Math.max(1, interval), weekdays: freq === 'weekly' ? weekdays : [], until: until || undefined },
      exceptions: ev?.exceptions ?? [],
      overrides: ev?.overrides,
      remind: remind === 'default' ? null : remind === 'off' ? -1 : Number(remind),
    })
    onClose()
  }

  const removeAll = async () => {
    if (ev && confirm(ev.repeat.freq === 'none' ? 'Xóa lịch trình này?' : 'Xóa toàn bộ chuỗi lặp?')) {
      await softDelete(db.events, ev.id)
      onClose()
    }
  }
  const removeOne = async () => {
    if (!ev || !confirm(`Chỉ xóa lần ngày ${dayLabel(date)}?`)) return
    await upsert(db.events, { ...ev, exceptions: [...ev.exceptions, date] })
    onClose()
  }

  return (
    <Sheet title={ev ? 'Sửa lịch trình' : 'Thêm lịch trình'} onClose={onClose}>
      <label className="label">Tên</label>
      <input className="input" placeholder="Họp, đi học, làm thêm..." value={title} onChange={(e) => setTitle(e.target.value)} />

      <label className="label">Loại</label>
      <div className="flex flex-wrap gap-2">
        {cats.map((c) => (
          <button key={c.id} className={`chip ${categoryId === c.id ? 'on' : ''}`} onClick={() => setCategoryId(c.id)}>{c.icon} {c.name}</button>
        ))}
        <button className="chip" onClick={addType}>+ Loại mới</button>
      </div>
      <div className="muted text-xs mt-1">Đổi tên, đổi màu hoặc xóa loại: Cài đặt → Danh mục → Lịch trình.</div>

      <label className="label">Màu riêng (không chọn = dùng màu của loại)</label>
      <div className="flex items-center gap-3">
        <span className="dot" style={{ background: color || cat?.color || '#64748b', width: 22, height: 22 }} />
        {color && <button className="btn ghost small" onClick={() => setColor('')}>Dùng màu của loại</button>}
      </div>
      <div className="mt-2"><ColorPicker value={color} onChange={setColor} /></div>

      <label className="label">Ngày</label>
      <input className="input" type="date" value={d} onChange={(e) => setD(e.target.value)} />

      <label className="flex items-center gap-2 mt-3"><input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> Cả ngày</label>
      {!allDay && (
        <div className="flex gap-2">
          <div className="flex-1"><label className="label">Bắt đầu</label><input className="input" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></div>
          <div className="flex-1"><label className="label">Kết thúc</label><input className="input" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} /></div>
        </div>
      )}

      <label className="label">Địa điểm</label>
      <input className="input" value={location} onChange={(e) => setLocation(e.target.value)} />
      <label className="label">Ghi chú</label>
      <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />

      <label className="label">Nhắc trước</label>
      <select className="input" value={remind} onChange={(e) => setRemind(e.target.value)}>
        <option value="default">Theo mặc định trong Cài đặt</option>
        <option value="off">Không nhắc</option>
        {LEAD_CHOICES.map(([v, n]) => <option key={v} value={String(v)}>{n}</option>)}
      </select>

      <label className="label">Lặp lại</label>
      <div className="flex gap-2">
        {([['none', 'Không lặp'], ['daily', 'Hàng ngày'], ['weekly', 'Hàng tuần']] as const).map(([k, n]) => (
          <button key={k} className={`chip ${freq === k ? 'on' : ''}`} onClick={() => setFreq(k)}>{n}</button>
        ))}
      </div>
      {freq !== 'none' && (
        <div className="card p-3 mt-2">
          <div className="flex items-center gap-2">
            Mỗi
            <input className="input" style={{ width: 70 }} type="number" min={1} value={interval} onChange={(e) => setIntervalN(Number(e.target.value))} />
            {freq === 'daily' ? 'ngày' : 'tuần'}
          </div>
          {freq === 'weekly' && (
            <div className="flex gap-1 mt-3">
              {[1, 2, 3, 4, 5, 6, 0].map((w) => (
                <button
                  key={w}
                  className={`chip ${weekdays.includes(w) ? 'on' : ''}`}
                  style={{ padding: '6px 9px' }}
                  onClick={() => setWeekdays((s) => (s.includes(w) ? s.filter((x) => x !== w) : [...s, w]))}
                >{WEEKDAY_SHORT[w]}</button>
              ))}
            </div>
          )}
          <label className="label">Lặp đến ngày (để trống = mãi mãi)</label>
          <input className="input" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
        </div>
      )}

      {error && <div className="bad mt-3 text-sm">{error}</div>}
      <div className="flex gap-2 mt-5 flex-wrap">
        {ev && ev.repeat.freq !== 'none' && <button className="btn ghost" onClick={removeOne}>Xóa lần này</button>}
        {ev && <button className="btn danger" onClick={removeAll}>{ev.repeat.freq !== 'none' ? 'Xóa cả chuỗi' : 'Xóa'}</button>}
        <button className="btn flex-1" onClick={save}>Lưu</button>
      </div>
    </Sheet>
  )
}

export { ymd }
