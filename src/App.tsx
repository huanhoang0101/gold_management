import { useEffect, useState } from 'react'
import { seedIfEmpty } from './db'
import { useApplyTheme, useTheme } from './lib/theme'
import Home from './pages/Home'
import Transactions from './pages/Transactions'
import CalendarPage from './pages/Calendar'
import Settings from './pages/Settings'

const TABS = [
  { id: 'home', label: 'Tổng quan', icon: '📊' },
  { id: 'txn', label: 'Giao dịch', icon: '💴' },
  { id: 'cal', label: 'Lịch', icon: '📅' },
  { id: 'set', label: 'Cài đặt', icon: '⚙️' },
] as const

export default function App() {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('home')
  const [ready, setReady] = useState(false)
  const theme = useTheme()
  useApplyTheme(theme)

  useEffect(() => {
    seedIfEmpty().then(() => setReady(true))
  }, [])

  if (!ready) return null

  return (
    <div style={{ maxWidth: 560, margin: '0 auto' }}>
      {tab === 'home' && <Home />}
      {tab === 'txn' && <Transactions />}
      {tab === 'cal' && <CalendarPage />}
      {tab === 'set' && <Settings />}
      <nav className="nav">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
            <span className="ic">{t.icon}</span>
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  )
}
