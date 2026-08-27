// 경로: client/src/components/chat/RoomInfoPanel.jsx
// 기능: 모바일 채팅창 햄버거 메뉴(chat_drawer.dart) 의 디자인을 데스크톱 사이드 패널로 옮긴 것.
//
// 적용 시점: 2026-05-17
//
// 디자인 구조 (모바일과 동일):
//   ┌──────────────────────────────┐
//   │ < 강보흔 1:1 채팅방  🔔 ☆     │   헤더 (뒤로/제목/알림/즐겨찾기)
//   ├──────────────────────────────┤
//   │      강보흔 (큰 이름)           │
//   │    한국펀드서비스(주)            │   프로필 카드
//   ├──────────────────────────────┤
//   │ 빠른 액션                       │
//   │  📞       🎓      🎫           │   원형 액션 카드 3개
//   │ 음성통화  원격강의  1회 링크      │
//   ├──────────────────────────────┤
//   │ 멤버 추가                       │
//   │   👥 멤버 초대             >    │
//   │      초대하면 그룹 채팅방으로 전환  │
//   ├──────────────────────────────┤
//   │ 대화방 컨텐츠                    │
//   │   🖼 사진/동영상           >    │
//   │   📁 파일                  >    │
//   ├──────────────────────────────┤
//   │ 방 설정                         │
//   │   ✏  방 설정                    │
//   │   🚫 차단하기                   │
//   │   ↪  채팅방 나가기              │
//   ├──────────────────────────────┤
//   │ 2026년 5월 17일에 대화를 시작했어요 │
//   └──────────────────────────────┘
//
// Props:
//   - room: 채팅방 객체
//   - isGroup, isOwner, isBotRoom: 권한/타입 플래그
//   - starred, setStarred: 즐겨찾기 토글
//   - notifyOn, setNotifyOn: 알림 토글
//   - isBlocked: 차단 상태
//   - onClose: 패널 닫기
//   - onVoiceCall / onVideoCall / voiceDisabledReason / videoDisabledReason
//   - onAddMember / onExternalInvite / onShowRoomUrl
//   - onRoomSettings / onBlockUser / onUnblockUser / onLeave
//   - onShowMedia / onShowFiles: 사진/파일 모음 열기 (없으면 "준비 중" 토스트)
//
// CSS 변수 의존: 기존 테마 시스템 (--accent, --text-1/2/3, --border, --bg-surface 등)

import { useState, useEffect } from 'react'
import useStore from '../../store/useStore'
import Avatar from '../ui/Avatar'

