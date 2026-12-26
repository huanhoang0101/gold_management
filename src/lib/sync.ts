// Đồng bộ hai chiều với Supabase. Ghi vào máy trước, có mạng thì mới đẩy/kéo.
// Xung đột: bản có updatedAt mới hơn thắng.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Table } from 'dexie'
import { db, pendingCount, wipeUserData, type Base } from '../db'
import { supabase } from './supabase'
import { runFriendsCycle } from './friends'

type AnyTable = Table<Base & Record<string, unknown>, string>
const TABLES: [string, () => AnyTable][] = [
  ['categories', () => db.categories as unknown as AnyTable],
  ['people', () => db.people as unknown as AnyTable],
  ['txns', () => db.txns as unknown as AnyTable],
  ['settlements', () => db.settlements as unknown as AnyTable],
  ['events', () => db.events as unknown as AnyTable],
  ['groups', () => db.groups as unknown as AnyTable], // tùy chọn: bỏ qua lỗi nếu chưa chạy lại schema.sql
]
const OPTIONAL = new Set(['groups'])
const soft = async (name: string, fn: () => Promise<number>) => {
  try { return await fn() } catch (e) { if (OPTIONAL.has(name)) return 0; throw e }
}

const getSetting = async <T,>(key: string) => (await db.settings.get(key))?.value as T | undefined
const setSetting = (key: string, value: unknown) => db.settings.put({ key, value })

interface Remote { id: string; data: Record<string, unknown>; updated_at: number; deleted: boolean; server_ts: string }

let running: Promise<SyncResult> | null = null
export interface SyncResult { ok: boolean; message: string; pushed: number; pulled: number }

/** Nếu đăng nhập tài khoản khác với tài khoản đã dùng trên máy này thì xóa dữ liệu cũ (tránh trộn dữ liệu). */
export async function adoptUser(userId: string): Promise<'same' | 'new' | 'switched'> {
  const prev = await getSetting<string>('syncUserId')
  if (prev === userId) return 'same'
  if (prev) await wipeUserData()
  await db.settings.where('key').startsWith('cursor:').delete()
  await db.settings.bulkDelete(['profile', 'friendsEnabled', 'friendsError'])
  await setSetting('syncUserId', userId)
  return prev ? 'switched' : 'new'
}

async function pullTable(name: string, table: AnyTable, userId: string): Promise<number> {
  if (!supabase) return 0
  const saved = (await getSetting<string>(`cursor:${name}`)) ?? '1970-01-01T00:00:00Z'
  // lùi 5 giây để không sót bản ghi commit gần cùng lúc (áp dụng lại là vô hại)
  let from = new Date(new Date(saved).getTime() - 5000).toISOString()
  let maxSeen = saved
  let pulled = 0
  for (;;) {
    const { data, error } = await supabase
      .from(name).select('id,data,updated_at,deleted,server_ts')
      .eq('user_id', userId).gt('server_ts', from).order('server_ts', { ascending: true }).limit(500)
    if (error) throw error
    const rows = (data ?? []) as Remote[]
    for (const r of rows) {
      const local = await table.get(r.id)
      if (!local || local.synced === 1 || r.updated_at >= local.updatedAt) {
        await table.put({ ...(r.data as object), id: r.id, updatedAt: r.updated_at, deleted: r.deleted ? 1 : 0, synced: 1 } as never)
        pulled++
      }
      if (r.server_ts > maxSeen) maxSeen = r.server_ts
    }
    if (rows.length < 500) break
    from = rows[rows.length - 1].server_ts
  }
  await setSetting(`cursor:${name}`, maxSeen)
  return pulled
}

async function pushTable(name: string, table: AnyTable, userId: string): Promise<number> {
  if (!supabase) return 0
  const rows = await table.where('synced').equals(0).toArray()
  let pushed = 0
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200)
    const payload = chunk.map((r) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { id, updatedAt, deleted, synced, ...data } = r
      return { id, user_id: userId, data, updated_at: updatedAt, deleted: !!deleted }
    })
    const { error } = await supabase.from(name).upsert(payload, { onConflict: 'id' })
    if (error) throw error
    // chỉ đánh dấu đã đồng bộ nếu bản ghi chưa bị sửa trong lúc đang đẩy
    for (const r of chunk) await table.where('id').equals(r.id).modify((x: Base) => { if (x.updatedAt === r.updatedAt) x.synced = 1 })
    pushed += chunk.length
  }
  return pushed
}

export function syncNow(): Promise<SyncResult> {
  if (running) return running
  running = (async () => {
    if (!supabase) return { ok: false, message: 'Chưa cấu hình Supabase.', pushed: 0, pulled: 0 }
    if (!navigator.onLine) return { ok: false, message: 'Đang offline, sẽ đồng bộ khi có mạng.', pushed: 0, pulled: 0 }
    const { data } = await supabase.auth.getSession()
    const user = data.session?.user
    if (!user) return { ok: false, message: 'Chưa đăng nhập.', pushed: 0, pulled: 0 }
    try {
      await adoptUser(user.id)
      let pulled = 0
      let pushed = 0
      for (const [name, get] of TABLES) pulled += await soft(name, () => pullTable(name, get(), user.id)) // kéo trước để xử lý xung đột
      for (const [name, get] of TABLES) pushed += await soft(name, () => pushTable(name, get(), user.id))
      await runFriendsCycle() // chia tiền với bạn bè; lỗi ở đây không làm hỏng đồng bộ chính
      await setSetting('lastSync', Date.now())
      return { ok: true, message: 'Đã đồng bộ.', pushed, pulled }
    } catch (e) {
      const msg = (e as { message?: string })?.message ?? 'lỗi không rõ'
      return { ok: false, message: `Đồng bộ lỗi: ${msg}`, pushed: 0, pulled: 0 }
    }
  })().finally(() => { running = null })
  return running
}

/** Tự đồng bộ: khi có thay đổi chưa đẩy, khi có mạng lại, khi mở lại app, và mỗi 60 giây. */
export function useAutoSync() {
  const pending = useLiveQuery(() => pendingCount(), []) ?? 0
  const [status, setStatus] = useState<SyncResult | null>(null)
  const [busy, setBusy] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  const run = useCallback(async () => {
    setBusy(true)
    const r = await syncNow()
    setStatus(r)
    setBusy(false)
  }, [])

  useEffect(() => {
    if (!supabase) return
    if (pending > 0) {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(run, 2500)
    }
    return () => window.clearTimeout(timer.current)
  }, [pending, run])

  useEffect(() => {
    if (!supabase) return
    run()
    const onOnline = () => run()
    const onVis = () => { if (document.visibilityState === 'visible') run() }
    const { data: sub } = supabase.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_IN') run() })
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVis)
    const iv = window.setInterval(run, 60_000)
    return () => {
      sub.subscription.unsubscribe()
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVis)
      window.clearInterval(iv)
    }
  }, [run])

  return { status, busy, pending, run }
}
