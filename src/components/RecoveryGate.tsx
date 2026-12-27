import { useEffect, useState } from 'react'
import { openedFromRecovery, supabase } from '../lib/supabase'
import { Sheet } from './Sheet'

/** Hiện form đặt mật khẩu mới khi người dùng mở app từ liên kết trong email "quên mật khẩu". */
export function RecoveryGate() {
  const [open, setOpen] = useState(openedFromRecovery)
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!supabase) return
    const { data } = supabase.auth.onAuthStateChange((e) => { if (e === 'PASSWORD_RECOVERY') setOpen(true) })
    return () => data.subscription.unsubscribe()
  }, [])

  if (!open || !supabase) return null
  const save = async () => {
    if (pw.length < 6) return setMsg('Mật khẩu cần ít nhất 6 ký tự.')
    if (pw !== pw2) return setMsg('Hai ô mật khẩu chưa giống nhau.')
    setBusy(true)
    const { error } = await supabase!.auth.updateUser({ password: pw })
    setBusy(false)
    if (error) return setMsg(error.message.includes('session') ? 'Liên kết đã hết hạn. Hãy bấm "Quên mật khẩu?" để nhận liên kết mới.' : error.message)
    history.replaceState(null, '', location.pathname)
    setOpen(false)
    alert('Đã đổi mật khẩu. Bạn đang đăng nhập.')
  }
  return (
    <Sheet title="Đặt mật khẩu mới" onClose={() => setOpen(false)}>
      <label className="label">Mật khẩu mới (ít nhất 6 ký tự)</label>
      <input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
      <label className="label">Nhập lại</label>
      <input className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
      <button className="btn w-full mt-3" disabled={busy} onClick={save}>Lưu mật khẩu</button>
      {msg && <div className="bad text-sm mt-2">{msg}</div>}
    </Sheet>
  )
}