export default function RoomInfoPanel({
  room, isGroup, isOwner, isBotRoom,
  starred, setStarred,
  notifyOn, setNotifyOn,
  isBlocked,
  onClose,
  onVoiceCall, onVideoCall, voiceDisabledReason, videoDisabledReason,
  onAddMember, onExternalInvite, onShowRoomUrl,
  onRoomSettings, onBlockUser, onUnblockUser, onLeave,
  onShowMedia, onShowFiles,
  toast,        // (msg) => void  — 부모의 토스트 헬퍼 (있으면 사용)
}) {
  // [SYNC] store.users 구독 — user_profile_updated WS 이벤트 후 patchUser() 시 자동 re-render
  const users = useStore(s => s.users)
  const currentUser = useStore(s => s.user)

  // ESC 키로 닫기
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  // 방 정보 추출
  const peer       = room?.peer || {}
  const roomName   = isGroup ? (room?.name || '그룹 채팅방') : (peer.name || room?.title || '대화')
  const subTitle   = isGroup ? `그룹 채팅방 · 멤버 ${room?.memberCount || 0}명` : '1:1 채팅방'
  const orgName    = peer.orgName || peer.companyName || ''
  const createdAt  = room?.createdAt ? formatDate(room.createdAt) : ''

  // [SYNC] 1:1 채팅: store.users에서 최신 peer 정보 조회 (avatarUrl 포함)
  // 기존 room.peer는 최초 로드 스냅샷이라 프로필 변경 미반영 → store에서 실시간 조회
  const livePeer = !isGroup && peer?.id
    ? (users.find(u => String(u.id) === String(peer.id)) || peer)
    : peer

  // [SYNC] 그룹방: memberIds → store.users 매핑으로 최신 아바타 조회
  const memberUsers = isGroup
    ? (room?.memberIds || room?.members || [])
        .map(idOrObj => {
          const id = typeof idOrObj === 'object' ? idOrObj.id : idOrObj
          return users.find(u => String(u.id) === String(id)) || { id, username: idOrObj?.name || '' }
        })
        .filter(Boolean)
    : []

  // 사진/파일 핸들러 — 없으면 토스트
  const handleMedia = onShowMedia || (() => toast?.('사진/동영상 모음은 곧 추가됩니다'))
  const handleFiles = onShowFiles || (() => toast?.('파일 모음은 곧 추가됩니다'))

  return (
    <div
      className="at-info-panel"
      onMouseDown={e => e.stopPropagation()}
      style={{
        width: 320,
        height: '100%',
        // [CHANGE 2026-07-04] 배경색만 개선 — 테마 강조색의 '연한 틴트'(--accent-light)로 은은하게.
        //   텍스트/아이콘 색은 그대로(다크) → 가독성 유지. 테마별(navy·forest·ochre) 자동 대응.
        background: 'var(--accent-light, #eef2ff)',
        borderLeft: '0.5px solid var(--border, #E5E8EB)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      {/* ── 헤더 제거됨 (메인 채팅 툴바와 중복) — 2026-06-05 ── */}

      {/* ── 본문 (스크롤) ── */}
      <div style={{ flex: 1, overflowY: 'auto' }}>

        {/* 프로필 영역 */}
        <div style={{
          padding: '24px 16px 20px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          borderBottom: '0.5px solid var(--border, #E5E8EB)',
        }}>
          {/* [SYNC] 1:1: Avatar 컴포넌트로 교체 — store.users 실시간 반영 */}
          {!isGroup ? (
            <div style={{ marginBottom: 10 }}>
              <Avatar
                user={livePeer}
                size={18}
                rounded="circle"
                showStatusDot
                keepColor
              />
            </div>
          ) : (
            /* [SYNC] 그룹방: 멤버 아바타 묶음 표시 */
            <div style={{ display: 'flex', gap: -6, marginBottom: 10, position: 'relative' }}>
              {memberUsers.slice(0, 4).map((u, i) => (
                <div key={u.id || i} style={{
                  marginLeft: i === 0 ? 0 : -10,
                  zIndex: 4 - i,
                  borderRadius: '50%',
                  border: '2px solid var(--bg-surface, #fff)',
                  display: 'inline-block',
                  lineHeight: 0,
                }}>
                  <Avatar user={u} size={10} rounded="circle" keepColor />
                </div>
              ))}
              {memberUsers.length > 4 && (
                <div style={{
                  width: 40, height: 40, borderRadius: '50%',
                  background: 'var(--search-bg, #f3f4f8)',
                  border: '2px solid var(--bg-surface, #fff)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 11, fontWeight: 700, color: 'var(--text-2)',
                  marginLeft: -10, zIndex: 0,
                }}>
                  +{memberUsers.length - 4}
                </div>
              )}
            </div>
          )}
          <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--text-1)' }}>{roomName}</div>
          {orgName && (
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 3 }}>{orgName}</div>
          )}
        </div>

        {/* 빠른 액션 — 원형 카드 3개 */}
        {!isBotRoom && (
          <Section title="빠른 액션">
            <div style={{ display: 'flex', justifyContent: 'space-around', padding: '4px 0' }}>
              {onVoiceCall && (
                <QuickAction
                  icon={
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.9 10.9 19.79 19.79 0 01.85 2.27 2 2 0 012.82.09h3a2 2 0 012 1.72c.127.96.361 1.903.7 2.81a2 2 0 01-.45 2.11L7.09 7.91a16 16 0 006 6l.98-.98a2 2 0 012.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0122 16.92z"/>
                    </svg>
                  }
                  label="통화/강의"
                  bg="#DCEEFF" color="#185FA5"
                  disabled={!!voiceDisabledReason}
                  reason={voiceDisabledReason}
                  onClick={onVoiceCall}
                />
              )}
              {/* [REMOVED 2026-07-03] 원격강의 빠른액션 제거 — 항상 통화로 시작 후 창 안에서 방장이 강의모드로 전환 */}
              <QuickAction
                icon={
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 12V8H6a2 2 0 010-4h12v4"/>
                    <path d="M4 6v12a2 2 0 002 2h14v-4"/>
                    <path d="M18 12a2 2 0 000 4h4v-4z"/>
                  </svg>
                }
                label="1회 링크"
                bg="#FEF3C7" color="#A16207"
                onClick={onExternalInvite}
              />
            </div>
          </Section>
        )}

        {/* 멤버 추가 */}
        <Section title="멤버 추가">
          <ActionRow
            icon={
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/>
                <circle cx="8.5" cy="7" r="4"/>
                <line x1="20" y1="8" x2="20" y2="14"/>
                <line x1="23" y1="11" x2="17" y2="11"/>
              </svg>
            }
            iconBg="#E6F1FB" iconColor="#185FA5"
            label={isGroup ? '멤버 초대' : '멤버 초대'}
            sub={isGroup ? '추가 멤버를 초대합니다' : '초대하면 그룹 채팅방으로 전환됩니다'}
            chevron
            onClick={onAddMember}
          />
        </Section>

        {/* 대화방 컨텐츠 */}
        <Section title="대화방 컨텐츠">
          <ActionRow
            icon={
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <rect x="3" y="3" width="18" height="18" rx="2"/>
                <circle cx="8.5" cy="8.5" r="1.5"/>
                <polyline points="21 15 16 10 5 21"/>
              </svg>
            }
            iconBg="#F3E8FF" iconColor="#7C3AED"
            label="사진/동영상"
            sub="최근 첨부된 이미지·영상"
            chevron
            onClick={handleMedia}
          />
          <ActionRow
            icon={
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
              </svg>
            }
            iconBg="#FEF3C7" iconColor="#A16207"
            label="파일"
            sub="PDF · Word · Excel · 기타"
            chevron
            onClick={handleFiles}
          />
          <ActionRow
            icon={
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/>
                <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/>
              </svg>
            }
            iconBg="#E0F2FE" iconColor="#0284C7"
            label="방 URL 복사"
            sub="이 채팅방으로의 링크"
            onClick={onShowRoomUrl}
          />
        </Section>

        {/* 방 설정 */}
        <Section title="방 설정">
          {isGroup && isOwner && (
            <ActionRow
              icon={
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M12 20h9"/>
                  <path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4 12.5-12.5z"/>
                </svg>
              }
              iconBg="#F1F4F7" iconColor="#5A7A9A"
              label="방 설정"
              onClick={onRoomSettings}
            />
          )}
          {!isGroup && onBlockUser && (
            isBlocked ? (
              <ActionRow
                icon={
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <circle cx="12" cy="12" r="10"/>
                    <path d="M9 12l2 2 4-4"/>
                  </svg>
                }
                iconBg="#DBEAFE" iconColor="#2563EB"
                label="차단 해제"
                color="#2563EB"
                onClick={onUnblockUser}
              />
            ) : (
              <ActionRow
                icon={
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <circle cx="12" cy="12" r="10"/>
                    <line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>
                  </svg>
                }
                iconBg="#FEE2E2" iconColor="#DC2626"
                label="차단하기"
                color="#DC2626"
                onClick={onBlockUser}
              />
            )
          )}
          <ActionRow
            icon={
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/>
                <polyline points="16 17 21 12 16 7"/>
                <line x1="21" y1="12" x2="9" y2="12"/>
              </svg>
            }
            iconBg="#FEE2E2" iconColor="#DC2626"
            label="채팅방 나가기"
            color="#DC2626"
            onClick={onLeave}
          />
        </Section>

        {/* 하단 안내 */}
        {createdAt && (
          <div style={{
            padding: '20px 16px 24px',
            textAlign: 'center',
            fontSize: 11,
            color: 'var(--text-3)',
          }}>
            {createdAt}에 대화를 시작했어요
          </div>
        )}
      </div>
    </div>
  )
}

