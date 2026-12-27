// Supabase Edge Function: nhắc lịch qua thông báo đẩy (Web Push), kể cả khi đã đóng app.
// - Cron của Supabase (pg_cron, xem supabase/notify.sql) gọi hàm này mỗi phút kèm header x-cron-secret.
// - App gọi { action: 'key' } để lấy khóa công khai VAPID, { action: 'test' } (đã đăng nhập) để thử gửi.
// Khóa VAPID được hàm tự tạo lần đầu và lưu trong bảng push_config (chỉ service role đọc được),
// nên không cần dán khóa bí mật nào vào app hay GitHub.
import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'
import { describeDue, dueReminders, type REvent } from './remindCore.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

const b64url = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

async function getConfig(key: string): Promise<string | null> {
  const { data } = await admin.from('push_config').select('value').eq('key', key).maybeSingle()
  return data?.value ?? null
}

async function vapid(): Promise<{ publicKey: string; privateKey: string }> {
  const pub = await getConfig('vapid_public')
  const priv = await getConfig('vapid_private')
  if (pub && priv) return { publicKey: pub, privateKey: priv }
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const publicKey = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)))
  const privateKey = (await crypto.subtle.exportKey('jwk', kp.privateKey)).d!
  // ignoreDuplicates: nếu hai yêu cầu cùng tạo, bản đến trước thắng; rồi đọc lại bản đã lưu
  await admin.from('push_config').upsert([{ key: 'vapid_public', value: publicKey }, { key: 'vapid_private', value: privateKey }], { onConflict: 'key', ignoreDuplicates: true })
  return { publicKey: (await getConfig('vapid_public'))!, privateKey: (await getConfig('vapid_private'))! }
}

async function setup() {
  const v = await vapid()
  webpush.setVapidDetails(Deno.env.get('SUPABASE_URL')!, v.publicKey, v.privateKey)
  return v
}

type Sub = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string; lead_min: number; tz: string }

async function push(sub: Sub, payload: unknown): Promise<'ok' | 'gone' | 'error'> {
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), { TTL: 3600 })
    return 'ok'
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode
    if (code === 404 || code === 410) {
      await admin.from('push_subs').delete().eq('id', sub.id)
      return 'gone'
    }
    console.error('push failed', code, String((e as Error).message).slice(0, 200))
    return 'error'
  }
}

const yen = (n: number) => `¥${Math.round(Number(n) || 0).toLocaleString('en-US')}`

/** Báo cho người nhận khi bạn bè gửi yêu cầu chia tiền / báo thanh toán (trong 30 phút gần đây, mỗi yêu cầu một lần). */
async function runFriendRequests(byUser: Map<string, Sub[]>, now: number): Promise<number> {
  const ids = [...byUser.keys()]
  if (!ids.length) return 0
  const since = new Date(now - 30 * 60000).toISOString()
  const { data: reqs } = await admin.from('share_requests').select('id,to_user,kind,payload').in('to_user', ids).eq('status', 'pending').gt('created_at', since).limit(200)
  let sent = 0
  for (const r of (reqs ?? []) as { id: string; to_user: string; kind: string; payload: Record<string, unknown> }[]) {
    const who = String(r.payload?.fromName || 'Bạn bè').slice(0, 40)
    const msg = r.kind === 'split'
      ? { title: `${who} gửi yêu cầu chia tiền`, body: `${yen(Number(r.payload.amount))} cho "${String(r.payload.note || r.payload.category || 'khoản chi').slice(0, 60)}"` }
      : { title: `${who} báo thanh toán`, body: `${yen(Number(r.payload.amount))}, hãy mở app để xác nhận` }
    for (const sub of byUser.get(r.to_user) ?? []) {
      const { data: claimed } = await admin.from('push_sent').upsert({ sub_id: sub.id, key: `req:${r.id}` }, { onConflict: 'sub_id,key', ignoreDuplicates: true }).select()
      if (!claimed?.length) continue
      if ((await push(sub, { ...msg, tag: `req:${r.id}`, url: '/' })) === 'ok') sent++
    }
  }
  return sent
}

async function runCron() {
  await setup()
  const now = Date.now()
  const { data: subs } = await admin.from('push_subs').select('*').eq('enabled', true).limit(5000)
  const byUser = new Map<string, Sub[]>()
  for (const s of (subs ?? []) as Sub[]) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s])
  let sent = 0
  for (const [userId, list] of byUser) {
    const { data: rows } = await admin.from('events').select('id,data,deleted').eq('user_id', userId).eq('deleted', false).limit(3000)
    const events: REvent[] = (rows ?? []).map((r: { id: string; data: Record<string, unknown> }) => ({ ...(r.data as object), id: r.id } as REvent))
    for (const sub of list) {
      for (const due of dueReminders(events, now, sub.lead_min, sub.tz || 'Asia/Tokyo')) {
        // giữ chỗ trước khi gửi: mỗi lời nhắc chỉ gửi một lần cho mỗi thiết bị
        const { data: claimed } = await admin.from('push_sent').upsert({ sub_id: sub.id, key: due.key }, { onConflict: 'sub_id,key', ignoreDuplicates: true }).select()
        if (!claimed?.length) continue
        const msg = describeDue(due, now, sub.tz || 'Asia/Tokyo')
        if ((await push(sub, { ...msg, tag: due.key, url: '/' })) === 'ok') sent++
      }
    }
  }
  sent += await runFriendRequests(byUser, now)
  await admin.from('push_sent').delete().lt('sent_at', new Date(now - 3 * 86400000).toISOString())
  return sent
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  let body: { action?: string } = {}
  try { body = await req.json() } catch { /* cron gửi {} */ }

  if (body.action === 'key') return json({ publicKey: (await vapid()).publicKey })

  if (body.action === 'test') {
    const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const { data: u } = await userClient.auth.getUser()
    if (!u.user) return json({ error: 'login' }, 401)
    await setup()
    const { data: subs } = await admin.from('push_subs').select('*').eq('user_id', u.user.id).eq('enabled', true)
    let ok = 0
    for (const s of (subs ?? []) as Sub[]) if ((await push(s, { title: 'Thử nhắc lịch', body: 'Thông báo đang hoạt động.', tag: 'test', url: '/' })) === 'ok') ok++
    return json({ sent: ok, devices: subs?.length ?? 0 })
  }

  const secret = await getConfig('cron_secret')
  if (!secret || req.headers.get('x-cron-secret') !== secret) return json({ error: 'forbidden' }, 403)
  return json({ sent: await runCron() })
})
