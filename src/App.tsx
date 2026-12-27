import { useEffect, useState } from 'react'
import { seedIfEmpty } from './db'
import { useApplyTheme, useTheme } from './lib/theme'
import Home from './pages/Home'
import Transactions from './pages/Transactions'
import CalendarPage from './pages/Calendar'
import Settings from './pages/Settings'
import Chat from './pages/Chat'
import Stats from './pages/Stats'
import { RecoveryGate } from './components/RecoveryGate'
import { useAutoSync } from './lib/sync'
import { useKeepPushFresh, useLocalReminders } from './lib/notify'
import { useInbox } from './lib/friends'

const TABS = [
  { id: 'home', label: 'Tổng quan', icon: '📊' },
  { id: 'chat', label: 'Chat', icon: '💬' },
  { id: 'txn', label: 'Giao dịch', icon: '💴' },
  { id: 'cal', label: 'Lịch', icon: '📅' },
  { id: 'stat', label: 'Thống kê', icon: '📈' },
  { id: 'set', label: 'Cài đặt', icon: '⚙️' },
] as const

export default function App() {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('home')
  const [ready, setReady] = useState(false)
  const theme = useTheme()
  useApplyTheme(theme)
  useAutoSync()
  useLocalReminders()
  useKeepPushFresh()
  const { incoming } = useInbox()

  useEffect(() => {
    seedIfEmpty().then(() => setReady(true))
  }, [])

  if (!ready) return null

  return (
    <div style={{ maxWidth: 560, margin: '0 auto' }}>
      <RecoveryGate />
      {tab === 'home' && <Home />}
      {tab === 'chat' && <Chat />}
      {tab === 'txn' && <Transactions />}
      {tab === 'cal' && <CalendarPage />}
      {tab === 'stat' && <Stats />}
      {tab === 'set' && <Settings />}
      <nav className="nav">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
            <span className="ic">{t.icon}</span>
            {t.id === 'txn' && incoming.length > 0 && <span className="badge">{incoming.length}</span>}
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  )
}
