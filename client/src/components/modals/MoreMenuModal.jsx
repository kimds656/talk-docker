// 경로: client/src/components/modals/MoreMenuModal.jsx
// 기능: 더보기 (•••) 메뉴 — 사이드바 "더보기" 클릭 시 표시
// 항목: 차단 목록 / 공지사항 / 도움말 (3개로 축소)
// 작성일: 2026-04-27

import React from 'react'
import {
  X, ShieldOff, Bell, HelpCircle, ChevronRight,
} from 'lucide-react'

// ── 메뉴 항목 ──
function MenuItem({ icon: Icon, iconBg, iconColor, label, sub, badge, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '12px 14px',
        border: 'none',
        background: 'transparent',
        cursor: 'pointer',
        width: '100%',
        textAlign: 'left',
        fontFamily: 'inherit',
        borderBottom: '0.5px solid #f0f0f0',
        transition: 'background 0.12s',
      }}
      onMouseEnter={e => (e.currentTarget.style.background = '#fafbfd')}
      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>

      <div style={{
        width: 32, height: 32, background: iconBg,
        borderRadius: 8, display: 'flex',
        alignItems: 'center', justifyContent: 'center',
        flexShrink: 0,
      }}>
        <Icon size={15} color={iconColor} />
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, color: '#1a2a3a' }}>
          {label}
        </div>
        {sub && (
          <div style={{ fontSize: 10, color: '#5a7a9a', marginTop: 2 }}>
            {sub}
          </div>
        )}
      </div>

      {badge != null && badge > 0 && (
        <span style={{
          background: '#d85a30',
          color: '#fff',
          fontSize: 9,
          fontWeight: 500,
          padding: '1px 7px',
          borderRadius: 8,
          marginRight: 4,
          flexShrink: 0,
        }}>
          {badge > 99 ? '99+' : badge}
        </span>
      )}

      <ChevronRight size={13} color="#88a4c4" style={{ flexShrink: 0 }} />
    </button>
  )
}

export default function MoreMenuModal({
  open,
  onClose,
  onOpenBlocked,    // () => void  — 차단 목록 (환경설정 모달의 차단 탭)
  onOpenNotice,     // () => void  — 공지사항 모달
  onOpenHelp,       // () => void  — 도움말 모달
  blockedCount = 0,
  noticeCount = 0,
}) {
  if (!open) return null

  function handleBackdrop(e) {
    if (e.target === e.currentTarget) onClose?.()
  }

  return (
    <div
      onClick={handleBackdrop}
      style={{
        position: 'fixed',
        top: 0, left: 0, right: 0, bottom: 0,
        background: 'rgba(0, 0, 0, 0.4)',
        zIndex: 9000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}>
      <div style={{
        width: '100%',
        maxWidth: 320,
        background: '#fff',
        borderRadius: 12,
        border: '0.5px solid #d0daea',
        overflow: 'hidden',
        boxShadow: '0 10px 30px rgba(0,0,0,0.15)',
      }}>

        {/* 헤더 */}
        <div style={{
          padding: '12px 16px',
          background: '#fafbfd',
          borderBottom: '0.5px solid #f0f0f0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}>
          <span style={{ fontSize: 13, fontWeight: 500, color: '#1a2a3a' }}>
            더보기
          </span>
          <button
            type="button"
            onClick={onClose}
            style={{
              border: 'none',
              background: 'transparent',
              color: '#5a7a9a',
              cursor: 'pointer',
              padding: 0,
              lineHeight: 0,
            }}>
            <X size={16} />
          </button>
        </div>

        {/* 메뉴 */}
        <div style={{ display: 'flex', flexDirection: 'column' }}>

          <MenuItem
            icon={ShieldOff}
            iconBg="#fcebeb"
            iconColor="#a32d2d"
            label="차단 목록"
            sub={blockedCount > 0
              ? `차단한 사용자 ${blockedCount}명`
              : '차단한 사용자 관리'}
            badge={blockedCount}
            onClick={() => { onClose?.(); onOpenBlocked?.() }}
          />

          <MenuItem
            icon={Bell}
            iconBg="#faeeda"
            iconColor="#854f0b"
            label="공지사항"
            sub={noticeCount > 0
              ? `읽지 않은 공지 ${noticeCount}건`
              : '시스템 공지 확인'}
            badge={noticeCount}
            onClick={() => { onClose?.(); onOpenNotice?.() }}
          />

          <MenuItem
            icon={HelpCircle}
            iconBg="#e1f5ee"
            iconColor="#0f6e56"
            label="도움말"
            sub="사용 가이드 / 단축키"
            onClick={() => { onClose?.(); onOpenHelp?.() }}
          />

        </div>
      </div>
    </div>
  )
}
