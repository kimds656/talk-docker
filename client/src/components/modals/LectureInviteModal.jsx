// 경로: client/src/components/modals/LectureInviteModal.jsx
// 기능: 강의(원격강의) 진행 중 추가 사용자를 초대하는 모달
//
// [FIX 2026-05-08 v5] AddMemberModal (그룹 멤버 추가) 와 동일한 UI 디자인
//   - 헤더: 다크 네이비 + "강의 초대하기" 흰 텍스트 + ✕
//   - 탭: 사내 / 협업 (ERP 탭 통합 — 협업 탭이 외부 ERP+파트너+게스트 흡수)
//   - 선택 칩 (파란 pill, 클릭 해제)
//   - 검색 박스 (아이콘 + 포커스 링 + 클리어)
//   - 사용자 행: 작은 아바타 + 이름 + 회사 + ERP/파트너/GUEST 배지 + 우측 체크써클
//   - 추가 영역: 참가 시 마이크 정책 라디오 + 초대 메시지
//   - 하단: 큰 파란 단일 버튼 "강의 초대 (N명)"
//
// 호출: VideoCallModal 의 [강의 초대하기] 버튼 → onInvite([userIds], { micPolicy, message })

import { useState, useEffect, useMemo } from 'react'
import { Search, X, Mic, MicOff, UserCheck, Send } from 'lucide-react'
import useStore from '../../store/useStore'
import { userAPI } from '../../api'
import Avatar from '../ui/Avatar'
import { displayName as getDisplayName } from '../../utils/user'
import { useBreakpoint } from '../../hooks/useBreakpoint'

const TABS = [
  { key: 'internal', label: '사내' },
  { key: 'partner',  label: '협업' },
]

const MIC_POLICIES = [
  { key: 'force_off',   label: '강제 음소거', sub: '대규모 강의용', icon: MicOff,    color: '#92400E', bg: '#FEF3C7' },
  { key: 'user_choice', label: '수신자 선택', sub: '기본값',         icon: UserCheck, color: '#185fa5', bg: '#E6F1FB' },
  { key: 'force_on',    label: '강제 ON',     sub: '소그룹 회의용',   icon: Mic,       color: '#27863A', bg: '#E8F5EE' },
]

