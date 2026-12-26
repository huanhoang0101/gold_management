// Parser nội bộ (không cần mạng): hiểu các câu nhập nhanh tiếng Việt / tiếng Anh đơn giản.
// Khi có mạng, app ưu tiên AI thật (xem ai.ts); parser này là phương án dự phòng.
import type { Category, Person, Repeat } from '../db'
import type { Habits } from './habits'
import { addDays, parseYmd, pad, ymd } from './util'

export interface TxnDraft {
  type: 'txn'
  kind: 'income' | 'expense'
  amount: number
  categoryId: string
  date: string
  note: string
  paidBy: string // 'me' hoặc TÊN người (được đổi thành id khi chấp nhận)
  shares: Record<string, number> // key: 'me' hoặc TÊN người
  groupId?: string
}

export interface EventDraft {
  type: 'event'
  title: string
  categoryId: string
  date: string
  allDay: boolean
  startTime: string
  endTime: string
  location: string
  note: string
  repeat: Repeat
}

export type Draft = TxnDraft | EventDraft

export interface ParseContext {
  today: string
  cats: Category[]
  people: Person[]
  groups?: { id?: string; name: string; members: string[] }[] // nhóm đã lập: tên nhóm + tên các thành viên
  habits?: Habits // thói quen học từ lịch sử của người dùng (xem habits.ts)
}

