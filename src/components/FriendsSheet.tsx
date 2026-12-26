import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { balances, db, myShare, upsert } from '../db'
import { addFriendByCode, ensureProfile, friendlyError, respondToRequest, runFriendsCycle, useInbox } from '../lib/friends'
import { cloudConfigured } from '../lib/supabase'
import { dayLabel, yen } from '../lib/util'
import { softDelete } from '../db'
import { Sheet } from './Sheet'

export function FriendsSheet({ onClose }: { onClose: () => void }) {
  const people = (useLiveQuery(() => db.people.toArray(), []) ?? []).filter((p) => !p.deleted)
  const profile = useLiveQuery(async () => (await db.settings.get('profile'))?.value as { inviteCode: string; displayName: string } | undefined, [])
  const cycleError = useLiveQuery(async () => (await db.settings.get('friendsError'))?.value as string | undefined, [])
  const { incoming, me } = useInbox()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [link, setLink] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const groups = (useLiveQuery(() => db.groups.toArray(), []) ?? []).filter((g) => !g.deleted)
  const [gname, setGname] = useState('')
  const [gmembers, setGmembers] = useState<string[]>([])
  const [gedit, setGedit] = useState<string | null>(null)
  const [gview, setGview] = useState<string | null>(null)
  const allTxns = (useLiveQuery(() => db.txns.toArray(), []) ?? []).filter((t) => !t.deleted)

  const friends = people.filter((p) => p.linkedUserId)
  const notes = people.filter((p) => !p.linkedUserId)

  useEffect(() => {
    if (!cloudConfigured) return setMsg('Chưa cấu hình Supabase nên chưa dùng được bạn bè (xem README).')
    if (!navigator.onLine) return setMsg('Đang offline. Cần có mạng để kết bạn và nhận yêu cầu.')
    ensureProfile().catch((e) => setMsg(friendlyError(e)))
    runFriendsCycle()
  }, [])
  useEffect(() => { if (profile && !name) setName(profile.displayName) }, [profile, name])

  const run = async (fn: () => Promise<unknown>, okMsg = '') => {
    setBusy(true)
    setMsg('')
    try { await fn(); setMsg(okMsg) } catch (e) { setMsg(friendlyError(e)) }
    setBusy(false)
  }

  const copy = async () => {
    if (!profile) return
    try { await navigator.clipboard.writeText(profile.inviteCode); setMsg('Đã sao chép mã.') } catch { setMsg('Không sao chép được, hãy chép tay mã trên màn hình.') }
  }
  const share = async () => {
    if (!profile) return
    const text = `Kết bạn với mình trong app Chi tiêu & Lịch, mã mời: ${profile.inviteCode}`
    if (navigator.share) { try { await navigator.share({ text }) } catch { /* người dùng hủy */ } } else copy()
  }

  const describe = (r: (typeof incoming)[number]) => {
    const who = String(r.payload.fromName || 'Bạn bè').slice(0, 40)
    if (r.kind === 'split')
      return { text: `${who} muốn chia ${yen(Number(r.payload.amount))} cho "${String(r.payload.note || r.payload.category || 'khoản chi')}" (tổng ${yen(Number(r.payload.total))}, ${r.payload.date ? dayLabel(String(r.payload.date)) : ''})`, yes: 'Chấp nhận', no: 'Từ chối' }
    const paidYou = r.payload.payerUserId === r.fromUser
    return {
      text: paidYou ? `${who} báo đã trả bạn ${yen(Number(r.payload.amount))}` : `${who} báo đã nhận ${yen(Number(r.payload.amount))} từ bạn`,
      yes: 'Xác nhận', no: 'Không đúng',
    }
  }

  return (
    <Sheet title="Bạn bè" onClose={onClose}>
      {msg && <div className="text-sm mb-2" style={{ color: 'var(--accent)' }}>{msg}</div>}
      {cycleError && <div className="bad text-sm mb-2">{cycleError}</div>}

      {incoming.length > 0 && (
        <div className="card p-3 mb-3">
          <div className="font-semibold mb-1">Yêu cầu gửi đến ({incoming.length})</div>
          {incoming.map((r) => {
            const d = describe(r)
            return (
              <div key={r.id} className="py-2" style={{ borderTop: '1px solid var(--line)' }}>
                <div className="text-sm">{d.text}</div>
                <div className="flex gap-2 mt-2">
                  <button className="btn small" disabled={busy} onClick={() => run(() => respondToRequest(r.id, true))}>{d.yes}</button>
                  <button className="btn small ghost" disabled={busy} onClick={() => run(() => respondToRequest(r.id, false))}>{d.no}</button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className="card p-3 mb-3">
        <div className="font-semibold">Mã mời của bạn</div>
        <div className="muted text-xs">Gửi mã này cho bạn bè (qua Zalo, LINE...) để họ kết bạn với bạn.</div>
        <div className="text-3xl font-extrabold my-2" style={{ letterSpacing: 4 }}>{profile?.inviteCode ?? '········'}</div>
        <div className="flex gap-2">
          <button className="btn small ghost" onClick={copy} disabled={!profile}>Sao chép</button>
          <button className="btn small ghost" onClick={share} disabled={!profile}>Chia sẻ</button>
        </div>
        <label className="label">Tên hiển thị (bạn bè sẽ thấy tên này)</label>
        <div className="flex gap-2">
          <input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <button className="btn small" disabled={busy || !name.trim() || name.trim() === profile?.displayName} onClick={() => run(() => ensureProfile(name.trim()), 'Đã lưu tên.')}>Lưu</button>
        </div>
      </div>

      <div className="card p-3 mb-3">
        <div className="font-semibold">Kết bạn bằng mã</div>
        <input className="input mt-2" placeholder="Nhập mã của bạn bè" value={code} autoCapitalize="characters" onChange={(e) => setCode(e.target.value.toUpperCase())} />
        {notes.length > 0 && (
          <>
            <label className="label">Đây là người nào trong ghi chú của bạn?</label>
            <select className="input" value={link} onChange={(e) => setLink(e.target.value)}>
              <option value="">Người mới</option>
              {notes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {link && <div className="muted text-xs mt-1">Các khoản cũ với người này vẫn chỉ là ghi chú trên máy bạn, bạn bè sẽ không thấy. Từ giờ các khoản mới sẽ gửi yêu cầu xác nhận.</div>}
          </>
        )}
        <button className="btn w-full mt-3" disabled={busy || code.trim().length < 4}
          onClick={() => run(async () => { const p = await addFriendByCode(code, link || undefined); setCode(''); setLink(''); setMsg(`Đã kết bạn với ${p.name}.`) })}>
          Kết bạn
        </button>
      </div>

      <div className="card p-3 mb-3">
        <div className="font-semibold mb-1">Bạn bè đã kết nối ({friends.length})</div>
        {friends.length === 0 && <div className="muted text-sm">Chưa có ai.</div>}
        {friends.map((p) => <div key={p.id} className="py-1">✓ {p.name}</div>)}
        {notes.length > 0 && (
          <div className="muted text-xs mt-3">
            Chỉ ghi chú (chưa kết bạn, chỉ bạn thấy): {notes.map((p) => p.name).join(', ')}
          </div>
        )}
      </div>

      <div className="card p-3 mb-3">
        <div className="font-semibold mb-1">Nhóm ({groups.length})</div>
        <div className="muted text-xs mb-2">Nói tên nhóm trong chat, vd "nhóm Đi chơi trà sữa 2100", để chia đều cho cả nhóm. Mỗi bạn đã kết nối sẽ nhận yêu cầu riêng.</div>
        {groups.map((g) => (
          <div key={g.id} className="py-1 flex items-center gap-2" style={{ borderTop: '1px solid var(--line)' }}>
            <div className="flex-1 text-sm"><b>{g.name}</b>: {g.memberIds.map((id) => people.find((p) => p.id === id)?.name).filter(Boolean).join(', ') || '(trống)'}</div>
            <button className="btn small ghost" onClick={() => setGview(gview === g.id ? null : g.id)}>Chi tiêu</button>
            <button className="btn small ghost" onClick={() => { setGedit(g.id); setGname(g.name); setGmembers(g.memberIds) }}>Sửa</button>
            <button className="btn small ghost" onClick={() => softDelete(db.groups, g.id)}>Xóa</button>
          </div>
        ))}
        {gview && (() => {
          const g = groups.find((x) => x.id === gview)
          const ts = allTxns.filter((t) => t.groupId === gview && t.kind === 'expense')
          if (!g) return null
          const total = ts.reduce((a, t) => a + t.amount, 0)
          const mine = ts.reduce((a, t) => a + myShare(t), 0)
          const paid = ts.filter((t) => t.paidBy === 'me').reduce((a, t) => a + t.amount, 0)
          const bal = Object.entries(balances(ts, [])).filter(([, v]) => v !== 0)
          return (
            <div className="p-2 my-2 text-sm" style={{ background: 'var(--bg)', borderRadius: 8 }}>
              <div className="font-semibold">{g.name}: {ts.length} khoản</div>
              <div>Cả nhóm đã chi: <b>{yen(total)}</b></div>
              <div>Phần của riêng tôi: <b>{yen(mine)}</b> <span className="muted">(đã tính vào chi tiêu cá nhân)</span></div>
              <div>Tôi đã ứng: {yen(paid)}</div>
              {bal.map(([id, v]) => <div key={id} className="muted">{people.find((p) => p.id === id)?.name ?? '?'} {v > 0 ? 'nợ tôi' : 'tôi nợ'} {yen(Math.abs(v))}</div>)}
              {ts.length === 0 && <div className="muted">Chưa có khoản nào. Gắn nhóm khi thêm giao dịch, hoặc nói tên nhóm trong chat.</div>}
            </div>
          )
        })()}
        {people.length === 0 ? <div className="muted text-sm">Cần có ít nhất một người (bạn bè hoặc ghi chú) để lập nhóm.</div> : (
          <>
            <label className="label">{gedit ? 'Sửa nhóm' : 'Nhóm mới'}</label>
            <input className="input" placeholder="Tên nhóm" maxLength={30} value={gname} onChange={(e) => setGname(e.target.value)} />
            <div className="flex flex-wrap gap-2 mt-2">
              {people.map((p) => (
                <button key={p.id} className={gmembers.includes(p.id) ? 'btn small' : 'btn small ghost'}
                  onClick={() => setGmembers((m) => (m.includes(p.id) ? m.filter((x) => x !== p.id) : [...m, p.id]))}>
                  {p.linkedUserId ? '✓ ' : ''}{p.name}
                </button>
              ))}
            </div>
            <div className="flex gap-2 mt-3">
              <button className="btn small flex-1" disabled={!gname.trim() || !gmembers.length}
                onClick={async () => {
                  await upsert(db.groups, { ...(gedit ? { id: gedit } : {}), name: gname.trim(), memberIds: gmembers })
                  setGname(''); setGmembers([]); setGedit(null)
                }}>{gedit ? 'Lưu nhóm' : 'Tạo nhóm'}</button>
              {gedit && <button className="btn small ghost" onClick={() => { setGname(''); setGmembers([]); setGedit(null) }}>Hủy</button>}
            </div>
          </>
        )}
      </div>

      <button className="btn ghost w-full" disabled={busy || !me} onClick={() => run(runFriendsCycle, 'Đã làm mới.')}>Làm mới yêu cầu</button>
    </Sheet>
  )
}
