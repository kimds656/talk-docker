// 경로: client/src/components/ui/ConfirmDialog.jsx
// 기능: OS 기본 confirm() 대체 — 일관된 디자인의 내부 확인 다이얼로그
//
// 사용:
//   const [confirmState, setConfirmState] = useState(null)
//   ...
//   <ConfirmDialog
//     state={confirmState}
//     onClose={() => setConfirmState(null)}
//   />
//
//   // 호출
//   setConfirmState({
//     message: '초대 요청을 취소하시겠습니까?',
//     confirmLabel: '취소',     // 확인 버튼 텍스트 (선택)
//     cancelLabel:  '닫기',     // 취소 버튼 텍스트 (선택)
//     danger:       true,      // 빨간 톤 (선택)
//     onConfirm:    async () => { /* ... */ },
//   })
//
// 작성: 2026-05-08

import { useEffect } from 'react'

export default function ConfirmDialog({ state, onClose }) {
  // ESC / Enter 단축키 지원
  useEffect(() => {
    if (!state) return
    const handler = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose?.()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        state.onConfirm?.()
        onClose?.()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [state, onClose])

  if (!state) return null

  const {
    message,
    confirmLabel = '확인',
    cancelLabel  = '취소',
    danger       = false,
    onConfirm,
  } = state

  const handleConfirm = async () => {
    try {
      await onConfirm?.()
    } finally {
      onClose?.()
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed', inset: 0, zIndex: 2000,
        background: 'rgba(0,0,0,.5)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
      onClick={e => e.target === e.currentTarget && onClose?.()}
    >
      <div style={{
        background: 'var(--bg-surface, #fff)',
        borderRadius: 12,
        padding: '22px 24px',
        width: 340, maxWidth: '90vw',
        border: '0.5px solid var(--border-s, #e5e7eb)',
        boxShadow: '0 10px 30px rgba(0,0,0,0.15)',
      }}>
        <div style={{
          fontSize: 14, color: 'var(--text-1, #1a2433)',
          lineHeight: 1.7, marginBottom: 20,
          whiteSpace: 'pre-wrap',
        }}>
          {message}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button
            onClick={onClose}
            style={{
              height: 34, padding: '0 18px',
              border: '0.5px solid var(--border-s, #e5e7eb)',
              borderRadius: 8, background: 'var(--bg-page, #f9fafb)',
              fontSize: 13, color: 'var(--text-2, #6b7280)',
              cursor: 'pointer', fontFamily: 'inherit',
            }}
          >
            {cancelLabel}
          </button>
          <button
            onClick={handleConfirm}
            autoFocus
            style={{
              height: 34, padding: '0 18px',
              border: 'none', borderRadius: 8,
              background: danger ? '#dc2626' : 'var(--accent, #2455a4)',
              fontSize: 13, color: '#fff',
              cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700,
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
