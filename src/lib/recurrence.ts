import type { EventItem } from '../db'
import { dayNum, weekdayOf, addDays } from './util'

/** Sự kiện `ev` có xảy ra vào ngày `date` (YYYY-MM-DD) không? */
export function occursOn(ev: EventItem, date: string): boolean {
  if (ev.deleted) return false
  if (date < ev.date) return false
  if (ev.exceptions?.includes(date)) return false
  const r = ev.repeat
  if (!r || r.freq === 'none') return date === ev.date
  if (r.until && date > r.until) return false
  const interval = Math.max(1, r.interval || 1)
  if (r.freq === 'daily') return (dayNum(date) - dayNum(ev.date)) % interval === 0
  // weekly: tính theo tuần bắt đầu từ thứ Hai
  const days = r.weekdays?.length ? r.weekdays : [weekdayOf(ev.date)]
  if (!days.includes(weekdayOf(date))) return false
  const monday = (s: string) => addDays(s, -((weekdayOf(s) + 6) % 7))
  const weeks = Math.round((dayNum(monday(date)) - dayNum(monday(ev.date))) / 7)
  return weeks % interval === 0
}

/** Áp phần chỉnh riêng của ngày `date` (nếu có) lên sự kiện. */
export function resolveOn(ev: EventItem, date: string): EventItem {
  const o = ev.overrides?.[date]
  return o ? { ...ev, ...o } : ev
}

export function eventsOn(events: EventItem[], date: string) {
  return events
    .filter((e) => occursOn(e, date))
    .map((e) => resolveOn(e, date))
    .sort((a, b) => (a.allDay ? '' : a.startTime).localeCompare(b.allDay ? '' : b.startTime))
}
