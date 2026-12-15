import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, upsert, softDelete, pendingCount, type Category, type Kind } from '../db'
import { ColorPicker, Sheet } from '../components/Sheet'
import { ACCENTS, BACKGROUNDS, saveTheme, useTheme } from '../lib/theme'

const KIND_LABEL: Record<Kind, string> = { income: 'Thu nhập', expense: 'Chi tiêu', event: 'Lịch trình' }

export default function Settings() {
  const theme = useTheme()
  const [kind, setKind] = useState<Kind>('expense')
  const [editing, setEditing] = useState<Category | 'new' | null>(null)
  const cats = (useLiveQuery(() => db.categories.toArray(), []) ?? []).filter((c) => !c.deleted)
  const people = (useLiveQuery(() => db.people.toArray(), []) ?? []).filter((p) => !p.deleted)
  const pending = useLiveQuery(() => pendingCount(), [cats.length, people.length]) ?? 0
  const [online, setOnline] = useState(navigator.onLine)
  window.ononline = () => setOnline(true)
  window.onoffline = () => setOnline(false)

  return (
    <div className="p-4 pb-28">
      <h1 className="text-xl font-bold m-0">Cài đặt</h1>

      <div className="card p-3 mt-3">
        <div className="font-semibold">Tài khoản & đồng bộ</div>
        <div className="muted text-sm mt-1">
          Chưa đăng nhập (sẽ có ở giai đoạn 3). Mạng: {online ? 'đang online' : 'đang offline'}. Dữ liệu đang lưu trên máy: {pending} mục chờ đồng bộ.
        </div>
      </div>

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
