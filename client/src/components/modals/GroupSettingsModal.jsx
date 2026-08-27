// 경로: client/src/components/modals/GroupSettingsModal.jsx
// 기능: 그룹 채팅방 설정 모달
//       - 방 이름 변경
//       - 멤버 목록 조회 및 강퇴
//       - 채팅방 나가기
import { useState, useEffect } from 'react'
import { X, LogOut } from 'lucide-react'
import useStore from '../../store/useStore'
import Avatar from '../ui/Avatar'
import UserProfileChip from '../ui/UserProfileChip'
import { displayName as getDisplayName } from '../../utils/user'
import http from '../../api'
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

export default function GroupSettingsModal({ room, onClose, onRoomRenamed, onKick, onLeave }) {
  const { user, users, onlineUsers } = useStore()
  const isHost = room.created_by === user?.id

  const [roomName, setRoomName]   = useState(room.name || '')
  // room.members(ID 배열)로 초기값 설정 → API 로딩 전에도 멤버수/온라인수 즉시 표시
  const [members,  setMembers]    = useState(
    (room.members || []).map(id => users.find(u => u.id === id) || { id })
  )
  const [invites,  setInvites]    = useState([])
  const [saving,   setSaving]     = useState(false)
  const [error,    setError]      = useState('')
  const [confirmState, setConfirmState] = useState(null)
  // [NEW 2026-07-06] 방 링크 접속 허용 상태 (유형별)
  const [joinable, setJoinable] = useState(null)   // null = 조회 전 (방ID 링크)
  const [allowInvite, setAllowInvite] = useState(true)   // 비회원 링크
  const [joinableBusy, setJoinableBusy] = useState(false)
  const [linkCopied, setLinkCopied] = useState(false)

  // 멤버 + 초대 목록 조회
  useEffect(() => {
    http.get(`/rooms/${room.id}/members`)
      .then(list => setMembers(Array.isArray(list) ? list : []))
      .catch(() => {})
    http.get(`/rooms/${room.id}/invitations`)
      .then(list => setInvites(Array.isArray(list) ? list : []))
      .catch(() => {})
    http.get(`/rooms/${room.id}/joinable`)
      .then(r => { setJoinable(r?.isJoinable === true); setAllowInvite(r?.allowInviteLink !== false) })
      .catch(() => setJoinable(false))
  }, [room.id])

  const patchLink = async (body, optimistic) => {
    if (joinableBusy) return
    setJoinableBusy(true); optimistic()
    try {
      const r = await http.patch(`/rooms/${room.id}/joinable`, body)
      setJoinable(r?.isJoinable === true); setAllowInvite(r?.allowInviteLink !== false)
    } catch (e) {
      window.dispatchEvent(new CustomEvent('at:toast', { detail:{ msg:'변경 실패: 방장만 설정할 수 있습니다', type:'error' } }))
      try { const r = await http.get(`/rooms/${room.id}/joinable`); setJoinable(r?.isJoinable === true); setAllowInvite(r?.allowInviteLink !== false) } catch {}
    } finally { setJoinableBusy(false) }
  }
  const toggleJoinable = (next) => patchLink({ joinable: next }, () => setJoinable(next))
  const toggleInvite   = (next) => patchLink({ allowInviteLink: next }, () => setAllowInvite(next))
  const copyRoomId = () => {
    try { navigator.clipboard.writeText(`그룹방초대 ▶ ${room.id}`); setLinkCopied(true); setTimeout(()=>setLinkCopied(false), 2000) } catch {}
  }

  // 방 이름 변경
  const renameRoom = async () => {
    if (!roomName.trim() || roomName.trim() === room.name) return
    setSaving(true); setError('')
    try {
      await http.patch(`/rooms/${room.id}/name`, { name: roomName.trim() })
      onRoomRenamed(roomName.trim())
    } catch (e) {
      setError(e.message || '변경 실패')
    } finally { setSaving(false) }
  }

  // 멤버 강퇴
  const kickMember = (u) => {
    setConfirmState({
      message: `"${getDisplayName(u)}"님을 내보내시겠습니까?`,
      confirmLabel: '내보내기',
      danger: true,
      onConfirm: async () => {
        try {
          await http.delete(`/rooms/${room.id}/members/${u.id}`)
          setMembers(prev => prev.filter(m => m.id !== u.id))
          onKick(u)
        } catch (e) { setError(e.message || '강퇴 실패') }
      },
    })
  }

  // 초대 취소
  const cancelInvite = async (invId) => {
    try {
      await http.delete(`/invitations/${invId}/cancel`)
      setInvites(prev => prev.filter(i => i.id !== invId))
    } catch (e) { setError(e.message || '취소 실패') }
  }

  // 나가기
  const leaveRoom = () => {
    const msg = isHost
      ? '방장이 나가면 참여 기간이 가장 긴 멤버에게 방장이 자동 이전됩니다.\n나가시겠습니까?'
      : '채팅방에서 나가시겠습니까?'
    setConfirmState({
      message: msg,
      confirmLabel: '나가기',
      danger: true,
      onConfirm: async () => {
        try {
          await http.delete(`/rooms/${room.id}/members/me`)
          onLeave()
          onClose()
        } catch (e) { setError(e.message || '나가기 실패') }
      },
    })
  }

  const onlineMembers  = members.filter(m => onlineUsers.has(m.id))
  const offlineMembers = members.filter(m => !onlineUsers.has(m.id))

  const statusBadge = (status) => {
    const cfg = {
      pending:  { label:'대기중', bg:'rgba(234,179,8,0.12)',  color:'#a16207', border:'rgba(234,179,8,0.3)' },
      accepted: { label:'수락',   bg:'rgba(34,197,94,0.10)',  color:'#15803d', border:'rgba(34,197,94,0.3)' },
      rejected: { label:'거절',   bg:'rgba(239,68,68,0.10)',  color:'#dc2626', border:'rgba(239,68,68,0.2)' },
    }
    const c = cfg[status] || cfg.pending
    return (
      <span style={{ fontSize:9, fontWeight:700, padding:'1px 6px', borderRadius:6,
        background:c.bg, color:c.color, border:`0.5px solid ${c.border}` }}>
        {c.label}
      </span>
    )
  }

  // [FIX 2026-05-08] canonical UserProfileChip 패턴 적용 — 아바타 + (이름+배지) / 회사명
  //   기존: 이름 옆 회사명 인라인 박스 → 일관성 없음
  //   변경: 회사명 아래 줄 회색 + ERP/사내/파트너 배지 자동 + 비회원·방장은 rightSlot
  const MemberRow = ({ m, showKick }) => (
    <div style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 10px',
      borderRadius:10, marginBottom:4,
      background: m.id === user?.id ? '#f4f5f7' : 'transparent' }}>
      <UserProfileChip
        user={m}
        variant="default"
        showStatusDot
        keepColor
        style={{ flex:1, minWidth:0 }}
        rightSlot={(
          <div style={{ display:'flex', alignItems:'center', gap:5, flexShrink:0 }}>
            {Number(m.memberType) === 9 && (
              <span style={{ fontSize:9, background:'rgba(15,118,110,0.10)', color:'#0f766e',
                border:'1px solid rgba(15,118,110,0.2)', padding:'1px 5px', borderRadius:6,
                whiteSpace:'nowrap' }}>비회원</span>
            )}
            {m.id === room.created_by && (
              <span style={{ fontSize:9, fontWeight:700, background:'rgba(234,179,8,0.12)',
                color:'#a16207', padding:'1px 6px', borderRadius:6, whiteSpace:'nowrap' }}>방장</span>
            )}
          </div>
        )}
      />
      {/* 내보내기 (방장만) */}
      {showKick && isHost && m.id !== user?.id && (
        <button onClick={() => kickMember(m)}
          style={{ fontSize:10, fontWeight:600, padding:'3px 8px', borderRadius:6, cursor:'pointer',
            border:'0.5px solid rgba(239,68,68,0.3)', background:'rgba(239,68,68,0.08)', color:'#dc2626' }}>
          내보내기
        </button>
      )}
      {/* [추가] 차단 버튼 — 자신 제외, 모든 멤버 */}
      {m.id !== user?.id && (
        <button
          onClick={() => {
            setConfirmState({
              message: `"${getDisplayName(m)}"님을 차단하시겠습니까?\n차단하면 1:1 메시지 수신이 차단됩니다.`,
              confirmLabel: '차단',
              danger: true,
              onConfirm: async () => {
                try {
                  await http.post('/blocks', { targetUserId: m.id })
                } catch(e) { setError(e?.message || '차단 실패') }
              },
            })
          }}
          title="차단"
          style={{ width:26, height:26, borderRadius:6, cursor:'pointer', flexShrink:0,
            border:'0.5px solid rgba(100,116,139,0.3)', background:'rgba(100,116,139,0.07)',
            color:'#64748b', display:'flex', alignItems:'center', justifyContent:'center' }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>
          </svg>
        </button>
      )}
    </div>
  )

  return (
    <div style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.5)',
      display:'flex', alignItems: window.innerWidth<=767 ? 'flex-end' : 'flex-start', justifyContent:'center', paddingTop: window.innerWidth<=767 ? 0 : '60px' }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ background:'#ffffff', width:'100%',
        maxWidth: window.innerWidth<=767 ? '100%' : 420, maxHeight:'82vh', borderRadius: window.innerWidth<=767 ? '16px 16px 0 0' : 16, display:'flex', flexDirection:'column',
        boxShadow:'0 12px 40px rgba(0,0,0,0.3)', overflow:'hidden' }}>

        {/* 헤더 */}
        <div style={{ background:'#152d4a', color:'#fff', padding:'14px 18px', flexShrink:0,
          display:'flex', justifyContent:'space-between', alignItems:'center', borderRadius:'16px 16px 0 0' }}>
          <div style={{ display:'flex', alignItems:'center', gap:10 }}>
            <div style={{ width:32, height:32, background: room.scope==='global' ? '#b45309' : '#1e40af',
              borderRadius:10, display:'flex', alignItems:'center', justifyContent:'center' }}>
              <svg width="18" height="15" viewBox="0 0 28 22" fill="none">
                <circle cx="9" cy="7" r="5" fill="rgba(255,255,255,0.55)"/>
                <path d="M1 21c0-4.4 3.6-7.2 8-7.2" stroke="rgba(255,255,255,0.55)" strokeWidth="2.2" strokeLinecap="round" fill="none"/>
                <circle cx="19" cy="7" r="5.5" fill="rgba(255,255,255,0.95)"/>
                <path d="M10 21c0-4.8 4-8 9-8s9 3.2 9 8" stroke="rgba(255,255,255,0.95)" strokeWidth="2.2" strokeLinecap="round" fill="none"/>
              </svg>
            </div>
            <div>
              <div style={{ fontSize:13, fontWeight:700 }}>그룹 설정</div>
              <div style={{ fontSize:10, color:'rgba(255,255,255,0.55)' }}>
                {room.name} · 멤버 {members.length}명
                {onlineMembers.length > 0 && (
                  <span style={{ color:'#6dd5c2' }}> · 온라인 {onlineMembers.length}명</span>
                )}
              </div>
            </div>
          </div>
          <button onClick={onClose}
            style={{ width:26, height:26, borderRadius:7, border:'none', background:'rgba(255,255,255,0.12)',
              color:'#fff', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}>
            <X size={13} />
          </button>
        </div>

        {/* 본문 */}
        <div style={{ flex:1, overflowY:'auto', padding:16 }}>

          {/* 에러 */}
          {error && (
            <div style={{ marginBottom:12, padding:'8px 12px', borderRadius:8,
              background:'rgba(239,68,68,0.08)', border:'0.5px solid rgba(239,68,68,0.25)',
              color:'#dc2626', fontSize:12 }}>
              {error}
            </div>
          )}

          {/* 방 이름 변경 (방장만) */}
          {isHost && (
            <>
              <div style={{ fontSize:11, fontWeight:600, color:'#8d9baa',
                marginBottom:8, textTransform:'uppercase', letterSpacing:'0.05em' }}>
                방 이름
              </div>
              <div style={{ display:'flex', gap:8, marginBottom:16 }}>
                <input value={roomName} onChange={e => setRoomName(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && renameRoom()}
                  style={{ flex:1, padding:'8px 12px', border:'1px solid #dce1e8',
                    borderRadius:8, fontSize:13, color:'#1a2433',
                    background:'#f4f5f7', outline:'none' }} />
                <button onClick={renameRoom} disabled={saving || !roomName.trim() || roomName.trim() === room.name}
                  style={{ padding:'8px 14px', background: saving ? '#94a3b8' : '#2455a4',
                    color:'#fff', border:'none', borderRadius:8, fontSize:12, fontWeight:600,
                    cursor: saving ? 'default' : 'pointer' }}>
                  {saving ? '변경 중...' : '변경'}
                </button>
              </div>

              {/* [NEW 2026-07-06] 비회원 링크 접속 허용 */}
              <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:12 }}>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:13, fontWeight:500, color:'#1a2433' }}>비회원 링크 접속 허용</div>
                  <div style={{ fontSize:11, color:'#8d9baa', marginTop:2 }}>끄면 발급된 게스트 링크도 접속 차단</div>
                </div>
                <div onClick={() => !(joinable === null || joinableBusy) && toggleInvite(!allowInvite)}
                  aria-label="비회원 링크 접속 허용"
                  style={{ width:40, height:22, borderRadius:11, flexShrink:0, display:'flex', alignItems:'center', padding:'0 2px',
                    cursor: (joinable === null || joinableBusy) ? 'default' : 'pointer', transition:'background .2s',
                    background: allowInvite ? 'var(--accent, #2455a4)' : 'var(--border, #cbd5e1)' }}>
                  <div style={{ width:18, height:18, borderRadius:'50%', background:'#fff',
                    transform: allowInvite ? 'translateX(18px)' : 'translateX(0)', transition:'transform .2s', boxShadow:'0 1px 4px rgba(0,0,0,.2)' }} />
                </div>
              </div>
              {/* [NEW 2026-07-06] 방ID 링크 접속 허용 */}
              <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom: joinable ? 8 : 16 }}>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:13, fontWeight:500, color:'#1a2433' }}>방ID 접속 허용</div>
                  <div style={{ fontSize:11, color:'#8d9baa', marginTop:2 }}>회원이 방ID로 이 방에 참여</div>
                </div>
                <div onClick={() => !(joinable === null || joinableBusy) && toggleJoinable(!joinable)}
                  aria-label="방ID 접속 허용"
                  style={{ width:40, height:22, borderRadius:11, flexShrink:0, display:'flex', alignItems:'center', padding:'0 2px',
                    cursor: (joinable === null || joinableBusy) ? 'default' : 'pointer', transition:'background .2s',
                    background: joinable ? 'var(--accent, #2455a4)' : 'var(--border, #cbd5e1)' }}>
                  <div style={{ width:18, height:18, borderRadius:'50%', background:'#fff',
                    transform: joinable ? 'translateX(18px)' : 'translateX(0)', transition:'transform .2s', boxShadow:'0 1px 4px rgba(0,0,0,.2)' }} />
                </div>
              </div>
              {joinable && (
                <div onClick={copyRoomId}
                  style={{ display:'flex', alignItems:'center', gap:8, marginBottom:16, cursor:'pointer',
                    background:'#f1f6fc', border:'.8px solid #cfe1f5', borderRadius:9, padding:'10px 12px' }}>
                  <span style={{ fontSize:11, fontWeight:600, color:'#8d9baa', flexShrink:0 }}>방ID</span>
                  <span style={{ flex:1, fontSize:14, fontWeight:700, fontFamily:'monospace', letterSpacing:'0.5px', color:'#1a2433',
                    overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                    {room.id}
                  </span>
                  <span style={{ fontSize:12, fontWeight:600, color:'#185fa5', flexShrink:0 }}>
                    {linkCopied ? '복사됨 ✓' : '복사'}
                  </span>
                </div>
              )}

              <div style={{ borderTop:'0.5px solid rgba(220,225,232,0.8)', marginBottom:14 }} />
            </>
          )}

          {/* 멤버 목록 */}
          <div style={{ fontSize:11, fontWeight:600, color:'#8d9baa',
            marginBottom:10, textTransform:'uppercase', letterSpacing:'0.05em' }}>
            멤버 · {members.length}명
          </div>

          {onlineMembers.length > 0 && (
            <>
              <div style={{ fontSize:10, fontWeight:600, color:'#22c55e', marginBottom:6 }}>
                온라인 — {onlineMembers.length}
              </div>
              {onlineMembers.map(m => <MemberRow key={m.id} m={m} showKick />)}
            </>
          )}

          {offlineMembers.length > 0 && (
            <>
              <div style={{ fontSize:10, fontWeight:600, color:'#9ca3af',
                margin: onlineMembers.length > 0 ? '10px 0 6px' : '0 0 6px' }}>
                오프라인 — {offlineMembers.length}
              </div>
              {offlineMembers.map(m => <MemberRow key={m.id} m={m} showKick />)}
            </>
          )}

          {/* 초대 현황 */}
          {invites.length > 0 && (
            <>
              <div style={{ borderTop:'0.5px solid rgba(220,225,232,0.8)', margin:'14px 0' }} />
              <div style={{ fontSize:11, fontWeight:600, color:'#8d9baa',
                marginBottom:10, textTransform:'uppercase', letterSpacing:'0.05em' }}>
                초대 현황
              </div>
              {invites.map(inv => (
                <div key={inv.id}
                  style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 10px',
                    borderRadius:10, marginBottom:6,
                    opacity: inv.status === 'rejected' ? 0.65 : 1,
                    background: inv.status === 'pending'  ? 'rgba(234,179,8,0.05)'
                               : inv.status === 'accepted' ? 'rgba(34,197,94,0.05)'
                               : 'rgba(239,68,68,0.04)',
                    border: `0.5px solid ${
                      inv.status === 'pending'  ? 'rgba(234,179,8,0.25)'
                    : inv.status === 'accepted' ? 'rgba(34,197,94,0.25)'
                    : 'rgba(239,68,68,0.15)'}` }}>
                  <div style={{ width:34, height:34, borderRadius:'50%', border:'2px solid #dce1e8',
                    overflow:'hidden', flexShrink:0 }}>
                    <Avatar user={{ id: inv.inviteeId, username: inv.inviteeName }} size={9} />
                  </div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ display:'flex', alignItems:'center', gap:5, marginBottom:2 }}>
                      <span style={{ fontSize:13, fontWeight:500, color:'#1a2433' }}>
                        {inv.inviteeName}
                      </span>
                      {statusBadge(inv.status)}
                    </div>
                    <div style={{ fontSize:10, color:'#8d9baa' }}>
                      {inv.inviteeTenant} ·{' '}
                      {inv.status === 'pending'  ? `초대 ${fmtDate(inv.createdAt)}`
                     : inv.status === 'accepted' ? `수락 ${fmtDate(inv.respondedAt)}`
                     : `거절 ${fmtDate(inv.respondedAt)}`}
                    </div>
                  </div>
                  {isHost && inv.status === 'pending' && (
                    <button onClick={() => cancelInvite(inv.id)}
                      style={{ fontSize:10, fontWeight:600, padding:'3px 8px', borderRadius:6,
                        cursor:'pointer', whiteSpace:'nowrap',
                        border:'0.5px solid rgba(156,163,175,0.4)',
                        background:'rgba(156,163,175,0.08)', color:'#4e5f72' }}>
                      취소
                    </button>
                  )}
                </div>
              ))}
            </>
          )}
        </div>

        {/* 확인 다이얼로그 */}
        <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />

        {/* 하단: 나가기 */}
        <div style={{ padding:'12px 16px', borderTop:'0.5px solid rgba(220,225,232,0.8)', flexShrink:0 }}>
          {isHost && members.length > 1 && (
            <div style={{ fontSize:10, color:'#8d9baa', marginBottom:8,
              padding:'6px 10px', background:'#f4f5f7',
              borderRadius:8, lineHeight:1.6 }}>
              방장이 나갈 경우 <strong>가장 먼저 참여한 멤버</strong>에게 방장 권한이 자동 이전됩니다.
            </div>
          )}
          <button onClick={leaveRoom}
            style={{ width:'100%', padding:10, background:'rgba(239,68,68,0.08)',
              color:'#dc2626', border:'0.5px solid rgba(239,68,68,0.25)',
              borderRadius:10, fontSize:13, fontWeight:600, cursor:'pointer',
              display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}>
            <LogOut size={14} color="#dc2626" />
            채팅방 나가기
          </button>
        </div>
      </div>
    </div>
  )
}