export default function LectureInviteModal({ room, onClose, onInvite,
  // [FIX 2026-05-08 v6] 채팅방 멤버 → 활성 강의 참가자만 제외 (멤버여도 강의 안 듣고 있으면 초대 가능)
  activeParticipantIds = null
}) {
  const { isMobile } = useBreakpoint()
  const { user: me, mergeUsers, onlineUsers } = useStore()
  const [q,             setQ]             = useState('')
  const [activeTab,     setActiveTab]     = useState('internal')
  const [selected,      setSelected]      = useState(new Set())
  const [internalUsers, setInternalUsers] = useState([])
  const [partnerUsers,  setPartnerUsers]  = useState([])
  const [loading,       setLoading]       = useState(false)
  const [submitting,    setSubmitting]    = useState(false)
  const [searchFocused, setSearchFocused] = useState(false)
  const [micPolicy,     setMicPolicy]     = useState('user_choice')
  const [message,       setMessage]       = useState('')

  // [FIX 2026-05-08 v6] 강의 활성 참가자만 제외 (채팅방 멤버 무관)
  //   activeParticipantIds 전달되면 사용 (현재 강의 듣는 사람만 제외)
  //   없으면 fallback: room.members (이전 동작 — 채팅방 전체 멤버 제외)
  const existingIds = useMemo(
    () => {
      if (Array.isArray(activeParticipantIds) && activeParticipantIds.length > 0) {
        return new Set(activeParticipantIds.map(id => String(id)))
      }
      return new Set((room?.members || []).map(id => String(id)))
    },
    [room, activeParticipantIds]
  )

  useEffect(() => {
    setLoading(true)
    Promise.all([
      userAPI.list('tenant'),
      userAPI.list('partner').catch(() => []),
    ]).then(([tenantList, partnerList]) => {
      const internal = (tenantList  || []).filter(u => u.id !== me?.id && !existingIds.has(String(u.id)))
      const partners = (partnerList || []).filter(u => u.id !== me?.id && !existingIds.has(String(u.id)))
      setInternalUsers(internal)
      setPartnerUsers(partners)
      mergeUsers([...internal, ...partners])
    }).catch(() => {})
    .finally(() => setLoading(false))
  }, []) // eslint-disable-line

  // 탭별 현재 목록
  const currentList = useMemo(() => {
    const pool = activeTab === 'internal' ? internalUsers : partnerUsers
    const lq = q.toLowerCase()
    if (!lq) return pool
    return pool.filter(u =>
      (u.displayName || u.username || '').toLowerCase().includes(lq) ||
      (u.email || '').toLowerCase().includes(lq) ||
      (u.tenantName || '').toLowerCase().includes(lq)
    )
  }, [activeTab, internalUsers, partnerUsers, q])

  const counts = { internal: internalUsers.length, partner: partnerUsers.length }

  // 선택된 사용자 객체 매핑
  const selectedUsers = useMemo(() => {
    const all = [...internalUsers, ...partnerUsers]
    return [...selected].map(id => all.find(u => u.id === id)).filter(Boolean)
  }, [selected, internalUsers, partnerUsers])

  const toggle = u => {
    if (!u) return
    const s = new Set(selected)
    s.has(u.id) ? s.delete(u.id) : s.add(u.id)
    setSelected(s)
  }

  const submit = async () => {
    if (!selected.size) return
    setSubmitting(true)
    try {
      await onInvite([...selected], { micPolicy, message: message.trim() })
      onClose?.()
    } finally {
      setSubmitting(false)
    }
  }

  // 사용자 행 — AddMemberModal 와 동일 패턴
  const renderRow = (u) => {
    const isSel = selected.has(u.id)
    const mt = Number(u.memberType)
    return (
      <button key={u.id} onClick={() => toggle(u)}
        style={{ width:'100%', display:'flex', alignItems:'center', gap:10, padding:'9px 10px',
          background: isSel ? '#f0f4ff' : 'none', border:'none', borderRadius:10,
          cursor:'pointer', textAlign:'left', borderBottom:'.5px solid #f4f5f7', fontFamily:'inherit' }}
        onMouseEnter={e => { if (!isSel) e.currentTarget.style.background = '#f4f5f7' }}
        onMouseLeave={e => { if (!isSel) e.currentTarget.style.background = 'none' }}>
        <div style={{ position:'relative', flexShrink:0 }}>
          <Avatar user={u} size={9} />
          {onlineUsers?.has(u.id) && (
            <span style={{ position:'absolute', bottom:0, right:0, width:9, height:9,
              background:'#1e7d4a', borderRadius:'50%', border:'2px solid #fff' }} />
          )}
        </div>
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ fontSize:13, fontWeight:600, color:'#1a2433',
            display:'flex', alignItems:'center', gap:4, flexWrap:'wrap' }}>
            {getDisplayName(u)}
            {activeTab === 'partner' && u.invitedByName && (
              <span style={{ fontSize:9.5, color:'#b45309', fontWeight:400, flexShrink:0 }}>
                초대: {u.invitedByName}
              </span>
            )}
          </div>
          <div style={{ fontSize:11, color:'#8d9baa', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
            {u.tenantName || ''}
          </div>
        </div>
        {/* 배지 — mt 별 정확한 라벨 */}
        <span style={{ fontSize:10, fontWeight:600, padding:'2px 7px', borderRadius:8, flexShrink:0, whiteSpace:'nowrap',
          background: mt === 9 ? '#fef3c7' : mt === 2 ? '#e8f5ee' : '#fff0e8',
          color:       mt === 9 ? '#92400e' : mt === 2 ? '#27863a' : '#c07030' }}>
          {mt === 9 ? 'GUEST' : mt === 2 ? '파트너' : 'ERP'}
        </span>
        <div style={{ width:18, height:18, borderRadius:'50%', flexShrink:0,
          border: isSel ? 'none' : '1.5px solid #dce1e8',
          background: isSel ? '#2455a4' : '#fff',
          display:'flex', alignItems:'center', justifyContent:'center' }}>
          {isSel && (
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3">
              <polyline points="20 6 9 17 4 12"/>
            </svg>
          )}
        </div>
      </button>
    )
  }

  return (
    <div style={isMobile ? {
      position:'fixed', inset:0, zIndex:9999, background:'#fff',
      display:'flex', flexDirection:'column',
    } : {
      position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.5)',
      display:'flex', alignItems:'flex-start', justifyContent:'center', padding:'40px 20px'
    }}
      onClick={isMobile ? undefined : (e => e.target === e.currentTarget && onClose())}>
      <div style={isMobile ? {
        background:'#fff', width:'100%', height:'100%',
        display:'flex', flexDirection:'column',
      } : {
        background:'#fff', borderRadius:16, width:'100%', maxWidth:420,
        maxHeight:'90vh', display:'flex', flexDirection:'column', boxShadow:'0 12px 40px rgba(0,0,0,0.2)'
      }}>

        {/* 헤더 — AddMemberModal 와 동일 다크 네이비 */}
        <div style={{ background:'var(--modal-hdr-bg)', color:'#fff',
          padding: isMobile ? '8px 8px 8px 4px' : '12px 16px',
          fontSize:14, fontWeight:700,
          display:'flex', alignItems:'center', justifyContent:'space-between',
          borderRadius: isMobile ? 0 : '16px 16px 0 0', flexShrink:0 }}>
          <span>강의 초대하기</span>
          <button onClick={onClose}
            style={{ background:'rgba(255,255,255,0.12)', border:'none', borderRadius:'50%',
              width:28, height:28, color:'#fff', cursor:'pointer',
              display:'flex', alignItems:'center', justifyContent:'center' }}>
            <X size={14} />
          </button>
        </div>

        {/* 탭 — 사내 / 협업 */}
        <div style={{ display:'flex', borderBottom:'1px solid #edf0f4', flexShrink:0 }}>
          {TABS.map(t => (
            <button key={t.key}
              onClick={() => setActiveTab(t.key)}
              style={{ flex:1, padding:'12px 0', fontSize:13,
                border:'none', background:'none', cursor:'pointer', fontFamily:'inherit',
                color: activeTab === t.key ? '#2563eb' : '#8d9baa',
                fontWeight: activeTab === t.key ? 700 : 500,
                borderBottom: activeTab === t.key ? '2px solid #2563eb' : '2px solid transparent' }}>
              {t.label}
              {counts[t.key] > 0 && (
                <span style={{ marginLeft:4, fontSize:10, color: activeTab === t.key ? '#2563eb' : '#b0bac4' }}>
                  {counts[t.key]}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* 선택된 사용자 칩 */}
        {selectedUsers.length > 0 && (
          <div style={{ display:'flex', flexWrap:'wrap', gap:5, padding:'8px 12px',
            borderBottom:'0.5px solid #edf0f4', flexShrink:0, maxHeight:60, overflowY:'auto' }}>
            {selectedUsers.map(u => (
              <span key={u.id} onClick={() => toggle(u)}
                style={{ display:'flex', alignItems:'center', gap:4, padding:'3px 9px',
                  background:'#dbeafe', color:'#1e3a8a', borderRadius:20, fontSize:11, fontWeight:600, cursor:'pointer' }}>
                <Avatar user={u} size={4} />
                {getDisplayName(u)}
                <X size={10} style={{ opacity:.6 }}/>
              </span>
            ))}
          </div>
        )}

        {/* 검색 — AddMemberModal 동일 */}
        <div style={{ margin:'10px 10px 6px', display:'flex', alignItems:'center', gap:6,
          border: searchFocused ? '1px solid #2563eb' : '1px solid #dce1e8',
          borderRadius:9, padding:'7px 10px', background:'#fff', flexShrink:0,
          boxShadow: searchFocused ? '0 0 0 3px rgba(37,99,235,0.08)' : 'none',
          transition:'border-color .15s, box-shadow .15s' }}>
          <Search size={13} style={{ color:'#8d9baa', flexShrink:0 }} />
          <input value={q} onChange={e => setQ(e.target.value)} autoFocus
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            placeholder={activeTab === 'internal' ? '사내 직원 검색...' : '협업 사용자 검색...'}
            style={{ flex:1, border:'none', background:'none', fontSize:12, outline:'none', color:'#1a2433', fontFamily:'inherit' }} />
          {q && (
            <button onClick={() => setQ('')} style={{ border:'none', background:'none', cursor:'pointer', padding:0, display:'flex' }}>
              <X size={12} style={{ color:'#8d9baa' }} />
            </button>
          )}
        </div>

        {/* 사용자 목록 */}
        <div style={{ flex:1, overflowY:'auto', padding:'4px 6px 8px', minHeight:120 }}>
          {loading ? (
            <div style={{ textAlign:'center', color:'#b0bac4', fontSize:12, padding:'32px 0' }}>불러오는 중...</div>
          ) : currentList.length === 0 ? (
            <div style={{ textAlign:'center', color:'#b0bac4', fontSize:12, padding:'32px 16px',
              display:'flex', flexDirection:'column', alignItems:'center', gap:8 }}>
              <div style={{ fontSize:13, fontWeight:500, color:'#9ca3af' }}>
                {q ? `"${q}" 검색 결과 없음` : activeTab === 'partner' ? '초대 가능한 협업 사용자가 없습니다' : '초대 가능한 멤버가 없습니다'}
              </div>
              {/* [FIX 2026-05-08 v6] 멤버 제외 안내 — 사용자 혼란 방지 */}
              {!q && existingIds.size > 0 && (
                <div style={{ fontSize:10.5, color:'#b0bac4', maxWidth:260, lineHeight:1.5 }}>
                  현재 강의 참가자({existingIds.size}명)는 표시되지 않습니다
                </div>
              )}
            </div>
          ) : (
            currentList.map(u => renderRow(u))
          )}
        </div>

        {/* 마이크 정책 + 메시지 — 강의 전용 */}
        <div style={{ padding:'10px 12px', background:'#f9fafb',
          borderTop:'0.5px solid #edf0f4', flexShrink:0 }}>
          <div style={{ fontSize:10.5, color:'#6b7280',
            textTransform:'uppercase', letterSpacing:0.4, marginBottom:6,
            fontWeight:700, display:'flex', alignItems:'center', gap:5 }}>
            <Mic size={11} />참가 시 마이크 정책
          </div>
          <div style={{ display:'flex', gap:5,
            background:'#fff', border:'0.5px solid #e5e7eb',
            borderRadius:8, padding:3, marginBottom:8 }}>
            {MIC_POLICIES.map(p => {
              const Icon = p.icon
              const active = micPolicy === p.key
              return (
                <button key={p.key}
                  onClick={() => setMicPolicy(p.key)}
                  style={{
                    flex:1, padding:'7px 4px', textAlign:'center',
                    borderRadius:6, border:'none', cursor:'pointer',
                    fontFamily:'inherit',
                    background: active ? p.bg : 'transparent',
                    color: active ? p.color : '#6b7280',
                    transition:'all .12s',
                  }}>
                  <Icon size={13} style={{ display:'block', margin:'0 auto 2px' }} />
                  <div style={{ fontSize:10, fontWeight:600 }}>{p.label}</div>
                  <div style={{ fontSize:8.5, color: active ? p.color : '#9ca3af',
                    opacity: active ? 0.7 : 1, marginTop:1 }}>{p.sub}</div>
                </button>
              )
            })}
          </div>

          <textarea
            value={message}
            onChange={e => setMessage(e.target.value)}
            placeholder="초대 메시지 (선택) — 함께 전송됩니다"
            style={{
              width:'100%', minHeight:38, maxHeight:80,
              padding:'7px 10px', border:'0.5px solid #d1d5db', borderRadius:6,
              fontSize:11.5, resize:'vertical', fontFamily:'inherit',
              outline:'none', background:'#fff', boxSizing:'border-box',
              color:'#1a2433', lineHeight:1.5,
            }}
          />
        </div>

        {/* 하단 단일 큰 파란 버튼 — AddMemberModal 동일 */}
        <div style={{ padding:'10px 12px', borderTop:'1px solid #edf0f4', flexShrink:0 }}>
          <button onClick={submit} disabled={selected.size === 0 || submitting}
            style={{ width:'100%', padding:'10px', border:'none', borderRadius:10,
              background: selected.size > 0 ? '#2455a4' : '#b0bac4',
              color:'#fff', fontSize:13, fontWeight:700,
              cursor: selected.size > 0 ? 'pointer' : 'default', fontFamily:'inherit',
              display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}>
            <Send size={13} />
            {submitting ? '발송 중...' : `강의 초대${selected.size > 0 ? ` (${selected.size}명)` : ''}`}
          </button>
        </div>
      </div>
    </div>
  )
}