// ── 헬퍼 컴포넌트 ──────────────────────────────────────────

function IconBtn({ children, onClick, title, active }) {
  return (
    <button
      onClick={onClick}
      title={title}
      style={{
        width: 32, height: 32,
        border: 'none', background: 'none', cursor: 'pointer',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: active ? 'var(--accent, #185FA5)' : 'var(--text-2, #5A7A9A)',
        borderRadius: 6,
      }}
      onMouseEnter={e => e.currentTarget.style.background = 'var(--list-hover-bg, rgba(0,0,0,0.04))'}
      onMouseLeave={e => e.currentTarget.style.background = 'none'}
    >
      {children}
    </button>
  )
}

function Section({ title, children }) {
  return (
    <div style={{ padding: '14px 0 6px' }}>
      <div style={{
        padding: '0 16px 8px',
        fontSize: 11,
        fontWeight: 600,
        color: 'var(--text-3, #8B95A1)',
        letterSpacing: '0.3px',
      }}>
        {title}
      </div>
      {children}
    </div>
  )
}

function QuickAction({ icon, label, bg, color, onClick, disabled, reason }) {
  return (
    <button
      onClick={() => !disabled && onClick?.()}
      disabled={disabled}
      title={disabled ? reason : undefined}
      style={{
        border: 'none', background: 'none',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.4 : 1,
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
        padding: '6px 8px', borderRadius: 8,
      }}
      onMouseEnter={e => !disabled && (e.currentTarget.style.background = 'var(--list-hover-bg, rgba(0,0,0,0.04))')}
      onMouseLeave={e => e.currentTarget.style.background = 'none'}
    >
      <div style={{
        width: 48, height: 48, borderRadius: '50%',
        background: bg, color: color,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        {icon}
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--text-1)', fontWeight: 500 }}>{label}</div>
    </button>
  )
}

function ActionRow({ icon, iconBg, iconColor, label, sub, chevron, color, onClick }) {
  return (
    <button
      onClick={onClick}
      style={{
        width: '100%',
        border: 'none', background: 'none',
        cursor: 'pointer',
        padding: '11px 16px',
        display: 'flex', alignItems: 'center', gap: 12,
        textAlign: 'left',
        fontFamily: 'inherit',
      }}
      onMouseEnter={e => e.currentTarget.style.background = 'var(--list-hover-bg, rgba(0,0,0,0.04))'}
      onMouseLeave={e => e.currentTarget.style.background = 'none'}
    >
      <div style={{
        width: 36, height: 36, borderRadius: 10,
        background: iconBg, color: iconColor,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        flexShrink: 0,
      }}>
        {icon}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 500, color: color || 'var(--text-1)' }}>{label}</div>
        {sub && <div style={{ fontSize: 11, color: 'var(--text-3, #8B95A1)', marginTop: 2 }}>{sub}</div>}
      </div>
      {chevron && (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-3, #B0B8C1)" strokeWidth="2" strokeLinecap="round">
          <polyline points="9 18 15 12 9 6"/>
        </svg>
      )}
    </button>
  )
}

function formatDate(iso) {
  try {
    const d = new Date(iso)
    if (isNaN(d.getTime())) return ''
    const y = d.getFullYear()
    const m = d.getMonth() + 1
    const day = d.getDate()
    return `${y}년 ${m}월 ${day}일`
  } catch (_) {
    return ''
  }
}
