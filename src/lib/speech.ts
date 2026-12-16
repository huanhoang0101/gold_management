import { useCallback, useEffect, useRef, useState } from 'react'

/* eslint-disable @typescript-eslint/no-explicit-any */
const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : undefined

export const speechSupported = !!SR

/** Nhận giọng nói tiếng Việt bằng Web Speech API của Chrome (cần mạng trên Android). */
export function useSpeech(onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')
  const rec = useRef<any>(null)
  const cb = useRef(onFinal)
  cb.current = onFinal

  const stop = useCallback(() => rec.current?.stop(), [])

  const start = useCallback(() => {
    if (!SR) return setError('Trình duyệt này không hỗ trợ nhận giọng nói. Hãy dùng Chrome trên Android.')
    setError('')
    const r = new SR()
    r.lang = 'vi-VN'
    r.interimResults = true
    r.continuous = false
    r.maxAlternatives = 1
    let finalText = ''
    r.onresult = (e: any) => {
      let tmp = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript
        if (e.results[i].isFinal) finalText += t
        else tmp += t
      }
      setInterim(tmp || finalText)
    }
    r.onerror = (e: any) => {
      const map: Record<string, string> = {
        'not-allowed': 'Chưa cho phép dùng micro. Hãy cấp quyền micro cho trang này.',
        'service-not-allowed': 'Chưa cho phép dùng micro. Hãy cấp quyền micro cho trang này.',
        network: 'Nhận giọng nói cần có mạng.',
        'no-speech': 'Không nghe thấy giọng nói, thử lại nhé.',
        'audio-capture': 'Không tìm thấy micro.',
      }
      if (e.error !== 'aborted') setError(map[e.error] ?? `Lỗi giọng nói: ${e.error}`)
    }
    r.onend = () => {
      setListening(false)
      setInterim('')
      rec.current = null
      if (finalText.trim()) cb.current(finalText.trim())
    }
    rec.current = r
    setListening(true)
    try { r.start() } catch { setListening(false) }
  }, [])

  useEffect(() => () => rec.current?.abort?.(), [])

  return { listening, interim, error, start, stop }
}
