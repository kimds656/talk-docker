// 경로: client/src/components/modals/DirectSettingsModal.jsx
// [신규] 1:1 채팅방 설정 모달
//  - 상대방 프로필 + 온라인 상태
//  - 채팅 요청 현황 (내가 보낸 / 내가 받은)
//  - 차단 / 차단 해제
//  - 채팅방 나가기

import { useState, useEffect } from 'react'
import { X, LogOut, ShieldOff, Shield, RefreshCw, Check } from 'lucide-react'
import useStore from '../../store/useStore'
import Avatar from '../ui/Avatar'
import { displayName as getDisplayName } from '../../utils/user'
import http, { directRequestAPI } from '../../api'
import ConfirmDialog from '../ui/ConfirmDialog'

function fmtSmart(dt) {
  if (!dt) return ''
  const d = new Date(dt)
  if (isNaN(d.getTime())) return ''
  const now = new Date()
  const isToday = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate()
  if (isToday) {
    const h = d.getHours(), m = String(d.getMinutes()).padStart(2,'0')
    const ampm = h < 12 ? '오전' : '오후'
    const h12 = h % 12 || 12
    return `${ampm} ${h12}:${m}`
  }
  const yy = String(d.getFullYear()).slice(2)
  const mm = String(d.getMonth()+1).padStart(2,'0')
  const dd = String(d.getDate()).padStart(2,'0')
  return `${yy}.${mm}.${dd}`
}
function fmtDate(iso) { return fmtSmart(iso) }

function StatusBadge({ status }) {
  const cfg = {
    pending:  { label: '대기중',  bg: 'rgba(234,179,8,0.12)',  color: '#a16207', border: 'rgba(234,179,8,0.3)' },
    accepted: { label: '수락',    bg: 'rgba(34,197,94,0.10)',  color: '#15803d', border: 'rgba(34,197,94,0.3)' },
    rejected: { label: '거절',    bg: 'rgba(239,68,68,0.10)',  color: '#dc2626', border: 'rgba(239,68,68,0.2)' },
    blocked:  { label: '차단',    bg: 'rgba(100,116,139,0.10)',color: '#475569', border: 'rgba(100,116,139,0.2)' },
  }
  const c = cfg[status] || cfg.pending
  return (
    <span style={{
      fontSize: 9, fontWeight: 700, padding: '1px 6px', borderRadius: 6,
      background: c.bg, color: c.color, border: `0.5px solid ${c.border}`,
    }}>
      {c.label}
    </span>
  )
}

