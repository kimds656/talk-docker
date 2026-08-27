// 경로: client/src/components/chat/InviteBanner.jsx
// Phase 2: 전체화면 팝업 → 상단 토스트 배너로 교체
// 카카오톡 방식: 우측 상단 소형 배너 (8초 자동 dismiss)

import { useEffect, useRef } from 'react'

/* ── 통화 타입별 설정 ── */
const CALL_CONFIG = {
  voice: {
    label:   '음성통화',
    color:   '#7c3aed',
    bg:      '#1a0a2e',
    border:  'rgba(124,58,237,0.45)',
    iconBg:  'rgba(124,58,237,0.25)',
    badge:   'rgba(167,139,250,0.15)',
    badgeText: 'rgba(196,181,253,0.9)',
    icon: (
      <svg width="14" height="14" viewBox="0 0 20 20" fill="rgba(196,181,253,0.9)" stroke="none">
        <path d="M3 4a2 2 0 012-2h1.5l2 4.5-2 1.5a9 9 0 004.5 4.5L12.5 11l4.5 2V15a2 2 0 01-2 2C7 17 3 11.5 3 4z"/>
      </svg>
    ),
  },
  video: {
    label:   '영상통화',
    color:   '#1d4ed8',
    bg:      '#06091e',
    border:  'rgba(37,99,235,0.45)',
    iconBg:  'rgba(37,99,235,0.25)',
    badge:   'rgba(96,165,250,0.12)',
    badgeText: 'rgba(147,197,253,0.9)',
    icon: (
      <svg width="14" height="14" viewBox="0 0 20 20" fill="rgba(147,197,253,0.85)" stroke="none">
        <rect x="1" y="5" width="11" height="9" rx="1.5"/>
        <path d="M12 8l5-2.5v8L12 11z"/>
      </svg>
    ),
  },
  lecture: {
    label:   '강의모드',
    color:   '#0f766e',
    bg:      '#051a18',
    border:  'rgba(20,184,166,0.4)',
    iconBg:  'rgba(20,184,166,0.2)',
    badge:   'rgba(45,212,191,0.1)',
    badgeText: 'rgba(94,234,212,0.9)',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(94,234,212,0.9)" strokeWidth="2" strokeLinecap="round">
        <rect x="2" y="3" width="20" height="14" rx="2"/>
        <line x1="2" y1="8" x2="22" y2="8"/>
        <path d="M8 21h8M12 17v4"/>
      </svg>
    ),
  },
}

/* ──────────────────────────────────────────────────────────────
   InviteBanner
   props:
     invite   : { senderName, callType, roomId, avatarUrl }
     onAccept : () => void
     onReject : () => void
     onDismiss: () => void
   ────────────────────────────────────────────────────────── */