/** Danh mục theo thói quen: cụm từ đã lưu xuất hiện nguyên vẹn trong câu (cụm dài ưu tiên). */
function habitCategory(list: [string, string][] | undefined, f: string, cats: Category[]): Category | undefined {
  for (const [key, id] of list ?? []) {
    const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`).test(f)) {
      const c = cats.find((x) => x.id === id && !x.deleted)
      if (c) return c
    }
  }
  return undefined
}

/** Bỏ dấu tiếng Việt, chữ thường, GIỮ NGUYÊN độ dài chuỗi (để cắt khớp với chuỗi gốc). */
export function fold(s: string): string {
  let out = ''
  for (const ch of s.normalize('NFC')) {
    const f = ch.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()
    out += f.length === 1 ? f : f[0]
  }
  return out
}

const hasAny = (f: string, words: string[]) => words.some((w) => new RegExp(`(^|[^a-z0-9])${w}([^a-z0-9]|$)`).test(f))

const QTY_UNITS = '(ly|cai|phan|suat|nguoi|chai|hop|to|chiec|con|goi|do|lan|ngay|gio|phut|tuan|thang|nam|bat|dia|qua|tui|cup|cups|pcs)'

interface Seg {
  orig: string
  f: string
  mask: boolean[]
}

const makeSeg = (text: string): Seg => {
  const orig = text.normalize('NFC')
  return { orig, f: fold(orig), mask: new Array(orig.length).fill(false) }
}
const mark = (s: Seg, a: number, b: number) => {
  for (let i = a; i < b; i++) s.mask[i] = true
}
const rest = (s: Seg) =>
  [...s.orig].filter((_, i) => !s.mask[i]).join('').replace(/\s+/g, ' ').replace(/^[\s,;:.\-–"']+|[\s,;:.\-–"']+$/g, '').trim()

// ---------- Số tiền ----------
function parseMoney(s: Seg): number {
  const re = /(\d[\d.,]*)\s*(k|y|yen|¥|円|man|万)?(?![a-z0-9])/gi
  const cands: { v: number; hasUnit: boolean; a: number; b: number }[] = []
  let m: RegExpExecArray | null
  const f = s.f
  while ((m = re.exec(f))) {
    if (s.mask[m.index]) continue
    const after = f.slice(m.index + m[0].length).trimStart()
    const unit = (m[2] ?? '').toLowerCase()
    if (!unit && new RegExp(`^${QTY_UNITS}\\b`).test(after)) continue // "2 ly" là số lượng, không phải tiền
    let raw = m[1].replace(/[.,]+$/, '')
    let v: number
    const dec = /^\d+[.,]\d{1,2}$/.test(raw) && (unit === 'k' || unit === 'man' || unit === '万')
    if (dec) v = parseFloat(raw.replace(',', '.'))
    else v = parseInt(raw.replace(/[.,]/g, ''), 10)
    if (!Number.isFinite(v)) continue
    if (unit === 'k') v *= 1000
    if (unit === 'man' || unit === '万') v *= 10000
    cands.push({ v: Math.round(v), hasUnit: !!unit, a: m.index, b: m.index + m[0].length })
  }
  if (!cands.length) return 0
  const pool = cands.some((c) => c.hasUnit) ? cands.filter((c) => c.hasUnit) : cands
  const best = pool.reduce((x, y) => (y.v > x.v ? y : x))
  mark(s, best.a, best.b)
  return best.v
}

// ---------- Giờ ----------
interface Times { start: string; end: string; found: boolean }
function toHHMM(h: number, mi: number) {
  return `${pad(Math.min(23, h))}:${pad(Math.min(59, mi))}`
}
function parseTimes(s: Seg): Times {
  const one = '(\\d{1,2})\\s*(?:h|gio|:)\\s*(\\d{2})?\\s*(am|pm)?|(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)'
  const re = new RegExp(`(${one})(?:\\s*(?:-|~|–|den|toi|to|until)\\s*(${one}))?`, 'g')
  const m = re.exec(s.f)
  if (!m) return { start: '', end: '', found: false }
  const conv = (h?: string, mi?: string, ap?: string) => {
    let hh = Number(h)
    if (ap === 'pm' && hh < 12) hh += 12
    if (ap === 'am' && hh === 12) hh = 0
    return toHHMM(hh, mi ? Number(mi) : 0)
  }
  // nhóm: 1=cả vế đầu, 2,3,4=h/phút/ampm (dạng h), 5,6,7 = dạng am/pm ; 8 = cả vế sau, 9..14
  const start = m[2] ? conv(m[2], m[3], m[4]) : conv(m[5], m[6], m[7])
  let end = ''
  if (m[8]) end = m[9] ? conv(m[9], m[10], m[11]) : conv(m[12], m[13], m[14])
  mark(s, m.index, m.index + m[0].length)
  return { start, end, found: true }
}

// ---------- Ngày ----------
const WD_NAMES: [RegExp, number][] = [
  [/\bchu nhat\b|\bcn\b|\bsunday\b/, 0],
  [/\bthu (hai|2)\b|\bt2\b|\bmonday\b/, 1],
  [/\bthu (ba|3)\b|\bt3\b|\btuesday\b/, 2],
  [/\bthu (tu|4)\b|\bt4\b|\bwednesday\b/, 3],
  [/\bthu (nam|5)\b|\bt5\b|\bthursday\b/, 4],
  [/\bthu (sau|6)\b|\bt6\b|\bfriday\b/, 5],
  [/\bthu (bay|7)\b|\bt7\b|\bsaturday\b/, 6],
]

function parseDate(s: Seg, today: string): { date: string; found: boolean } {
  const f = s.f
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(f)
    if (m) mark(s, m.index, m.index + m[0].length)
    return m
  }
  if (take(/\b(ngay kia|day after tomorrow)\b/)) return { date: addDays(today, 2), found: true }
  if (take(/\b(ngay mai|hom sau|tomorrow)\b|(^|\s)mai(\s|$)/)) return { date: addDays(today, 1), found: true }
  if (take(/\b(hom qua|yesterday)\b/)) return { date: addDays(today, -1), found: true }
  if (take(/\b(hom nay|today|nay)\b/)) return { date: today, found: true }
  let m = take(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/)
  if (m) {
    const t = parseYmd(today)
    let y = m[3] ? Number(m[3]) : t.getFullYear()
    if (y < 100) y += 2000
    let d = new Date(y, Number(m[2]) - 1, Number(m[1]))
    if (!m[3] && ymd(d) < today) d = new Date(y + 1, Number(m[2]) - 1, Number(m[1]))
    return { date: ymd(d), found: true }
  }
  m = take(/\bngay (\d{1,2})\b/)
  if (m) {
    const t = parseYmd(today)
    let d = new Date(t.getFullYear(), t.getMonth(), Number(m[1]))
    if (ymd(d) < today) d = new Date(t.getFullYear(), t.getMonth() + 1, Number(m[1]))
    return { date: ymd(d), found: true }
  }
  for (const [re, wd] of WD_NAMES) {
    if (re.test(f)) {
      const mm = re.exec(f)!
      mark(s, mm.index, mm.index + mm[0].length)
      let d = addDays(today, 1)
      while (parseYmd(d).getDay() !== wd) d = addDays(d, 1)
      return { date: d, found: true }
    }
  }
  return { date: today, found: false }
}

// ---------- Lặp ----------
function parseRepeat(s: Seg): { repeat: Repeat; weekdays: number[] } {
  const none: Repeat = { freq: 'none', interval: 1, weekdays: [] }
  const f = s.f
  const rep = /\b(moi|hang|every)\b/.exec(f)
  if (!rep) return { repeat: none, weekdays: [] }
  const daily = /\b(moi ngay|hang ngay|every day|daily)\b/.exec(f)
  if (daily) {
    mark(s, rep.index, daily.index + daily[0].length)
    return { repeat: { freq: 'daily', interval: 1, weekdays: [] }, weekdays: [] }
  }
  const days = new Set<number>()
  const range = /\b(?:thu|t)\s*([2-7])\s*(?:-|~|den|toi)\s*(?:thu|t)?\s*([2-7])\b/.exec(f)
  let end = rep.index + rep[0].length
  if (range) {
    for (let w = Number(range[1]); w <= Number(range[2]); w++) days.add(w - 1)
    end = Math.max(end, range.index + range[0].length)
    mark(s, range.index, range.index + range[0].length)
  } else {
    const re = /\b(?:thu\s*|t)([2-7])\b|\bchu nhat\b|\bcn\b/g
    let m: RegExpExecArray | null
    while ((m = re.exec(f))) {
      days.add(m[1] ? Number(m[1]) - 1 : 0)
      mark(s, m.index, m.index + m[0].length)
    }
  }
  const week = /\b(moi tuan|hang tuan|every week|weekly)\b/.exec(f)
  if (week) end = Math.max(end, week.index + week[0].length)
  mark(s, rep.index, rep.index + rep[0].length)
  if (week) mark(s, week.index, week.index + week[0].length)
  const weekdays = [...days].sort()
  return { repeat: { freq: 'weekly', interval: 1, weekdays }, weekdays }
}

// ---------- Danh mục ----------
const folded = (c: Category) => fold(c.name)

function findCat(cats: Category[], kind: Category['kind'], f: string, keys: string[] = []): Category | undefined {
  const pool = cats.filter((c) => !c.deleted && c.kind === kind)
  // 1) tên danh mục (hoặc từng phần tách bởi "/") xuất hiện trong câu
  for (const c of pool) {
    const parts = folded(c).split(/[\/,]/).map((x) => x.trim()).filter((x) => x.length >= 2)
    if (parts.some((p) => new RegExp(`(^|[^a-z0-9])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(f))) return c
  }
  // 2) từ khóa mặc định → danh mục có tên chứa khóa
  for (const k of keys) {
    const c = pool.find((x) => folded(x).includes(k))
    if (c) return c
  }
  return undefined
}

