import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const rawUrl = (import.meta.env?.VITE_SUPABASE_URL as string | undefined)?.trim().replace(/^["']|["']$/g, '')
// Chỉ lấy phần gốc (https://xxxx.supabase.co): bỏ dấu / cuối hoặc /rest/v1, /auth/v1 nếu lỡ dán thừa
const url = (() => {
  try { return rawUrl ? new URL(rawUrl).origin : undefined } catch { return undefined }
})()
const key = (import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim().replace(/^["']|["']$/g, '')

/** null nếu chưa cấu hình Supabase: app vẫn chạy offline bình thường. */
export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
    : null

export const cloudConfigured = !!supabase

/** Mở app từ liên kết "đặt lại mật khẩu" trong email? (đọc ngay khi tải trang, trước khi Supabase xóa phần # trên URL) */
export const openedFromRecovery = typeof location !== 'undefined' && /type=recovery/.test(location.hash)