export default function DirectSettingsModal({ room, onClose, onLeave }) {
  const { user, users, onlineUsers, currentRoom, setCurrentRoom, setRooms } = useStore()

  const otherId   = room.members?.find(id => id !== user?.id)
  const other     = users.find(u => u.id === otherId) || { id: otherId, username: room.name || '' }
  const isOnline  = onlineUsers.has(otherId)
  const isCross   = other?.tenantName && other.tenantName !== user?.tenantName  // 외부 테넌트 여부

  const [confirmState, setConfirmState] = useState(null)
  const [requests, setRequests] = useState([])   // 이 상대와의 요청 기록
  const [blocked,  setBlocked]  = useState(false)
  const [loading,  setLoading]  = useState(true)
  const [blocking, setBlocking] = useState(false)
  const [accepting, setAccepting] = useState(false)
  const [error,    setError]    = useState('')

  // 수락 대기 중 여부 (B = 수신자 입장)
  const isPending = room?.status === 'pending'
  // created_by가 있으면 그걸로 판별, 없으면 requesterName으로 fallback
  const isRequester = room?.created_by
    ? room.created_by === user?.id
    : !room?.requesterName  // requesterName이 없으면 내가 요청자
  const showAcceptArea = isPending && !isRequester  // B(수신자)에게만 표시

  /* ── 데이터 로드 ── */
  useEffect(() => {
    let alive = true
    setLoading(true)
    Promise.all([
      http.get(`/direct-requests/with/${otherId}`).catch(() => []),
      http.get(`/blocks`).catch(() => []),
    ]).then(([reqs, blocks]) => {
      if (!alive) return
      setRequests(Array.isArray(reqs) ? reqs : [])
      const bl = Array.isArray(blocks) ? blocks : []
      // GET /blocks 응답은 snake_case (blocked_id) 로 반환됨
      setBlocked(bl.some(b => b.blocked_id === otherId))
    }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [otherId])

  /* ── 요청 재전송 ── */
  const resendRequest = async () => {
    setError('')
    try {
      await directRequestAPI.send(otherId)
      // 새로 로드
      const reqs = await http.get(`/direct-requests/with/${otherId}`).catch(() => [])
      setRequests(Array.isArray(reqs) ? reqs : [])
    } catch (e) { setError(e.message || '요청 실패') }
  }

  /* ── 차단 / 해제 ── */
  const toggleBlock = async () => {
    setBlocking(true); setError('')
    try {
      if (blocked) {
        await http.delete(`/blocks/${otherId}`)
        setBlocked(false)
        // 차단 해제 시 status 복원
        if (room?.id) {
          useStore.setState(s => ({
            rooms: (s.rooms || []).map(r => r.id === room.id ? { ...r, status: undefined } : r),
            currentRoom: s.currentRoom?.id === room.id ? { ...s.currentRoom, status: undefined } : s.currentRoom,
          }))
        }
      } else {
        setBlocking(false)
        setConfirmState({
          message: `"${getDisplayName(other)}"님을 차단하시겠습니까?\n차단하면 상대방의 메시지를 받을 수 없습니다.`,
          confirmLabel: '차단', danger: true,
          onConfirm: async () => {
            setBlocking(true)
            try {
              await http.post('/blocks', { targetUserId: otherId })
              setBlocked(true)
              if (room?.id) {
                useStore.setState(s => ({
                  rooms: (s.rooms || []).map(r => r.id === room.id ? { ...r, status: 'blocked_by_me' } : r),
                  currentRoom: s.currentRoom?.id === room.id ? { ...s.currentRoom, status: 'blocked_by_me' } : s.currentRoom,
                }))
              }
            } catch (e) { setError(e.message || '처리 실패') }
            finally { setBlocking(false) }
          },
        })
        return
      }
    } catch (e) { setError(e.message || '처리 실패') }
    finally { setBlocking(false) }
  }

  /* ── 수락 ── */
  const acceptRoom = async () => {
    setAccepting(true); setError('')
    try {
      await http.put(`/rooms/${room.id}/accept`)
      // 내 room status 제거
      useStore.setState(s => ({
        rooms: (s.rooms || []).map(r =>
          r.id === room.id ? { ...r, status: undefined, requesterName: undefined } : r
        ),
        currentRoom: s.currentRoom?.id === room.id
          ? { ...s.currentRoom, status: undefined, requesterName: undefined }
          : s.currentRoom,
      }))
      onClose()
    } catch (e) { setError(e.message || '수락 실패') }
    finally { setAccepting(false) }
  }

  /* ── 거절(방 나가기) ── */
  const rejectRoom = () => {
    setConfirmState({
      message: `${getDisplayName(other)}님의 채팅 요청을 거절하시겠습니까?`,
      confirmLabel: '거절', danger: true,
      onConfirm: async () => {
        try {
          await http.delete(`/rooms/${room.id}/members/me`)
          onLeave(); onClose()
        } catch (e) { setError(e.message || '거절 실패') }
      },
    })
  }

  /* ── 나가기 ── */
  const leaveRoom = () => {
    setConfirmState({
      message: `"${getDisplayName(other)}"님과의 채팅방에서 나가시겠습니까?`,
      confirmLabel: '나가기', danger: true,
      onConfirm: async () => {
        try {
          await http.delete(`/rooms/${room.id}/members/me`)
          onLeave(); onClose()
        } catch (e) { setError(e.message || '나가기 실패') }
      },
    })
  }

  /* ── 요청 방향 분류 ── */
  const sentByMe     = requests.filter(r => r.requesterId === user?.id)
  const receivedByMe = requests.filter(r => r.targetId    === user?.id)

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 9999,
        background: 'rgba(0,0,0,0.5)',
        display: 'flex', alignItems: window.innerWidth<=767 ? 'flex-end' : 'flex-start', justifyContent: 'center', paddingTop: window.innerWidth<=767 ? 0 : '60px',
      }}
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div style={{
        background: '#ffffff', width: '100%',
        maxWidth: window.innerWidth<=767 ? '100%' : 420, maxHeight: '82vh', borderRadius: window.innerWidth<=767 ? '16px 16px 0 0' : 16, display: 'flex', flexDirection: 'column',
        boxShadow: '0 12px 40px rgba(0,0,0,0.3)', overflow: 'hidden',
      }}>

        {/* ── 헤더 ── */}
        <div style={{
          background: 'linear-gradient(90deg,#152d4a,#1b3557)',
          color: '#fff', padding: '14px 18px', flexShrink: 0,
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          borderRadius: '16px 16px 0 0',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {/* 아바타 */}
            <div style={{ position: 'relative', flexShrink: 0 }}>
              <div style={{ borderRadius: '50%', border: '2px solid rgba(255,255,255,0.3)', overflow: 'hidden', width: 36, height: 36, flexShrink: 0, display:'flex', alignItems:'center', justifyContent:'center' }}>
                <Avatar user={other} size={9} className="!w-full !h-full" />
              </div>
              <span style={{
                position: 'absolute', bottom: 0, right: 0, width: 10, height: 10,
                borderRadius: '50%', background: isOnline ? '#22c55e' : '#6b7280',
                border: '2px solid #1b3557',
              }} />
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>1:1 설정</div>
              <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.55)' }}>
                {getDisplayName(other)}
                {other?.tenantName && (
                  <span style={{ marginLeft: 5, background: 'rgba(255,255,255,0.12)', padding: '1px 5px', borderRadius: 4 }}>
                    {other.tenantName}
                  </span>
                )}
              </div>
            </div>
          </div>
          <button onClick={onClose} style={{
            width: 26, height: 26, borderRadius: 7, border: 'none',
            background: 'rgba(255,255,255,0.12)', color: '#fff', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <X size={13} />
          </button>
        </div>

        {/* ── 본문 ── */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>

          {/* 에러 */}
          {error && (
            <div style={{
              marginBottom: 12, padding: '8px 12px', borderRadius: 8,
              background: 'rgba(239,68,68,0.08)', border: '0.5px solid rgba(239,68,68,0.25)',
              color: '#dc2626', fontSize: 12,
            }}>
              {error}
            </div>
          )}

          {/* ── 수락/거절 섹션 (B=수신자 입장, pending 상태일 때만) ── */}
          {showAcceptArea && (
            <div style={{
              marginBottom: 16, padding: '14px 16px', borderRadius: 12,
              background: 'rgba(234,179,8,0.06)', border: '1px solid rgba(234,179,8,0.30)',
            }}>
              <div style={{ fontSize: 12, color: '#92400e', marginBottom: 10, fontWeight: 600 }}>
                💬 {room?.requesterName || '상대방'}님이 1:1 채팅을 요청했습니다
              </div>
              <div style={{ fontSize: 11, color: '#a16207', marginBottom: 12, lineHeight: 1.6 }}>
                수락하면 대화가 시작됩니다. 거절하면 채팅방이 삭제됩니다.
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  onClick={acceptRoom}
                  disabled={accepting}
                  style={{
                    flex: 2, padding: '9px 0', borderRadius: 9, border: 'none', cursor: 'pointer',
                    background: accepting ? '#93c5fd' : '#1e40af',
                    color: '#fff', fontSize: 13, fontWeight: 700,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                  }}>
                  <Check size={14} /> {accepting ? '처리 중...' : '수락'}
                </button>
                <button
                  onClick={rejectRoom}
                  disabled={accepting}
                  style={{
                    flex: 1, padding: '9px 0', borderRadius: 9, cursor: 'pointer',
                    border: '1px solid rgba(239,68,68,0.35)',
                    background: 'rgba(239,68,68,0.08)',
                    color: '#dc2626', fontSize: 13, fontWeight: 700,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                  }}>
                  <X size={14} /> 거절
                </button>
              </div>
            </div>
          )}

          {/* ── 상대방 프로필 카드 ── */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: 12,
            padding: '12px 14px', borderRadius: 12, marginBottom: 16,
            background: '#f4f5f7', border: '0.5px solid rgba(220,225,232,0.8)',
          }}>
            <div style={{ position: 'relative', flexShrink: 0 }}>
              <div style={{ borderRadius: '50%', border: '2px solid #dce1e8', overflow: 'hidden', width: 44, height: 44, flexShrink: 0, display:'flex', alignItems:'center', justifyContent:'center' }}>
                <Avatar user={other} size={11} className="!w-full !h-full" />
              </div>
              <span style={{
                position: 'absolute', bottom: 0, right: 0, width: 12, height: 12,
                borderRadius: '50%', background: isOnline ? '#22c55e' : '#9ca3af',
                border: '2px solid #f4f5f7',
              }} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 3 }}>
                <span style={{ fontSize: 14, fontWeight: 600, color: '#1a2433' }}>{getDisplayName(other)}</span>
                {other?.tenantName && (
                  <span style={{
                    fontSize: 9, background: 'rgba(36,85,164,0.10)', color: '#1e40af',
                    border: '1px solid rgba(36,85,164,0.2)', padding: '1px 5px', borderRadius: 6,
                  }}>
                    {other.tenantName}
                  </span>
                )}
                {blocked && (
                  <span style={{
                    fontSize: 9, fontWeight: 700, background: 'rgba(100,116,139,0.10)',
                    color: '#475569', border: '0.5px solid rgba(100,116,139,0.3)', padding: '1px 6px', borderRadius: 6,
                  }}>
                    차단됨
                  </span>
                )}
              </div>
              <div style={{ fontSize: 11, color: isOnline ? '#15803d' : '#9ca3af' }}>
                {isOnline ? '● 온라인' : '● 오프라인'}
              </div>
            </div>
          </div>

          {/* ── 채팅 요청 현황 (외부 테넌트인 경우만) ── */}
          {isCross && (
            <>
              <SectionLabel>채팅 요청 현황</SectionLabel>

              {loading ? (
                <div style={{ fontSize: 12, color: '#8d9baa', padding: '8px 0' }}>불러오는 중...</div>
              ) : (requests.length === 0 ? (
                <div style={{
                  padding: '10px 14px', borderRadius: 10, fontSize: 12, color: '#8d9baa',
                  background: '#f4f5f7', border: '0.5px solid rgba(220,225,232,0.8)', marginBottom: 4,
                }}>
                  요청 내역이 없습니다.
                </div>
              ) : null)}

              {/* 내가 보낸 요청 */}
              {sentByMe.length > 0 && (
                <>
                  <div style={{ fontSize: 10, fontWeight: 600, color: '#2455a4', marginBottom: 6, marginTop: 4 }}>
                    내가 보낸 요청
                  </div>
                  {sentByMe.map((r, i) => (
                    <RequestRow key={i} req={r} direction="sent" user={user} other={other} />
                  ))}
                </>
              )}

              {/* 내가 받은 요청 */}
              {receivedByMe.length > 0 && (
                <>
                  <div style={{ fontSize: 10, fontWeight: 600, color: '#15803d', marginBottom: 6, marginTop: sentByMe.length > 0 ? 12 : 4 }}>
                    받은 요청
                  </div>
                  {receivedByMe.map((r, i) => (
                    <RequestRow key={i} req={r} direction="received" user={user} other={other} />
                  ))}
                </>
              )}

              {/* 거절 상태면 재요청 버튼 */}
              {sentByMe.length > 0 && sentByMe[sentByMe.length - 1].status === 'rejected' && (
                <button onClick={resendRequest} style={{
                  marginTop: 8, width: '100%', padding: '8px 0', borderRadius: 9,
                  background: 'rgba(36,85,164,0.07)', border: '0.5px solid rgba(36,85,164,0.25)',
                  color: '#2455a4', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                }}>
                  <RefreshCw size={13} /> 채팅 재요청
                </button>
              )}

              {/* 내가 보낸 요청이 없고 + 수락된 받은 요청도 없을 때만 요청 버튼 표시 */}
              {!loading && sentByMe.length === 0 && !receivedByMe.some(r => r.status === 'accepted') && (
                <button onClick={resendRequest} style={{
                  marginTop: 4, width: '100%', padding: '8px 0', borderRadius: 9,
                  background: 'rgba(36,85,164,0.07)', border: '0.5px solid rgba(36,85,164,0.25)',
                  color: '#2455a4', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                }}>
                  <RefreshCw size={13} /> 채팅 요청 보내기
                </button>
              )}

              <Divider />
            </>
          )}

          {/* ── 차단 관리 ── */}
          <SectionLabel>차단 관리</SectionLabel>
          <div style={{
            padding: '10px 14px', borderRadius: 10, marginBottom: 4,
            background: blocked ? 'rgba(100,116,139,0.06)' : '#f4f5f7',
            border: `0.5px solid ${blocked ? 'rgba(100,116,139,0.25)' : 'rgba(220,225,232,0.8)'}`,
          }}>
            <div style={{ fontSize: 12, color: '#4e5f72', marginBottom: 8, lineHeight: 1.6 }}>
              {blocked
                ? `현재 ${getDisplayName(other)}님을 차단한 상태입니다. 차단을 해제하면 메시지를 다시 받을 수 있습니다.`
                : `${getDisplayName(other)}님을 차단하면 해당 사용자의 메시지를 받지 않습니다.`}
            </div>
            {/* 차단 / 허용 버튼 — 항상 두 개 표시, 현재 상태에 따라 활성/비활성 구분 */}
            <div style={{ display: 'flex', gap: 6 }}>
              {/* 사용자 차단 버튼 */}
              <button
                onClick={!blocked ? toggleBlock : undefined}
                disabled={blocking || blocked}
                style={{
                  flex: 1, padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                  border: '0.5px solid',
                  borderColor: blocked ? 'rgba(220,225,232,0.6)' : 'rgba(234,88,12,0.40)',
                  background: blocked ? 'rgba(220,225,232,0.25)' : 'rgba(234,88,12,0.10)',
                  color: blocked ? '#b0bec5' : '#c2410c',
                  cursor: (blocking || blocked) ? 'default' : 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                  opacity: blocking ? 0.6 : 1,
                }}>
                <Shield size={13} />
                사용자 차단
              </button>
              {/* 사용자 허용 버튼 */}
              <button
                onClick={blocked ? toggleBlock : undefined}
                disabled={blocking || !blocked}
                style={{
                  flex: 1, padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                  border: '0.5px solid',
                  borderColor: !blocked ? 'rgba(220,225,232,0.6)' : 'rgba(34,197,94,0.35)',
                  background: !blocked ? 'rgba(220,225,232,0.25)' : 'rgba(34,197,94,0.10)',
                  color: !blocked ? '#b0bec5' : '#15803d',
                  cursor: (blocking || !blocked) ? 'default' : 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                  opacity: blocking ? 0.6 : 1,
                }}>
                <ShieldOff size={13} />
                사용자 허용
              </button>
            </div>
          </div>
        </div>

        {/* ── 하단: 나가기 ── */}
        <div style={{ padding: '12px 16px', borderTop: '0.5px solid rgba(220,225,232,0.8)', flexShrink: 0 }}>
          <button onClick={leaveRoom} style={{
            width: '100%', padding: 10,
            background: 'rgba(100,116,139,0.09)', color: '#475569',
            border: '0.5px solid rgba(100,116,139,0.30)',
            borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
          }}>
            <LogOut size={14} color="#475569" />
            채팅방 나가기
          </button>
        </div>
      </div>
    </div>
  )
}

