// 경로: client/src/components/chat/InviteCard.jsx
// 카드 템플릿 제거 → 아이콘 + 레이블 + 액션버튼 1줄 인라인

export default function InviteCard({ msg, isMine, callType = 'video', isEnded, inCall, onJoin }) {
  const timeStr = msg?.createdAt
    ? new Date(msg.createdAt).toLocaleTimeString('ko-KR', { hour:'2-digit', minute:'2-digit' })
    : ''

  // ── 타입별 아이콘 ──
  const Icon = ({ color }) => {
    if (callType === 'lecture') return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
        stroke={color} strokeWidth="2" strokeLinecap="round">
        <rect x="2" y="3" width="20" height="14" rx="2"/>
        <line x1="2" y1="8" x2="22" y2="8"/>
        <path d="M8 21h8M12 17v4"/>
      </svg>
    )
    if (callType === 'voice') return (
      <svg width="13" height="13" viewBox="0 0 20 20" fill={color}>
        <path d="M3 4a2 2 0 012-2h1.5l2 4.5-2 1.5a9 9 0 004.5 4.5L12.5 11l4.5 2V15a2 2 0 01-2 2C7 17 3 11.5 3 4z"/>
      </svg>
    )
    return (
      <svg width="13" height="13" viewBox="0 0 20 20" fill={color}>
        <rect x="1" y="5" width="11" height="9" rx="1.5"/>
        <path d="M12 8l5-2.5v8L12 11z"/>
      </svg>
    )
  }

  // ── 타입별 색상 ──
  const accentMap = {
    lecture: { btn:'#0f766e', btnText:'#fff', iconDark:'#0d9488', iconLight:'rgba(255,255,255,.9)' },
    voice:   { btn:'#6d28d9', btnText:'#fff', iconDark:'#7c3aed', iconLight:'rgba(255,255,255,.9)' },
    video:   { btn:'#1d4ed8', btnText:'#fff', iconDark:'#2563eb', iconLight:'rgba(255,255,255,.9)' },
  }
  const ac = accentMap[callType] || accentMap.video

  // ── 레이블 ──
  const label = callType === 'lecture' ? '강의 초대'
    : callType === 'voice' ? '음성통화 초대'
    : '영상통화 초대'

  // ── 내가 보낸 초대 ──
  if (isMine) {
    return (
      <div style={{ display:'flex', justifyContent:'flex-end', marginBottom:3 }}>
        <div style={{ display:'flex', alignItems:'flex-end', gap:4 }}>
          <span style={{ fontSize:9, color:'var(--text-4,#aaa)', marginBottom:2 }}>{timeStr}</span>
          <div style={{
            display:'flex', alignItems:'center', gap:7,
            padding:'7px 13px',
            background:'var(--bubble-me,#265DA6)', color:'#fff',
            border:'none', borderRadius:10,
          }}>
            <Icon color={ac.iconLight}/>
            <span style={{ fontSize:12, fontWeight:400 }}>{label}</span>
          </div>
        </div>
      </div>
    )
  }

  // ── 수신한 초대 — 버블 + 입장 버튼 ──
  const canJoin = !isEnded && (callType === 'lecture' || !inCall)
  return (
    <div style={{ display:'flex', justifyContent:'flex-start', marginBottom:3 }}>
      <div style={{ display:'flex', alignItems:'flex-end', gap:4 }}>
        <div style={{ display:'flex', alignItems:'center', gap:7 }}>
          {/* 메인 버블 */}
          <div style={{
            display:'flex', alignItems:'center', gap:7,
            padding:'7px 12px',
            background:'#ffffff',
            border:'1.5px solid #9ca3af',
            borderRadius:10,
          }}>
            <Icon color={ac.iconDark}/>
            <span style={{ fontSize:12, fontWeight:400, color:'var(--text-1,#1a1a1a)' }}>
              {label}
            </span>
          </div>

          {/* 입장 버튼 — 버블 바깥 인라인 */}
          {canJoin && (
            <button onClick={onJoin} style={{
              padding:'7px 14px', borderRadius:9,
              background: ac.btn, color: ac.btnText,
              border:'none', fontSize:12, fontWeight:400,
              cursor:'pointer', fontFamily:'inherit',
              whiteSpace:'nowrap',
            }}>
              {callType === 'lecture' ? '입장' : '참여'}
            </button>
          )}
          {/* 통화 종료됨 */}
          {isEnded && (
            <span style={{ fontSize:11, color:'var(--text-4,#aaa)' }}>종료됨</span>
          )}
        </div>
        <span style={{ fontSize:9, color:'var(--text-4,#aaa)', marginBottom:2, whiteSpace:'nowrap' }}>
          {timeStr}
        </span>
      </div>
    </div>
  )
}
