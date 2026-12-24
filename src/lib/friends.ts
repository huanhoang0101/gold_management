// Bạn bè thật: kết bạn bằng mã mời, gửi yêu cầu chia tiền, chấp nhận, báo "đã thanh toán".
//
// Quy tắc chính:
//  * Chỉ người TRẢ TIỀN gửi yêu cầu chia tiền. Người nhận bấm Chấp nhận thì khoản đó mới vào chi tiêu của họ.
//  * Người chưa kết bạn (không có linkedUserId) vẫn chỉ là ghi chú nợ trên máy của bạn, không gửi gì đi đâu.
//  * "Đã thanh toán" với bạn đã kết nối: một bên báo, bên kia xác nhận thì nợ mới về 0.
//  * Mọi bản ghi tạo từ yêu cầu dùng id cố định (req:<id>) nên làm lại nhiều lần hoặc trên nhiều máy không bị trùng.
import { useLiveQuery } from 'dexie-react-hooks'
import type { SupabaseClient } from '@supabase/supabase-js'
import { db, upsert, type InboxRow, type Person } from '../db'
import { fold } from './parser'
import { supabase } from './supabase'
import { today } from './util'

let override: SupabaseClient | null = null
/** Dùng cho kiểm thử: thay client Supabase bằng bản giả. */
export const __setClient = (c: SupabaseClient | null) => { override = c }
const client = (): SupabaseClient => {
  const c = override ?? supabase
  if (!c) throw new Error('Chưa cấu hình Supabase.')
  return c
}

const getSetting = async <T,>(key: string) => (await db.settings.get(key))?.value as T | undefined

export async function currentUserId(): Promise<string> {
  const { data } = await client().auth.getSession()
  const id = data.session?.user.id
  if (!id) throw new Error('Hãy đăng nhập trước.')
  return id
}

/** Đổi lỗi kỹ thuật của Supabase thành câu tiếng Việt dễ hiểu. */
export function friendlyError(e: unknown): string {
  const m = String((e as { message?: string })?.message ?? e)
  if (/Could not find the function|schema cache|does not exist|relation .* does not exist/i.test(m))
    return 'Supabase chưa cài phần bạn bè. Hãy chạy file supabase/friends.sql trong SQL Editor (xem README).'
  if (/invalid code/i.test(m)) return 'Mã mời không đúng.'
  if (/self/i.test(m)) return 'Đây là mã của chính bạn.'
  if (/not pending/i.test(m)) return 'Yêu cầu này đã được xử lý rồi.'
  if (/row-level security|violates/i.test(m)) return 'Không gửi được: hai bên chưa là bạn bè.'
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Không có mạng.'
  return m
}

// ---------- Hồ sơ và kết bạn ----------
export interface Profile { inviteCode: string; displayName: string }

export async function ensureProfile(name = ''): Promise<Profile> {
  const { data, error } = await client().rpc('ensure_profile', { p_name: name })
  if (error) throw error
  const row = (Array.isArray(data) ? data[0] : data) as { invite_code: string; display_name: string }
  const profile = { inviteCode: row.invite_code, displayName: row.display_name }
  await db.settings.put({ key: 'profile', value: profile })
  await db.settings.put({ key: 'friendsEnabled', value: true })
  return profile
}

async function getProfile(): Promise<Profile> {
  return (await getSetting<Profile>('profile')) ?? ensureProfile()
}

/** Người (Person) trên máy ứng với một tài khoản bạn bè; chưa có thì tạo với id cố định. */
async function personFor(userId: string, name: string): Promise<Person> {
  const all = (await db.people.toArray()).filter((p) => !p.deleted)
  const found = all.find((p) => p.linkedUserId === userId)
  if (found) return found
  const id = `friend:${userId}`
  const clean = (name || 'Bạn').slice(0, 40)
  await upsert(db.people, { id, name: clean, linkedUserId: userId })
  return (await db.people.get(id))!
}

/** Kết bạn bằng mã. `linkPersonId`: gắn với người đã có trên máy (đang chỉ là ghi chú) thay vì tạo mới. */
export async function addFriendByCode(code: string, linkPersonId?: string): Promise<Person> {
  const { data, error } = await client().rpc('add_friend', { p_code: code.trim() })
  if (error) throw error
  const f = (Array.isArray(data) ? data[0] : data) as { friend_id: string; friend_name: string }
  const exists = (await db.people.toArray()).find((p) => !p.deleted && p.linkedUserId === f.friend_id)
  if (exists) return exists
  if (linkPersonId) {
    const p = await db.people.get(linkPersonId)
    if (p && !p.deleted && !p.linkedUserId) {
      await upsert(db.people, { ...p, linkedUserId: f.friend_id })
      return (await db.people.get(p.id))!
    }
  }
  return personFor(f.friend_id, f.friend_name)
}