export default function InviteBanner({ invite, onAccept, onReject, onDismiss, onMicChoiceChange, compact = false }) {
  const timerRef   = useRef(null)
  const progressRef = useRef(null)

  const AUTO_DISMISS_MS = 30000  // 30초 (통화 부재중 타임아웃과 동일)
  const WARN_MS         = 8000   // 8초 이후 progress bar 빨간색

  const cfg = CALL_CONFIG[invite?.callType] || CALL_CONFIG.video

  // [FIX] 자동 dismiss 타이머는 ChatFloatingWindow의 incomingTimerRef가 전담
  // InviteBanner 내부 타이머 제거 → 중복 타이머로 인한 벨소리 재시작 방지
  useEffect(() => {
    if (!invite) return
    // progress bar 애니메이션만 유지
    if (progressRef.current) {
      progressRef.current.style.animation = `inv-progress ${AUTO_DISMISS_MS}ms linear forwards`
    }
  }, [invite])

  if (!invite) return null

  return (
    <>
      <style>{`
        @keyframes inv-slide-in {
          from { transform: translateX(calc(100% + 16px)); opacity: 0; }
          to   { transform: translateX(0); opacity: 1; }
        }
        @keyframes inv-progress {
          from { width: 100%; }
          to   { width: 0%; }
        }
        @keyframes inv-wave {
          0%   { transform: scale(1); opacity: 0.5; }
          100% { transform: scale(2); opacity: 0; }
        }
        .inv-reject-btn:hover  { background: rgba(239,68,68,0.25) !important; }
        .inv-accept-btn:hover  { opacity: 0.88; }
      `}</style>

      <div style={{
        position: 'relative',
        top: 0, right: 0,
        zIndex: 1,
        width: '100%',
        animation: 'inv-slide-in 0.28s cubic-bezier(0.34,1.56,0.64,1)',
        borderRadius: 14,
        background: cfg.bg,
        border: `1px solid ${cfg.border}`,
        overflow: 'hidden',
        boxShadow: '0 8px 32px rgba(0,0,0,0.45)',
      }}>

        {/* ── 진행 바 (자동 dismiss 카운트다운) ── */}
        <div style={{ height: 2, background: 'rgba(255,255,255,0.06)', position: 'relative' }}>
          <div ref={progressRef} style={{
            height: '100%', width: '100%',
            background: cfg.color,
            transformOrigin: 'left',
          }}/>
        </div>

        {/* ── 본문 ── */}
        <div style={{ padding: '12px 14px 14px' }}>

          {/* 발신자 행 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: compact ? 8 : 10, marginBottom: compact ? 8 : 12 }}>
            {/* 아바타 + 파동링 */}
            <div style={{ position: 'relative', width: 44, height: 44, flexShrink: 0 }}>
              {[0, 0.6].map((delay, i) => (
                <div key={i} style={{
                  position: 'absolute', inset: compact ? -3 : -4,
                  borderRadius: '50%',
                  border: `1px solid ${cfg.color}`,
                  opacity: 0,
                  animation: `inv-wave 2s ${delay}s ease-out infinite`,
                }}/>
              ))}
              <div style={{
                width: compact ? 32 : 44, height: compact ? 32 : 44, borderRadius: '50%',
                background: cfg.iconBg,
                border: `2px solid ${cfg.border}`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: compact ? 13 : 18, fontWeight: 600, color: '#fff',
                overflow: 'hidden', position: 'relative', zIndex: 1,
              }}>
                {invite.avatarUrl
                  ? <img src={invite.avatarUrl} alt="" style={{ width:'100%', height:'100%', objectFit:'cover', borderRadius:'50%' }}
                      onError={e => { e.target.style.display = 'none' }}/>
                  : (invite.senderName || '?').charAt(0).toUpperCase()
                }
              </div>
            </div>

            {/* 이름 + 유형 배지 */}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: compact ? 12 : 14, fontWeight: 500, color: '#fff',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {/* [CHANGE 2026-06-30] 통화·강의 초대 알림 제목 = 채팅방명 우선(없으면 발신자명) */}
                {invite.roomName || invite.senderName}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 3 }}>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 4,
                  padding: '2px 8px', borderRadius: 10,
                  background: cfg.badge, border: `0.5px solid ${cfg.border}`,
                }}>
                  {cfg.icon}
                  <span style={{ fontSize: compact ? 10 : 11, color: cfg.badgeText, fontWeight: 500 }}>
                    {invite.roomName && invite.roomName !== invite.senderName && invite.senderName
                      ? `${invite.senderName} · ${cfg.label} ${invite.callType === 'lecture' ? '초대' : '수신 중...'}`
                      : `${cfg.label} ${invite.callType === 'lecture' ? '초대' : '수신 중...'}`}
                  </span>
                </div>
              </div>
            </div>


          </div>

          {/* [FIX 2026-05-08 v5] 강의 초대 — 메시지 표시 (있을 때만) */}
          {invite.callType === 'lecture' && invite.inviteMessage && (
            <div style={{
              padding: '8px 10px', borderRadius: 8, marginBottom: 8,
              background: 'rgba(255,251,235,0.06)',
              border: '0.5px solid rgba(250,199,117,0.25)',
            }}>
              <div style={{ fontSize: 9, color: 'rgba(250,199,117,0.7)',
                textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 2, fontWeight: 600 }}>
                메시지
              </div>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)', lineHeight: 1.4 }}>
                {invite.inviteMessage}
              </div>
            </div>
          )}

          {/* [FIX 2026-05-08 v5] 강의 초대 — 마이크 정책 안내 */}
          {invite.callType === 'lecture' && (
            invite.micPolicy === 'force_off' ? (
              <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:5,
                padding:'6px 10px', borderRadius:7, marginBottom:8,
                background:'rgba(254,243,199,0.08)', border:'0.5px solid rgba(250,199,117,0.3)',
                fontSize:11, color:'rgba(250,199,117,0.95)' }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="1" y1="1" x2="23" y2="23"/>
                  <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/>
                  <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/>
                  <line x1="12" y1="19" x2="12" y2="23"/>
                </svg>
                음소거로 입장됩니다
              </div>
            ) : invite.micPolicy === 'force_on' ? (
              <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:5,
                padding:'6px 10px', borderRadius:7, marginBottom:8,
                background:'rgba(34,197,94,0.08)', border:'0.5px solid rgba(34,197,94,0.3)',
                fontSize:11, color:'rgba(134,239,172,0.95)' }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
                  <line x1="12" y1="19" x2="12" y2="23"/>
                </svg>
                마이크 ON으로 입장
              </div>
            ) : (
              // user_choice — 토글 버튼
              <label style={{
                display:'flex', alignItems:'center', justifyContent:'space-between',
                padding:'7px 10px', borderRadius:7, marginBottom:8,
                background:'rgba(255,255,255,0.04)', border:'0.5px solid rgba(255,255,255,0.08)',
                cursor:'pointer',
              }}>
                <span style={{ display:'flex', alignItems:'center', gap:6,
                  fontSize:11, color:'rgba(255,255,255,0.85)', fontWeight:500 }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="rgba(96,165,250,0.9)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
                    <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
                    <line x1="12" y1="19" x2="12" y2="23"/>
                  </svg>
                  마이크 ON으로 참가
                </span>
                <input
                  type="checkbox"
                  defaultChecked={false}
                  onChange={(e) => {
                    if (typeof onMicChoiceChange === 'function') {
                      onMicChoiceChange(e.target.checked)
                    }
                  }}
                  style={{ width:32, height:18, accentColor: cfg.color, cursor:'pointer' }}
                />
              </label>
            )
          )}

          {/* 닫기(강의) / 거절(통화) · 입장(강의) / 수락(통화) 버튼 */}
          {(() => {
            const _isLecture = invite.callType === 'lecture'
            // [CHANGE 2026-06-29] 강의 초대는 '닫기/입장' — 닫기는 거절 신호를 보내지 않고(onDismiss)
            //   배너만 닫는다(나중에 채팅방 링크로 입장 가능). 통화는 기존대로 '거절(onReject)/수락'.
            const leftLabel   = _isLecture ? '닫기' : '거절'
            const leftAction  = _isLecture ? onDismiss : onReject
            const rightLabel  = _isLecture ? '강의 입장' : '수락'
            return (
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="inv-reject-btn" onClick={leftAction} style={{
              flex: 1, padding: compact ? '6px 0' : '8px 0', borderRadius: 8,
              background: _isLecture ? 'rgba(148,163,184,0.15)' : 'rgba(239,68,68,0.15)',
              border: _isLecture ? '0.5px solid rgba(148,163,184,0.3)' : '0.5px solid rgba(239,68,68,0.3)',
              color: _isLecture ? '#cbd5e1' : '#fca5a5', fontSize: compact ? 11 : 13, fontWeight: 500,
              cursor: 'pointer', fontFamily: 'inherit',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
            }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
              {leftLabel}
            </button>
            <button className="inv-accept-btn" onClick={onAccept} style={{
              flex: 2, padding: compact ? '6px 0' : '8px 0', borderRadius: 8,
              background: cfg.color,
              border: 'none',
              color: '#fff', fontSize: compact ? 11 : 13, fontWeight: 500,
              cursor: 'pointer', fontFamily: 'inherit',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
            }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <polyline points="20 6 9 17 4 12"/>
              </svg>
              {rightLabel}
            </button>
          </div>
            )
          })()}
        </div>
      </div>
    </>
  )
}
