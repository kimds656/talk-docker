// 경로: client/src/components/modals/DirectModal.jsx
// 기능: 1:1 채팅 모달
// 수정: 방식B — 탭 3분할 (사내 / ERP협업 / 파트너)
//   - 파트너: 같은 테넌트가 초대한 외부 파트너 전체 공개
//   - 파트너 프로필에 "초대: {invitedByName}" 맥락 표시
//   - 타 ERP사·타 테넌트에는 파트너 완전 비노출

import { useState, useEffect, useMemo } from 'react'
import { Search, X, ShieldOff, UserPlus, MessageCircle, ArrowLeft } from 'lucide-react'
import useStore from '../../store/useStore'
import { userAPI, blockAPI } from '../../api'
import Avatar from '../ui/Avatar'
import { displayName as getDisplayName } from '../../utils/user'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { appConfirm } from '../ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업

const TABS = [
  { key: 'all',      label: '전체' },
  { key: 'internal', label: '내부' },
  { key: 'collab',   label: '협업' },
]

export default function DirectModal({ onClose, onStart, onBlock, onInvitePartner, mode = 'modal' }) {
  // [v3 2026-05-07] mode='panel' — 메인영역 좌측상단 고정 패널 (ERP 초대와 동일 위치/디자인)
  const isPanel = mode === 'panel'
  const { isMobile } = useBreakpoint()  // [5e-mobile] modal 모드 모바일 풀스크린
  const { onlineUsers, user: me, users: storeUsers, mergeUsers } = useStore()
  const [storePartners, setStorePartners] = useState([])
  const [blocking,      setBlocking]      = useState(null)
  const [q,             setQ]             = useState('')
  const [activeTab,     setActiveTab]     = useState('all')
  const [internalUsers, setInternalUsers] = useState([])
  const [erpUsers,      setErpUsers]      = useState([])
  const [partnerUsers,  setPartnerUsers]  = useState([])
  const [loading,       setLoading]       = useState(false)
  const [searchFocused, setSearchFocused] = useState(false)

  const handleBlock = async (e, u) => {
    e.stopPropagation()
    if (!await appConfirm(`${u.username}님을 차단하시겠습니까?\n차단 시 해당 사용자는 나에게 1:1 채팅을 시작할 수 없습니다.`)) return
    setBlocking(u.id)
    try {
      await blockAPI.block(u.id)
      onBlock && onBlock(u)
    } catch (err) { alert(err.message || '차단 실패') }
    finally { setBlocking(null) }
  }

  // [FIX] 주소록과 동일한 데이터 소스 — store users + partner API
  useEffect(() => {
    if (!me?.tenantId) return
    setLoading(true)
    const myTenantId = me.tenantId
    const all = storeUsers || []
    // ID 중복 제거 후 필터
    const seen = new Set()
    const deduped = all.filter(u => {
      if (seen.has(u.id)) return false
      seen.add(u.id)
      return true
    })
    // [FIX 2026-07-14] 알림 발신 전용 계정 제외 — 시스템 알림 계정과는 1:1 대화를 시작할 수 없다.
    const _notifySender = u => (u.isNotifySender ?? u.is_notify_sender) === true
    const internal = deduped.filter(u => u.id !== me.id && !_notifySender(u) && u.tenantId === myTenantId && Number(u.memberType) !== 9)
    const erp      = deduped.filter(u => u.id !== me.id && !_notifySender(u) && u.tenantId !== myTenantId && Number(u.memberType) !== 9)
    setInternalUsers(internal)
    setErpUsers(erp)
    // 파트너는 별도 API
    userAPI.list('partner').then(partnerList => {
      const partners = (partnerList || []).filter(u =>
        u.id !== me.id
        && Number(u.memberType) === 2
        && (u.invitedById || u.invited_by_id)
        && !erp.some(e => e.id === u.id)
      )
      setStorePartners(partners)
      setPartnerUsers(partners)
    }).catch(() => {})
    .finally(() => setLoading(false))
  }, [me, storeUsers]) // eslint-disable-line



  const currentList = useMemo(() => {
    const pool = activeTab === 'all'
      ? [...internalUsers, ...erpUsers, ...partnerUsers].filter((u,i,a) => a.findIndex(x=>x.id===u.id)===i)
      : activeTab === 'internal' ? internalUsers
      : [...erpUsers, ...partnerUsers].filter((u,i,a) => a.findIndex(x=>x.id===u.id)===i)
    const lq = q.toLowerCase()
    const base = !lq ? pool : pool.filter(u =>
      (u.displayName || u.username || '').toLowerCase().includes(lq) ||
      (u.tenantName || '').toLowerCase().includes(lq)
    )
    // [FIX 2026-06-30] 테넌트 구분 없이 이름순(가나다) 정렬
    return [...base].sort((a, b) =>
      (a.displayName || a.username || '').localeCompare((b.displayName || b.username || ''), 'ko'))
  }, [activeTab, internalUsers, erpUsers, partnerUsers, q])

  // [v3 2026-05-07 5e-2] ERP 탭만 테넌트별 그룹핑 (ErpInvite 패널과 동일한 형식)
  const erpGrouped = useMemo(() => {
    if (activeTab !== 'collab') return null
    const groups = new Map()
    for (const u of currentList) {
      const key = u.tenantId
      if (!groups.has(key)) {
        groups.set(key, { tenantName: u.tenantName || '(미지정)', items: [] })
      }
      groups.get(key).items.push(u)
    }
    return Array.from(groups.values())
  }, [activeTab, currentList])

  const counts = { all: [...internalUsers,...erpUsers,...partnerUsers].filter((u,i,a)=>a.findIndex(x=>x.id===u.id)===i).length, internal: internalUsers.length, collab: [...erpUsers,...partnerUsers].filter((u,i,a)=>a.findIndex(x=>x.id===u.id)===i).length }

  // [v3 2026-05-07] ESC 키로 panel 닫기 (panel 모드에서만)
  useEffect(() => {
    if (!isPanel) return
    const onKey = (e) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isPanel, onClose])

  // [v3] 본문 (탭 + 검색 + 목록) — modal/panel 공통
  const bodyContent = (
    <>
      {/* 검색 — 탭 위로 이동 */}
      <div style={{ margin:'10px 10px 6px', display:'flex', alignItems:'center', gap:6,
        border: searchFocused ? '1px solid #2563eb' : '1px solid #dce1e8',
        borderRadius:9, padding:'7px 10px', background:'#fff', flexShrink:0,
        boxShadow: searchFocused ? '0 0 0 3px rgba(37,99,235,0.08)' : 'none',
        transition:'border-color .15s, box-shadow .15s' }}>
        <Search size={13} style={{ color:'#8d9baa', flexShrink:0 }} />
        <input value={q} onChange={e => setQ(e.target.value)} autoFocus
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          placeholder="사용자 검색..."
          style={{ flex:1, border:'none', background:'none', fontSize:12, outline:'none', color:'#1a2433', fontFamily:'inherit' }} />
        {q && (
          <button onClick={() => setQ('')} style={{ border:'none', background:'none', cursor:'pointer', padding:0, display:'flex' }}>
            <X size={12} style={{ color:'#8d9baa' }} />
          </button>
        )}
      </div>

      {/* 탭 — 검색창 아래 */}
      <div style={{ display:'flex', borderBottom:'1px solid #e8ecf0', flexShrink:0, background:'#fff' }}>
        {TABS.map(t => (
          <button key={t.key} onClick={() => { setActiveTab(t.key); setQ('') }}
            style={{ flex:1, padding:'9px 0', border:'none', background:'none', cursor:'pointer',
              fontSize:12, fontWeight:600, fontFamily:'inherit',
              color: activeTab === t.key ? '#2563eb' : '#8d9baa',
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

      {/* 파트너 탭 안내 */}
      {activeTab === 'partner' && (
        <div style={{ margin:'0 10px 6px', padding:'8px 10px', borderRadius:8,
          background:'#fffbeb', border:'1px solid #fde68a',
          display:'flex', alignItems:'center', gap:8, flexShrink:0 }}>
          <div style={{ flex:1, fontSize:10.5, color:'#92400e', lineHeight:1.5 }}>
            같은 회사 직원이 초대한 파트너가 표시됩니다.
            <br/><span style={{ color:'#b45309' }}>타 ERP사에는 파트너 정보가 노출되지 않습니다.</span>
          </div>
          {onInvitePartner && (
            <button onClick={onInvitePartner}
              style={{ display:'flex', alignItems:'center', gap:5, padding:'5px 10px', border:'none',
                borderRadius:6, background:'#f59e0b', color:'#fff', fontSize:10.5, fontWeight:600,
                cursor:'pointer', fontFamily:'inherit', flexShrink:0, whiteSpace:'nowrap' }}>
              <UserPlus size={11} /> 초대
            </button>
          )}
        </div>
      )}

      {/* 목록 */}
      <div style={{ flex:1, overflowY:'auto', padding:'0 6px 8px' }}>
        {loading ? (
          <div style={{ textAlign:'center', color:'#b0bac4', fontSize:12, padding:'32px 0' }}>불러오는 중...</div>
        ) : currentList.length === 0 ? (
          <div style={{ textAlign:'center', padding:'32px 16px' }}>
            <div style={{ fontSize:12, color:'#b0bac4', marginBottom:8 }}>
              {q ? '검색 결과 없음' : activeTab === 'partner' ? '아직 초대한 파트너가 없습니다' : '사용자 없음'}
            </div>
            {!q && activeTab === 'partner' && onInvitePartner && (
              <button onClick={onInvitePartner}
                style={{ padding:'7px 16px', border:'1px solid #f59e0b', borderRadius:8,
                  background:'#fffbeb', color:'#92400e', fontSize:12, fontWeight:600,
                  cursor:'pointer', fontFamily:'inherit' }}>
                파트너 초대하기
              </button>
            )}
          </div>
        ) : (
          /* [FIX 2026-06-30] 테넌트 그룹 헤더 제거 → 항상 이름순 평면 목록 (전 탭 일관) */
          currentList.map(u => (
            <UserRow key={u.id}
              u={u}
              isOnline={onlineUsers.has(u.id)}
              tab={activeTab}
              blocking={blocking}
              onStart={onStart}
              onBlock={handleBlock}
            />
          ))
        )}
      </div>
    </>
  )

  // [v3 2026-05-07] panel 모드 — ChatPage 의 absolute wrapper 안에서 컨텐츠만 반환
  if (isPanel) {
    return (
      <div style={{ flex:1, display:'flex', flexDirection:'column', overflow:'hidden', background:'var(--bg-surface, #fff)' }}>
        {/* ERP 초대 동일 헤더 테마 [5f-mobile] 모바일: ← 좌측, X 제거 */}
        <div style={{
          padding: isMobile ? '10px 12px' : '14px 16px 12px',
          borderBottom:'1px solid var(--border-s)',
          display:'flex', alignItems:'center', gap:10, flexShrink:0,
        }}>
          {isMobile ? (
            <button onClick={onClose} aria-label="뒤로가기"
              style={{ width:36, height:36, border:'none', borderRadius:8, background:'transparent',
                cursor:'pointer', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center', marginLeft:-4 }}
              onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg, #f0f0f0)'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
              <ArrowLeft size={20} color="var(--text-1)" />
            </button>
          ) : (
            <div style={{
              width:32, height:32, borderRadius:8, background:'#e8f0fc',
              display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
            }}>
              <MessageCircle size={16} color="#1e40af" strokeWidth={2.2} />
            </div>
          )}
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize: isMobile ? 15 : 13, fontWeight:600, color:'var(--text-1)' }}>1:1 채팅</div>
            <div style={{ fontSize: isMobile ? 11 : 10, color:'var(--text-3)', marginTop:1 }}>대화할 사용자 선택</div>
          </div>
          {!isMobile && (
            <button onClick={onClose} aria-label="닫기"
              style={{ width:26, height:26, border:'none', borderRadius:7, background:'transparent',
                cursor:'pointer', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center' }}
              onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg, #f0f0f0)'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
              <X size={14} color="var(--text-3)" />
            </button>
          )}
        </div>
        {bodyContent}
      </div>
    )
  }

  // ─── 기존 모달 모드 (호환용 fallback) ───
  return (
    <div style={isMobile ? {
      // [5e-mobile] 모바일: 풀스크린 모달 (가운데 모달 → 풀스크린)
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
        maxHeight:'82vh', display:'flex', flexDirection:'column', boxShadow:'0 12px 40px rgba(0,0,0,0.2)'
      }}>

        {/* 헤더 [5f-mobile] 모바일: ← 좌측, 우측 X 제거 */}
        <div style={{ background:'var(--modal-hdr-bg)', color:'#fff',
          padding: isMobile ? '8px 8px 8px 4px' : '12px 16px',
          fontSize:14, fontWeight:700,
          display:'flex', justifyContent:'space-between', alignItems:'center',
          borderRadius: isMobile ? 0 : '16px 16px 0 0', flexShrink:0 }}>
          {isMobile ? (
            <>
              <button onClick={onClose} aria-label="뒤로가기"
                style={{ border:'none', background:'transparent', color:'#fff',
                  width:36, height:36, cursor:'pointer',
                  display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                <ArrowLeft size={20} />
              </button>
              <span style={{ flex:1, marginLeft:4 }}>1:1 채팅</span>
            </>
          ) : (
            <>
              <span>1:1 채팅</span>
              <button onClick={onClose} style={{ border:'none', background:'rgba(255,255,255,0.15)', color:'#fff',
                borderRadius:7, width:26, height:26, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}>
                <X size={14} />
              </button>
            </>
          )}
        </div>

        {bodyContent}
      </div>
    </div>
  )
}

function UserRow({ u, isOnline, tab, blocking, onStart, onBlock }) {
  const isPartner = tab === 'partner' || Number(u.memberType) === 9
  const isErp     = tab === 'erp'

  return (
    <button onClick={() => onStart(u)}
      style={{ width:'100%', display:'flex', alignItems:'center', gap:10, padding:'9px 10px',
        background:'none', border:'none', borderRadius:10, cursor:'pointer', textAlign:'left',
        borderBottom:'.5px solid #f4f5f7' }}
      onMouseEnter={e => e.currentTarget.style.background = '#f4f5f7'}
      onMouseLeave={e => e.currentTarget.style.background = 'none'}>

      {/* 아바타 + 온라인 도트 */}
      <div style={{ position:'relative', flexShrink:0 }}>
        <Avatar user={u} size={9} keepColor />
        {isOnline && (
          <span style={{ position:'absolute', bottom:0, right:0, width:9, height:9,
            background:'#1e7d4a', borderRadius:'50%', border:'2px solid #fff' }} />
        )}
      </div>

      {/* 이름 + 맥락 */}
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:13, fontWeight:600, color:'#1a2433',
          display:'flex', alignItems:'center', gap:4, flexWrap:'wrap' }}>
          {getDisplayName(u)}
          {isPartner && u.invitedByName && (
            <span style={{ fontSize:9.5, color:'#b45309', fontWeight:400, flexShrink:0 }}>
              초대: {u.invitedByName}
            </span>
          )}
        </div>
        <div style={{ fontSize:11, color:'#8d9baa', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
          {/* [FIX 2026-05-08] 파트너 행에서 email 노출 제거 — ERP 행과 동일하게 tenantName 표시
             기존: isPartner 일 때 (u.email || u.tenantName || '외부 파트너')
             변경: 모든 행이 tenantName 우선. 파트너에 tenantName 이 없으면 '외부 파트너'.
             사양: 1:1 채팅 picker 의 'ERP 조회목록' 표기 패턴 통일 — 사용자 메일주소 비노출 */}
          {u.tenantName || (isPartner ? '외부 파트너' : '')}
        </div>
      </div>

      {/* 배지 + 차단 */}
      <div style={{ display:'flex', alignItems:'center', gap:5, flexShrink:0 }}>
        {/* [FIX 2026-05-08] 사내·ERP 통일 — 모든 ERP 사용자 'ERP' 한 라벨 */}
        <span style={{ fontSize:10, fontWeight:600, padding:'2px 6px', borderRadius:8, whiteSpace:'nowrap',
          background: isPartner ? '#e8f5ee' : '#fff0e8',
          color:       isPartner ? '#27863a' : '#c07030' }}>
          {isPartner ? '🤝 파트너' : 'ERP'}
        </span>
        {(isPartner || isErp) && (
          <button onClick={e => onBlock(e, u)} disabled={blocking === u.id} title="차단"
            style={{ width:26, height:26, borderRadius:6, border:'none',
              background:'rgba(220,38,38,0.08)', cursor: blocking === u.id ? 'not-allowed' : 'pointer',
              display:'flex', alignItems:'center', justifyContent:'center',
              opacity: blocking === u.id ? 0.5 : 1 }}>
            <ShieldOff size={12} style={{ color:'#dc2626' }} />
          </button>
        )}
      </div>
    </button>
  )
}
