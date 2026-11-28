// 경로: client/src/components/chat/MoreSubNav.jsx
// 기능: 더보기 메뉴 — 카톡 마이페이지 / 일관된 리스트 패턴
// 작성일: 2026-04-27 (v3 — 중복 제거)
//
// 변경:
// - Quick Actions 제거 (리스트와 중복)
// - 프로필 카드 클릭 → 환경설정 프로필 탭
// - 모든 항목을 리스트 형태로 일관성 유지

import React from 'react'
import { APP_VERSION_FULL } from '../../version'
import {
  ShieldOff, ChevronRight, HelpCircle,
  LogOut, Info, Megaphone,
} from 'lucide-react'
import useStore from '../../store/useStore'
import { appConfirm } from '../ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업

// ── 메뉴 행 (카톡식) ──
function MenuRow({ icon: Icon, iconBg, iconColor, label, sub, badge, badgeColor, onClick, danger, last }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', gap: 12,
        padding: '14px 16px',
        border: 'none', background: 'transparent',
        cursor: 'pointer', width: '100%', textAlign: 'left',
        fontFamily: 'inherit',
        borderBottom: last ? 'none' : '0.5px solid #f0f2f5',
        WebkitTapHighlightColor: 'transparent',
        minHeight: 56,
      }}
      onTouchStart={e => e.currentTarget.style.background = '#fafbfd'}
      onTouchEnd={e => e.currentTarget.style.background = 'transparent'}
      onMouseEnter={e => e.currentTarget.style.background = '#fafbfd'}
      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>

      <div style={{
        width: 32, height: 32, background: iconBg || '#f1f3f5',
        borderRadius: 8, display: 'flex',
        alignItems: 'center', justifyContent: 'center',
        flexShrink: 0,
      }}>
        <Icon size={15} color={iconColor || '#5a7a9a'} />
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          fontSize: 14, color: danger ? '#a32d2d' : '#1a2a3a',
          fontWeight: 400,
        }}>
          {label}
        </div>
        {sub && (
          <div style={{
            fontSize: 11, color: '#88a4c4', marginTop: 2,
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }}>
            {sub}
          </div>
        )}
      </div>

      {badge != null && badge > 0 && (
        <span style={{
          background: badgeColor || '#d85a30',
          color: '#fff',
          fontSize: 11, fontWeight: 600,
          padding: '1px 8px', borderRadius: 10,
          marginRight: 6, flexShrink: 0,
          minWidth: 20, textAlign: 'center',
        }}>
          {badge > 99 ? '99+' : badge}
        </span>
      )}

      <ChevronRight size={14} color="#88a4c4" style={{ flexShrink: 0 }} />
    </button>
  )
}

// ── Section 구분 (회색 8px) ──
function Section({ children }) {
  return (
    <>
      <div style={{ height: 8, background: '#f1f3f5' }}/>
      <div style={{ background: '#fff' }}>
        {children}
      </div>
    </>
  )
}

