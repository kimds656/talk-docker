// 경로: client/src/components/modals/InviteModal.jsx
// [FIX 2026-03-20] 초대 알림 패널 전면 개선
//  - 사내 대화 요청: PendingRoomRow — 카드형 수락/거절 버튼 (그룹채팅과 동일 흐름)
//  - 협업 대화 요청: DirectRequestRow — 수락/거절/차단
//  - 그룹 초대: InviteRow — 수락/거절
//  - 알림 이력: HistoryRow

import { useState, useEffect } from 'react'
import { Bell, X, Search, Check, UserPlus, ShieldOff, BellOff, ArrowLeft } from 'lucide-react'
import useStore from '../../store/useStore'
import http, { roomAPI } from '../../api'
import { useBreakpoint } from '../../hooks/useBreakpoint'

function initials(n) { return n ? n.charAt(0).toUpperCase() : '?' }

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
function timeAgo(dateStr) { return fmtSmart(dateStr) }

const AVATAR_BG = [
  { bg: '#1a4b8a', color: '#c3d9ff' },
  { bg: '#065f46', color: '#6ee7b7' },
  { bg: '#4a1d96', color: '#c4b5fd' },
  { bg: '#7c2d12', color: '#fca5a5' },
  { bg: '#1e3a5f', color: '#93c5fd' },
  { bg: '#713f12', color: '#fde68a' },
]
function avatarStyle(str) {
  if (!str) return AVATAR_BG[0]
  const n = str.charCodeAt(0) + (str.charCodeAt(str.length - 1) || 0)
  return AVATAR_BG[n % AVATAR_BG.length]
}

const btnAccept = {
  flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
  gap: 5, height: 34, borderRadius: 9, border: 'none',
  background: '#1e40af', color: '#fff',
  fontSize: 13, fontWeight: 700, cursor: 'pointer', transition: 'background .12s',
}
const btnReject = {
  height: 34, borderRadius: 9, border: '1px solid #dce1e8', background: '#fff',
  color: '#8d9baa', fontSize: 13, fontWeight: 600, cursor: 'pointer',
  padding: '0 16px', transition: 'all .12s',
}
const btnIcon = {
  width: 34, height: 34, borderRadius: 9, border: '1px solid #dce1e8', background: '#fff',
  color: '#8d9baa', fontSize: 13, cursor: 'pointer', flexShrink: 0,
  display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all .12s',
}

