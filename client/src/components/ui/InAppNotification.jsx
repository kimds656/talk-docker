// 경로: client/src/components/ui/InAppNotification.jsx
// 카카오 Windows 알림 스타일 인앱 토스트
import { useState, useEffect } from 'react'
import useStore from '../../store/useStore'
import http, { directRequestAPI, roomAPI } from '../../api'

// ── 아바타 — 카카오톡 스타일 squircle + 사람 실루엣 (테마색)
//   글로벌 Avatar 컴포넌트와 동일한 룩으로 통일
function Avatar({ name, size = 38 }) {
  const rad = Math.max(4, Math.round(size * 0.28))  // squircle 반경
  const iconSize = Math.round(size * 0.58)
  return (
    <div style={{
      width: size, height: size, borderRadius: rad,
      background: 'var(--accent, #2563eb)',
      color: '#fff', flexShrink: 0,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="currentColor">
        <circle cx="12" cy="8" r="4.2"/>
        <path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>
      </svg>
    </div>
  )
}

// ── 1:1 요청 토스트 (수락/거절 버튼 포함)
function DirectRequestToast({ t, onRemove }) {
  const [busy, setBusy]           = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const ws = useStore(s => s.ws)  // WS 재연결 시 자동 갱신

  // 요청자가 취소했을 때 자동 제거
  useEffect(() => {
    if (!ws) return
    const handler = (e) => {
      try {
        const msg = JSON.parse(e.data)
        if (msg.type === 'direct_request_cancelled' && msg.requesterId === t.requesterId) {
          setCancelled(true)
          setTimeout(() => onRemove(t.id), 1800)
        }
      } catch {}
    }
    ws.addEventListener('message', handler)
    return () => ws.removeEventListener('message', handler)
  }, [ws, t.requesterId, t.id, onRemove])

  const handle = async (action) => {
    if (busy) return
    setBusy(true)
    try {
      // ── 단일 경로: roomId 기준 API 사용 ──────────────────
      // roomId 없으면 store에서 requesterId로 찾음
      let roomId = t.roomId
      if (!roomId && t.requesterId) {
        const rooms = useStore.getState().rooms || []
        const found = rooms.find(r =>
          r.type === 'direct' && r.members?.includes(t.requesterId)
        )
        roomId = found?.id
      }

      if (!roomId) {
        console.warn('[InAppNotif] roomId를 찾을 수 없음', t)
        return
      }

      const cleanRoom = r => ({ ...r, status: undefined, requesterName: undefined, created_by: null })

      if (action === 'accept') {
        await roomAPI.acceptDirect(roomId)
        useStore.getState().removePendingDirectRequest(t.requesterId)
        // 수락 후 창 오픈
        useStore.setState(s => {
          const room = (s.rooms||[]).find(r => r.id === roomId)
          const alreadyOpen = (s.openWindows||[]).find(w => w.id === roomId)
          return {
            rooms: (s.rooms||[]).map(r => r.id === roomId ? cleanRoom(r) : r),
            openWindows: alreadyOpen
              ? (s.openWindows||[]).map(w => w.id === roomId
                  ? { ...w, room: cleanRoom(w.room) } : w)
              : [...(s.openWindows||[]), { id: roomId, room: cleanRoom(room || { id: roomId }) }],
          }
        })
      } else {
        // 거절 — room status=rejected 갱신
        await http.post(`/rooms/${roomId}/reject`).catch(() => {})
        useStore.getState().removePendingDirectRequest(t.requesterId)
        useStore.setState(s => ({
          rooms: (s.rooms||[]).map(r =>
            r.id === roomId ? { ...r, status: 'rejected' } : r
          ),
          openWindows: (s.openWindows||[]).map(w =>
            w.id === roomId ? { ...w, room: { ...w.room, status: 'rejected' } } : w
          ),
        }))
      }
    } catch (e) {
      const status = e?.status || e?.response?.status
      if (status !== 404 && status !== 409) {
        console.warn('[InAppNotif] 처리 실패:', e?.message)
      }
    } finally {
      onRemove(t.id)
    }
  }

  const senderName = t.senderName
    || t.title?.replace('님이 대화를 요청했습니다', '').trim()
    || '알 수 없음'

  return (
    <div style={{
      pointerEvents: 'auto', width: 300, borderRadius: 10,
      background: 'var(--bg-card, #fff)',
      border: '0.5px solid var(--border, #e5e7eb)',
      boxShadow: '0 4px 14px rgba(0,0,0,0.08)',
      overflow: 'hidden', animation: 'atSlideIn .22s cubic-bezier(.16,1,.3,1)',
      display: 'flex',
    }}>
      {/* 좌측 컬러 바 */}
      <div style={{ width: 4, background: '#265DA6', flexShrink: 0 }} />

      <div style={{ flex: 1, padding: '10px 12px' }}>
        {cancelled ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
            gap: 6, fontSize: 12, color: 'var(--text-4, #9ca3af)', padding: '6px 0' }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="10"/>
              <line x1="15" y1="9" x2="9" y2="15"/>
              <line x1="9" y1="9" x2="15" y2="15"/>
            </svg>
            요청이 취소되었습니다
          </div>
        ) : (
          <>
            {/* 발신자 + 닫기 */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Avatar name={senderName} size={34} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1, #111827)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {senderName}
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-4, #9ca3af)' }}>
                  대화 요청{t.senderCompany ? ` · ${t.senderCompany}` : ''}
                </div>
              </div>
              <button onClick={() => onRemove(t.id)}
                style={{ background: 'none', border: 'none', cursor: 'pointer',
                  color: 'var(--text-4, #c4c9d4)', padding: 2, lineHeight: 1,
                  fontSize: 14, display: 'flex', alignItems: 'center', flexShrink: 0 }}>✕</button>
            </div>
            {/* 버튼 */}
            <div style={{ display: 'flex', gap: 6 }}>
              <button onClick={() => handle('accept')} disabled={busy}
                style={{
                  flex: 1, padding: '6px 0', border: 'none', borderRadius: 6,
                  background: '#265DA6', color: '#fff',
                  fontSize: 12, fontWeight: 600,
                  cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.5 : 1,
                  fontFamily: 'inherit',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4,
                }}>
                {busy
                  ? <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 11-6.22-8.56"/></svg>
                  : <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>
                }
                수락
              </button>
              <button onClick={() => handle('reject')} disabled={busy}
                style={{
                  flex: 1, padding: '6px 0', border: '0.5px solid #e5e7eb', borderRadius: 6,
                  background: 'var(--bg-section, #f9fafb)', color: 'var(--text-3, #6b7280)',
                  fontSize: 12, fontWeight: 500,
                  cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.5 : 1,
                  fontFamily: 'inherit',
                }}>
                거절
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ── 파트너 합류 알림 토스트
function PartnerJoinedToast({ t, onRemove }) {
  const handleOpenPartner = () => {
    // 파트너 탭으로 이동
    window.dispatchEvent(new CustomEvent('at:contactsTab', { detail: { tab: 'partner' } }))
    // 주소록 패널이 닫혀있으면 열기
    window.dispatchEvent(new CustomEvent('at:openPanel', { detail: { panel: 'contacts' } }))
    onRemove(t.id)
  }
  return (
    <div style={{
      pointerEvents: 'auto', width: 300, borderRadius: 10,
      background: 'var(--bg-card, #fff)',
      border: '0.5px solid #fde68a',
      boxShadow: '0 4px 14px rgba(0,0,0,0.08)',
      overflow: 'hidden', animation: 'atSlideIn .22s cubic-bezier(.16,1,.3,1)',
      display: 'flex',
    }}>
      {/* 파트너 색상 바 */}
      <div style={{ width: 4, background: '#d97706', flexShrink: 0 }} />
      <div style={{ flex: 1, padding: '10px 12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          {/* 파트너 아바타 */}
          <div style={{
            width: 34, height: 34, borderRadius: '50%',
            background: '#fef3c7', border: '1.5px solid #fde68a',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 16, flexShrink: 0,
          }}>🤝</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1, #111827)',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {t.partnerName || t.title}
            </div>
            <div style={{ fontSize: 10, color: '#b45309' }}>파트너 합류</div>
          </div>
          <button onClick={() => onRemove(t.id)}
            style={{ background: 'none', border: 'none', cursor: 'pointer',
              color: 'var(--text-4, #c4c9d4)', padding: 2, fontSize: 14,
              display: 'flex', alignItems: 'center', flexShrink: 0 }}>✕</button>
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-3, #6b7280)',
          marginBottom: 8, lineHeight: 1.4 }}>
          {t.body || '파트너 탭에서 채팅을 시작하세요'}
        </div>
        <button onClick={handleOpenPartner}
          style={{
            width: '100%', padding: '6px 0', border: 'none', borderRadius: 6,
            background: '#d97706', color: '#fff',
            fontSize: 12, fontWeight: 600, cursor: 'pointer',
            fontFamily: 'inherit',
          }}>
          파트너 탭으로 이동 →
        </button>
      </div>
    </div>
  )
}

// ── 일반 메시지/알림 토스트

// ── 통화요청 토스트 (대기음 종료까지 유지 + 수락/거절 버튼)
function CallToast({ t, onRemove }) {
  const [exiting, setExiting] = useState(false)
  const ws = useStore(s => s.ws)

  const dismiss = () => {
    setExiting(true)
    setTimeout(() => onRemove(t.id), 220)
  }

  useEffect(() => {
    if (!ws) return
    const handler = (e) => {
      try {
        const msg = JSON.parse(e.data)
        if (msg.type !== 'video_signal' || msg.roomId !== t.roomId) return
        const ev = msg.event
        if (ev === 'no_answer' || ev === 'call_reject' || ev === 'invite_cancelled') dismiss()
      } catch {}
    }
    ws.addEventListener('message', handler)
    return () => ws.removeEventListener('message', handler)
  }, [ws, t.roomId, t.id])

  // at:callCleanup → 사이드바/CFW 처리 시 토스트 자동 닫힘
  useEffect(() => {
    const handler = (e) => { if (e.detail?.roomId === t.roomId) dismiss() }
    window.addEventListener('at:callCleanup', handler)
    return () => window.removeEventListener('at:callCleanup', handler)
  }, [t.roomId])

  const isVideo   = t.body?.includes('영상') || t.body?.includes('📹')
  const isLecture = t.body?.includes('강의') || t.body?.includes('📺')
  const accentColor = isLecture ? '#0f766e' : isVideo ? '#7c3aed' : '#265DA6'
  const callLabel   = isLecture ? '📺 화상강의 초대' : isVideo ? '📹 영상통화 요청' : '📞 음성통화 요청'

  return (
    <div style={{
      pointerEvents: 'auto', width: 280, borderRadius: 10,
      background: 'var(--bg-card, #fff)',
      border: `0.5px solid ${accentColor}33`,
      boxShadow: '0 4px 14px rgba(0,0,0,0.10)',
      overflow: 'hidden',
      animation: exiting ? 'atSlideOut .22s cubic-bezier(.16,1,.3,1) forwards' : 'atSlideIn .22s cubic-bezier(.16,1,.3,1)',
      display: 'flex',
    }}>
      <div style={{ width: 4, background: accentColor, flexShrink: 0 }} />
      <div style={{ flex: 1, padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <Avatar name={t.title || '?'} size={32} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-1, #111827)',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {t.title}
          </div>
          <div style={{ fontSize: 11, color: accentColor, marginTop: 1 }}>
            {callLabel}
          </div>
        </div>
        <button onClick={dismiss}
          style={{ background: 'none', border: 'none', cursor: 'pointer',
            color: 'var(--text-4, #c4c9d4)', padding: 2, lineHeight: 1,
            fontSize: 14, flexShrink: 0 }}>✕</button>
      </div>
    </div>
  )
}


function GroupInviteToast({ t, onRemove }) {
  const [exiting, setExiting] = useState(false)

  const dismiss = () => {
    setExiting(true)
    setTimeout(() => onRemove(t.id), 220)
  }

  // 4초 후 자동 닫힘
  useEffect(() => {
    const timer = setTimeout(dismiss, 4000)
    return () => clearTimeout(timer)
  }, [])

  return (
    <div style={{
      pointerEvents: 'auto', width: 280, borderRadius: 10,
      background: 'var(--bg-card, #fff)',
      border: '0.5px solid rgba(55,138,221,0.35)',
      boxShadow: '0 4px 14px rgba(0,0,0,0.10)',
      overflow: 'hidden',
      animation: exiting ? 'atSlideOut .22s cubic-bezier(.16,1,.3,1) forwards' : 'atSlideIn .22s cubic-bezier(.16,1,.3,1)',
      display: 'flex',
    }}>
      <div style={{ width: 4, background: '#378ADD', flexShrink: 0 }} />
      <div style={{ flex: 1, padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <Avatar name={t.title || '?'} size={32} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-1, #111827)',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {t.title}
          </div>
          <div style={{ fontSize: 11, color: '#378ADD', marginTop: 1,
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            👥 {t.body || '그룹채팅에 초대되었습니다'}
          </div>
        </div>
        <button onClick={() => { setExiting(true); setTimeout(() => onRemove(t.id), 220) }}
          style={{ background: 'none', border: 'none', cursor: 'pointer',
            color: 'var(--text-4, #c4c9d4)', padding: 2, lineHeight: 1,
            fontSize: 14, flexShrink: 0 }}>✕</button>
      </div>
    </div>
  )
}

function MsgToast({ t, onRemove }) {
  // [NEW 2026-06-23] 카드 본문 클릭 → 해당 방 열기 (OS 알림 클릭과 동일 동작)
  const openRoom = () => {
    if (t.roomId) {
      try { window.focus() } catch (_) {}
      window.dispatchEvent(new CustomEvent('at:room:openById', { detail: { roomId: t.roomId } }))
    }
    onRemove(t.id)
  }
  return (
    <div style={{
      pointerEvents: 'auto', width: 300, borderRadius: 10,
      background: 'var(--bg-card, #fff)',
      border: '0.5px solid var(--border, #e5e7eb)',
      boxShadow: '0 4px 14px rgba(0,0,0,0.08)',
      overflow: 'hidden', animation: 'atSlideIn .22s cubic-bezier(.16,1,.3,1)',
      display: 'flex',
    }}>
      {/* 좌측 컬러 바 */}
      <div style={{ width: 4, background: '#265DA6', flexShrink: 0 }} />

      <div onClick={openRoom} style={{ flex: 1, padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
        <Avatar name={t.title || '?'} size={34} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1, #111827)',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {t.title}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-3, #6b7280)', lineHeight: 1.4,
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {t.body}
          </div>
        </div>
        <button onClick={(e) => { e.stopPropagation(); onRemove(t.id) }}
          style={{ background: 'none', border: 'none', cursor: 'pointer',
            color: 'var(--text-4, #c4c9d4)', padding: 2, lineHeight: 1,
            fontSize: 14, display: 'flex', alignItems: 'center', flexShrink: 0 }}>✕</button>
      </div>
    </div>
  )
}

// ── 루트 컨테이너
export default function InAppNotification() {
  const inAppToasts    = useStore(s => s.inAppToasts)
  const removeInAppToast = useStore(s => s.removeInAppToast)
  if (!inAppToasts.length) return null
  return (
    <>
      <style>{`
        @keyframes atSlideOut {
          from { transform: translateX(0);   opacity: 1; }
          to   { transform: translateX(110%); opacity: 0; }
        }
        @keyframes atSlideIn {
          from { transform: translateX(110%); opacity: 0; }
          to   { transform: translateX(0);   opacity: 1; }
        }
      `}</style>
      <div style={{
        position: 'fixed', bottom: 24, right: 16, zIndex: 9999,
        display: 'flex', flexDirection: 'column', gap: 8,
        pointerEvents: 'none', maxWidth: 300,
      }}>
        {inAppToasts.map(t =>
          t.kind === 'direct_request'
            ? <DirectRequestToast key={t.id} t={t} onRemove={removeInAppToast} />
            : t.kind === 'call'
            ? <CallToast key={t.id} t={t} onRemove={removeInAppToast} />
            : t.kind === 'group_invite'
            ? <GroupInviteToast key={t.id} t={t} onRemove={removeInAppToast} />
            : t.kind === 'partner_joined'
            ? <PartnerJoinedToast key={t.id} t={t} onRemove={removeInAppToast} />
            : <MsgToast key={t.id} t={t} onRemove={removeInAppToast} />
        )}
      </div>
    </>
  )
}
