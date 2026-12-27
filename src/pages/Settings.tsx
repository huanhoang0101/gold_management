import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, upsert, softDelete, pendingCount, type Category, type Kind } from '../db'
import { ColorPicker, Sheet } from '../components/Sheet'
import { ACCENTS, BACKGROUNDS, saveTheme, useTheme } from '../lib/theme'
import { supabase, cloudConfigured } from '../lib/supabase'
import { syncNow } from '../lib/sync'
import { applyRemind, LEAD_CHOICES, leadLabel, testRemind, useRemind } from '../lib/notify'

const KIND_LABEL: Record<Kind, string> = { income: 'Thu nhập', expense: 'Chi tiêu', event: 'Lịch trình' }

export default function Settings() {
  const theme = useTheme()
  const [kind, setKind] = useState<Kind>('expense')
  const [editing, setEditing] = useState<Category | 'new' | null>(null)
  const cats = (useLiveQuery(() => db.categories.toArray(), []) ?? []).filter((c) => !c.deleted)
  const people = (useLiveQuery(() => db.people.toArray(), []) ?? []).filter((p) => !p.deleted)

  return (
    <div className="p-4 pb-28">
      <h1 className="text-xl font-bold m-0">Cài đặt</h1>

      <AccountCard />
      <RemindCard />

      <div className="card p-3 mt-3">
        <div className="font-semibold mb-2">Giao diện</div>
        <div className="flex gap-2">
          {([['system', 'Theo máy'], ['light', 'Sáng'], ['dark', 'Tối']] as const).map(([m, n]) => (
            <button key={m} className={`chip ${theme.mode === m ? 'on' : ''}`} onClick={() => saveTheme({ mode: m })}>{n}</button>
          ))}
        </div>
        <label className="label">Màu chủ đạo</label>
        <div className="flex flex-wrap gap-2">
          {ACCENTS.map((c) => (
            <button
              key={c}
              aria-label={c}
              onClick={() => saveTheme({ accent: c })}
              style={{ width: 30, height: 30, borderRadius: '50%', background: c, cursor: 'pointer', border: theme.accent === c ? '3px solid var(--fg)' : '2px solid transparent' }}
            />
          ))}
        </div>
        <label className="label">Màu nền</label>
        <div className="flex flex-wrap gap-2">
          {BACKGROUNDS.map((b) => (
            <button key={b.id} className={`chip ${theme.bg === b.id ? 'on' : ''}`} onClick={() => saveTheme({ bg: b.id })}>{b.name}</button>
          ))}
        </div>
      </div>

      <div className="card p-3 mt-3">
        <div className="font-semibold mb-2">Danh mục</div>
        <div className="flex gap-2 mb-2">
          {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
            <button key={k} className={`chip ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>
          ))}
        </div>
        {cats.filter((c) => c.kind === kind).map((c) => (
          <button key={c.id} onClick={() => setEditing(c)} className="w-full flex items-center gap-3 py-2 bg-transparent border-0 cursor-pointer text-left" style={{ color: 'inherit' }}>
            <span className="dot" style={{ background: c.color, width: 14, height: 14 }} />
            <span>{c.icon} {c.name}</span>
          </button>
        ))}
        <button className="btn ghost small mt-2" onClick={() => setEditing('new')}>+ Thêm danh mục</button>
      </div>

      <div className="card p-3 mt-3">
        <div className="font-semibold mb-2">Bạn bè (chia tiền)</div>
        {people.length === 0 && <div className="muted text-sm">Chưa có ai. Thêm khi tạo giao dịch chia tiền.</div>}
        {people.map((p) => (
          <div key={p.id} className="flex items-center justify-between py-1">
            <span>{p.name}</span>
            <button className="btn ghost small" onClick={async () => {
              const n = prompt('Tên mới', p.name)
              if (n?.trim()) await upsert(db.people, { ...p, name: n.trim() })
            }}>Đổi tên</button>
          </div>
        ))}
      </div>

      {editing && <CategoryForm cat={editing === 'new' ? null : editing} kind={kind} onClose={() => setEditing(null)} />}
    </div>
  )
}

function CategoryForm({ cat, kind, onClose }: { cat: Category | null; kind: Kind; onClose: () => void }) {
  const [name, setName] = useState(cat?.name ?? '')
  const [icon, setIcon] = useState(cat?.icon ?? '📌')
  const [color, setColor] = useState(cat?.color ?? '#4f46e5')

  const save = async () => {
    if (!name.trim()) return
    await upsert(db.categories, { id: cat?.id, name: name.trim(), kind: cat?.kind ?? kind, color, icon: icon || '📌' })
    onClose()
  }
  const remove = async () => {
    if (cat && confirm('Xóa danh mục? Các giao dịch cũ vẫn được giữ lại.')) {
      await softDelete(db.categories, cat.id)
      onClose()
    }
  }

  return (
    <Sheet title={cat ? 'Sửa danh mục' : 'Thêm danh mục'} onClose={onClose}>
      <label className="label">Tên</label>
      <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      <label className="label">Biểu tượng (emoji)</label>
      <input className="input" value={icon} onChange={(e) => setIcon(e.target.value)} />
      <label className="label">Màu</label>
      <ColorPicker value={color} onChange={setColor} />
      <div className="flex gap-2 mt-5">
        {cat && <button className="btn danger" onClick={remove}>Xóa</button>}
        <button className="btn flex-1" onClick={save}>Lưu</button>
      </div>
    </Sheet>
  )
}

function AccountCard() {
  const pending = useLiveQuery(() => pendingCount(), []) ?? 0
  const lastSync = useLiveQuery(async () => (await db.settings.get('lastSync'))?.value as number | undefined, [])
  const [online, setOnline] = useState(navigator.onLine)
  const [email, setEmail] = useState<string | null>(null)
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [em, setEm] = useState('')
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => setEmail(data.session?.user.email ?? null))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setEmail(s?.user.email ?? null))
    return () => data.subscription.unsubscribe()
  }, [])

  const forgot = async () => {
    if (!supabase || !em.trim()) return setMsg('Nhập email của bạn ở ô trên rồi bấm lại.')
    setBusy(true)
    setMsg('')
    const { error } = await supabase.auth.resetPasswordForEmail(em.trim(), { redirectTo: window.location.origin })
    setBusy(false)
    setMsg(error ? error.message : 'Nếu email này có tài khoản, mình đã gửi liên kết đặt lại mật khẩu. Mở email trên chính điện thoại này và bấm vào liên kết.')
  }

  const submit = async () => {
    if (!supabase) return
    setBusy(true)
    setMsg('')
    const { data, error } = mode === 'in'
      ? await supabase.auth.signInWithPassword({ email: em.trim(), password: pw })
      : await supabase.auth.signUp({ email: em.trim(), password: pw })
    setBusy(false)
    if (error) setMsg(error.message)
    else if (mode === 'up' && !data.session) setMsg('Đã đăng ký. Hãy mở email để xác nhận rồi quay lại đăng nhập.')
  }

  const logout = async () => {
    if (pending > 0 && !confirm(`Còn ${pending} mục chưa đồng bộ. Đăng xuất vẫn giữ dữ liệu trên máy nhưng chưa lên cloud. Tiếp tục?`)) return
    await supabase?.auth.signOut()
  }

  const manual = async () => {
    setBusy(true)
    const r = await syncNow()
    setMsg(r.message + (r.ok ? ` (đẩy ${r.pushed}, kéo ${r.pulled})` : ''))
    setBusy(false)
  }

  return (
    <div className="card p-3 mt-3">
      <div className="font-semibold">Tài khoản & đồng bộ</div>
      <div className="muted text-sm mt-1">
        Mạng: {online ? 'online' : 'offline'} · Chờ đồng bộ: {pending} mục
        {lastSync ? ` · Lần cuối: ${new Date(lastSync).toLocaleString('vi-VN')}` : ''}
      </div>
      {!cloudConfigured && (
        <div className="text-sm mt-2">Chưa cấu hình Supabase (xem README). App vẫn dùng bình thường, dữ liệu chỉ lưu trên máy này.</div>
      )}
      {cloudConfigured && email && (
        <>
          <div className="mt-2 text-sm">Đang đăng nhập: <b>{email}</b></div>
          <div className="flex gap-2 mt-3">
            <button className="btn small" onClick={manual} disabled={busy || !online}>Đồng bộ ngay</button>
            <button className="btn small ghost" onClick={logout}>Đăng xuất</button>
          </div>
        </>
      )}
      {cloudConfigured && !email && (
        <>
          <div className="flex gap-2 mt-3">
            <button className={`chip ${mode === 'in' ? 'on' : ''}`} onClick={() => setMode('in')}>Đăng nhập</button>
            <button className={`chip ${mode === 'up' ? 'on' : ''}`} onClick={() => setMode('up')}>Đăng ký</button>
          </div>
          <label className="label">Email</label>
          <input className="input" type="email" autoComplete="email" value={em} onChange={(e) => setEm(e.target.value)} />
          <label className="label">Mật khẩu (ít nhất 6 ký tự)</label>
          <input className="input" type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={pw} onChange={(e) => setPw(e.target.value)} />
          <button className="btn w-full mt-3" onClick={submit} disabled={busy || !em || pw.length < 6 || !online}>{mode === 'in' ? 'Đăng nhập' : 'Tạo tài khoản'}</button>
          {!online && <div className="muted text-xs mt-1">Cần có mạng để đăng nhập.</div>}
          {mode === 'in' && <button className="btn small ghost mt-2" onClick={forgot} disabled={busy || !online}>Quên mật khẩu?</button>}
        </>
      )}
      {msg && <div className="text-sm mt-2">{msg}</div>}
    </div>
  )
}

function RemindCard() {
  const r = useRemind()
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [custom, setCustom] = useState('')
  const isPreset = LEAD_CHOICES.some(([v]) => v === r.lead)
  const run = async (fn: () => Promise<string>) => { setBusy(true); setMsg(''); try { setMsg(await fn()) } catch (e) { setMsg((e as Error).message) } setBusy(false) }
  return (
    <div className="card p-3 mt-3">
      <div className="flex items-center gap-2">
        <div className="font-semibold flex-1">Nhắc lịch trình</div>
        <button className={`chip ${r.enabled ? 'on' : ''}`} disabled={busy} onClick={() => run(() => applyRemind({ ...r, enabled: !r.enabled }))}>{r.enabled ? 'Đang bật' : 'Đang tắt'}</button>
      </div>
      {r.enabled && (
        <>
          <label className="label">Báo trước (mặc định cho mọi lịch)</label>
          <div className="flex flex-wrap gap-2">
            {LEAD_CHOICES.map(([v, n]) => (
              <button key={v} className={`chip ${r.lead === v ? 'on' : ''}`} disabled={busy} onClick={() => run(() => applyRemind({ ...r, lead: v }))}>{n}</button>
            ))}
          </div>
          <div className="flex items-center gap-2 mt-2">
            <input className="input" style={{ width: 90 }} inputMode="numeric" placeholder="tự nhập" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, ''))} />
            <span className="muted text-sm">phút</span>
            <button className="btn small ghost" disabled={busy || !custom || Number(custom) > 2880} onClick={() => run(async () => { const m = await applyRemind({ ...r, lead: Number(custom) }); setCustom(''); return m })}>Đặt</button>
          </div>
          {!isPreset && <div className="muted text-xs mt-1">Hiện đặt: {leadLabel(r.lead)} (tối đa 2880 phút).</div>}
          <div className="muted text-xs mt-2">Lịch cả ngày được báo lúc 8 giờ sáng. Từng lịch có thể đặt riêng (hoặc tắt) trong màn sửa lịch.</div>
          <button className="btn small ghost mt-2" disabled={busy} onClick={() => run(testRemind)}>Gửi thử thông báo</button>
        </>
      )}
      {msg && <div className="text-sm mt-2" style={{ color: 'var(--accent)' }}>{msg}</div>}
    </div>
  )
}