const EXPENSE_KEYS: [string[], string][] = [
  [['tra sua', 'cafe', 'ca phe', 'coffee', 'milk tea', 'boba'], 'tra sua'],
  [['an', 'com', 'pho', 'bun', 'mi', 'ramen', 'bento', 'banh', 'nhau', 'lunch', 'dinner', 'breakfast', 'food', 'an trua', 'an toi', 'an sang', 'bun bo', 'udon', 'sushi'], 'an uong'],
  [['tau', 'xe', 'bus', 'taxi', 'train', 'grab', 'di lai', 'suica', 'icoca'], 'di lai'],
  [['mua', 'quan ao', 'shopping', 'do'], 'mua sam'],
  [['tien nha', 'thue nha', 'dien', 'nuoc', 'gas', 'wifi', 'rent'], 'nha'],
]
const INCOME_WORDS = ['luong', 'salary', 'thu nhap', 'thuong', 'bonus', 'nhan', 'income', 'baito', 'parttime', 'part-time', 'part time']
const EVENT_WORDS = ['hop', 'meeting', 'hen', 'gap', 'lich', 'di hoc', 'school', 'class', 'lop', 'sinh nhat', 'bay', 'kham', 'thi', 'exam', 'deadline', 'phong van', 'interview']

const STOP_NAME = new Set([
  'toi', 'minh', 'tui', 'tao', 'me', 'hom', 'ngay', 'thu', 'tra', 'ca', 'an', 'com', 'pho', 'bun', 'mi', 'banh', 'mua', 'di', 'tien', 'nuoc',
  've', 'hop', 'gap', 'hen', 'luong', 'thu', 'ramen', 'bento', 'cafe', 'coffee', 'lunch', 'dinner', 'taxi', 'tau', 'xe', 'grab', 'school',
  'meeting', 'milk', 'moi', 'hang', 'lam', 'part', 'parttime', 'salary', 'bonus', 'chia', 'sushi', 'udon', 'bus', 'train', 'com', 'nuoc',
])

