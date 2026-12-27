// Lõi tính giờ nhắc lịch. KHÔNG import gì từ app: file này được sao y nguyên sang
// supabase/functions/notify/remindCore.ts (có test so khớp), dùng cả ở app lẫn máy chủ.

export interface REvent {
  id: string
  title: string
  date: string // YYYY-MM-DD, ngày đầu tiên
  allDay: boolean
  startTime: string // HH:mm
  location?: string
  repeat?: { freq: 'none' | 'daily' | 'weekly'; interval: number; weekdays: number[]; until?: string }
  exceptions?: string[]
  overrides?: Record<string, { title?: string; allDay?: boolean; startTime?: string; location?: string }>
  remind?: number | null // undefined/null: theo mặc định; < 0: tắt; >= 0: số phút báo trước
  deleted?: boolean | 0 | 1
}

export interface Due {
  key: string // duy nhất cho mỗi lần xảy ra + mức báo trước (chống báo trùng)
  id: string
  title: string
  date: string
  allDay: boolean
  startAt: number // epoch ms
  triggerAt: number
  lead: number
  location: string
}

const DAY = 86400000
const dn = (s: string) => { const [y, m, d] = s.split('-').map(Number); return Math.floor(Date.UTC(y, m - 1, d) / DAY) }
const fromDn = (n: number) => new Date(n * DAY).toISOString().slice(0, 10)
const addD = (s: string, n: number) => fromDn(dn(s) + n)
const wd = (s: string) => new Date(dn(s) * DAY).getUTCDay() // 0 = Chủ nhật

export function occursOn(ev: REvent, date: string): boolean {
  if (ev.deleted) return false
  if (date < ev.date) return false
  if (ev.exceptions?.includes(date)) return false
  const r = ev.repeat
  if (!r || r.freq === 'none') return date === ev.date
  if (r.until && date > r.until) return false
  const interval = Math.max(1, r.interval || 1)
  if (r.freq === 'daily') return (dn(date) - dn(ev.date)) % interval === 0
  const days = r.weekdays?.length ? r.weekdays : [wd(ev.date)]
  if (!days.includes(wd(date))) return false
  const monday = (s: string) => addD(s, -((wd(s) + 6) % 7))
  const weeks = Math.round((dn(monday(date)) - dn(monday(ev.date))) / 7)
  return weeks % interval === 0
}

/** Chênh lệch (ms) giữa giờ địa phương của múi giờ `tz` và UTC tại thời điểm `epoch`. */
function tzOffset(epoch: number, tz: string): number {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(epoch))
  const g = (t: string) => Number(p.find((x) => x.type === t)!.value)
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(epoch / 1000) * 1000
}

export function localDate(epoch: number, tz: string): string {
  return new Date(epoch + tzOffset(epoch, tz)).toISOString().slice(0, 10)
}

export function localToEpoch(date: string, hhmm: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const [h, mi] = (hhmm || '00:00').split(':').map(Number)
  const guess = Date.UTC(y, m - 1, d, h || 0, mi || 0)
  return guess - tzOffset(guess - tzOffset(guess, tz), tz)
}

/** Các lời nhắc đến hạn tại thời điểm `now` (trong cửa sổ `windowMin` phút kể từ giờ cần báo). */
export function dueReminders(events: REvent[], now: number, defaultLead: number, tz: string, windowMin = 10): Due[] {
  const today = localDate(now, tz)
  const out: Due[] = []
  for (const base of events) {
    if (base.deleted) continue
    const lead = base.remind == null ? defaultLead : base.remind
    if (lead < 0) continue
    for (let k = -1; k <= 4; k++) {
      const date = addD(today, k)
      if (!occursOn(base, date)) continue
      const ev = { ...base, ...(base.overrides?.[date] ?? {}) } // chỉnh riêng một lần
      const startAt = localToEpoch(date, ev.allDay ? '00:00' : ev.startTime, tz)
      // cả ngày: báo lúc 8 giờ sáng (lùi thêm nguyên ngày nếu báo trước từ 1 ngày trở lên)
      const triggerAt = ev.allDay
        ? localToEpoch(date, '08:00', tz) - Math.floor(lead / 1440) * DAY
        : startAt - lead * 60000
      if (now >= triggerAt && now < triggerAt + windowMin * 60000)
        out.push({ key: `${ev.id}:${date}:${lead}`, id: ev.id, title: ev.title, date, allDay: ev.allDay, startAt, triggerAt, lead, location: ev.location ?? '' })
    }
  }
  return out
}

export function describeDue(d: Due, now: number, tz: string): { title: string; body: string } {
  let when: string
  if (d.allDay) when = d.date === localDate(now, tz) ? 'Hôm nay (cả ngày)' : `Ngày ${d.date.slice(5).replace('-', '/')} (cả ngày)`
  else {
    const mins = Math.round((d.startAt - now) / 60000)
    when = mins <= 0 ? 'Đang bắt đầu' : mins < 60 ? `Còn ${mins} phút` : mins < 1440 ? `Còn ${Math.round(mins / 60)} giờ` : `Còn ${Math.round(mins / 1440)} ngày`
  }
  return { title: d.title, body: d.location ? `${when} · ${d.location}` : when }
}