export default function MoreSubNav({
  onSelectBlocked,
  onOpenNotice,
  onOpenHelp,
  onOpenSettings,
  onLogout,
  blockedCount = 0,
  noticeCount = 0,
}) {
  const user = useStore(s => s.user)

  const userName = user?.username || user?.name || ''
  const tenantName = user?.tenantName || user?.tenant_name || ''
  const department = user?.department || ''
  const initial = (userName || '?').charAt(0).toUpperCase()

  return (
    <div style={{
      width: '100%', height: '100%',
      background: '#fff',
      display: 'flex', flexDirection: 'column',
      overflowY: 'auto',
      WebkitOverflowScrolling: 'touch',
    }}>
      {/* ── 헤더 (페이지 타이틀) ── */}
      <div style={{
        padding: '0 16px',
        height: 48,
        background: '#fff',
        borderBottom: '0.5px solid #e8edf4',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        flexShrink: 0,
      }}>
        <span style={{ fontSize: 17, fontWeight: 600, color: '#1a2a3a' }}>
          더보기
        </span>
      </div>

      {/* ── 프로필 카드 (큰) — 클릭 = 환경설정 프로필 탭 ── */}
      <div style={{
        padding: '18px 16px',
        background: '#fff',
        borderBottom: '0.5px solid #e8edf4',
      }}>
        <button
          type="button"
          onClick={() => onOpenSettings?.('profile')}
          style={{
            display: 'flex', gap: 14, alignItems: 'center',
            width: '100%', textAlign: 'left',
            padding: 0, border: 'none', background: 'transparent',
            cursor: 'pointer', fontFamily: 'inherit',
            WebkitTapHighlightColor: 'transparent',
          }}>
          <div style={{ position: 'relative', flexShrink: 0 }}>
            {user?.avatar_base64 ? (
              <img
                src={user.avatar_base64.startsWith('data:')
                  ? user.avatar_base64
                  : `data:image/png;base64,${user.avatar_base64}`}
                alt=""
                style={{ width: 56, height: 56, borderRadius: 16, objectFit: 'cover' }}
              />
            ) : (
              <div style={{
                width: 56, height: 56, borderRadius: 16,
                background: 'linear-gradient(135deg, #3d6ecc, #1a4a8a)',
                color: '#fff', fontSize: 22, fontWeight: 500,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                {initial}
              </div>
            )}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{
              fontSize: 17, fontWeight: 600, color: '#1a2a3a',
              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            }}>
              {userName}
            </div>
            <div style={{
              fontSize: 12, color: '#5a7a9a', marginTop: 3,
              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            }}>
              {tenantName}{department ? ` · ${department}` : ''}
            </div>
          </div>
          <ChevronRight size={16} color="#88a4c4" style={{ flexShrink: 0 }}/>
        </button>
      </div>

      {/* ── 알림 / 차단 (위주 메뉴) ── */}
      <Section>
        <MenuRow
          icon={Megaphone}
          iconBg="#fef9e6"
          iconColor="#854f0b"
          label="공지사항"
          sub={noticeCount > 0
            ? `읽지 않은 공지 ${noticeCount}건`
            : '시스템 공지 확인'}
          badge={noticeCount}
          onClick={() => onOpenNotice?.()}
        />
        <MenuRow
          icon={ShieldOff}
          iconBg="#fcebeb"
          iconColor="#a32d2d"
          label="차단 목록"
          sub={blockedCount > 0
            ? `차단한 사용자 ${blockedCount}명`
            : '차단한 사용자 관리'}
          badge={blockedCount}
          onClick={() => onSelectBlocked?.()}
          last
        />
      </Section>

      {/* ── 도움말 / 버전 정보 ── */}
      <Section>
        <MenuRow
          icon={HelpCircle}
          iconBg="#e1f5ee"
          iconColor="#0f6e56"
          label="도움말"
          sub="사용 가이드 / 단축키"
          onClick={() => onOpenHelp?.()}
        />
        <MenuRow
          icon={Info}
          iconBg="#f1f3f5"
          iconColor="#5a7a9a"
          label="버전 정보"
          sub={`v${APP_VERSION_FULL}`}
          onClick={() => {}}
          last
        />
      </Section>

      {/* ── 로그아웃 (분리) ── */}
      {onLogout && (
        <Section>
          <MenuRow
            icon={LogOut}
            iconBg="#fcebeb"
            iconColor="#a32d2d"
            label="로그아웃"
            danger
            onClick={() => {
              appConfirm({ message: '로그아웃하시겠습니까?', confirmLabel: '로그아웃', danger: true }).then(ok => { if (ok) onLogout?.() })
            }}
            last
          />
        </Section>
      )}

      {/* 하단 여백 (탭바 가림 방지) */}
      <div style={{ height: 100, background: '#f1f3f5', flexShrink: 0 }}/>
    </div>
  )
}