/** Đoán người trong câu: tên đã biết, tên trong ngoặc kép, hoặc từ viết hoa đứng đầu câu. */
function findPeople(seg: Seg, known: Person[], allowLeading: boolean): { name: string; start: number; end: number }[] {
  const out: { name: string; start: number; end: number }[] = []
  for (const p of known.filter((x) => !x.deleted)) {
    const n = fold(p.name).trim()
    if (!n) continue
    const re = new RegExp(`(^|[^a-z0-9])(${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![a-z0-9])`)
    const m = re.exec(seg.f)
    if (m) out.push({ name: p.name, start: m.index + m[1].length, end: m.index + m[1].length + m[2].length })
  }
  const q = /["“”']([^"“”']{1,20})["“”']/.exec(seg.orig)
  if (q && !out.length) out.push({ name: q[1].trim(), start: q.index, end: q.index + q[0].length })
  if (!out.length && allowLeading) {
    const m = /^\s*([A-ZÀ-Ỹ][\p{L}]*)/u.exec(seg.orig)
    if (m) {
      const w = fold(m[1])
      if (!STOP_NAME.has(w) && w.length >= 2) out.push({ name: m[1], start: m.index + m[0].indexOf(m[1]), end: m.index + m[0].length })
    }
  }
  return out
}

const ME_RE = /^\s*(toi|minh|tui|tao|me|i)(?![a-z])/

// ---------- Một đoạn ----------
const WORK_WORDS = ['lam them', 'parttime', 'part-time', 'part time', 'baito']

/** Câu này là lịch trình, chi tiêu/thu nhập, hay cả hai? (chạy trên bản sao riêng của câu) */
export function classify(text: string, ctx: ParseContext): ('event' | 'txn')[] {
  const seg = makeSeg(text)
  if (!seg.orig.trim()) return []
  const f = seg.f
  const rep = parseRepeat(seg)
  const times = parseTimes(seg)
  parseDate(seg, ctx.today)
  const money = parseMoney(seg)
  const eventSignal = hasAny(f, EVENT_WORDS) || hasAny(f, WORK_WORDS) || rep.repeat.freq !== 'none'
  if (money) {
    // vừa có hẹn/ca làm/lớp học kèm giờ, vừa có số tiền riêng → cả hai
    if (eventSignal && (times.found || rep.repeat.freq !== 'none')) return ['event', 'txn']
    // "trà sữa 700 lúc 3h": giờ chỉ là chi tiết của khoản chi
    return ['txn']
  }
  if (times.found || eventSignal) return ['event']
  // không tiền, không giờ, không từ khóa: nhờ thói quen đã học
  const hit = (list?: [string, string][]) => (list ?? []).some(([k]) => new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(f))
  if (hit(ctx.habits?.event)) return ['event']
  return []
}

