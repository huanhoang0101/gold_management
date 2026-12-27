import Dexie, { type Table } from 'dexie'
import type { Draft } from './lib/parser'

export type Kind = 'income' | 'expense' | 'event'

// Mọi bản ghi đều có các trường phục vụ đồng bộ cloud (giai đoạn 3):
// updatedAt: thời điểm sửa cuối, deleted: xóa mềm, synced: 0 = chưa đẩy lên cloud.
export interface Base {
  id: string
  updatedAt: number
  deleted: 0 | 1
  synced: 0 | 1
}

export interface Category extends Base {
  name: string
  kind: Kind
  color: string
  icon: string
}

export interface Person extends Base {
  name: string
  linkedUserId?: string // dành cho nhóm thật (cách B) ở giai đoạn sau
}

/** Trạng thái yêu cầu chia tiền đã/đang gửi cho một người bạn đã kết nối (xem friends.ts). */
/** Nhóm có tên gồm nhiều người (vd "Đi chơi"): nói tên nhóm trong câu để chia cho cả nhóm. */
export interface Group extends Base {
  name: string
  memberIds: string[] // id của Person
}

export interface SplitReq {
  id: string
  amount: number // phần đã yêu cầu; dùng để không tự gửi lại khi bị từ chối mà số tiền không đổi
  status: 'unsent' | 'pending' | 'accepted' | 'rejected' | 'cancelled'
}

export interface Txn extends Base {
  kind: 'income' | 'expense'
  amount: number // tổng số tiền thực trả (yên, số nguyên)
  categoryId: string
  date: string // YYYY-MM-DD
  note: string
  paidBy: string // 'me' hoặc id của Person
  shares: Record<string, number> // phần của từng người: { me: 700, <personId>: 700 }
  splitReq?: Record<string, SplitReq> // theo personId, chỉ có khi người đó là bạn đã kết nối
  groupId?: string // thuộc nhóm / chuyến đi nào (vẫn tính vào chi tiêu cá nhân theo phần của tôi)
  requestId?: string // khoản này được tạo khi tôi chấp nhận yêu cầu chia tiền của bạn
}

// amount > 0: người đó trả lại tôi; amount < 0: tôi trả lại người đó
export interface Settlement extends Base {
  personId: string
  amount: number
  date: string
  requestId?: string // tạo từ một yêu cầu "đã thanh toán" đã được xác nhận
}

export interface Repeat {
  freq: 'none' | 'daily' | 'weekly'
  interval: number
  weekdays: number[] // 0 = CN ... 6 = T7 (dùng cho weekly)
  until?: string
}

/** Chỉnh riêng một lần của sự kiện lặp (các trường không nêu thì giữ như cả chuỗi). */
export interface OccOverride {
  title?: string
  allDay?: boolean
  startTime?: string
  endTime?: string
  location?: string
  note?: string
}

export interface EventItem extends Base {
  title: string
  categoryId: string
  color?: string // màu riêng, nếu trống thì dùng màu của danh mục
  date: string // ngày bắt đầu (hoặc ngày đầu tiên của chuỗi lặp)
  allDay: boolean
  startTime: string // HH:mm
  endTime: string
  location: string
  note: string
  repeat: Repeat
  exceptions: string[] // các ngày đã xóa riêng một lần
  overrides?: Record<string, OccOverride> // theo ngày YYYY-MM-DD
  remind?: number | null // báo trước bao nhiêu phút; trống = theo mặc định trong Cài đặt; -1 = không báo
}

export interface Setting {
  key: string
  value: unknown
}

// Bản sao trên máy của các yêu cầu chia tiền / báo thanh toán (nguồn thật nằm trên Supabase).
export interface InboxRow {
  id: string
  fromUser: string
  toUser: string
  kind: 'split' | 'settle'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled'
  createdAt: number
  updatedAt: number
  applied: 0 | 1 // đã áp dụng vào dữ liệu trên máy này chưa
}

// Thẻ đề xuất từ chat: chỉ lưu thật vào dữ liệu khi người dùng bấm Chấp nhận.
export interface Proposal {
  id: string
  status: 'pending' | 'accepted' | 'rejected'
  createdAt: number
  source: string // câu người dùng đã nhập
  draft: Draft
}

class AppDB extends Dexie {
  categories!: Table<Category, string>
  people!: Table<Person, string>
  txns!: Table<Txn, string>
  settlements!: Table<Settlement, string>
  events!: Table<EventItem, string>
  settings!: Table<Setting, string>
  proposals!: Table<Proposal, string>
  inbox!: Table<InboxRow, string>
  groups!: Table<Group, string>

  constructor() {
    super('chi-tieu-lich')
    const v1 = {
      categories: 'id, kind, synced, updatedAt',
      people: 'id, synced, updatedAt',
      txns: 'id, date, categoryId, synced, updatedAt',
      settlements: 'id, personId, synced, updatedAt',
      events: 'id, date, categoryId, synced, updatedAt',
      settings: 'key',
    }
    this.version(1).stores(v1)
    this.version(2).stores({ ...v1, proposals: 'id, status, createdAt' })
    this.version(3).stores({ ...v1, proposals: 'id, status, createdAt', inbox: 'id, status, updatedAt' })
    this.version(4).stores({ ...v1, proposals: 'id, status, createdAt', inbox: 'id, status, updatedAt', groups: 'id, synced, updatedAt' })
  }
}

export const db = new AppDB()

export const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

