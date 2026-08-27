// 경로: client/src/hooks/useRingtone.js
// 벨소리: /talk/airport-call.mp3 우선 사용, 로드 실패 시 Web Audio API fallback
import { useRef, useCallback } from 'react'

export function useRingtone() {
  const audioRef       = useRef(null)   // HTMLAudioElement
  const playPromiseRef = useRef(null)   // [FIX] play() 프로미스 추적 — 비동기 race 방지
  const timerRef       = useRef(null)   // Web Audio fallback 타이머
  const ctxRef         = useRef(null)   // Web Audio fallback AudioContext
  const stoppedRef     = useRef(true)
  const _dbgId         = useRef(Math.random().toString(36).slice(2, 6))   // [DEBUG] 인스턴스 식별

  // ── 공통 stop ──────────────────────────────────────────────
  const stop = useCallback(() => {
    console.log('[📞 DEBUG ringtone.stop()]', { inst: _dbgId.current, hasAudio: !!audioRef.current, alreadyStopped: stoppedRef.current })
    stoppedRef.current = true

    // [FIX] Chrome: play() 프로미스 resolve 후 pause — 그 전에 pause() 호출 시 에러 발생
    const audio = audioRef.current
    const p     = playPromiseRef.current
    audioRef.current       = null
    playPromiseRef.current = null

    if (audio) {
      if (p && typeof p.then === 'function') {
        // 프로미스가 아직 pending → resolve 후 즉시 pause
        p.then(() => {
          try { audio.pause(); audio.currentTime = 0 } catch {}
        }).catch(() => {})
      } else {
        try { audio.pause(); audio.currentTime = 0 } catch {}
      }
    }

    // Web Audio fallback 정지
    clearTimeout(timerRef.current)
    clearInterval(timerRef.current)
    timerRef.current = null
    const ctx = ctxRef.current
    ctxRef.current = null
    if (ctx && ctx.state !== 'closed') ctx.close().catch(() => {})
  }, [])

  // ── MP3 재생 시도 ──────────────────────────────────────────
  const playMp3 = useCallback((loop = true, onFail) => {
    try {
      const audio = new Audio('/talk/airport-call.mp3')
      audio.loop   = loop
      audio.volume = 0.75
      audioRef.current = audio

      // [FIX 2026-06-03] 로드 실패(404 등) 시 fallback 비프음 호출
      audio.addEventListener('error', () => {
        if (audioRef.current === audio) { audioRef.current = null }
        if (typeof onFail === 'function') onFail()
      }, { once: true })

      const p = audio.play()
      if (p && typeof p.then === 'function') {
        playPromiseRef.current = p
        p.then(() => {
          // 재생 시작됐는데 이미 stop()이 불린 경우
          if (stoppedRef.current) {
            try { audio.pause(); audio.currentTime = 0 } catch {}
          }
        }).catch(() => {
          // 자동재생 차단 / 로드 실패 등 → ref 초기화 + fallback
          if (audioRef.current === audio) {
            audioRef.current       = null
            playPromiseRef.current = null
          }
          // [FIX 2026-06-03] 기존엔 playMp3 가 항상 true 를 반환해 fallback 이
          //   절대 호출되지 않았음 → 재생 실패 시 비프음으로 대체.
          if (typeof onFail === 'function') onFail()
        })
      }
      return true
    } catch {
      return false
    }
  }, [])

  // ── Web Audio API fallback — 발신음 ───────────────────────
  const webAudioOutgoing = useCallback(() => {
    stoppedRef.current = false
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      ctxRef.current = ctx
      const gain = ctx.createGain(); gain.gain.value = 0.22; gain.connect(ctx.destination)
      let hi = true
      const tone = () => {
        if (stoppedRef.current || ctx.state === 'closed') return
        try {
          const o = ctx.createOscillator()
          o.type = 'sine'; o.frequency.value = hi ? 440 : 480
          o.connect(gain); o.start(); o.stop(ctx.currentTime + 0.38)
          hi = !hi
        } catch {}
      }
      tone(); timerRef.current = setInterval(tone, 800)
    } catch(e) { console.warn('[Ringtone fallback]', e) }
  }, [])

  // ── Web Audio API fallback — 수신음 ───────────────────────
  const webAudioIncoming = useCallback(() => {
    stoppedRef.current = false
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      ctxRef.current = ctx
      const gain = ctx.createGain(); gain.gain.value = 0.28; gain.connect(ctx.destination)
      const ring = () => {
        if (stoppedRef.current || ctx.state === 'closed') return
        try {
          const o1 = ctx.createOscillator()
          o1.type = 'sine'; o1.frequency.value = 400
          o1.connect(gain); o1.start(); o1.stop(ctx.currentTime + 0.35)
        } catch {}
        setTimeout(() => {
          if (stoppedRef.current || ctx.state === 'closed') return
          try {
            const o2 = ctx.createOscillator()
            o2.type = 'sine'; o2.frequency.value = 440
            o2.connect(gain); o2.start(); o2.stop(ctx.currentTime + 0.35)
          } catch {}
        }, 400)
      }
      ring(); timerRef.current = setInterval(ring, 1200)
    } catch(e) { console.warn('[Ringtone fallback]', e) }
  }, [])

  // ── 발신음 (내가 전화 걸 때) ──────────────────────────────
  const startOutgoing = useCallback(() => {
    console.log('[📞 DEBUG ringtone.startOutgoing()]', { inst: _dbgId.current })
    stop()
    stoppedRef.current = false
    // [FIX 2026-06-03] mp3 실패(404/자동재생차단) 시 비프음 fallback
    const ok = playMp3(true, webAudioOutgoing)
    if (!ok) webAudioOutgoing()
  }, [stop, playMp3, webAudioOutgoing])

  // ── 수신음 (전화 받을 때) ─────────────────────────────────
  const startIncoming = useCallback(() => {
    stop()
    stoppedRef.current = false
    const ok = playMp3(true, webAudioIncoming)
    if (!ok) webAudioIncoming()
  }, [stop, playMp3, webAudioIncoming])

  return { startOutgoing, startIncoming, stop }
}