function parseOne(text: string, ctx: ParseContext, forcedActor?: string, mode?: 'event' | 'txn'): Draft | null {
  const seg = makeSeg(text)
  if (!seg.orig.trim()) return null
  const f = seg.f

  const rep = parseRepeat(seg)
  const times = parseTimes(seg)
  const dt = parseDate(seg, ctx.today)
  const money = parseMoney(seg)

  const isEventWord = hasAny(f, EVENT_WORDS)
  const isIncomeWord = hasAny(f, INCOME_WORDS)
  const workWord = hasAny(f, ['lam them', 'parttime', 'part-time', 'part time', 'baito'])

  const isEvent = mode ? mode === 'event' : times.found || rep.repeat.freq !== 'none' || (isEventWord && !money) || (workWord && !money)

  if (isEvent) {
    // địa điểm: "ở/tại/at X" đến hết câu
    let location = ''
    const lm = /(^|\s)(o|tai|at)\s+(.+)$/.exec(f)
    if (lm) {
      const a = lm.index + lm[1].length
      location = seg.orig.slice(a + lm[2].length).trim()
      mark(seg, a, seg.orig.length)
    }
    const cat =
      habitCategory(ctx.habits?.event, f, ctx.cats) ??
      findCat(ctx.cats, 'event', f, hasAny(f, ['school', 'hoc', 'lop', 'class']) ? ['hoc'] : workWord ? ['lam them'] : isEventWord ? ['hen'] : ['khac']) ??
      ctx.cats.find((c) => c.kind === 'event' && !c.deleted)
    let date = dt.date
    if (rep.weekdays.length && !dt.found) {
      date = addDays(ctx.today, 0)
      while (!rep.weekdays.includes(parseYmd(date).getDay())) date = addDays(date, 1)
    }
    const allDay = !times.found
    const title = rest(seg) || cat?.name || 'Lịch trình'
    return {
      type: 'event', title, categoryId: cat?.id ?? '', date, allDay,
      startTime: times.start || '09:00',
      endTime: times.end || (times.start ? toHHMM(Math.min(23, Number(times.start.slice(0, 2)) + 1), Number(times.start.slice(3))) : '10:00'),
      location, note: '',
      repeat: rep.repeat.freq === 'weekly' && !rep.repeat.weekdays.length ? { ...rep.repeat, weekdays: [parseYmd(date).getDay()] } : rep.repeat,
    }
  }

  if (!money) return null

  // ----- giao dịch -----
  const kind: 'income' | 'expense' = isIncomeWord ? 'income' : 'expense'
  const splitMatch = /\b(chia doi|chia deu|chia nhau|chia ba|chia 2|chia 3|chia bon|chia 4|chia|split|50\/50)\b/.exec(f)
  const n = /\b(chia ba|chia 3)\b/.test(f) ? 3 : /\b(chia bon|chia 4)\b/.test(f) ? 4 : 2

  let people: { name: string; start: number; end: number }[] = []
  let groupMembers: string[] | undefined
  let groupId: string | undefined
  if (kind === 'expense') {
    // tên nhóm trong câu → chia cho tất cả thành viên
    const g = (ctx.groups ?? []).filter((x) => x.members.length).sort((a, b) => b.name.length - a.name.length)
      .map((x) => ({ x, m: new RegExp(`(^|[^a-z0-9])(${fold(x.name).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![a-z0-9])`).exec(f) }))
      .find((r) => r.m)
    if (g?.m) {
      const a = g.m.index + g.m[1].length
      mark(seg, a, a + g.m[2].length)
      groupMembers = g.x.members
      groupId = g.x.id
      people = g.x.members.map((n) => ({ name: n, start: 0, end: 0 }))
    } else people = findPeople(seg, ctx.people, !!splitMatch || !!forcedActor)
  }

  const me = ME_RE.exec(f)
  if (me) mark(seg, me.index, me.index + me[0].length)
  const selfPay = /\b(toi|minh|tui)\s+(tra|thanh toan|ung)(\s+truoc)?\b/.exec(f)
  if (selfPay) mark(seg, selfPay.index, selfPay.index + selfPay[0].length)
  // "chia đôi" mà không nêu tên bạn: tạo người tạm tên "Bạn" để người dùng sửa trên thẻ
  if (splitMatch && !people.length) people = [{ name: 'Bạn', start: 0, end: 0 }]

  let paidBy = 'me'
  const shares: Record<string, number> = {}
  const catKeys = kind === 'income'
    ? [workWord ? 'lam them' : hasAny(f, ['luong', 'salary']) ? 'luong' : 'khac']
    : EXPENSE_KEYS.filter(([words]) => hasAny(f, words)).map(([, key]) => key)
  const cat = habitCategory(ctx.habits?.[kind], f, ctx.cats) ?? findCat(ctx.cats, kind, f, [...catKeys, kind === 'income' ? 'khac' : 'chi khac']) ?? ctx.cats.find((c) => c.kind === kind && !c.deleted)

  if ((splitMatch || groupMembers) && people.length) {
    const first = people[0]
    for (const p of people) mark(seg, p.start, p.end)
    if (splitMatch) mark(seg, splitMatch.index, splitMatch.index + splitMatch[0].length)
    const payer = new RegExp(`(${people.map((p) => fold(p.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\s+(tra|thanh toan|ung)(\\s+truoc)?`).exec(f)
    if (payer) {
      paidBy = people.find((p) => fold(p.name) === payer[1])?.name ?? first.name
      mark(seg, payer.index, payer.index + payer[0].length)
    }
    const names = ['me', ...people.map((p) => p.name)]
    while (names.length < n) names.push(`Bạn ${names.length}`)
    const base = Math.floor(money / names.length)
    let remain = money - base * names.length
    for (const nm of names) { shares[nm] = base + (nm === 'me' ? remain : 0); if (nm === 'me') remain = 0 }
    shares.me = (shares.me ?? 0) + remain
  } else if (forcedActor && forcedActor !== 'me') {
    for (const p of people) mark(seg, p.start, p.end)
    shares[forcedActor] = money
  } else if (kind === 'expense') {
    shares.me = money
  }

  const note = rest(seg).replace(/(^|\s)(lúc|luc|hết|het|mất|tốn|ton|nhóm|nhom)(?=\s|$)/gi, ' ').replace(/\s+/g, ' ').trim() || cat?.name || ''
  return { type: 'txn', kind, amount: money, categoryId: cat?.id ?? '', date: dt.date, note, paidBy, shares, groupId }
}