/** Bạn đã kết nối trên server nhưng chưa có trên máy này (ví dụ máy thứ hai) → tạo Person. */
async function syncFriendList() {
  const { data, error } = await client().rpc('list_friends')
  if (error) throw error
  for (const f of (data ?? []) as { friend_id: string; friend_name: string }[]) await personFor(f.friend_id, f.friend_name)
}

// ---------- Gửi yêu cầu chia tiền (người trả tiền) ----------
/** Đánh dấu các phần chia dành cho bạn đã kết nối là "chưa gửi". Việc gửi thật xảy ra khi có mạng. */
export async function prepareSplitRequests(txnId: string) {
  const t = await db.txns.get(txnId)
  if (!t || t.deleted || t.kind !== 'expense' || t.paidBy !== 'me') return
  const people = await db.people.toArray()
  const splitReq = { ...(t.splitReq ?? {}) }
  let changed = false
  for (const [pid, amt] of Object.entries(t.shares ?? {})) {
    if (pid === 'me' || !(amt > 0)) continue
    const p = people.find((x) => x.id === pid && !x.deleted)
    if (!p?.linkedUserId) continue // chưa kết bạn: chỉ là ghi chú
    const cur = splitReq[pid]
    if (cur && (cur.status !== 'rejected' && cur.status !== 'cancelled' || cur.amount === amt)) continue // đang xử lý, hoặc đã bị từ chối với đúng số này
    splitReq[pid] = { id: `${t.id}:${pid}:${Date.now().toString(36)}`, amount: amt, status: 'unsent' }
    changed = true
  }
  if (changed) await upsert(db.txns, { ...t, splitReq })
}

export async function flushSplitRequests() {
  const me = await currentUserId()
  const profile = await getProfile()
  const txns = (await db.txns.toArray()).filter((t) => !t.deleted && Object.values(t.splitReq ?? {}).some((r) => r.status === 'unsent'))
  for (const t of txns) {
    for (const [pid, r] of Object.entries(t.splitReq ?? {})) {
      if (r.status !== 'unsent') continue
      const p = await db.people.get(pid)
      if (!p?.linkedUserId) continue
      const cat = await db.categories.get(t.categoryId)
      const payload = {
        txnId: t.id, personId: pid, amount: t.shares[pid], total: t.amount, note: (t.note || '').slice(0, 100),
        date: t.date, category: cat?.name ?? '', fromName: profile.displayName,
      }
      const { error } = await client().from('share_requests').upsert(
        { id: r.id, from_user: me, to_user: p.linkedUserId, kind: 'split', payload },
        { onConflict: 'id', ignoreDuplicates: true },
      )
      if (error) throw error
      const fresh = (await db.txns.get(t.id))!
      await upsert(db.txns, { ...fresh, splitReq: { ...fresh.splitReq, [pid]: { ...r, status: 'pending' } } })
    }
  }
}

/** Hủy các yêu cầu đang chờ của một khoản (khi xóa khoản đó). Cần mạng. */
export async function cancelSplitRequests(txnId: string) {
  const t = await db.txns.get(txnId)
  for (const r of Object.values(t?.splitReq ?? {})) {
    if (r.status !== 'pending') continue
    const { error } = await client().rpc('cancel_request', { p_id: r.id })
    if (error && !/not pending/i.test(error.message)) throw error
  }
}

// ---------- Báo "đã thanh toán" ----------
export async function requestSettle(personId: string, balance: number) {
  const me = await currentUserId()
  const profile = await getProfile()
  const p = await db.people.get(personId)
  if (!p?.linkedUserId || !balance) throw new Error('Không có khoản nợ để thanh toán.')
  const friend = p.linkedUserId
  // balance > 0: bạn nợ tôi, bạn là người trả. balance < 0: tôi nợ bạn, tôi là người trả.
  const payload = {
    amount: Math.abs(Math.round(balance)),
    payerUserId: balance > 0 ? friend : me,
    payeeUserId: balance > 0 ? me : friend,
    fromName: profile.displayName,
  }
  const { error } = await client().from('share_requests').insert({
    id: `settle:${crypto.randomUUID()}`, from_user: me, to_user: friend, kind: 'settle', payload,
  })
  if (error) throw error
  await refreshRequests()
}

