import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Proposal } from '../db'
import { aiParse, aiReady, AiError } from '../lib/ai'
import { fold, parseInput, type Draft } from '../lib/parser'
import { acceptProposal, addProposals, rejectProposal } from '../lib/proposals'
import { speechSupported, useSpeech } from '../lib/speech'
import { shrinkImage } from '../lib/image'
import { buildHabits } from '../lib/habits'
import { dayLabel, today, yen } from '../lib/util'
import { DraftEditor } from '../components/DraftEditor'

interface Msg {
  id: string
  role: 'user' | 'bot'
  text: string
  image?: string
  proposalIds?: string[]
}

const HINTS = ['trà sữa 700', 'lương 10000', 'họp ngày mai 9h', 'đi học 9h-16h mỗi thứ 2-6', 'Name 2 ly trà sữa 1400 chia đôi']

export default function Chat() {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<Proposal | null>(null)
  const [notice, setNotice] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  const camRef = useRef<HTMLInputElement>(null)
  const galRef = useRef<HTMLInputElement>(null)

  const cats = (useLiveQuery(() => db.categories.toArray(), []) ?? []).filter((c) => !c.deleted)
  const people = useLiveQuery(() => db.people.toArray(), []) ?? []
  const proposals = useLiveQuery(() => db.proposals.toArray(), []) ?? []
  const allTxns = useLiveQuery(() => db.txns.toArray(), []) ?? []
  const allEvents = useLiveQuery(() => db.events.toArray(), []) ?? []
  const pmap = useMemo(() => new Map(proposals.map((p) => [p.id, p])), [proposals])
  const catMap = useMemo(() => new Map(cats.map((c) => [c.id, c])), [cats])
  const shownIds = new Set(msgs.flatMap((m) => m.proposalIds ?? []))
  const leftover = proposals.filter((p) => p.status === 'pending' && !shownIds.has(p.id)).sort((a, b) => a.createdAt - b.createdAt)

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs.length, proposals.length])

  /** AI/parser đoán sai loại: đổi giữa chi tiêu và lịch trình rồi mở thẻ để chỉnh. */
  const switchType = async (p: Proposal) => {
    const d = p.draft
    let nd: Draft
    if (d.type === 'txn') {
      const c = cats.find((x) => x.kind === 'event')
      nd = { type: 'event', title: d.note || catMap.get(d.categoryId)?.name || 'Lịch trình', categoryId: c?.id ?? '', date: d.date, allDay: true, startTime: '09:00', endTime: '10:00', location: '', note: '', repeat: { freq: 'none', interval: 1, weekdays: [] } }
    } else {
      const c = cats.find((x) => x.kind === 'expense')
      nd = { type: 'txn', kind: 'expense', amount: 0, categoryId: c?.id ?? '', date: d.date, note: d.title, paidBy: 'me', shares: { me: 0 } }
    }
    await db.proposals.update(p.id, { draft: nd })
    setEditing({ ...p, draft: nd })
  }

  const groups = useLiveQuery(() => db.groups.toArray(), []) ?? []
  const groupCtx = () => groups.filter((g) => !g.deleted).map((g) => ({ id: g.id, name: g.name, members: g.memberIds.map((id) => people.find((p) => p.id === id && !p.deleted)?.name).filter((n): n is string => !!n) }))
  const ctx = () => ({ today: today(), cats, people, groups: groupCtx(), habits: buildHabits(allTxns, allEvents, cats) })
  const push = (m: Omit<Msg, 'id'>) => setMsgs((x) => [...x, { ...m, id: crypto.randomUUID?.() ?? String(Date.now() + Math.random()) }])

  const process = async (input: string, image?: { base64: string; mime: string; preview: string }) => {
    if (busy) return
    setBusy(true)
    setNotice('')
    push({ role: 'user', text: input, image: image?.preview })
    let drafts: Draft[] = []
    let via = ''
    try {
      const ready = aiReady()
      if (ready.ok) {
        try {
          drafts = await aiParse({ text: input, image: image && { base64: image.base64, mime: image.mime } }, ctx())
          via = 'AI'
        } catch (e) {
          const err = e as AiError
          if (image) throw err // ảnh thì không có phương án dự phòng
          via = `parser đơn giản, ${err.message.replace(/\.$/, '')}`
          drafts = parseInput(input, ctx())
        }
      } else {
        if (image) throw new AiError(`Đọc ảnh cần AI và mạng. ${ready.message ?? ''}`, ready.reason ?? 'failed')
        via = `parser đơn giản, ${(ready.message ?? '').replace(/\.$/, '')}`
        drafts = parseInput(input, ctx())
      }
      if (!drafts.length) {
        push({ role: 'bot', text: 'Mình chưa hiểu câu này. Thử viết kiểu "trà sữa 700", "lương 10000" hoặc "họp ngày mai 9h".' })
      } else {
        const ids = await addProposals(drafts, input)
        push({ role: 'bot', text: `Mình hiểu như sau (${via}). Hãy duyệt trước khi lưu:`, proposalIds: ids })
      }
    } catch (e) {
      push({ role: 'bot', text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const send = () => {
    const t = text.trim()
    if (!t) return
    setText('')
    process(t)
  }

  const speech = useSpeech((t) => process(t))

  const onFile = async (f?: File | null) => {
    if (!f) return
    try {
      const img = await shrinkImage(f)
      const ask = text.trim() || 'Đọc ảnh này và tạo các khoản chi hoặc lịch trình.'
      setText('')
      process(ask, img)
    } catch {
      setNotice('Không đọc được ảnh này.')
    }
  }

  const accept = async (p: Proposal) => {
    const err = await acceptProposal(p)
    if (err) setNotice(err)
  }
  const acceptAll = async (ids: string[]) => {
    for (const id of ids) {
      const p = await db.proposals.get(id)
      if (p?.status === 'pending') {
        const err = await acceptProposal(p)
        if (err) { setNotice(`Có thẻ chưa hợp lệ: ${err} Hãy sửa thẻ đó.`); return }
      }
    }
  }

  const card = (p: Proposal) => {
    const d = p.draft
    const cat = catMap.get(d.categoryId)
    if (p.status !== 'pending')
      return (
        <div key={p.id} className="muted text-sm py-1">
          {p.status === 'accepted' ? '✓ Đã lưu' : '✕ Đã bỏ'}: {d.type === 'txn' ? `${d.note || cat?.name} ${yen(d.amount)}` : d.title}
        </div>
      )
    const others = d.type === 'txn' ? Object.entries(d.shares ?? {}).filter(([k]) => k !== 'me') : []
    return (
      <div key={p.id} className="card p-3 my-2" style={{ borderLeft: `6px solid ${cat?.color ?? '#999'}` }}>
        {d.type === 'txn' ? (
          <>
            <div className="flex justify-between items-start gap-2">
              <div>
                <div className="text-xs muted">{d.kind === 'income' ? 'Thu nhập' : 'Chi tiêu'} · {cat ? `${cat.icon} ${cat.name}` : 'Chưa chọn danh mục'}</div>
                <div className="font-semibold">{d.note || cat?.name}</div>
                <div className="muted text-xs">{dayLabel(d.date)}</div>
              </div>
              <div className={`font-extrabold text-lg ${d.kind === 'income' ? 'good' : ''}`}>{d.kind === 'income' ? '+' : '-'}{yen(d.amount)}</div>
            </div>
            {others.length > 0 && (
              <div className="text-sm mt-2">
                {d.paidBy === 'me' ? 'Bạn trả' : `${d.paidBy} trả`} {yen(d.amount)}. Phần của bạn {yen(d.shares.me ?? 0)}
                {others.map(([n, a]) => <span key={n}> · {n} {yen(a)}</span>)}
                {d.paidBy === 'me' && (
                  <div className="muted text-xs mt-1">
                    {others.map(([n]) => {
                      const p = people.find((x) => !x.deleted && fold(x.name) === fold(n))
                      return <div key={n}>{p?.linkedUserId ? `✉ ${n}: sẽ gửi yêu cầu xác nhận` : `📝 ${n}: chưa kết bạn, chỉ ghi chú trên máy bạn`}</div>
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="text-xs muted">Lịch · {cat ? `${cat.icon} ${cat.name}` : 'Chưa chọn loại'}</div>
            <div className="font-semibold">{d.title}</div>
            <div className="muted text-sm">
              {dayLabel(d.date)} · {d.allDay ? 'Cả ngày' : `${d.startTime} – ${d.endTime}`}
              {d.location && ` · 📍 ${d.location}`}
              {d.repeat.freq !== 'none' && ` · 🔁 ${d.repeat.freq === 'daily' ? 'hàng ngày' : 'hàng tuần'}`}
            </div>
          </>
        )}
        <div className="flex gap-2 mt-3">
          <button className="btn small" onClick={() => accept(p)}>Chấp nhận</button>
          <button className="btn small ghost" onClick={() => setEditing(p)}>Sửa</button>
          <button className="btn small ghost" onClick={() => switchType(p)}>{p.draft.type === 'txn' ? '→ Lịch' : '→ Chi tiêu'}</button>
          <button className="btn small ghost" onClick={() => rejectProposal(p.id)}>Từ chối</button>
        </div>
      </div>
    )
  }

  const ai = aiReady()

  return (
    <div className="flex flex-col" style={{ height: '100dvh' }}>
      <div className="p-4 pb-0">
        <h1 className="text-xl font-bold m-0">Chat nhập liệu</h1>
        <div className="muted text-xs">{ai.ok ? 'AI đang bật' : `Chế độ đơn giản: ${ai.message}`}</div>
      </div>

      <div className="flex-1 overflow-y-auto p-4" style={{ paddingBottom: 150 }}>
        {msgs.length === 0 && leftover.length === 0 && (
          <div className="muted text-sm">
            Gõ hoặc nói để nhập nhanh. Mọi thứ chỉ được lưu sau khi bạn bấm <b>Chấp nhận</b>.
            <div className="flex flex-wrap gap-2 mt-3">
              {HINTS.map((h) => <button key={h} className="chip" onClick={() => setText(h)}>{h}</button>)}
            </div>
          </div>
        )}

        {leftover.length > 0 && (
          <div className="mb-4">
            <div className="muted text-xs">Còn chờ duyệt từ trước</div>
            {leftover.map(card)}
          </div>
        )}

        {msgs.map((m) => (
          <div key={m.id} className={`my-2 flex ${m.role === 'user' ? 'justify-end' : ''}`}>
            <div style={{ maxWidth: '92%' }}>
              <div
                className="p-3 text-sm"
                style={{
                  borderRadius: 16, whiteSpace: 'pre-wrap',
                  background: m.role === 'user' ? 'var(--accent)' : 'var(--card)',
                  color: m.role === 'user' ? '#fff' : 'inherit',
                  border: m.role === 'user' ? 'none' : '1px solid var(--line)',
                }}
              >
                {m.image && <img src={m.image} alt="" style={{ maxWidth: 160, borderRadius: 8, display: 'block', marginBottom: 6 }} />}
                {m.text}
              </div>
              {m.proposalIds && (
                <div>
                  {m.proposalIds.map((id) => pmap.get(id)).filter((p): p is Proposal => !!p).map(card)}
                  {m.proposalIds.filter((id) => pmap.get(id)?.status === 'pending').length > 1 && (
                    <button className="btn small mt-1" onClick={() => acceptAll(m.proposalIds!)}>Chấp nhận tất cả</button>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && <div className="muted text-sm">Đang phân tích...</div>}
        <div ref={endRef} />
      </div>

      <div style={{ position: 'fixed', left: 0, right: 0, bottom: 'calc(58px + env(safe-area-inset-bottom))', background: 'var(--bg)', borderTop: '1px solid var(--line)' }}>
        <div style={{ maxWidth: 560, margin: '0 auto' }} className="p-3">
          {(notice || speech.error) && <div className="bad text-xs mb-2">{notice || speech.error}</div>}
          {speech.listening && <div className="text-sm mb-2">🎙️ Đang nghe... {speech.interim}</div>}
          <div className="flex gap-2 items-center">
            <button className="btn ghost small" aria-label="Chụp ảnh" onClick={() => camRef.current?.click()}>📷</button>
            <button className="btn ghost small" aria-label="Chọn ảnh" onClick={() => galRef.current?.click()}>🖼️</button>
            <input className="input" placeholder="trà sữa 700, họp mai 9h..." value={text}
              onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') send() }} />
            {speechSupported && (
              <button className={`btn small ${speech.listening ? 'danger' : 'ghost'}`} aria-label="Nói" onClick={speech.listening ? speech.stop : speech.start}>🎤</button>
            )}
            <button className="btn small" onClick={send} disabled={busy || !text.trim()}>Gửi</button>
          </div>
        </div>
      </div>
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = '' }} />
      <input ref={galRef} type="file" accept="image/*" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = '' }} />

      {editing && (
        <DraftEditor
          draft={editing.draft}
          cats={cats}
          onClose={() => setEditing(null)}
          onSave={async (d) => { await db.proposals.update(editing.id, { draft: d }); setEditing(null) }}
        />
      )}
    </div>
  )
}
