import { useEffect } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type EventItem } from '../db'
import { supabase } from './supabase'
import { describeDue, dueReminders, type REvent } from './remindCore'

export interface RemindSettings { enabled: boolean; lead: number }
const DEFAULT: RemindSettings = { enabled: false, lead: 15 }
export const LEAD_CHOICES: [number, string][] = [
  [0, 'Đúng giờ'], [5, '5 phút'], [10, '10 phút'], [15, '15 phút'], [30, '30 phút'], [60, '1 giờ'], [120, '2 giờ'], [1440, '1 ngày'],
]
export const leadLabel = (m: number) => LEAD_CHOICES.find(([v]) => v === m)?.[1] ?? (m >= 1440 && m % 1440 === 0 ? `${m / 1440} ngày` : m >= 60 && m % 60 === 0 ? `${m / 60} giờ` : `${m} phút`)

export const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tokyo'
export const notifySupported = () => typeof Notification !== 'undefined' && 'serviceWorker' in navigator

export async function getRemind(): Promise<RemindSettings> {
  return { ...DEFAULT, ...(((await db.settings.get('remind'))?.value as Partial<RemindSettings>) ?? {}) }
}
export const useRemind = () => useLiveQuery(getRemind, []) ?? DEFAULT
const saveRemind = (s: RemindSettings) => db.settings.put({ key: 'remind', value: s })

const b64ToBytes = (s: string) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4)
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

async function registration() {
  return await navigator.serviceWorker.ready
}

/** Đăng ký thông báo đẩy với máy chủ (cần mạng + đăng nhập). Không có thì vẫn có thông báo khi đang mở app. */
async function syncPush(s: RemindSettings): Promise<string> {
  if (!supabase) return 'Chưa cấu hình Supabase nên chỉ nhắc được khi đang mở app.'
  if (!navigator.onLine) return 'Đang offline: sẽ đăng ký nhắc khi đóng app lúc có mạng.'
  const { data: sess } = await supabase.auth.getSession()
  if (!sess.session) return 'Hãy đăng nhập (mục Tài khoản) để nhận nhắc cả khi đã đóng app. Hiện chỉ nhắc khi đang mở app.'
  const reg = await registration()
  let sub = await reg.pushManager.getSubscription()
  if (!sub) {
    const { data, error } = await supabase.functions.invoke('notify', { body: { action: 'key' } })
    if (error || !data?.publicKey) return 'Chưa có hàm notify trên Supabase (xem README, mục Nhắc lịch). Hiện chỉ nhắc khi đang mở app.'
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(data.publicKey) })
  }
  const j = sub.toJSON()
  const { error } = await supabase.from('push_subs').upsert({
    id: sub.endpoint, user_id: sess.session.user.id, endpoint: sub.endpoint,
    p256dh: j.keys?.p256dh, auth: j.keys?.auth, lead_min: s.lead, tz: tz(), enabled: s.enabled, updated_at: new Date().toISOString(),
  }, { onConflict: 'id' })
  if (error) return 'Chưa tạo bảng push_subs (chạy supabase/notify.sql, xem README). Hiện chỉ nhắc khi đang mở app.'
  return ''
}

/** Bật/tắt nhắc và/hoặc đổi thời gian báo trước. Trả về thông báo cho người dùng (rỗng = ổn). */
export async function applyRemind(next: RemindSettings): Promise<string> {
  if (next.enabled) {
    if (!notifySupported()) return 'Trình duyệt này không hỗ trợ thông báo.'
    if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') {
      await saveRemind({ ...next, enabled: false })
      return 'Bạn chưa cho phép thông báo. Hãy bật trong cài đặt trang web của Chrome.'
    }
  }
  await saveRemind(next)
  try { return await syncPush(next) } catch (e) { return `Không đăng ký được nhắc nền: ${(e as Error).message}` }
}

/** Thử ngay: thông báo trên máy này, và nhờ máy chủ gửi thử nếu đã đăng ký. */
export async function testRemind(): Promise<string> {
  if (!notifySupported() || Notification.permission !== 'granted') return 'Chưa được cấp quyền thông báo.'
  const reg = await registration()
  await reg.showNotification('Thử nhắc lịch', { body: 'Thông báo trên máy này hoạt động.', tag: 'test-local', icon: '/icon-192.png' })
  if (!supabase || !navigator.onLine) return 'Đã thử trên máy này.'
  const { data, error } = await supabase.functions.invoke('notify', { body: { action: 'test' } })
  if (error) return 'Đã thử trên máy này. Chưa thử được thông báo nền (hàm notify chưa deploy hoặc chưa đăng nhập).'
  return data?.devices ? `Đã thử trên máy này và gửi ${data.sent}/${data.devices} thiết bị qua máy chủ.` : 'Đã thử trên máy này. Máy chủ chưa có thiết bị nào đăng ký.'
}

const toR = (e: EventItem): REvent => ({ id: e.id, title: e.title, date: e.date, allDay: e.allDay, startTime: e.startTime, location: e.location, repeat: e.repeat, exceptions: e.exceptions, overrides: e.overrides, remind: e.remind, deleted: e.deleted })

/** Khi đang mở app: kiểm tra mỗi 30 giây và hiện nhắc đến hạn (chạy được cả khi offline). */
export function useLocalReminders() {
  const events = useLiveQuery(() => db.events.toArray(), [])
  const remind = useRemind()
  useEffect(() => {
    if (!remind.enabled || !events || !notifySupported() || Notification.permission !== 'granted') return
    let stop = false
    const check = async () => {
      const now = Date.now()
      const due = dueReminders(events.filter((e) => !e.deleted).map(toR), now, remind.lead, tz())
      if (!due.length) return
      const done = ((await db.settings.get('notified'))?.value as Record<string, number> | undefined) ?? {}
      const fresh = due.filter((d) => !done[d.key])
      if (!fresh.length || stop) return
      const reg = await registration()
      for (const d of fresh) {
        const m = describeDue(d, now, tz())
        await reg.showNotification(m.title, { body: m.body, tag: d.key, icon: '/icon-192.png', badge: '/icon-192.png' })
        done[d.key] = now
      }
      for (const k of Object.keys(done)) if (now - done[k] > 3 * 86400000) delete done[k]
      await db.settings.put({ key: 'notified', value: done })
    }
    check()
    const t = setInterval(check, 30000)
    return () => { stop = true; clearInterval(t) }
  }, [events, remind.enabled, remind.lead])
}

/** Mỗi lần mở app: cập nhật thông tin đăng ký (múi giờ, thời gian báo trước) lên máy chủ. */
export function useKeepPushFresh() {
  const remind = useRemind()
  useEffect(() => {
    if (remind.enabled && notifySupported() && Notification.permission === 'granted') syncPush(remind).catch(() => {})
  }, [remind.enabled, remind.lead])
}
