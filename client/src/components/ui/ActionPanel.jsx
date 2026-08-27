// 경로: client/src/components/ui/ActionPanel.jsx
// [v3 2026-05-07] 액션 패널 wrapper — 메인 영역 좌측 상단 고정 (380px)
//
// 사용 패턴:
//   <ActionPanel onClose={() => setActivePanel(null)}>
//     <ErpInviteModal mode="panel" onClose={...} onInvited={...} />
//   </ActionPanel>
//
// 기능:
//   - 좌측 상단 고정 (top: 14, left: 14)
//   - 너비 380px (기본), 최대 높이 calc(100% - 28px)
//   - ESC 키로 닫힘
//   - [FIX 2026-06-30] 외부(패널 바깥) 클릭 시 닫힘 — 투명 백드롭
//   - z-index 채팅창 위, 일반 모달 아래

import { useEffect } from 'react'

export default function ActionPanel({ onClose, children, width = 380 }) {
  // ESC 키로 닫기
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <>
      {/* [FIX 2026-06-30] 외부 클릭 시 닫기 — 투명 백드롭(딤 없음) */}
      <div
        onClick={onClose}
        style={{ position: 'absolute', inset: 0, zIndex: 49, background: 'transparent' }}
      />
      <div
        role="dialog"
        aria-modal="false"
        style={{
          position: 'absolute',
          top: 14,
          left: 14,
          width,
          maxHeight: 'calc(100% - 28px)',
          background: 'var(--bg-surface, #fff)',
          borderRadius: 12,
          border: '0.5px solid var(--border-s)',
          boxShadow: '0 8px 32px rgba(0,0,0,0.10), 0 2px 8px rgba(0,0,0,0.06)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          zIndex: 50,
        }}
      >
        {children}
      </div>
    </>
  )
}
