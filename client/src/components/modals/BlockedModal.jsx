// 경로: client/src/components/modals/BlockedModal.jsx
// 기능: 차단 목록 모달
//
// [FIX 2026-04-28] 위치 일관성 — 환경설정·공지사항·도움말과 동일한 좌상단 popupPos
//   기존: MobileSheet → 데스크톱 가운데 정렬 (다른 모달과 위치 불일치)
//   변경: FloatingPanel + popupPos() → 사이드바 옆 우상단 (= 환경설정과 같은 위치)

import React from 'react'
import { ShieldOff } from 'lucide-react'
import FloatingPanel from '../ui/FloatingPanel'
import BlockListTab from './BlockListTab'

// ── 팝업 위치: 사이드바(76+280) + PAD(12) 우측, 툴바(48) 아래 ──
//   ChatPage.jsx 의 popupPos() 와 동일 — 환경설정 / 공지사항 / 도움말과 같은 위치
function popupPos() {
  const SIDEBAR_W = 76 + 280
  const TOOLBAR_H = 48
  const PAD       = 12
  return { x: SIDEBAR_W + PAD, y: TOOLBAR_H }
}

const isMobileFn = () =>
  typeof window !== 'undefined' && window.innerWidth <= 767

export default function BlockedModal({ open, onClose }) {
  if (!open) return null

  const isMobile = isMobileFn()

  return (
    <FloatingPanel
      title="차단 목록"
      icon={<ShieldOff size={15}/>}
      onClose={onClose}
      defaultWidth={isMobile ? window.innerWidth : 520}
      defaultHeight={isMobile ? window.innerHeight : 480}
      defaultPos={isMobile ? { x: 0, y: 0 } : popupPos()}
      trayColor="#a32d2d"
    >
      {/* 본문 — FloatingPanel 이 헤더 자동 제공, 내부는 BlockListTab 만 */}
      <div style={{
        flex: 1,
        overflowY: 'auto',
        padding: '16px 18px',
        WebkitOverflowScrolling: 'touch',
        background: '#fff',
        height: '100%',
      }}>
        <BlockListTab />
      </div>
    </FloatingPanel>
  )
}
