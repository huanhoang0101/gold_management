import { db, uid, upsert, type Person, type Proposal } from '../db'
import { prepareSplitRequests } from './friends'
import { fold, type Draft, type EventDraft, type TxnDraft } from './parser'

export async function addProposals(drafts: Draft[], source: string): Promise<string[]> {
  const now = Date.now()
  const rows: Proposal[] = drafts.map((draft, i) => ({
    id: uid(), status: 'pending', createdAt: now + i, source, draft,
  }))
  await db.proposals.bulkAdd(rows)
  return rows.map((r) => r.id)
}

/** Tìm người theo tên (không phân biệt hoa thường/dấu), chưa có thì tạo mới. */
async function resolvePerson(name: string, cache: Map<string, string>): Promise<string> {
  if (name === 'me') return 'me'
  const key = fold(name).trim()
  const hit = cache.get(key)
  if (hit) return hit
  const people: Person[] = (await db.people.toArray()).filter((p) => !p.deleted)
  const found = people.find((p) => fold(p.name).trim() === key)
  const id = found ? found.id : await upsert(db.people, { name: name.trim() })
  cache.set(key, id)
  return id
}

async function saveTxn(d: TxnDraft) {
  const cache = new Map<string, string>()
  const paidBy = await resolvePerson(d.paidBy || 'me', cache)
  const shares: Record<string, number> = {}
  for (const [name, amt] of Object.entries(d.shares ?? {})) shares[await resolvePerson(name, cache)] = Math.round(amt)
  const id = await upsert(db.txns, {
    kind: d.kind, amount: Math.round(d.amount), categoryId: d.categoryId, date: d.date, note: d.note, paidBy, shares, groupId: d.groupId,
  })
  await prepareSplitRequests(id)
}

async function saveEvent(d: EventDraft) {
  await upsert(db.events, {
    title: d.title, categoryId: d.categoryId, date: d.date, allDay: d.allDay,
    startTime: d.startTime, endTime: d.endTime, location: d.location, note: d.note,
    repeat: d.repeat, exceptions: [],
  })
}

/** Kiểm tra thẻ hợp lệ trước khi lưu; trả về thông báo lỗi hoặc chuỗi rỗng. */
export function validateDraft(d: Draft): string {
  if (d.type === 'txn') {
    if (!(d.amount > 0)) return 'Số tiền phải lớn hơn 0.'
    if (!d.categoryId) return 'Chọn danh mục.'
    const keys = Object.keys(d.shares ?? {})
    if (d.kind === 'expense' && keys.length) {
      const sum = Object.values(d.shares).reduce((a, b) => a + b, 0)
      if (sum !== d.amount) return `Tổng các phần (${sum}) phải bằng tổng tiền (${d.amount}).`
      if (d.paidBy !== 'me' && !keys.includes(d.paidBy)) return 'Người trả tiền phải nằm trong danh sách chia.'
    }
  } else {
    if (!d.title.trim()) return 'Nhập tên lịch trình.'
    if (!d.allDay && d.endTime < d.startTime) return 'Giờ kết thúc phải sau giờ bắt đầu.'
  }
  return ''
}

export async function acceptProposal(p: Proposal): Promise<string> {
  const err = validateDraft(p.draft)
  if (err) return err
  if (p.draft.type === 'txn') await saveTxn(p.draft)
  else await saveEvent(p.draft)
  await db.proposals.update(p.id, { status: 'accepted' })
  return ''
}

export const rejectProposal = (id: string) => db.proposals.update(id, { status: 'rejected' })