// ---------- Nhận và xử lý yêu cầu ----------
async function applySettlement(row: InboxRow, me: string, friendUserId: string) {
  const person = await personFor(friendUserId, row.payload.fromName ?? '')
  const amount = Math.abs(Math.round(Number(row.payload.amount)))
  // amount > 0: người đó trả lại tôi; amount < 0: tôi trả lại người đó
  const signed = row.payload.payerUserId === me ? -amount : amount
  const id = `req:${row.id}`
  if (!(await db.settlements.get(id))) await upsert(db.settlements, { id, personId: person.id, amount: signed, date: today(), requestId: row.id })
}

async function applyIncomingAccepted(row: InboxRow, me: string) {
  if (row.applied) return
  if (row.kind === 'split') {
    const id = `req:${row.id}`
    if (!(await db.txns.get(id))) {
      const person = await personFor(row.fromUser, row.payload.fromName ?? '')
      const cats = (await db.categories.toArray()).filter((c) => !c.deleted && c.kind === 'expense')
      const want = fold(String(row.payload.category ?? ''))
      const cat = cats.find((c) => fold(c.name) === want) ?? cats.find((c) => fold(c.name).includes('khac')) ?? cats[cats.length - 1]
      const amount = Math.abs(Math.round(Number(row.payload.amount)))
      await upsert(db.txns, {
        id, kind: 'expense', amount, categoryId: cat?.id ?? '', date: String(row.payload.date ?? today()),
        note: String(row.payload.note ?? '').slice(0, 100), paidBy: person.id, shares: { me: amount }, requestId: row.id,
      })
    }
  } else {
    await applySettlement(row, me, row.fromUser)
  }
  await db.inbox.update(row.id, { applied: 1 })
}

async function applyOutgoing(row: InboxRow, me: string) {
  if (row.kind === 'split') {
    const t = await db.txns.get(String(row.payload.txnId))
    const cur = t?.splitReq?.[String(row.payload.personId)]
    if (t && cur && cur.id === row.id && cur.status !== row.status) {
      await upsert(db.txns, { ...t, splitReq: { ...t.splitReq, [String(row.payload.personId)]: { ...cur, status: row.status } } })
    }
  } else if (row.status === 'accepted' && !row.applied) {
    await applySettlement(row, me, row.toUser)
    await db.inbox.update(row.id, { applied: 1 })
  }
}

export async function refreshRequests() {
  const me = await currentUserId()
  const { data, error } = await client().from('share_requests').select('*').order('updated_at', { ascending: false }).limit(300)
  if (error) throw error
  for (const r of (data ?? []) as Record<string, any>[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
    const prev = await db.inbox.get(r.id)
    const row: InboxRow = {
      id: r.id, fromUser: r.from_user, toUser: r.to_user, kind: r.kind, payload: r.payload ?? {}, status: r.status,
      createdAt: Date.parse(r.created_at), updatedAt: Date.parse(r.updated_at), applied: prev?.applied ?? 0,
    }
    await db.inbox.put(row)
    if (row.fromUser === me) await applyOutgoing(row, me)
    else if (row.status === 'accepted') await applyIncomingAccepted(row, me)
  }
}

export async function respondToRequest(id: string, accept: boolean) {
  const me = await currentUserId()
  const { error } = await client().rpc('respond_request', { p_id: id, p_accept: accept })
  if (error) throw error
  const row = await db.inbox.get(id)
  if (!row) return
  const next: InboxRow = { ...row, status: accept ? 'accepted' : 'rejected', updatedAt: Date.now() }
  await db.inbox.put(next)
  if (accept) await applyIncomingAccepted(next, me)
}

/** Một vòng làm việc với bạn bè; được gọi trong chu kỳ đồng bộ. Lỗi được ghi lại để hiển thị, không làm hỏng đồng bộ chính. */
export async function runFriendsCycle() {
  const enabled = (await getSetting<boolean>('friendsEnabled')) || (await db.people.toArray()).some((p) => p.linkedUserId)
  if (!enabled) return
  try {
    await flushSplitRequests()
    await refreshRequests()
    await syncFriendList()
    await db.settings.put({ key: 'friendsError', value: '' })
  } catch (e) {
    await db.settings.put({ key: 'friendsError', value: friendlyError(e) })
  }
}

// ---------- Dùng trong giao diện ----------
export function useInbox() {
  const rows = useLiveQuery(() => db.inbox.toArray(), []) ?? []
  const me = useLiveQuery(async () => (await db.settings.get('syncUserId'))?.value as string | undefined, [])
  const byNew = [...rows].sort((a, b) => b.updatedAt - a.updatedAt)
  return {
    me,
    incoming: byNew.filter((r) => r.toUser === me && r.status === 'pending'),
    outgoingSettle: byNew.filter((r) => r.fromUser === me && r.kind === 'settle' && r.status === 'pending'),
  }
}