// ---------- Cả câu nhập ----------
export function parseInput(text: string, ctx: ParseContext): Draft[] {
  const parts = text.split(/[\n;]+|,(?!\d{3}(?!\d))/).map((s) => s.trim()).filter(Boolean)
  if (!parts.length) return []

  // Kiểu "tôi bún bò 1000, Name phở 900": nhiều đoạn, mỗi đoạn một người, cùng một lần trả
  const actorOf = (p: string): string | undefined => {
    const seg = makeSeg(p)
    if (ME_RE.test(seg.f)) return 'me'
    const kn = findPeople(seg, ctx.people, false)[0]
    if (kn && seg.f.trimStart().startsWith(fold(kn.name))) return kn.name
    const lead = /^\s*([A-ZÀ-Ỹ][\p{L}]*)\s+\S/u.exec(p)
    if (lead && !STOP_NAME.has(fold(lead[1])) && !hasAny(seg.f, ['chia'])) return lead[1]
    return undefined
  }
  const actors = parts.map(actorOf)
  const everyHasMoney = parts.every((p) => /\d/.test(p))
  if (parts.length >= 2 && everyHasMoney && actors.every(Boolean) && actors.includes('me') && new Set(actors).size === actors.length) {
    const drafts = parts.map((p, i) => parseOne(p, ctx, actors[i], 'txn'))
    if (drafts.every((d): d is TxnDraft => !!d && d.type === 'txn' && d.kind === 'expense')) {
      const ds = drafts as TxnDraft[]
      const shares: Record<string, number> = {}
      ds.forEach((d, i) => { shares[actors[i]!] = (shares[actors[i]!] ?? 0) + d.amount })
      return [{
        type: 'txn', kind: 'expense', amount: ds.reduce((a, d) => a + d.amount, 0), categoryId: ds[0].categoryId,
        date: ds[0].date, note: ds.map((d) => d.note).filter(Boolean).join(' + '), paidBy: 'me', shares,
      }]
    }
  }

  return parts.flatMap((p) => classify(p, ctx).map((m) => parseOne(p, ctx, undefined, m))).filter((d): d is Draft => !!d)
}
