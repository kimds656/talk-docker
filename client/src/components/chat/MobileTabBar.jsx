// 경로: client/src/components/chat/MobileTabBar.jsx
// 기능: 모바일 하단 4탭 (주소록/채팅/쪽지/더보기) — 카카오톡 스타일
// - safe-area 자동 처리 (홈 인디케이터)
// - 키보드 열림 시 자동 숨김 (body.kb-open)
// - 활성 탭 진하게, 배지 표시
// 작성일: 2026-04-27

import React, { useState, useEffect } from 'react'
import SvgIcon from '../ui/SvgIcon'

function TabItem({ svgName, label, active, badge, badgeColor, onClick }) {
  const iconColor = active ? '#1a2a3a' : '#88a4c4'
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        flex: 1,
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        gap: 2,
        padding: '6px 0',
        background: 'none', border: 'none',
        cursor: 'pointer', fontFamily: 'inherit',
        position: 'relative',
        WebkitTapHighlightColor: 'transparent',
        minHeight: 48,
      }}>
      <SvgIcon
        name={svgName}
        size={22}
        color={iconColor}
      />
      <span style={{
        fontSize: 10,
        color: active ? '#1a2a3a' : '#88a4c4',
        fontWeight: active ? 600 : 400,
        marginTop: 2,
      }}>
        {label}
      </span>
      {badge > 0 && (
        <span style={{
          position: 'absolute',
          top: 6,
          left: '50%',
          marginLeft: 6,
          background: badgeColor || '#d85a30',
          color: '#fff',
          fontSize: 9,
          fontWeight: 600,
          minWidth: 16,
          height: 16,
          padding: '0 5px',
          borderRadius: 8,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          border: '1.5px solid #fff',
        }}>
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </button>
  )
}

export default function MobileTabBar({
  active,
  onSelect,
  contactBadge = 0,
  chatBadge = 0,
  noteBadge = 0,
  moreBadge = 0,
  hideContacts = false,
}) {
  const [wsStatus, setWsStatus] = useState('connected')

  useEffect(() => {
    const handler = (e) => setWsStatus(e.detail?.status || 'reconnecting')
    window.addEventListener('at:ws:status', handler)
    return () => window.removeEventListener('at:ws:status', handler)
  }, [])

  const dotColor = wsStatus === 'connected' ? '#16A34A'
    : wsStatus === 'reconnecting' ? '#D97706'
    : '#DC2626'

  return (
    <nav
      className="at-mbar"
      style={{
        position: 'fixed',
        left: 0, right: 0, bottom: 0,
        background: '#fff',
        borderTop: '0.5px solid #e8edf4',
        display: 'flex',
        zIndex: 50,
        // safe-area-inset-bottom 은 index.css 에서 padding-bottom 으로 처리됨
        boxShadow: '0 -1px 3px rgba(0,0,0,0.04)',
      }}>
      {/* 서버 상태 점 — 우측 하단 */}
      <div style={{
        position: 'absolute', right: 8, top: 6,
        width: 7, height: 7, borderRadius: '50%',
        background: dotColor,
        boxShadow: `0 0 4px ${dotColor}88`,
        transition: 'background 0.4s',
        pointerEvents: 'none',
      }} title={wsStatus === 'connected' ? '서버 연결됨' : wsStatus === 'reconnecting' ? '재연결 중' : '서버 연결 끊김'} />
      {!hideContacts && (
        <TabItem
          svgName="tabContact"
          label="주소록"
          active={active === 'contacts'}
          badge={contactBadge}
          onClick={() => onSelect?.('contacts')}
        />
      )}
      <TabItem
        svgName="tabChat"
        label="채팅"
        active={active === 'chat'}
        badge={chatBadge}
        onClick={() => onSelect?.('chat')}
      />
      <TabItem
        svgName="tabNote"
        label="쪽지"
        active={active === 'note'}
        badge={noteBadge}
        onClick={() => onSelect?.('note')}
      />
      <TabItem
        svgName="tabMore"
        label="더보기"
        active={active === 'more'}
        badge={moreBadge}
        onClick={() => onSelect?.('more')}
      />
    </nav>
  )
}
