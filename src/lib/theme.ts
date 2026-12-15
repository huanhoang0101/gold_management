import { useEffect } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'

export interface Theme {
  mode: 'light' | 'dark' | 'system'
  accent: string
  bg: string // id của bảng màu nền
}

export const ACCENTS = ['#4f46e5', '#0ea5e9', '#0f9d74', '#f97316', '#ec4899', '#8b5cf6', '#e5484d']

export const BACKGROUNDS = [
  { id: 'default', name: 'Mặc định', light: '#f6f7fb', dark: '#0f1115' },
  { id: 'warm', name: 'Kem', light: '#faf6ef', dark: '#17140f' },
  { id: 'mint', name: 'Bạc hà', light: '#eef7f3', dark: '#0d1613' },
  { id: 'sky', name: 'Trời', light: '#eef4fb', dark: '#0d131b' },
  { id: 'rose', name: 'Hồng', light: '#fbeff3', dark: '#1a1015' },
  { id: 'black', name: 'Đen thuần', light: '#ffffff', dark: '#000000' },
]

export const DEFAULT_THEME: Theme = { mode: 'system', accent: '#4f46e5', bg: 'default' }

export function useTheme(): Theme {
  const row = useLiveQuery(() => db.settings.get('theme'), [])
  return { ...DEFAULT_THEME, ...((row?.value as Partial<Theme>) ?? {}) }
}

export async function saveTheme(patch: Partial<Theme>) {
  const row = await db.settings.get('theme')
  await db.settings.put({ key: 'theme', value: { ...DEFAULT_THEME, ...((row?.value as object) ?? {}), ...patch } })
}

/** Áp dụng theme lên toàn app (class dark + biến CSS). */
export function useApplyTheme(theme: Theme) {
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = theme.mode === 'dark' || (theme.mode === 'system' && mq.matches)
      const bg = BACKGROUNDS.find((b) => b.id === theme.bg) ?? BACKGROUNDS[0]
      const root = document.documentElement
      root.classList.toggle('dark', dark)
      root.style.setProperty('--accent', theme.accent)
      root.style.setProperty('--bg', dark ? bg.dark : bg.light)
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? bg.dark : theme.accent)
    }
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme.mode, theme.accent, theme.bg])
}
