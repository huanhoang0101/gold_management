import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, upsert, softDelete, myShare, balances, pendingAmounts, type Txn, type Category, type Person } from '../db'
import { Sheet, MonthNav } from '../components/Sheet'
import { FriendsSheet } from '../components/FriendsSheet'
import { cancelSplitRequests, friendlyError, prepareSplitRequests, requestSettle, useInbox } from '../lib/friends'
import { addMonths, dayLabel, monthKey, monthLabel, today, toInt, yen } from '../lib/util'

export default function Transactions() {
  const [month, setMonth] = useState(monthKey(today()))
  const [filter, setFilter] = useState<'all' | 'income' | 'expense'>('all')
  const [editing, setEditing] = useState<Txn | 'new' | null>(null)
  const [friendsOpen, setFriendsOpen] = useState(false)
  const inbox = useInbox()
  const groupRows = useLiveQuery(() => db.groups.toArray(), []) ?? []
  const groupName = useMemo(() => new Map(groupRows.filter((g) => !g.deleted).map((g) => [g.id, g.name])), [groupRows])

  const cats = useLiveQuery(() => db.categories.toArray(), []) ?? []
  const people = useLiveQuery(() => db.people.toArray(), []) ?? []
  const allTxns = useLiveQuery(() => db.txns.toArray(), []) ?? []
  const settlements = useLiveQuery(() => db.settlements.toArray(), []) ?? []

  const catMap = useMemo(() => new Map(cats.map((c) => [c.id, c])), [cats])
  const peopleMap = useMemo(() => new Map(people.filter((p) => !p.deleted).map((p) => [p.id, p])), [people])
  const live = allTxns.filter((t) => !t.deleted)
  const list = live
    .filter((t) => monthKey(t.date) === month && (filter === 'all' || t.kind === filter))
    .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt)

  const bal = balances(live, settlements.filter((s) => !s.deleted))
  const debts = Object.entries(bal).filter(([id, v]) => v !== 0 && peopleMap.has(id))
  const pend = Object.entries(pendingAmounts(live)).filter(([id, v]) => v > 0 && peopleMap.has(id))
  const settling = (personId: string) => inbox.outgoingSettle.some((r) => r.toUser === peopleMap.get(personId)?.linkedUserId)

  const groups = new Map<string, Txn[]>()
  for (const t of list) groups.set(t.date, [...(groups.get(t.date) ?? []), t])

  const settle = async (personId: string, amount: number) => {
    const person = peopleMap.get(personId)
    const name = person?.name ?? ''
    if (person?.linkedUserId) {
      if (!navigator.onLine) return alert('Cần có mạng để báo thanh toán cho bạn bè.')
      const what = amount > 0 ? `${name} đã trả bạn` : `bạn đã trả ${name}`
      if (!confirm(`Báo ${what} ${yen(Math.abs(amount))}? ${name} cần xác nhận thì nợ mới về 0.`)) return
      try { await requestSettle(personId, amount) } catch (e) { alert(friendlyError(e)) }
      return
    }
    if (!confirm(`Xác nhận đã thanh toán ${yen(Math.abs(amount))} với ${name}?`)) return
    await upsert(db.settlements, { personId, amount, date: today() })
  }

  return (
    <div className="p-4 pb-32">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold m-0">Giao dịch</h1>
        <button className="btn ghost small" onClick={() => setFriendsOpen(true)}>
          👥 Bạn bè{inbox.incoming.length > 0 && <span className="badge" style={{ position: 'static', marginLeft: 4 }}>{inbox.incoming.length}</span>}
        </button>
      </div>

      {(debts.length > 0 || pend.length > 0) && (
        <div className="card p-3 mt-3">
          <div className="font-semibold mb-1">Chia tiền với bạn bè</div>
          {debts.map(([id, v]) => (
            <div key={id} className="flex items-center justify-between py-1">
              <div>
                {v > 0 ? (
                  <><b>{peopleMap.get(id)?.name}</b> nợ bạn <b className="good">{yen(v)}</b></>
                ) : (
                  <>Bạn nợ <b>{peopleMap.get(id)?.name}</b> <b className="bad">{yen(-v)}</b></>
                )}
              </div>
              {settling(id)
                ? <span className="muted text-xs">⏳ chờ {peopleMap.get(id)?.name} xác nhận</span>
                : <button className="btn small ghost" onClick={() => settle(id, v)}>Đã thanh toán</button>}
            </div>
          ))}
          {pend.map(([id, v]) => (
            <div key={`p-${id}`} className="muted text-sm py-1">⏳ {peopleMap.get(id)?.name}: chờ xác nhận {yen(v)} (chưa tính vào nợ)</div>
          ))}
        </div>
      )}

      <MonthNav label={monthLabel(month)} onPrev={() => setMonth(addMonths(month, -1))} onNext={() => setMonth(addMonths(month, 1))} />
      <div className="flex gap-2 mb-3">
        {(['all', 'expense', 'income'] as const).map((f) => (
          <button key={f} className={`chip ${filter === f ? 'on' : ''}`} onClick={() => setFilter(f)}>
            {f === 'all' ? 'Tất cả' : f === 'expense' ? 'Chi' : 'Thu'}
          </button>
        ))}
      </div>

      {list.length === 0 && <div className="muted text-center py-10">Chưa có giao dịch nào trong tháng này.</div>}

      {[...groups.entries()].map(([date, items]) => (
        <div key={date} className="mb-3">
          <div className="muted text-xs mb-1">{dayLabel(date)}</div>
          <div className="card">
            {items.map((t, i) => {
              const c = catMap.get(t.categoryId)
              const mine = myShare(t)
              const others = Object.entries(t.shares ?? {}).filter(([k]) => k !== 'me')
              return (
                <button
                  key={t.id}
                  onClick={() => setEditing(t)}
                  className="w-full text-left flex items-center gap-3 p-3 bg-transparent border-0 cursor-pointer"
                  style={{ color: 'inherit', borderTop: i ? '1px solid var(--line)' : 'none' }}
                >
                  <span className="dot" style={{ background: c?.color ?? '#999', width: 12, height: 12 }} />
                  <div className="flex-1 min-w-0">
                    <div className="font-medium truncate">{t.note || c?.name || 'Không tên'}</div>
                    <div className="muted text-xs truncate">
                      {c?.name}
                      {t.groupId && groupName.get(t.groupId) && <> · 👥 {groupName.get(t.groupId)}</>}
                      {t.kind === 'expense' && others.length > 0 && (
                        <> · {t.paidBy === 'me' ? 'bạn trả' : `${peopleMap.get(t.paidBy)?.name ?? '?'} trả`} tổng {yen(t.amount)}</>
                      )}

                    </div>
                    {(t.splitReq || t.requestId) && (
                      <div className="muted text-xs">
                        {Object.entries(t.splitReq ?? {}).map(([pid, r]) => (
                          <span key={pid} style={{ marginRight: 8 }}>
                            {r.status === 'accepted' ? '✓ đã xác nhận' : r.status === 'rejected' ? '✕ từ chối' : r.status === 'cancelled' ? '⊘ đã hủy' : '⏳ chờ'} {peopleMap.get(pid)?.name}
                          </span>
                        ))}
                        {t.requestId && 'theo yêu cầu của bạn bè'}
                      </div>
                    )}
                  </div>
                  <div className={`font-bold ${t.kind === 'income' ? 'good' : ''}`}>
                    {t.kind === 'income' ? '+' : '-'}{yen(mine)}
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      ))}

      <button className="fab" onClick={() => setEditing('new')} aria-label="Thêm giao dịch">+</button>
      {friendsOpen && <FriendsSheet onClose={() => setFriendsOpen(false)} />}
      {editing && <TxnForm txn={editing === 'new' ? null : editing} cats={cats.filter((c) => !c.deleted)} people={people.filter((p) => !p.deleted)} onClose={() => setEditing(null)} />}
    </div>
  )
}

export function TxnForm({ txn, cats, people, onClose }: { txn: Txn | null; cats: Category[]; people: Person[]; onClose: () => void }) {
  const groups = (useLiveQuery(() => db.groups.toArray(), []) ?? []).filter((g) => !g.deleted)
  const [groupId, setGroupId] = useState(txn?.groupId ?? '')
  const [kind, setKind] = useState<'income' | 'expense'>(txn?.kind ?? 'expense')
  const [amount, setAmount] = useState(txn ? String(txn.amount) : '')
  const [date, setDate] = useState(txn?.date ?? today())
  const [note, setNote] = useState(txn?.note ?? '')
  const [categoryId, setCategoryId] = useState(txn?.categoryId ?? '')
  const hasSplit = !!txn && Object.keys(txn.shares ?? {}).some((k) => k !== 'me')
  const [split, setSplit] = useState(hasSplit)
  const [paidBy, setPaidBy] = useState(txn?.paidBy ?? 'me')
  const [shares, setShares] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(txn?.shares ?? {}).map(([k, v]) => [k, String(v)])),
  )
  const [newPerson, setNewPerson] = useState('')
  const [error, setError] = useState('')

  const kindCats = cats.filter((c) => c.kind === kind)
  const cat = kindCats.find((c) => c.id === categoryId) ?? kindCats[0]
  const total = toInt(amount)
  const participants = [{ id: 'me', name: 'Tôi' }, ...people.map((p) => ({ id: p.id, name: p.name }))]
  const included = participants.filter((p) => shares[p.id] !== undefined)

  const toggle = (id: string) =>
    setShares((s) => {
      const n = { ...s }
      if (n[id] !== undefined) delete n[id]
      else n[id] = '0'
      return n
    })

  const splitEqually = () => {
    const ids = included.map((p) => p.id)
    if (!ids.length || !total) return
    const base = Math.floor(total / ids.length)
    let rest = total - base * ids.length
    const n: Record<string, string> = {}
    for (const id of ids) n[id] = String(base + (rest-- > 0 ? 1 : 0))
    setShares(n)
  }

  const addPerson = async () => {
    const name = newPerson.trim()
    if (!name) return
    const id = await upsert(db.people, { name })
    setNewPerson('')
    setShares((s) => ({ ...s, [id]: '0' }))
  }

  const save = async () => {
    if (total <= 0) return setError('Nhập số tiền lớn hơn 0.')
    if (!cat) return setError('Chọn danh mục (thêm trong Cài đặt nếu chưa có).')
    let finalShares: Record<string, number> = kind === 'expense' ? { me: total } : {}
    let finalPaidBy = 'me'
    if (kind === 'expense' && split) {
      const entries = included.map((p) => [p.id, toInt(shares[p.id])] as const)
      const sum = entries.reduce((a, [, v]) => a + v, 0)
      if (entries.length < 2) return setError('Chọn ít nhất 2 người để chia.')
      if (sum !== total) return setError(`Tổng các phần (${yen(sum)}) phải bằng ${yen(total)}.`)
      if (paidBy !== 'me' && !entries.some(([id]) => id === paidBy)) return setError('Người trả tiền phải nằm trong danh sách chia.')
      finalShares = Object.fromEntries(entries)
      finalPaidBy = paidBy
    }
    const active = Object.values(txn?.splitReq ?? {}).some((r) => r.status === 'unsent' || r.status === 'pending' || r.status === 'accepted')
    const norm = (o: Record<string, number>) => JSON.stringify(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)))
    if (txn && active && (kind !== txn.kind || total !== txn.amount || finalPaidBy !== txn.paidBy || norm(finalShares) !== norm(txn.shares ?? {})))
      return setError('Khoản này đã gửi yêu cầu chia tiền cho bạn bè nên không đổi được số tiền, người trả hay cách chia. Bạn vẫn sửa được ngày, ghi chú và danh mục.')
    const id = await upsert(db.txns, {
      id: txn?.id, kind, amount: total, categoryId: cat.id, date, note: note.trim(),
      paidBy: finalPaidBy, shares: finalShares, splitReq: txn?.splitReq, requestId: txn?.requestId, groupId: groupId || undefined,
    })
    await prepareSplitRequests(id)
    onClose()
  }

  const remove = async () => {
    if (!txn) return
    const rs = Object.values(txn.splitReq ?? {})
    if (rs.some((r) => r.status === 'accepted'))
      return alert('Bạn bè đã chấp nhận khoản này nên không xóa được. Hãy nhờ họ xóa khoản của họ, rồi ghi khoản điều chỉnh nếu cần.')
    if (!confirm('Xóa giao dịch này?')) return
    if (rs.some((r) => r.status === 'pending')) {
      if (!navigator.onLine) return alert('Khoản này có yêu cầu đang chờ bạn bè. Cần có mạng để hủy yêu cầu trước khi xóa.')
      try { await cancelSplitRequests(txn.id) } catch (e) { return alert(friendlyError(e)) }
    }
    await softDelete(db.txns, txn.id)
    onClose()
  }

  return (
    <Sheet title={txn ? 'Sửa giao dịch' : 'Thêm giao dịch'} onClose={onClose}>
      <div className="flex gap-2">
        <button className={`chip ${kind === 'expense' ? 'on' : ''}`} onClick={() => { setKind('expense'); setCategoryId('') }}>Chi tiêu</button>
        <button className={`chip ${kind === 'income' ? 'on' : ''}`} onClick={() => { setKind('income'); setCategoryId(''); setSplit(false) }}>Thu nhập</button>
      </div>

      <label className="label">Số tiền (¥)</label>
      <input className="input" inputMode="numeric" placeholder="700" value={amount} onChange={(e) => setAmount(e.target.value)} />

      <label className="label">Danh mục</label>
      <div className="flex flex-wrap gap-2">
        {kindCats.map((c) => (
          <button key={c.id} className={`chip ${cat?.id === c.id ? 'on' : ''}`} onClick={() => setCategoryId(c.id)}>
            {c.icon} {c.name}
          </button>
        ))}
      </div>

      <label className="label">Ngày</label>
      <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />

      {groups.length > 0 && (
        <>
          <label className="label">Nhóm / chuyến đi (vẫn tính vào chi tiêu cá nhân)</label>
          <select className="input" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
            <option value="">Không thuộc nhóm</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </>
      )}

      <label className="label">Ghi chú</label>
      <input className="input" placeholder="Trà sữa, bún bò..." value={note} onChange={(e) => setNote(e.target.value)} />

      {kind === 'expense' && (
        <div className="card p-3 mt-4">
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />
            Chia tiền với bạn bè
          </label>
          {split && (
            <>
              <label className="label">Ai trả tiền?</label>
              <div className="flex flex-wrap gap-2">
                {participants.map((p) => (
                  <button key={p.id} className={`chip ${paidBy === p.id ? 'on' : ''}`} onClick={() => setPaidBy(p.id)}>{p.name}</button>
                ))}
              </div>

              <label className="label">Phần của từng người</label>
              {participants.map((p) => (
                <div key={p.id} className="flex items-center gap-2 mb-2">
                  <input type="checkbox" checked={shares[p.id] !== undefined} onChange={() => toggle(p.id)} />
                  <div className="w-24 truncate">{p.name}</div>
                  <input
                    className="input"
                    inputMode="numeric"
                    disabled={shares[p.id] === undefined}
                    value={shares[p.id] ?? ''}
                    onChange={(e) => setShares((s) => ({ ...s, [p.id]: e.target.value }))}
                  />
                </div>
              ))}
              <div className="flex gap-2 mt-2">
                <input className="input" placeholder="Thêm bạn mới..." value={newPerson} onChange={(e) => setNewPerson(e.target.value)} />
                <button className="btn ghost small" onClick={addPerson}>Thêm</button>
              </div>
              <button className="btn ghost small mt-3" onClick={splitEqually}>Chia đều</button>
            </>
          )}
        </div>
      )}

      {error && <div className="bad mt-3 text-sm">{error}</div>}
      <div className="flex gap-2 mt-5">
        {txn && <button className="btn danger" onClick={remove}>Xóa</button>}
        <button className="btn flex-1" onClick={save}>Lưu</button>
      </div>
    </Sheet>
  )
}