/* ── 보조 컴포넌트 ── */

function SectionLabel({ children }) {
  return (
    <div style={{
      fontSize: 11, fontWeight: 600, color: '#8d9baa', marginBottom: 8,
      textTransform: 'uppercase', letterSpacing: '0.05em',
    }}>
      {children}
    </div>
  )
}

function Divider() {
  return <div style={{ borderTop: '0.5px solid rgba(220,225,232,0.8)', margin: '14px 0' }} />
}

function RequestRow({ req, direction, other }) {
  const isReceived = direction === 'received'
  return (
    <>
    <div style={{
      display: 'flex', alignItems: 'flex-start', gap: 10,
      padding: '8px 10px', borderRadius: 10, marginBottom: 6,
      background: req.status === 'pending'  ? 'rgba(234,179,8,0.05)'
               : req.status === 'accepted'  ? 'rgba(34,197,94,0.05)'
               : req.status === 'blocked'   ? 'rgba(100,116,139,0.05)'
               : 'rgba(239,68,68,0.04)',
      border: `0.5px solid ${
        req.status === 'pending'  ? 'rgba(234,179,8,0.25)'
      : req.status === 'accepted' ? 'rgba(34,197,94,0.25)'
      : req.status === 'blocked'  ? 'rgba(100,116,139,0.2)'
      : 'rgba(239,68,68,0.15)'}`,
    }}>
      <div style={{ width: 32, height: 32, borderRadius: '50%', border: '2px solid #dce1e8', overflow: 'hidden', flexShrink: 0 }}>
        <Avatar user={other} size={8} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 2 }}>
          <span style={{ fontSize: 12, fontWeight: 500, color: '#1a2433' }}>
            {isReceived ? `${other?.username || '상대방'}의 요청` : `${other?.username || '상대방'}에게 요청`}
          </span>
          <StatusBadge status={req.status} />
        </div>
        <div style={{ fontSize: 10, color: '#8d9baa' }}>
          {req.status === 'pending'
            ? `요청일 ${fmtDate(req.createdAt)}`
            : req.status === 'accepted'
            ? `수락 ${fmtDate(req.respondedAt)}`
            : req.status === 'rejected'
            ? `거절 ${fmtDate(req.respondedAt)}`
            : `처리 ${fmtDate(req.respondedAt)}`}
        </div>
      </div>
    </div>
      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
    </>
  )
}