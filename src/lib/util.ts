export const yen = (n: number) =>
  `${n < 0 ? '-' : ''}¥${Math.abs(Math.round(n)).toLocaleString('en-US')}`

export const pad = (n: number) => String(n).padStart(2, '0')
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const today = () => ymd(new Date())
export const parseYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const dayNum = (s: string) => {
  const [y, m, d] = s.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / 86400000)
}
export const addDays = (s: string, n: number) => {
  const d = parseYmd(s)
  d.setDate(d.getDate() + n)
  return ymd(d)
}
export const weekdayOf = (s: string) => parseYmd(s).getDay() // 0 = Chủ nhật
export const monthKey = (s: string) => s.slice(0, 7)
export const addMonths = (key: string, n: number) => {
  const [y, m] = key.split('-').map(Number)
  const d = new Date(y, m - 1 + n, 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}
export const monthLabel = (key: string) => {
  const [y, m] = key.split('-')
  return `Tháng ${Number(m)}/${y}`
}
export const WEEKDAY_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
export const dayLabel = (s: string) => {
  const d = parseYmd(s)
  return `${WEEKDAY_SHORT[d.getDay()]}, ${d.getDate()}/${d.getMonth() + 1}`
}
export const toInt = (s: string) => {
  const n = parseInt(s.replace(/[^\d-]/g, ''), 10)
  return Number.isFinite(n) ? n : 0
}
