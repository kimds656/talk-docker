// 경로: client/src/components/chat/MoreSubNav.jsx
// 기능: 더보기 메뉴 — 일관된 리스트 (모바일·데스크톱 동일)
// 작성일: 2026-04-27 (v3 — 사용자 요청 반영)
//
// 변경:
// - Quick Actions 제거 (이전 단계)
// - 도움말 제거 (로고 클릭으로 통일)
// - 리스트에 상태변경 / 환경설정 추가
// - 프로필 카드 = 환경설정 프로필 탭

import React from 'react'
import { APP_VERSION_FULL } from '../../version'
import {
  ShieldOff, ChevronRight,
  LogOut, Info, Megaphone, Edit3,
  MessageSquare, Settings,
} from 'lucide-react'
import SvgIcon from '../ui/SvgIcon'
import useStore from '../../store/useStore'
import { appConfirm } from '../ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업

// ── 메뉴 행 ── (icon: lucide 컴포넌트 또는 svgName 문자열)
function MenuRow({ icon, iconBg, iconColor, label, sub, badge, badgeColor, onClick, danger, last }) {
  const Icon = typeof icon === 'string' ? null : icon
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
        borderBottom: last ? 'none' : '0.5px solid var(--border, rgba(255,255,255,0.07))',
        WebkitTapHighlightColor: 'transparent',
        minHeight: 56,
      }}
      onTouchStart={e => e.currentTarget.style.background = 'var(--list-hover-bg, rgba(255,255,255,0.05))'}
      onTouchEnd={e => e.currentTarget.style.background = 'transparent'}
      onMouseEnter={e => e.currentTarget.style.background = 'var(--list-hover-bg, rgba(255,255,255,0.05))'}
      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>

      <div style={{
        width: 32, height: 32, background: iconBg || 'var(--bg-panel, #f1f3f5)',
        borderRadius: 8, display: 'flex',
        alignItems: 'center', justifyContent: 'center',
        flexShrink: 0,
      }}>
        {Icon
          ? <Icon size={15} color={iconColor || 'var(--text-3, #5a7a9a)'} />
          : <SvgIcon name={icon} size={15} color={iconColor || 'var(--text-3, #5a7a9a)'} />
        }
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          fontSize: 14, color: danger ? '#ef4444' : 'var(--text-1, #1a2a3a)',
          fontWeight: 400,
        }}>
          {label}
        </div>
        {sub && (
          <div style={{
            fontSize: 11, color: 'var(--text-3, #88a4c4)', marginTop: 2,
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

      <ChevronRight size={14} color="var(--text-4, #88a4c4)" style={{ flexShrink: 0 }} />
    </button>
  )
}

function Section({ children }) {
  return (
    <>
      <div style={{ height: 8, background: 'var(--bg-page, #f1f3f5)' }}/>
      <div style={{ background: 'var(--sidebar-act, var(--bg-surface, #fff))' }}>
        {children}
      </div>
    </>
  )
}

export default function MoreSubNav({
  onSelectBlocked,
  onOpenNotice,
  onOpenStatus,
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

  const statusMessage = user?.statusMessage || user?.status_message
  const statusEmoji = user?.statusEmoji || user?.status_emoji
  const statusUntil = user?.statusUntil || user?.status_until
  const hasStatus = !!statusMessage &&
    (!statusUntil || new Date(statusUntil) > new Date())

  return (
    <div style={{
      width: '100%', height: '100%',
      // [FIX 2026-04-28] outer 배경 → 회색
      //   기존: '#fff' → 콘텐츠 영역이 짧을 때 하단에 큰 흰색 영역 노출 (사용자 지적)
      //   변경: '#f1f3f5' → 카톡식 회색 배경 위에 흰색 카드 떠있는 구조
      //         섹션의 흰색 콘텐츠는 그대로 유지, 빈 공간만 회색으로 채워짐
      background: 'var(--sidebar-act, var(--bg-page, #f1f3f5))',
      display: 'flex', flexDirection: 'column',
      overflowY: 'auto',
      WebkitOverflowScrolling: 'touch',
    }}>
      {/* ── 페이지 헤더 ── */}
      <div style={{
        padding: '0 16px',
        height: 48,
        background: 'var(--sidebar-act, #fff)',
        borderBottom: '0.5px solid rgba(255,255,255,0.06)',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        flexShrink: 0,
      }}>
        <span style={{ fontSize: 17, fontWeight: 600, color: 'var(--sl-title-color, rgba(255,255,255,0.60))' }}>
          더보기
        </span>
      </div>

      {/* ── 프로필 카드 (큰) — 클릭 = 환경설정 프로필 탭 ── */}
      <div style={{
        padding: '18px 16px',
        background: 'var(--sidebar-act, #fff)',
        borderBottom: '0.5px solid rgba(255,255,255,0.06)',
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
            {hasStatus && statusEmoji && (
              <span style={{
                position: 'absolute', bottom: -3, right: -3,
                background: 'var(--bg-surface, #fff)', border: '1.5px solid var(--sidebar-bg, #1a2a3a)',
                borderRadius: '50%',
                width: 20, height: 20,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 12,
              }}>
                {statusEmoji}
              </span>
            )}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{
              fontSize: 17, fontWeight: 600, color: 'var(--text-1, #1a2a3a)',
              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            }}>
              {userName}
            </div>
            <div style={{
              fontSize: 12, color: 'var(--text-3, #5a7a9a)', marginTop: 3,
              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            }}>
              {tenantName}{department ? ` · ${department}` : ''}
            </div>
          </div>
          <ChevronRight size={16} color="var(--text-4, #88a4c4)" style={{ flexShrink: 0 }}/>
        </button>
      </div>

      {/* ── 상태 변경 / 환경설정 (메뉴 리스트로 추가) ⭐ ── */}
      <Section>
        <MenuRow
          icon="tabChat"
          iconBg="#faeeda"
          iconColor="#854f0b"
          label="상태 메시지"
          sub={hasStatus
            ? `${statusEmoji ? statusEmoji + ' ' : ''}${statusMessage}`
            : '없음'}
          onClick={() => onOpenStatus?.()}
        />
        <MenuRow
          icon="settings"
          iconBg="#e1f5ee"
          iconColor="#0f6e56"
          label="환경설정"
          sub="프로필 · 보안 · 화면 · 알림"
          onClick={() => onOpenSettings?.()}
          last
        />
      </Section>

      {/* ── 공지사항 / 차단 목록 ── */}
      <Section>
        <MenuRow
          icon="notice"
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
          icon="block"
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

      {/* ── 버전 정보 (도움말 제거 — 로고 클릭으로 통일) ── */}
      <Section>
        <MenuRow
          icon="info"
          iconBg="var(--bg-panel, #f1f3f5)"
          iconColor="var(--text-3, #5a7a9a)"
          label="버전 정보"
          sub={`v${APP_VERSION_FULL}`}
          onClick={() => {}}
          last
        />
      </Section>

      {/* ── 로그아웃 ── */}
      {onLogout && (
        <Section>
          <MenuRow
            icon="logout"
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

      {/* [FIX 2026-04-28] 하단 여백 — 남은 공간을 회색으로 채워 흰색 영역 노출 방지
         기존: height: 100 고정 → 콘텐츠가 짧으면 흰색 outer bg 가 보임
         변경: flex: 1 + minHeight: 100 → 남은 공간 모두 회색으로 채움 */}
      <div style={{ flex: 1, minHeight: 100, background: 'var(--sidebar-act, var(--bg-page, #f1f3f5))' }}/>
    </div>
  )
}
