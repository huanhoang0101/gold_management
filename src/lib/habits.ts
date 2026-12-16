// "Học" cách nhập của người dùng mà không cần huấn luyện model:
// lấy từ chính lịch sử đã được CHẤP NHẬN (kể cả thẻ người dùng đã sửa danh mục).
// Ví dụ: từng lưu "bún bò" vào danh mục "Bữa tối" nhiều lần → lần sau tự chọn "Bữa tối".
import type { Category, EventItem, Txn } from '../db'
import { fold } from './parser'

export interface Habits {
  expense: [string, string][] // [cụm từ đã bỏ dấu, id danh mục], cụm dài xếp trước
  income: [string, string][]
  event: [string, string][]
  examples: { kind: 'expense' | 'income' | 'event'; text: string; category: string }[]
}

interface Item { kind: 'expense' | 'income' | 'event'; text: string; categoryId: string; at: number }

export function buildHabits(txns: Txn[], events: EventItem[], cats: Category[]): Habits {
  const catById = new Map(cats.filter((c) => !c.deleted).map((c) => [c.id, c]))
  const items: Item[] = [
    ...txns.filter((t) => !t.deleted).map((t) => ({ kind: t.kind, text: t.note, categoryId: t.categoryId, at: t.updatedAt })),
    ...events.filter((e) => !e.deleted).map((e) => ({ kind: 'event' as const, text: e.title, categoryId: e.categoryId, at: e.updatedAt })),
  ]

  const out: Habits = { expense: [], income: [], event: [], examples: [] }
  for (const kind of ['expense', 'income', 'event'] as const) {
    const byKey = new Map<string, { counts: Map<string, number>; last: Map<string, number>; text: string }>()
    for (const it of items.filter((x) => x.kind === kind)) {
      const cat = catById.get(it.categoryId)
      const key = fold(it.text ?? '').replace(/\s+/g, ' ').trim()
      if (!cat || key.length < 3 || key === fold(cat.name).trim()) continue // bỏ ghi chú rỗng / trùng tên danh mục
      const e = byKey.get(key) ?? { counts: new Map(), last: new Map(), text: it.text.trim() }
      e.counts.set(cat.id, (e.counts.get(cat.id) ?? 0) + 1)
      e.last.set(cat.id, Math.max(e.last.get(cat.id) ?? 0, it.at))
      if (it.at >= (e.last.get('__t') ?? 0)) { e.text = it.text.trim(); e.last.set('__t', it.at) }
      byKey.set(key, e)
    }
    const rows: { key: string; cat: string; at: number; text: string }[] = []
    for (const [key, e] of byKey) {
      // danh mục được chọn nhiều nhất; hòa thì lấy lần dùng gần nhất
      const best = [...e.counts.entries()].sort((a, b) => b[1] - a[1] || (e.last.get(b[0]) ?? 0) - (e.last.get(a[0]) ?? 0))[0]
      rows.push({ key, cat: best[0], at: e.last.get(best[0]) ?? 0, text: e.text })
    }
    out[kind] = rows.sort((a, b) => b.key.length - a.key.length).map((r) => [r.key, r.cat])
    for (const r of rows.sort((a, b) => b.at - a.at).slice(0, 25))
      out.examples.push({ kind, text: r.text.slice(0, 60), category: catById.get(r.cat)!.name })
  }
  out.examples = out.examples.slice(0, 60)
  return out
}
