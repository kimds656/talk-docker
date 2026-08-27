// 경로: client/src/components/chat/RoomUrlModal.jsx
// [FIX 2026-05-08 v6] 멤버용 채팅방 URL 복사 모달
//
// 기능:
//   1. 마운트 시 클립보드 자동 복사 시도 (3중 fallback)
//   2. URL 표시 (선택 가능)
//   3. "복사" 버튼 — 다시 복사 시도
//
// 호출 예:
//   {showRoomUrl && <RoomUrlModal roomId={roomId} onClose={() => setShowRoomUrl(false)} />}

import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

export default function RoomUrlModal({ roomId, onClose }) {
  const [copied, setCopied] = useState(false)
  const [copyMethod, setCopyMethod] = useState(null) // 'modern' | 'legacy' | 'manual'
  const inputRef = useRef(null)

  // URL 생성
  const baseUrl = `${window.location.protocol}//${window.location.host}`
  const isCapacitor = typeof window !== 'undefined' && !!window.Capacitor
  const path = isCapacitor ? `/chat/r/${roomId}` : `/talk/chat/r/${roomId}`
  const url = `${baseUrl}${path}`

  // ── 클립보드 복사 (3중 fallback) ──
  const tryCopy = () => {
    // 1) Modern Clipboard API
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(() => {
        setCopied(true)
        setCopyMethod('modern')
        setTimeout(() => setCopied(false), 2000)
      }).catch(() => {
        // 2) Legacy execCommand
        tryLegacyCopy()
      })
    } else {
      tryLegacyCopy()
    }
  }

  const tryLegacyCopy = () => {
    try {
      const ta = document.createElement('textarea')
      ta.value = url
      ta.style.position = 'fixed'
      ta.style.left = '-9999px'
      ta.style.top = '0'
      ta.setAttribute('readonly', '')
      document.body.appendChild(ta)
      ta.select()
      ta.setSelectionRange(0, ta.value.length)
      const ok = document.execCommand('copy')
      document.body.removeChild(ta)
      if (ok) {
        setCopied(true)
        setCopyMethod('legacy')
        setTimeout(() => setCopied(false), 2000)
      } else {
        setCopyMethod('manual')
        // input 자동 select — 사용자가 Ctrl+C 로 복사
        inputRef.current?.select()
      }
    } catch (e) {
      console.warn('[execCommand 실패]', e?.message)
      setCopyMethod('manual')
      inputRef.current?.select()
    }
  }

  // 마운트 시 자동 복사 시도
  useEffect(() => {
    tryCopy()
  }, []) // eslint-disable-line

  const handleManualSelect = () => {
    inputRef.current?.select()
    inputRef.current?.setSelectionRange(0, url.length)
  }

  return createPortal(
    <div onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
        zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 20, fontFamily: 'inherit',
      }}>
      <div onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--bg-card, #fff)', borderRadius: 14, width: '100%',
          maxWidth: 420, boxShadow: '0 12px 40px rgba(0,0,0,0.18)',
          overflow: 'hidden',
        }}>

        {/* 헤더 */}
        <div style={{
          padding: '14px 16px', borderBottom: '0.5px solid var(--border-s, #e4e7ec)',
          display: 'flex', alignItems: 'center', gap: 10,
        }}>
          <div style={{
            width: 28, height: 28, borderRadius: 7, background: '#eff6ff',
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
              stroke="#2563eb" strokeWidth="2" strokeLinecap="round">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
            </svg>
          </div>
          <div style={{ flex: 1, fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>
            방 URL 공유
          </div>
          <button onClick={onClose}
            style={{
              width: 24, height: 24, borderRadius: '50%',
              background: 'var(--bg-hover, #f1f5f9)', border: 'none', cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
            <X size={11} color="var(--text-3, #5b6373)" />
          </button>
        </div>

        {/* 본문 */}
        <div style={{ padding: 16 }}>

          {/* 안내 메시지 */}
          <div style={{
            fontSize: 11.5, color: 'var(--text-2)', lineHeight: 1.5, marginBottom: 12,
            background: 'var(--bg-panel, #f8fafc)', borderRadius: 8, padding: '9px 11px',
          }}>
            이 링크를 받은 <strong style={{ color: 'var(--text-1)' }}>가입된 멤버</strong>는
            <br />클릭하면 채팅방에 자동으로 입장합니다.
          </div>

          {/* URL 표시 + 복사 버튼 */}
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            <input ref={inputRef} type="text" readOnly value={url}
              onClick={handleManualSelect}
              style={{
                flex: 1, padding: '8px 11px', fontSize: 11,
                fontFamily: 'monospace', color: 'var(--text-1)',
                background: 'var(--bg-panel, #f8fafc)',
                border: '0.5px solid var(--border-s, #e4e7ec)',
                borderRadius: 7, outline: 'none', cursor: 'text',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}
            />
            <button onClick={tryCopy}
              style={{
                padding: '8px 14px', borderRadius: 7, border: 'none',
                background: copied ? '#16a34a' : '#2563eb',
                color: '#fff', fontSize: 11, fontWeight: 600,
                cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0,
                transition: 'background .2s', minWidth: 60,
              }}>
              {copied ? '복사됨 ✓' : '복사'}
            </button>
          </div>

          {/* 복사 안 된 경우 안내 */}
          {copyMethod === 'manual' && !copied && (
            <div style={{
              fontSize: 10.5, color: '#c2410c', background: '#fff7ed',
              border: '0.5px solid #fed7aa', borderRadius: 6,
              padding: '7px 10px', lineHeight: 1.5, marginBottom: 8,
            }}>
              자동 복사가 안 되었습니다. 위 URL 을 클릭한 후
              <strong> Ctrl+C</strong> (Mac: <strong>Cmd+C</strong>) 로 복사하세요.
            </div>
          )}

          {/* 닫기 버튼 */}
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button onClick={onClose}
              style={{
                flex: 1, padding: '10px 0', borderRadius: 8, border: 'none',
                background: 'var(--accent, #2563eb)', color: '#fff',
                fontSize: 13, fontWeight: 600, cursor: 'pointer',
                fontFamily: 'inherit',
              }}>
              닫기
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
