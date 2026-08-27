// 경로: client/src/components/modals/GroupModal.jsx
import { useState, useEffect, useMemo, useRef } from 'react'
import { Search, X, Check, ChevronDown, UserPlus2 } from 'lucide-react'
import useStore from '../../store/useStore'
import { userAPI } from '../../api'
import Avatar from '../ui/Avatar'
import { displayName as getDisplayName } from '../../utils/user'

// [REFACTOR 2026-06-07] 탭 → 쪽지 주소록 팝업(NoteModal)과 동일한 회사 드롭다운 방식

// ── 멤버 추가 모달 ────────────────────────────────
export function AddMemberModal({ room, onClose, onAdd }) {
  const { user: me, mergeUsers } = useStore()
  const [q,             setQ]             = useState('')
  // [REFACTOR 2026-06-07] 탭(activeTab) → 쪽지 주소록 팝업(NoteModal)과 동일한 회사 드롭다운 방식으로 변경
  const [selTenantId,   setSelTenantId]   = useState('__all__')
  const [dropOpen,      setDropOpen]      = useState(false)
  const dropRef = useRef(null)
  const [selected,      setSelected]      = useState(new Set())
  const [internalUsers, setInternalUsers] = useState([])
  const [erpUsers,      setErpUsers]      = useState([])
  const [partnerUsers,  setPartnerUsers]  = useState([])
  const [loading,       setLoading]       = useState(false)
  const [submitting,    setSubmitting]    = useState(false)
  const [searchFocused, setSearchFocused] = useState(false)

  // 이미 방 멤버인 사용자는 제외 (String 변환으로 타입 불일치 방지)
  const existingIds = useMemo(() => new Set((room?.members || []).map(id => String(id))), [room])

  useEffect(() => {
    setLoading(true)
    Promise.all([
      userAPI.list('tenant'),
      userAPI.list('global'),
      userAPI.list('partner').catch(() => []),
    ]).then(([tenantList, globalList, partnerList]) => {
      const myTenantId = me?.tenantId
      // [FIX 2026-07-14] 알림 발신 전용 계정(users.is_notify_sender) 제외 —
      //   ERP 알림봇처럼 '보내기만 하는' 시스템 계정은 사람이 아니므로 그룹 멤버 대상이 아니다.
      //   (프로필 카드에서 대화/쪽지/차단을 비활성화한 것과 동일 정책, Flutter user_picker 와 일치)
      const _notifySender = u => (u.isNotifySender ?? u.is_notify_sender) === true
      // [CHANGE 2026-07-22] 재정리 #3 — 주소록목록과 동일 규칙을 멤버추가창에도 적용.
      //   비공개 협업 회원은 제외하되, '그대로 유지' 관계(기존 1:1 방 OR 내가 방장으로 초대한
      //   그룹방 멤버)가 있으면 예외적으로 후보에 유지한다. 같은 테넌트(internal)는 제약 없음.
      const _rooms = useStore.getState().rooms || []
      const _keepRel = new Set()
      for (const r of _rooms) {
        const mem = (r.members || []).map(String)
        if (r.type === 'direct') { mem.forEach(id => _keepRel.add(id)) }
        else if (r.type === 'group' &&
                 String(r.ownerId ?? r.created_by ?? '') === String(me?.id ?? '')) {
          mem.forEach(id => _keepRel.add(id))
        }
      }
      const _extOk = u => ((u.isExternalVisible ?? u.is_external_visible) !== false)
        || _keepRel.has(String(u.id))
      const internal = (tenantList  || []).filter(u => u.id !== me?.id && !_notifySender(u) && !existingIds.has(String(u.id)))
      // [FIX] internal에 이미 있는 id는 erp/partner에서 제외 (중복 방지)
      const internalIds = new Set(internal.map(u => String(u.id)))
      const erp      = (globalList  || []).filter(u => u.id !== me?.id && !_notifySender(u) && _extOk(u) && u.tenantId !== myTenantId && Number(u.memberType) !== 9 && !existingIds.has(String(u.id)) && !internalIds.has(String(u.id)))
      const allKnownIds = new Set([...internalIds, ...erp.map(u => String(u.id))])
      const partners = (partnerList || []).filter(u => u.id !== me?.id && !_notifySender(u) && _extOk(u) && !existingIds.has(String(u.id)) && !allKnownIds.has(String(u.id)))
      setInternalUsers(internal)
      setErpUsers(erp)
      setPartnerUsers(partners)
      mergeUsers([...internal, ...erp, ...partners])
    }).catch(() => {})
    .finally(() => setLoading(false))
  }, []) // eslint-disable-line

  // 드롭다운 외부 클릭 닫기
  useEffect(() => {
    if (!dropOpen) return
    const h = e => { if (dropRef.current && !dropRef.current.contains(e.target)) setDropOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [dropOpen])

  // 사내 + 타사ERP 통합 풀 (파트너는 별도)
  const localUsers = useMemo(() => [...internalUsers, ...erpUsers], [internalUsers, erpUsers])

  // 회사 드롭다운 목록: 전체 / (본인테넌트) / (타사 각 테넌트) / 파트너  — NoteModal과 동일
  const allTenants = useMemo(() => {
    const tMap = new Map(), gMap = new Map()
    localUsers.forEach(u => {
      if (u.tenantId === me?.tenantId) tMap.set(u.tenantId, u.tenantName || u.tenantId)
      else if (Number(u.memberType) !== 9) gMap.set(u.tenantId, u.tenantName || u.tenantId)
    })
    const tList = [...tMap.entries()].map(([id, name]) => ({ id, name, type: 'tenant' })).sort((a, b) => a.name.localeCompare(b.name))
    const gList = [...gMap.entries()].map(([id, name]) => ({ id, name, type: 'global' })).sort((a, b) => a.name.localeCompare(b.name))
    return [
      { id: '__all__', name: '전체', type: 'all' },
      ...tList, ...gList,
      ...(partnerUsers.length > 0 ? [{ id: '__partner__', name: '파트너', type: 'partner' }] : []),
    ]
  }, [localUsers, me, partnerUsers])

  // 선택된 회사로 필터된 목록
  const listByTenant = useMemo(() => {
    if (selTenantId === '__all__')     { const seen = new Set(); return localUsers.filter(u => { if (seen.has(u.id)) return false; seen.add(u.id); return true }) }
    if (selTenantId === '__partner__') return partnerUsers
    return localUsers.filter(u => u.tenantId === selTenantId)
  }, [localUsers, selTenantId, partnerUsers])

  // 검색 필터
  // [FIX 2026-06-30] 이메일 매칭 제거(이름·회사명만) + 이름순(가나다) 정렬, 테넌트 구분 없음
  const currentList = useMemo(() => {
    const lq = q.toLowerCase()
    const base = !lq ? listByTenant : listByTenant.filter(u =>
      (u.displayName || u.username || '').toLowerCase().includes(lq) ||
      (u.tenantName || '').toLowerCase().includes(lq)
    )
    return [...base].sort((a, b) =>
      getDisplayName(a).localeCompare(getDisplayName(b), 'ko'))
  }, [listByTenant, q])

  const selectedLabel = allTenants.find(t => t.id === selTenantId)?.name || '전체'

  // 선택된 사용자 객체 매핑 (전체 풀에서 찾기)
  const selectedUsers = useMemo(() => {
    const all = [...internalUsers, ...erpUsers, ...partnerUsers]
    return [...selected].map(id => all.find(u => u.id === id)).filter(Boolean)
  }, [selected, internalUsers, erpUsers, partnerUsers])

  // 파트너 여부 판별 (배지용) — partnerUsers 배열 + memberType 2/9
  const isPartnerUser = u => partnerUsers.some(p => p.id === u.id) || Number(u.memberType) === 2 || Number(u.memberType) === 9

  const toggle = u => {
    if (!u) return
    const s = new Set(selected)
    s.has(u.id) ? s.delete(u.id) : s.add(u.id)
    setSelected(s)
  }

  // [NEW 2026-06-30] 전체선택 — 범위 = 현재 필터/검색 결과(currentList). 검색어 없으면 전체.
  const allSelected = currentList.length > 0 && currentList.every(u => selected.has(u.id))
  const toggleAll = () => {
    const s = new Set(selected)
    if (allSelected) currentList.forEach(u => s.delete(u.id))
    else currentList.forEach(u => s.add(u.id))
    setSelected(s)
  }

  const submit = async () => {
    if (!selected.size) return
    setSubmitting(true)
    await onAdd([...selected])
    setSubmitting(false)
  }

  return (
    <div style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.5)',
      display:'flex', alignItems:'flex-start', justifyContent:'center', padding:'40px 20px' }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ background:'#fff', borderRadius:16, width:'100%', maxWidth:420,
        maxHeight:'82vh', display:'flex', flexDirection:'column', boxShadow:'0 12px 40px rgba(0,0,0,0.2)' }}>

        {/* 헤더 — [통일 2026-06-08] 친구추가 헤더 스타일 (밝은 헤더 + 아이콘박스) */}
        <div style={{ padding:'14px 16px 12px', borderBottom:'1px solid #edf0f4',
          borderRadius:'16px 16px 0 0', display:'flex', alignItems:'center', gap:10, flexShrink:0, background:'#fff' }}>
          <div style={{ width:32, height:32, borderRadius:8, background:'#e8f0fc',
            display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
            <UserPlus2 size={16} color="#1e40af" strokeWidth={2.2} />
          </div>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:13, fontWeight:600, color:'#1a2433' }}>멤버 추가</div>
            <div style={{ fontSize:10, color:'#8d9baa', marginTop:1 }}>대화방에 멤버 추가</div>
          </div>
          <button onClick={onClose} aria-label="닫기"
            style={{ width:26, height:26, border:'none', borderRadius:7, background:'transparent',
              cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}
            onMouseEnter={e => e.currentTarget.style.background='#f0f0f0'}
            onMouseLeave={e => e.currentTarget.style.background='transparent'}>
            <X size={14} color="#8d9baa"/>
          </button>
        </div>

        {/* 본문 — 쪽지 주소록 팝업(NoteModal)과 동일: 검색 → 회사 드롭다운 → 선택칩 → 목록 */}
        <div style={{ flex:1, overflowY:'auto', padding:'12px 10px', display:'flex', flexDirection:'column', gap:8 }}>

          {/* 검색 */}
          <div style={{ display:'flex', alignItems:'center', gap:6,
            border: searchFocused ? '1px solid #2563eb' : '1px solid #dce1e8',
            borderRadius:9, padding:'7px 10px', background:'#fff',
            boxShadow: searchFocused ? '0 0 0 3px rgba(37,99,235,0.08)' : 'none',
            transition:'border-color .15s, box-shadow .15s' }}>
            <Search size={13} style={{ color:'#8d9baa', flexShrink:0 }} />
            <input value={q} onChange={e => setQ(e.target.value)} autoFocus
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              placeholder="이름 또는 회사 검색..."
              style={{ flex:1, border:'none', background:'none', fontSize:12, outline:'none', color:'#1a2433', fontFamily:'inherit' }} />
            {q && (
              <button onClick={() => setQ('')} style={{ border:'none', background:'none', cursor:'pointer', padding:0, display:'flex' }}>
                <X size={12} style={{ color:'#8d9baa' }} />
              </button>
            )}
          </div>

          {/* 회사 필터 드롭다운 */}
          <div style={{ position:'relative' }} ref={dropRef}>
            <button onClick={() => setDropOpen(v => !v)}
              style={{ width:'100%', display:'flex', justifyContent:'space-between', alignItems:'center',
                padding:'8px 12px', border:'1px solid #dce1e8', borderRadius:9, background:'#f0f2f5',
                fontSize:13, color:'#1a2433', cursor:'pointer', fontFamily:'inherit', fontWeight:500 }}>
              <span>{selectedLabel}</span>
              <ChevronDown size={14} style={{ color:'#8d9baa', transform: dropOpen ? 'rotate(180deg)' : 'none', transition:'transform .15s' }} />
            </button>
            {dropOpen && (
              <div style={{ position:'absolute', top:'100%', left:0, right:0, zIndex:200,
                background:'#fff', border:'1px solid #dce1e8', borderRadius:9, marginTop:3,
                maxHeight:180, overflowY:'auto', boxShadow:'0 4px 16px rgba(0,0,0,0.12)' }}>
                {allTenants.map(t => (
                  <div key={t.id} onClick={() => { setSelTenantId(t.id); setDropOpen(false); setQ('') }}
                    style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
                      padding:'9px 12px', fontSize:13, cursor:'pointer',
                      background: t.id === selTenantId ? '#dbeafe' : '#fff',
                      color: t.id === selTenantId ? '#1e3a8a' : '#1a2433',
                      fontWeight: t.id === selTenantId ? 700 : 400, borderBottom:'1px solid #f0f2f5' }}>
                    <span>{t.name}</span>
                    {(t.type === 'tenant' || t.type === 'global') && <span style={{ fontSize:9, color:'#c07030', fontWeight:600 }}>ERP</span>}
                    {t.type === 'partner' && <span style={{ fontSize:9, color:'#166534', fontWeight:600, background:'#f0fdf4', padding:'1px 5px', borderRadius:4 }}>파트너</span>}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 선택된 멤버 칩 */}
          {selectedUsers.length > 0 && (
            <div>
              <div style={{ fontSize:11, fontWeight:700, color:'#8d9baa', marginBottom:5 }}>선택됨 {selectedUsers.length}명</div>
              {/* [FIX 2026-06-30] 선택칩 2행 고정 + 초과 시 스크롤 */}
              <div style={{ display:'flex', flexWrap:'wrap', gap:5, maxHeight:54, overflowY:'auto' }}>
                {selectedUsers.map(u => (
                  <span key={u.id} onClick={() => toggle(u)}
                    style={{ display:'flex', alignItems:'center', gap:3, padding:'3px 8px',
                      background:'#dbeafe', color:'#1e3a8a', borderRadius:10, fontSize:11, fontWeight:600, cursor:'pointer' }}>
                    {getDisplayName(u)} <X size={10} />
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* 전체선택 헤더 — [NEW 2026-06-30] 회색 띠 + 원형 체크. 범위=현재 필터 결과 */}
          {!loading && currentList.length > 0 && (
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
              padding:'7px 8px', background:'#f0f2f5', borderRadius:8 }}>
              <span style={{ fontSize:12, color:'#6b7787' }}>선택 {selected.size} · 전체 {currentList.length}명</span>
              <button onClick={toggleAll}
                style={{ display:'flex', alignItems:'center', gap:7, border:'none', background:'none',
                  cursor:'pointer', fontSize:12, color:'#6b7787', fontFamily:'inherit', padding:0 }}>
                전체선택
                <span style={{ width:18, height:18, borderRadius:'50%', flexShrink:0,
                  display:'flex', alignItems:'center', justifyContent:'center',
                  background: allSelected ? '#2455a4' : '#fff',
                  border: allSelected ? 'none' : '1.5px solid #c2cad4' }}>
                  {allSelected && <Check size={12} style={{ color:'#fff' }} />}
                </span>
              </button>
            </div>
          )}

          {/* 사용자 목록 */}
          <div>
            {loading
              ? <div style={{ textAlign:'center', color:'#b0bac4', fontSize:12, padding:'24px 0' }}>불러오는 중...</div>
              : currentList.length === 0
              ? <div style={{ textAlign:'center', color:'#b0bac4', fontSize:12, padding:'24px 0' }}>{q ? '검색 결과 없음' : '추가 가능한 멤버가 없습니다'}</div>
              : currentList.map(u => {
                  const isSel     = selected.has(u.id)
                  const isPartner = isPartnerUser(u)
                  return (
                    <button key={u.id} onClick={() => toggle(u)}
                      style={{ width:'100%', display:'flex', alignItems:'center', gap:10, padding:'9px 6px',
                        background: isSel ? '#f0f4ff' : 'none', border:'none', borderRadius:10,
                        cursor:'pointer', textAlign:'left', borderBottom:'1px solid #f4f5f7', fontFamily:'inherit' }}
                      onMouseEnter={e => { if (!isSel) e.currentTarget.style.background = '#f4f5f7' }}
                      onMouseLeave={e => { if (!isSel) e.currentTarget.style.background = 'none' }}>
                      {/* [NEW 2026-06-30] 좌측 원형 체크 — 선택=파란채움+흰체크 / 미선택=회색 테두리 원 */}
                      <span style={{ width:18, height:18, borderRadius:'50%', flexShrink:0,
                        display:'flex', alignItems:'center', justifyContent:'center',
                        background: isSel ? '#2455a4' : '#fff',
                        border: isSel ? 'none' : '1.5px solid #c2cad4' }}>
                        {isSel && <Check size={12} style={{ color:'#fff' }} />}
                      </span>
                      <Avatar user={u} size={8} keepColor />{/* [통일 2026-06-30] 행 아바타 32px (size 8×4) */}
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ fontSize:13, fontWeight:600, color:'#1a2433' }}>{getDisplayName(u)}</div>
                        <div style={{ fontSize:11, color:'#8d9baa', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{u.tenantName || ''}</div>
                      </div>
                      <span style={{ fontSize:10, fontWeight:600, padding:'2px 6px', borderRadius:8, flexShrink:0,
                        background: isPartner ? '#e8f5ee' : '#fff0e8',
                        color:      isPartner ? '#27863a' : '#c07030' }}>
                        {isPartner ? '파트너' : 'ERP'}
                      </span>
                    </button>
                  )
                })
            }
          </div>
        </div>

        {/* 하단 버튼 — [통일 2026-06-30] [닫기][멤버 추가 (N)] */}
        <div style={{ padding:'10px 12px', borderTop:'1px solid #edf0f4', flexShrink:0, display:'flex', gap:8 }}>
          <button onClick={onClose}
            style={{ flex:1, padding:'10px', borderRadius:10, background:'#fff',
              color:'#5f6b7a', border:'1px solid #d8dee6', fontSize:13, fontWeight:600,
              cursor:'pointer', fontFamily:'inherit' }}>
            닫기
          </button>
          <button onClick={submit} disabled={selected.size === 0 || submitting}
            style={{ flex:2, padding:'10px', border:'none', borderRadius:10,
              background: selected.size > 0 ? '#2455a4' : '#b0bac4',
              color:'#fff', fontSize:13, fontWeight:700,
              cursor: selected.size > 0 ? 'pointer' : 'default', fontFamily:'inherit' }}>
            {submitting ? '추가 중...' : `멤버 추가${selected.size > 0 ? ` (${selected.size})` : ''}`}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── 단체방 만들기 모달 ────────────────────────────
// [REDESIGN 2026-07-12] UI 테마 적용 —
//   기존엔 하드코딩 색상(#fff / #8d9baa / #dce1e8 / #2455a4)이라 다크테마·다른 모달과 겉돌았다.
//   → 친구 추가 패널과 동일한 언어: 아이콘 뱃지 + 제목 + X 헤더, CSS 변수 기반 색,
//     알약(pill) 버튼. 배경 클릭 / X / ESC 로 닫힘.
export default function GroupModal({ onClose, onCreate, mode = 'modal' }) {
  // [FIX 2026-07-12] mode='panel' 지원 —
  //   ChatPage 는 이미 mode="panel" 을 넘기는데 GroupModal 이 무시하고 중앙 모달로 그려서
  //   '1:1 대화'(DirectModal=패널)와 위치가 달랐다. → 동일한 좌상단 패널 위치로 통일.
  const isPanel = mode === 'panel'
  const [name,      setName]      = useState('')
  const [nameError, setNameError] = useState('')

  // [NEW 2026-07-12] ESC 로 닫기
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const submit = () => {
    const trimmed = name.trim()
    if (!trimmed) { setNameError('그룹방 이름을 입력해주세요'); return }
    if (typeof onCreate !== 'function') return
    setNameError('')
    onCreate(trimmed, [], 'tenant')
  }

  const canSubmit = !!name.trim()

  const body = (
      <div style={isPanel ? {
        // 패널 모드 — ChatPage 패널 컨테이너가 위치/그림자 담당 (1:1 대화와 동일 좌표)
        flex:1, display:'flex', flexDirection:'column', overflow:'hidden',
        background:'var(--bg-surface, #fff)',
      } : {
        background:'var(--bg-surface, #fff)', borderRadius:14, width:'100%', maxWidth:360,
        display:'flex', flexDirection:'column', boxShadow:'0 20px 50px rgba(0,0,0,0.25)',
        overflow:'hidden',
      }}>

        {/* 헤더 — 친구 추가 패널과 동일 구성 */}
        <div style={{
          padding:'14px 16px 12px', borderBottom:'1px solid var(--border-s)',
          display:'flex', alignItems:'center', gap:10,
        }}>
          <div style={{
            width:32, height:32, borderRadius:8, background:'#e8f0fc',
            display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
          }}>
            <UserPlus2 size={16} color="#1e40af" strokeWidth={2.2} />
          </div>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:13, fontWeight:600, color:'var(--text-1)' }}>그룹방 만들기</div>
          </div>
          <button onClick={onClose} aria-label="닫기"
            style={{ width:26, height:26, border:'none', borderRadius:7, background:'transparent',
              cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}
            onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg,#f0f0f0)'}
            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
            <X size={14} color="var(--text-3)" />
          </button>
        </div>

        {/* 바디 */}
        <div style={{ padding:'16px' }}>
          <div style={{ fontSize:11.5, color:'var(--text-3)', marginBottom:7 }}>그룹방 이름을 입력하세요</div>
          <input
            value={name}
            onChange={e => { setName(e.target.value); if (e.target.value.trim()) setNameError('') }}
            onKeyDown={e => e.key === 'Enter' && submit()}
            placeholder="그룹방 이름 (필수)"
            autoFocus
            style={{
              width:'100%', boxSizing:'border-box', padding:'10px 12px',
              border: nameError ? '1.5px solid #dc2626' : '1px solid var(--border-s)',
              borderRadius:9, fontSize:13, outline:'none',
              color:'var(--text-1)', background:'var(--bg-input, #f7f8fa)',
              fontFamily:'inherit',
            }}
          />
          {nameError && (
            <div style={{ fontSize:11, color:'#dc2626', marginTop:5, marginLeft:2 }}>⚠ {nameError}</div>
          )}
          <div style={{ fontSize:11, color:'var(--text-4, #b0bac4)', marginTop:8 }}>
            멤버는 방 생성 후 초대할 수 있습니다
          </div>
        </div>

        {/* 푸터 — 알약 버튼 */}
        <div style={{ padding:'0 16px 16px', display:'flex', gap:8 }}>
          <button onClick={onClose}
            style={{
              flex:1, padding:'9px', borderRadius:20, fontSize:12.5, fontWeight:600,
              border:'1px solid var(--border-s)', background:'transparent',
              color:'var(--text-2)', cursor:'pointer', fontFamily:'inherit',
            }}
            onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg,#f6f7f9)'}
            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
            취소
          </button>
          <button onClick={submit} disabled={!canSubmit}
            style={{
              flex:2, padding:'9px', borderRadius:20, fontSize:12.5, fontWeight:700,
              border:`1px solid ${canSubmit ? '#1e40af' : 'var(--border-s)'}`,
              background: canSubmit ? '#1e40af' : 'transparent',
              color: canSubmit ? '#fff' : 'var(--text-4, #cbd5e1)',
              cursor: canSubmit ? 'pointer' : 'default', fontFamily:'inherit',
              transition:'background .15s, color .15s',
            }}>
            그룹방 만들기
          </button>
        </div>

      </div>
  )

  if (isPanel) return body

  return (
    <div style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.5)',
      display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      {body}
    </div>
  )
}