export default function InviteModal({ onClose, onAccepted, onRespondDirect }) {
  const { isMobile } = useBreakpoint()  // [5e-mobile]
  const {
    pendingInvitations, setPendingInvitations,
    pendingDirectRequests, removePendingDirectRequest,
    setPendingDirectRequests,
    rooms,
    notifHistory, clearNotifHistory,
  } = useStore()

  const pendingRooms = (rooms || []).filter(r => r.status === 'pending')

  const [q, setQ]               = useState('')
  const [loadingId, setLoadingId] = useState(null)
  const [done, setDone]         = useState([])
  const [busyReq, setBusyReq]   = useState(null)
  const [busyRoom, setBusyRoom] = useState(null)

  useEffect(() => {
    http.get('/invitations/pending')
      .then(list => setPendingInvitations(Array.isArray(list) ? list : []))
      .catch(() => {})
    http.get('/direct-requests/pending')
      .then(list => setPendingDirectRequests(Array.isArray(list) ? list : []))
      .catch(() => {})
  }, [])

  const totalPending = pendingInvitations.length + pendingDirectRequests.length + pendingRooms.length

  const filtered       = pendingInvitations.filter(inv =>
    inv.roomName?.toLowerCase().includes(q.toLowerCase()) ||
    inv.inviterName?.toLowerCase().includes(q.toLowerCase())
  )
  const filteredDirect = pendingDirectRequests.filter(req =>
    req.requesterName?.toLowerCase().includes(q.toLowerCase()) ||
    req.requesterTenant?.toLowerCase().includes(q.toLowerCase())
  )
  const filteredRooms  = pendingRooms.filter(room =>
    (room.requesterName || room.name || '').toLowerCase().includes(q.toLowerCase())
  )

  const respond = async (inv, action) => {
    setLoadingId(inv.id)
    try {
      const res = await http.post(`/invitations/${inv.id}/${action}`)
      setPendingInvitations(pendingInvitations.filter(i => i.id !== inv.id))
      setDone(prev => [{ ...inv, status: action === 'accept' ? 'accepted' : 'rejected' }, ...prev])
      if (action === 'accept') onAccepted?.(res.roomId || res.room?.id)
    } catch (e) {
      alert(e.message || '처리 실패')
    } finally { setLoadingId(null) }
  }

  const respondDirect = async (requesterId, action) => {
    setBusyReq(requesterId)
    try {
      await onRespondDirect?.(requesterId, action)
      removePendingDirectRequest(requesterId)
    } finally { setBusyReq(null) }
  }

  const respondRoom = async (room, action) => {
    setBusyRoom(room.id)
    try {
      if (action === 'accept') {
        await roomAPI.acceptDirect(room.id)
        useStore.setState(s => {
          const updatedRooms = (s.rooms || []).map(r =>
            r.id === room.id ? { ...r, status: undefined, requesterName: undefined } : r
          )
          const acceptedRoom = updatedRooms.find(r => r.id === room.id)
          return { rooms: updatedRooms, currentRoom: acceptedRoom ?? s.currentRoom }
        })
        onAccepted?.(room.id)
        onClose?.()
      } else {
        await roomAPI.rejectDirect(room.id)
        useStore.setState(s => ({
          rooms: (s.rooms || []).filter(r => r.id !== room.id),
          currentRoom: s.currentRoom?.id === room.id ? null : s.currentRoom,
        }))
      }
    } catch (e) {
      alert(e.message || '처리 실패')
    } finally { setBusyRoom(null) }
  }

  const isEmpty = totalPending === 0 && done.length === 0 && notifHistory.length === 0

  return (
    <div
      style={isMobile ? {
        position: 'fixed', inset: 0, zIndex: 9999,
        display: 'flex', flexDirection: 'column',
        background: '#fff',
      } : {
        position: 'fixed', inset: 0, zIndex: 9999,
        display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-end',
        padding: '54px 12px 0',
      }}
      onClick={isMobile ? undefined : (e => e.target === e.currentTarget && onClose())}
    >
      <div style={isMobile ? {
        width: '100%', height: '100%',
        background: '#fff',
        display: 'flex', flexDirection: 'column',
        overflow: 'hidden',
      } : {
        width: 360, maxHeight: '85vh',
        background: '#fff',
        borderRadius: 16,
        border: '1px solid #e0e6f0',
        boxShadow: '0 8px 32px rgba(0,0,0,0.13)',
        display: 'flex', flexDirection: 'column',
        overflow: 'hidden',
      }}>
        <div style={{
          padding: isMobile ? '8px 8px 8px 4px' : '16px 18px 12px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          borderBottom: '1px solid #f0f2f5',
          flexShrink: 0,
        }}>
          {isMobile && (
            <button onClick={onClose} aria-label="뒤로가기"
              style={{ width:36, height:36, border:'none', borderRadius:8,
                background:'transparent', cursor:'pointer',
                display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
                color:'var(--text-1)', marginRight:4 }}
              onMouseEnter={e => e.currentTarget.style.background='rgba(0,0,0,.06)'}
              onMouseLeave={e => e.currentTarget.style.background='transparent'}>
              <ArrowLeft size={20} />
            </button>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flex: isMobile ? 1 : undefined }}>
            {!isMobile && <Bell size={15} style={{ color: '#2455a4' }} />}
            <span style={{ fontSize: 15, fontWeight: 700, color: '#1a2433' }}>초대 알림</span>
            {totalPending > 0 && (
              <span style={{
                minWidth: 18, height: 18, borderRadius: 9,
                background: '#c0392b', color: '#fff',
                fontSize: 10, fontWeight: 700,
                display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px',
              }}>
                {totalPending}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {notifHistory.length > 0 && (
              <button onClick={clearNotifHistory}
                style={{ fontSize: 11, color: '#b0bac4', border: 'none', background: 'none', cursor: 'pointer', padding: '2px 4px' }}
                onMouseOver={e => e.currentTarget.style.color = '#8d9baa'}
                onMouseOut={e => e.currentTarget.style.color = '#b0bac4'}>
                전체 삭제
              </button>
            )}
            {!isMobile && (
              <button onClick={onClose}
                style={{ width: 26, height: 26, border: 'none', background: 'none', cursor: 'pointer', color: '#b0bac4', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 6 }}
                onMouseOver={e => e.currentTarget.style.background = '#f4f5f7'}
                onMouseOut={e => e.currentTarget.style.background = 'none'}>
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        <div style={{ padding: '10px 14px 6px', flexShrink: 0 }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 6,
            background: '#f4f5f7', border: '1px solid #e0e3e8',
            borderRadius: 10, padding: '6px 10px',
          }}>
            <Search size={12} style={{ color: '#b0b7c3', flexShrink: 0 }} />
            <input value={q} onChange={e => setQ(e.target.value)}
              placeholder="이름 또는 방 이름 검색..."
              style={{ flex: 1, border: 'none', background: 'transparent', fontSize: 12, color: '#1a2433', outline: 'none' }} />
            {q && (
              <button onClick={() => setQ('')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#b0b7c3', padding: 0 }}>
                <X size={10} />
              </button>
            )}
          </div>
        </div>

        <div style={{ flex: 1, overflowY: 'auto' }}>

          {filteredRooms.length > 0 && (
            <>
              <SectionLabel icon={<Bell size={10} style={{ color: '#d97706' }} />} label="대화 요청" count={filteredRooms.length} />
              {filteredRooms.map(room => (
                <PendingRoomRow key={room.id} room={room}
                  loading={busyRoom === room.id}
                  onAccept={() => respondRoom(room, 'accept')}
                  onReject={() => respondRoom(room, 'reject')} />
              ))}
            </>
          )}

          {filteredDirect.length > 0 && (
            <>
              <SectionLabel icon={<UserPlus size={10} style={{ color: '#6366f1' }} />}
                label="대화 요청" count={filteredDirect.length} topBorder={filteredRooms.length > 0} />
              {filteredDirect.map(req => (
                <DirectRequestRow key={req.requesterId} req={req}
                  loading={busyReq === req.requesterId}
                  onAccept={() => respondDirect(req.requesterId, 'accept')}
                  onReject={() => respondDirect(req.requesterId, 'reject')}
                  onBlock={()  => respondDirect(req.requesterId, 'block')} />
              ))}
            </>
          )}

          {filtered.length > 0 && (
            <>
              <SectionLabel icon={<Bell size={10} style={{ color: '#9ca3af' }} />}
                label="그룹 초대" count={filtered.length}
                topBorder={(filteredRooms.length + filteredDirect.length) > 0} />
              {filtered.map(inv => (
                <InviteRow key={inv.id} inv={inv}
                  loading={loadingId === inv.id}
                  onAccept={() => respond(inv, 'accept')}
                  onReject={() => respond(inv, 'reject')} />
              ))}
            </>
          )}

          {q && filteredRooms.length === 0 && filteredDirect.length === 0 && filtered.length === 0 && totalPending > 0 && (
            <div style={{ textAlign: 'center', color: '#c4c9d4', fontSize: 12, padding: '28px 0' }}>검색 결과가 없습니다</div>
          )}

          {done.length > 0 && (
            <>
              <SectionLabel label="처리 완료" topBorder={(filteredRooms.length + filteredDirect.length + filtered.length) > 0} />
              {done.map(inv => <DoneRow key={inv.id + inv.status} inv={inv} />)}
            </>
          )}

          {notifHistory.length > 0 && (
            <>
              <SectionLabel label={`알림 이력 (최근 ${Math.min(notifHistory.length, 10)}건)`}
                topBorder={(done.length + filteredRooms.length + filteredDirect.length + filtered.length) > 0} />
              {notifHistory.slice(0, 10).map(h => <HistoryRow key={h.id} item={h} />)}
            </>
          )}

          {isEmpty && (
            <div style={{ padding: '48px 0', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 52, height: 52, borderRadius: '50%', background: '#f4f5f7', border: '1px solid #e0e3e8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Bell size={20} style={{ color: '#d1d5db' }} />
              </div>
              <div style={{ fontSize: 13, color: '#c4c9d4' }}>대기 중인 알림이 없습니다</div>
            </div>
          )}

          <div style={{ height: 12 }} />
        </div>
      </div>
    </div>
  )
}

function SectionLabel({ icon, label, count, topBorder }) {
  return (
    <div style={{
      padding: '10px 18px 6px',
      display: 'flex', alignItems: 'center', gap: 5,
      borderTop: topBorder ? '1px solid #f0f2f5' : 'none',
      marginTop: topBorder ? 4 : 0,
    }}>
      {icon}
      <span style={{ fontSize: 11, fontWeight: 700, color: '#9ca3af', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
        {label}{count > 0 ? ' ' + count : ''}
      </span>
    </div>
  )
}

function PendingRoomRow({ room, loading, onAccept, onReject }) {
  const name    = room.requesterName || room.name || '알 수 없음'
  const tenant  = room._tenantName || ''
  const avStyle = avatarStyle(name)
  return (
    <div style={{ padding: '8px 14px' }}>
      <div style={{ border: '1px solid #e0e6f0', borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '12px 14px 10px' }}>
          <div style={{
            width: 40, height: 40, borderRadius: '50%', flexShrink: 0,
            background: avStyle.bg, color: avStyle.color,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 15, fontWeight: 700,
          }}>{initials(name)}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#1a2433', marginBottom: 2 }}>{name}</div>
            <div style={{ fontSize: 11, color: '#8d9baa' }}>{tenant && `${tenant} · `}대화 요청</div>
          </div>
          <div style={{ fontSize: 10, color: '#b0bac4', flexShrink: 0 }}>{timeAgo(room.createdAt)}</div>
        </div>
        <div style={{ display: 'flex', gap: 8, padding: '0 14px 12px' }}>
          <button onClick={onAccept} disabled={loading}
            style={{ ...btnAccept, opacity: loading ? 0.6 : 1 }}
            onMouseOver={e => { if (!loading) e.currentTarget.style.background = '#1d4ed8' }}
            onMouseOut={e => { if (!loading) e.currentTarget.style.background = '#1e40af' }}>
            <Check size={13} /> 수락
          </button>
          <button onClick={onReject} disabled={loading}
            style={{ ...btnReject, opacity: loading ? 0.6 : 1 }}
            onMouseOver={e => { e.currentTarget.style.background='#fef2f2'; e.currentTarget.style.borderColor='#fecaca'; e.currentTarget.style.color='#ef4444' }}
            onMouseOut={e => { e.currentTarget.style.background='#fff'; e.currentTarget.style.borderColor='#dce1e8'; e.currentTarget.style.color='#8d9baa' }}>
            거절
          </button>
          <button onClick={onReject} disabled={loading}
            style={{ ...btnIcon, opacity: loading ? 0.6 : 1 }} title="무시"
            onMouseOver={e => e.currentTarget.style.background = '#f4f5f7'}
            onMouseOut={e => e.currentTarget.style.background = '#fff'}>
            <BellOff size={14} />
          </button>
        </div>
      </div>
    </div>
  )
}

function DirectRequestRow({ req, loading, onAccept, onReject, onBlock }) {
  const avStyle = avatarStyle(req.requesterName)
  return (
    <div style={{ padding: '8px 14px' }}>
      <div style={{ border: '1px solid #e0e6f0', borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '12px 14px 10px' }}>
          <div style={{
            width: 40, height: 40, borderRadius: '50%', flexShrink: 0,
            background: avStyle.bg, color: avStyle.color,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 15, fontWeight: 700,
          }}>{initials(req.requesterName)}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#1a2433', marginBottom: 2 }}>{req.requesterName}</div>
            <div style={{ fontSize: 11, color: '#8d9baa' }}>{req.requesterTenant || '외부 조직'} · 대화 요청</div>
          </div>
          <div style={{ fontSize: 10, color: '#b0bac4', flexShrink: 0 }}>{timeAgo(req.createdAt)}</div>
        </div>
        <div style={{ display: 'flex', gap: 8, padding: '0 14px 12px' }}>
          <button onClick={onAccept} disabled={loading}
            style={{ ...btnAccept, opacity: loading ? 0.6 : 1 }}
            onMouseOver={e => { if (!loading) e.currentTarget.style.background = '#1d4ed8' }}
            onMouseOut={e => { if (!loading) e.currentTarget.style.background = '#1e40af' }}>
            <Check size={13} /> 수락
          </button>
          <button onClick={onReject} disabled={loading}
            style={{ ...btnReject, opacity: loading ? 0.6 : 1 }}
            onMouseOver={e => { e.currentTarget.style.background='#fef2f2'; e.currentTarget.style.borderColor='#fecaca'; e.currentTarget.style.color='#ef4444' }}
            onMouseOut={e => { e.currentTarget.style.background='#fff'; e.currentTarget.style.borderColor='#dce1e8'; e.currentTarget.style.color='#8d9baa' }}>
            거절
          </button>
          <button onClick={onBlock} disabled={loading}
            style={{ ...btnIcon, opacity: loading ? 0.6 : 1 }} title="차단"
            onMouseOver={e => { e.currentTarget.style.background='#fef2f2'; e.currentTarget.style.borderColor='#fecaca'; e.currentTarget.style.color='#ef4444' }}
            onMouseOut={e => { e.currentTarget.style.background='#fff'; e.currentTarget.style.borderColor='#dce1e8'; e.currentTarget.style.color='#8d9baa' }}>
            <ShieldOff size={13} />
          </button>
        </div>
      </div>
    </div>
  )
}

function InviteRow({ inv, loading, onAccept, onReject }) {
  const avStyle = avatarStyle(inv.roomName)
  return (
    <div style={{ padding: '8px 14px' }}>
      <div style={{ border: '1px solid #e0e6f0', borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '12px 14px 10px' }}>
          <div style={{
            width: 40, height: 40, borderRadius: 10, flexShrink: 0,
            background: avStyle.bg, color: avStyle.color,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 15, fontWeight: 700,
          }}>{initials(inv.roomName)}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#1a2433', marginBottom: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{inv.roomName}</div>
            <div style={{ fontSize: 11, color: '#8d9baa' }}>{inv.inviterName}{inv.inviterTenant ? ` · ${inv.inviterTenant}` : ''}</div>
          </div>
          <div style={{ fontSize: 10, color: '#b0bac4', flexShrink: 0 }}>{timeAgo(inv.createdAt)}</div>
        </div>
        <div style={{ display: 'flex', gap: 8, padding: '0 14px 12px' }}>
          <button onClick={onAccept} disabled={loading}
            style={{ ...btnAccept, opacity: loading ? 0.6 : 1 }}
            onMouseOver={e => { if (!loading) e.currentTarget.style.background = '#1d4ed8' }}
            onMouseOut={e => { if (!loading) e.currentTarget.style.background = '#1e40af' }}>
            <Check size={13} /> 수락
          </button>
          <button onClick={onReject} disabled={loading}
            style={{ ...btnReject, opacity: loading ? 0.6 : 1 }}
            onMouseOver={e => { e.currentTarget.style.background='#fef2f2'; e.currentTarget.style.borderColor='#fecaca'; e.currentTarget.style.color='#ef4444' }}
            onMouseOut={e => { e.currentTarget.style.background='#fff'; e.currentTarget.style.borderColor='#dce1e8'; e.currentTarget.style.color='#8d9baa' }}>
            거절
          </button>
        </div>
      </div>
    </div>
  )
}

function DoneRow({ inv }) {
  const accepted = inv.status === 'accepted'
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 18px', opacity: 0.55 }}>
      <div style={{ width: 36, height: 36, borderRadius: '50%', flexShrink: 0, background: '#e5e7eb', color: '#9ca3af', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700 }}>
        {initials(inv.roomName || inv.requesterName)}
      </div>
      <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: '#6b7280', textDecoration: 'line-through', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {inv.roomName || inv.requesterName}
      </div>
      <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 10, flexShrink: 0, background: accepted ? '#dcfce7' : '#fee2e2', color: accepted ? '#166534' : '#991b1b' }}>
        {accepted ? '수락됨' : '거절됨'}
      </span>
    </div>
  )
}

function HistoryRow({ item }) {
  const iconMap = {
    group_invite:    { icon: '🔔', bg: 'rgba(99,102,241,0.08)',  color: '#6366f1' },
    direct_request:  { icon: '💬', bg: 'rgba(234,179,8,0.08)',   color: '#d97706' },
    direct_accepted: { icon: '✓',  bg: 'rgba(34,197,94,0.08)',   color: '#16a34a' },
    direct_rejected: { icon: '✕',  bg: 'rgba(239,68,68,0.08)',   color: '#dc2626' },
  }
  const cfg = iconMap[item.type] || iconMap.group_invite
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 18px', opacity: 0.80 }}
      onMouseOver={e => e.currentTarget.style.background = '#f8f9fb'}
      onMouseOut={e => e.currentTarget.style.background = 'transparent'}>
      <div style={{ width: 30, height: 30, borderRadius: '50%', flexShrink: 0, background: cfg.bg, color: cfg.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700 }}>
        {cfg.icon}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 500, color: '#374151', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</div>
        {item.body && <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.body}</div>}
      </div>
      <div style={{ fontSize: 10, color: '#d1d5db', flexShrink: 0 }}>{timeAgo(item.createdAt)}</div>
    </div>
  )
}