type Data<T extends Base> = Omit<T, keyof Base> & Partial<Base>

/** Thêm hoặc sửa một bản ghi: luôn đánh dấu chưa đồng bộ. */
export async function upsert<T extends Base>(table: Table<T, string>, data: Data<T>): Promise<string> {
  const id = data.id ?? uid()
  const row = { deleted: 0, ...data, id, updatedAt: Date.now(), synced: 0 } as unknown as T
  await table.put(row)
  return id
}

/** Xóa mềm để sau này đồng bộ được việc xóa lên cloud. */
export async function softDelete<T extends Base>(table: Table<T, string>, id: string) {
  await table.update(id as never, { deleted: 1, updatedAt: Date.now(), synced: 0 } as never)
}

const DEFAULT_CATEGORIES: Omit<Category, keyof Base>[] = [
  { name: 'Lương', kind: 'income', color: '#0f9d74', icon: '💰' },
  { name: 'Làm thêm', kind: 'income', color: '#14b8a6', icon: '🧑‍🍳' },
  { name: 'Thu nhập khác', kind: 'income', color: '#84cc16', icon: '➕' },
  { name: 'Ăn uống', kind: 'expense', color: '#f97316', icon: '🍜' },
  { name: 'Trà sữa / Cafe', kind: 'expense', color: '#d97706', icon: '🧋' },
  { name: 'Đi lại', kind: 'expense', color: '#0ea5e9', icon: '🚃' },
  { name: 'Mua sắm', kind: 'expense', color: '#ec4899', icon: '🛍️' },
  { name: 'Nhà ở', kind: 'expense', color: '#8b5cf6', icon: '🏠' },
  { name: 'Chi khác', kind: 'expense', color: '#64748b', icon: '📦' },
  { name: 'Đi học', kind: 'event', color: '#4f46e5', icon: '🎓' },
  { name: 'Làm thêm', kind: 'event', color: '#f59e0b', icon: '💼' },
  { name: 'Cuộc hẹn', kind: 'event', color: '#10b981', icon: '🤝' },
  { name: 'Khác', kind: 'event', color: '#64748b', icon: '📌' },
]

/** Chạy lần đầu: tạo sẵn các danh mục mặc định (người dùng sửa/xóa/thêm tùy ý). */
export async function seedIfEmpty() {
  if ((await db.categories.count()) > 0) return
  // id cố định: nhiều thiết bị cùng tạo danh mục mặc định sẽ trùng id, không bị nhân đôi khi đồng bộ
  // updatedAt = 0 và synced = 1: bản mặc định không tự đẩy lên cloud và luôn thua bản đã có trên cloud.
  // Chỉ khi người dùng sửa thì mới thành bản mới và được đồng bộ.
  await db.categories.bulkPut(DEFAULT_CATEGORIES.map((c, i) => ({ ...c, id: `default-${i}`, updatedAt: 0, deleted: 0 as const, synced: 1 as const })))
}

/** Xóa toàn bộ dữ liệu người dùng trên máy (dùng khi đổi tài khoản). */
export async function wipeUserData() {
  await Promise.all([db.categories, db.people, db.txns, db.settlements, db.events, db.proposals, db.inbox, db.groups].map((t) => t.clear()))
}

/** Số bản ghi chưa đồng bộ lên cloud. */
export async function pendingCount() {
  const tables = [db.categories, db.people, db.txns, db.settlements, db.events, db.groups]
  const counts = await Promise.all(tables.map((t) => t.where('synced').equals(0).count()))
  return counts.reduce((a, b) => a + b, 0)
}

// ---- Tính toán chia tiền ----

/** Phần chi tiêu của riêng tôi trong một giao dịch. */
export function myShare(t: Txn): number {
  if (t.kind === 'income') return t.amount
  if (t.shares && Object.keys(t.shares).length) return t.shares.me ?? 0
  return t.paidBy === 'me' ? t.amount : 0
}

/**
 * Số dư theo từng người: dương = họ đang nợ tôi, âm = tôi đang nợ họ.
 * Với bạn đã kết nối (có yêu cầu chia tiền), chỉ tính phần họ ĐÃ CHẤP NHẬN, để hai bên luôn khớp số.
 * Khoản đang chờ xem pendingAmounts; khoản bị từ chối hoặc hủy không còn là nợ.
 */
export function balances(txns: Txn[], settlements: Settlement[]): Record<string, number> {
  const b: Record<string, number> = {}
  for (const t of txns) {
    if (t.kind !== 'expense' || !t.shares) continue
    if (t.paidBy === 'me') {
      for (const [pid, amt] of Object.entries(t.shares)) {
        if (pid === 'me') continue
        const rq = t.splitReq?.[pid]
        if (rq && rq.status !== 'accepted') continue
        b[pid] = (b[pid] ?? 0) + amt
      }
    } else {
      b[t.paidBy] = (b[t.paidBy] ?? 0) - (t.shares.me ?? 0)
    }
  }
  for (const s of settlements) b[s.personId] = (b[s.personId] ?? 0) - s.amount
  return b
}

/** Tổng tiền đang chờ bạn bè xác nhận (chưa tính vào nợ), theo từng người. */
export function pendingAmounts(txns: Txn[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of txns) {
    for (const [pid, rq] of Object.entries(t.splitReq ?? {}))
      if (rq.status === 'unsent' || rq.status === 'pending') out[pid] = (out[pid] ?? 0) + (t.shares?.[pid] ?? 0)
  }
  return out
}
