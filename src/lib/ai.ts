// Gọi AI thật (Gemini) qua Supabase Edge Function `parse`. Key Gemini nằm trên server, không nằm trong app.
import type { Category, Person } from '../db'
import { supabase } from './supabase'
import { fold, type Draft, type ParseContext } from './parser'
import { addDays, parseYmd, WEEKDAY_SHORT } from './util'

export interface AiItem {
  type: 'txn' | 'event'
  kind?: 'income' | 'expense'
  amount?: number
  category?: string
  date?: string
  note?: string
  paidBy?: string
  shares?: { name: string; amount: number }[]
  title?: string
  allDay?: boolean
  startTime?: string
  endTime?: string
  location?: string
  repeatFreq?: 'none' | 'daily' | 'weekly'
  repeatWeekdays?: number[]
  repeatUntil?: string
}

export class AiError extends Error {
  constructor(message: string, public code: 'offline' | 'not-configured' | 'login' | 'quota' | 'failed') {
    super(message)
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

function matchCat(cats: Category[], kind: Category['kind'], name?: string): string {
  const pool = cats.filter((c) => !c.deleted && c.kind === kind)
  const n = fold(name ?? '').trim()
  const hit = n
    ? (pool.find((c) => fold(c.name).trim() === n) ??
      pool.find((c) => fold(c.name).includes(n) || (n.length > 2 && n.includes(fold(c.name).trim()))))
    : undefined
  return (hit ?? pool[pool.length - 1] ?? pool[0])?.id ?? ''
}

/** Chuyển kết quả AI thành thẻ đề xuất, loại bỏ dữ liệu sai định dạng. */
export function itemsToDrafts(items: AiItem[], ctx: ParseContext): Draft[] {
  const out: Draft[] = []
  for (const it of items ?? []) {
    const date = it.date && DATE_RE.test(it.date) ? it.date : ctx.today
    if (it.type === 'txn') {
      const kind = it.kind === 'income' ? 'income' : 'expense'
      const amount = Math.round(Number(it.amount))
      if (!(amount > 0)) continue
      const shares: Record<string, number> = {}
      for (const s of it.shares ?? []) {
        const nm = !s.name || ['me', 'tôi', 'toi', 'mình'].includes(fold(s.name)) ? 'me' : s.name.trim()
        shares[nm] = (shares[nm] ?? 0) + Math.round(Number(s.amount) || 0)
      }
      if (kind === 'expense' && !Object.keys(shares).length) shares.me = amount
      if (kind === 'income') for (const k of Object.keys(shares)) delete shares[k]
      let paidBy = it.paidBy && !['me', 'tôi', 'toi'].includes(fold(it.paidBy)) ? it.paidBy.trim() : 'me'
      if (paidBy !== 'me' && !(paidBy in shares)) paidBy = Object.keys(shares).find((k) => fold(k) === fold(paidBy)) ?? 'me'
      out.push({
        type: 'txn', kind, amount, categoryId: matchCat(ctx.cats, kind, it.category), date,
        note: (it.note ?? '').trim(), paidBy, shares,
        // chia đúng bằng thành viên của một nhóm → gắn vào nhóm đó
        groupId: (ctx.groups ?? []).find((g) => {
          const ks = Object.keys(shares).filter((k) => k !== 'me').map(fold).sort().join('|')
          return g.id && ks && ks === g.members.map(fold).sort().join('|')
        })?.id,
      })
    } else if (it.type === 'event') {
      const title = (it.title ?? '').trim()
      if (!title) continue
      const allDay = !!it.allDay || !it.startTime
      const startTime = it.startTime && TIME_RE.test(it.startTime) ? it.startTime : '09:00'
      let endTime = it.endTime && TIME_RE.test(it.endTime) ? it.endTime : ''
      if (!endTime || endTime < startTime) endTime = startTime
      const freq = it.repeatFreq === 'daily' || it.repeatFreq === 'weekly' ? it.repeatFreq : 'none'
      const weekdays = freq === 'weekly' ? [...new Set((it.repeatWeekdays ?? []).filter((w) => w >= 0 && w <= 6))] : []
      let d = date
      if (freq === 'weekly' && weekdays.length && !weekdays.includes(parseYmd(d).getDay())) {
        // ngày bắt đầu của chuỗi lặp phải rơi vào một trong các thứ đã chọn
        for (let i = 0; i < 7 && !weekdays.includes(parseYmd(d).getDay()); i++) d = addDays(d, 1)
      }
      out.push({
        type: 'event', title, categoryId: matchCat(ctx.cats, 'event', it.category), date: d, allDay,
        startTime, endTime, location: (it.location ?? '').trim(), note: (it.note ?? '').trim(),
        repeat: { freq, interval: 1, weekdays, until: it.repeatUntil && DATE_RE.test(it.repeatUntil) ? it.repeatUntil : undefined },
      })
    }
  }
  return out
}

export function aiReady(): { ok: boolean; reason?: AiError['code']; message?: string } {
  if (!supabase) return { ok: false, reason: 'not-configured', message: 'Chưa cấu hình Supabase nên chưa dùng được AI.' }
  if (!navigator.onLine) return { ok: false, reason: 'offline', message: 'Đang offline.' }
  return { ok: true }
}

export async function aiParse(
  input: { text: string; image?: { base64: string; mime: string } },
  ctx: ParseContext,
): Promise<Draft[]> {
  const ready = aiReady()
  if (!ready.ok || !supabase) throw new AiError(ready.message ?? 'AI chưa sẵn sàng.', ready.reason ?? 'failed')
  const { data: sess } = await supabase.auth.getSession()
  if (!sess.session) throw new AiError('Hãy đăng nhập (Cài đặt) để dùng AI.', 'login')

  const names = (kind: Category['kind']) => ctx.cats.filter((c) => !c.deleted && c.kind === kind).map((c) => c.name)
  const body = {
    text: input.text,
    image: input.image,
    today: ctx.today,
    weekday: WEEKDAY_SHORT[parseYmd(ctx.today).getDay()],
    categories: { income: names('income'), expense: names('expense'), event: names('event') },
    people: ctx.people.filter((p: Person) => !p.deleted).map((p) => p.name),
    groups: (ctx.groups ?? []).map((g) => ({ name: g.name, members: g.members })),
    examples: ctx.habits?.examples ?? [],
  }
  const { data, error } = await supabase.functions.invoke('parse', { body })
  if (error) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = (error as any).context as Response | undefined
    const status = typeof res?.status === 'number' ? res.status : undefined
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let body: any = null
    try { body = await res?.clone().json() } catch { /* không có nội dung JSON */ }
    if (status === 401) throw new AiError('Phiên đăng nhập hết hạn, hãy đăng nhập lại.', 'login')
    if (status === 429 || body?.error === 'quota') throw new AiError('Đã hết lượt AI (hôm nay hoặc của Gemini).', 'quota')
    if (status === 404) throw new AiError('Chưa deploy hàm "parse" trên Supabase (lỗi 404).', 'failed')
    if (body?.error === 'server-not-configured') throw new AiError('Hàm parse chưa có secret GEMINI_API_KEY trên Supabase.', 'failed')
    if (body?.error === 'upstream') throw new AiError(`Gemini báo lỗi ${body.status ?? ''}: ${body.detail ?? 'không rõ'}`, 'failed')
    if (body?.error === 'bad-model-output')
      throw new AiError(`AI trả về dữ liệu không đọc được (${body.finishReason ?? body.blockReason ?? 'không rõ'}): ${body.snippet || '(rỗng)'}`, 'failed')
    if (status === undefined) throw new AiError('Không kết nối được hàm parse (mạng, hoặc hàm chưa được deploy).', 'failed')
    throw new AiError(`Không gọi được AI (mã ${status}${body?.error ? `, ${body.error}` : ''}).`, 'failed')
  }
  const drafts = itemsToDrafts((data as { items?: AiItem[] })?.items ?? [], ctx)
  if (!drafts.length) throw new AiError('AI không tìm thấy khoản chi hay lịch trình nào.', 'failed')
  return drafts
}
