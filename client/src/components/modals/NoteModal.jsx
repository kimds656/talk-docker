// 경로: src/components/modals/NoteModal.jsx
// 기능: 쪽지 메인 화면 — 폴더별 목록 + 툴바 + 상세/작성 팝업을 한 컴포넌트에서 관리
//
// ── 구성 ──────────────────────────────────────────────────────
//   NoteModal      목록 + 툴바 + 팝업 전환의 컨테이너 (이 파일의 default export)
//   NoteList       box 값에 따라 /notes/* 를 호출해 행을 그리는 목록 (내부 정의)
//   DetailPopup    쪽지 상세 — 읽음 처리·답장·전달·삭제
//   ComposePopup   새쪽지/답장/전달/내게쓰기 작성
//   InviteBox      초대 보낸함/받은함 (별도 파일 — 데이터 구조가 쪽지와 다름)
//
// ── box 값 (좌측 NoteSubNav 와 1:1 대응) ──────────────────────
//   all        전체 (inbox + sent 병합, id 중복 제거)
//   inbox      받은함        sent    보낸함
//   receipt    수신확인      self    내게쓰기함
//   starred    중요함        unread  안읽음        attach  첨부파일
//   inviteSent 초대 보낸함   inviteRecv 초대 받은함   ← InviteBox 로 위임
//
// ── 경고 ──────────────────────────────────────────────────────
// [경고 1] 조기 return 은 반드시 모든 훅 호출 이후에 둘 것.
//   초대함(1338줄)·compose(1345줄) 분기는 useState/useEffect/useCallback 이
//   전부 끝난 뒤에 위치한다. 이 위로 올리면 훅 호출 순서가 렌더마다 달라져
//   "Rendered fewer hooks than expected" 로 화면 전체가 죽는다.
//
// [경고 2] box 를 새로 추가하면 다음 4곳을 함께 고쳐야 한다.
//   ① NoteList.load()  ② TITLE_MAP  ③ MainSidebar.jsx 의 ITEMS 배열
//   ④ MainSidebar.jsx 의 fetchCounts (카운트 미갱신 시 배지가 0 으로 고정됨)
//
// [경고 3] isSentBox 에 self(내게쓰기) 를 넣지 말 것.
//   내게쓰기도 읽음 처리·미읽음 배지 대상이라, 포함시키면 배지가 영구히 남는다.
//
// [경고 4] onCountChange 는 NoteList 내부 load() 완료 시점에만 호출된다.
//   초대함은 NoteList 를 거치지 않으므로 카운트가 올라오지 않는다.
//   초대 카운트는 MainSidebar.fetchCounts 가 직접 API 를 조회해 채운다.
//
// ── 변경 이력 ─────────────────────────────────────────────────
// v11  내부 사이드바 제거 (MainSidebar.jsx NoteSubNav 가 담당)
//      읽음 처리: 서버 호출 후 로컬 state 유지 → refresh 시 isRead 반영
//      프로필: useStore.users 에서 senderId/receiverId 로 avatarUrl 동기화
//      상세팝업: 보낸사람/받는사람(아바타+이름+회사명) — 새쪽지와 동일 구조
//      미읽음 필터 / 볼드처리 / 발송취소 / ★ 중요함 카운트 동기화
// v12  초대 보낸함·받은함 추가 → InviteBox 로 위임 (파트너 이메일 초대 전용)
import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { useSwipeDown } from '../../hooks/useSwipeDown'
import {
  Star, Trash2, Loader, AlertCircle, Paperclip,
  FileText, Download, Send, X, Plus,
  MailOpen, Forward, CornerUpLeft, PenLine,
  Users, Check, ChevronDown, Search as SearchIcon,
  ArrowLeft,
} from 'lucide-react'
import http, { uploadFile, userAPI } from '../../api'
import useStore from '../../store/useStore'
import InviteBox from './InviteBox'   // [NEW] 초대 보낸함/받은함
import { isGuest as isGuestUser, isPartner as isPartnerHelper } from '../../utils/user'
import Avatar, { avatarBaseColor } from '../ui/Avatar'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { appConfirm } from '../ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업
import { PreviewOpenButton } from '../chat/FileOpenLinks'   // [NEW 2026-12-05] 첨부 '열기' — 화면 안 미리보기

/* ── 날짜 포맷 ── */
// [FIX 시간포맷] 쪽지 시간: 항상 yyyy.MM.dd HH:mm 전체 형식 (오늘/올해 단축 없음)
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
function fmtDate(dt) { return fmtSmart(dt) }
function fmtFull(dt) { return fmtSmart(dt) }

/* ── useStore users에서 userId로 프로필 조회 ── */
function useUserProfile(userId) {
  const { users } = useStore()
  if (!userId) return {}
  const u = (Array.isArray(users) ? users : []).find(u => u.id === userId || String(u.id) === String(userId))
  return u || {}
}

/* ── 아바타: useStore 프로필 우선 ── */
function Av({ name, avatarUrl, size = 26 }) {
  const initials = (name || '?').replace(/\s/g, '').slice(0, 2).toUpperCase()
  const toSrc = v => v
    ? (v.startsWith('data:') || v.startsWith('http') || v.startsWith('/') ? v : `data:image/jpeg;base64,${v}`)
    : null
  const imgSrc = toSrc(avatarUrl)
  if (imgSrc) return (
    <img src={imgSrc} alt={name}
      onError={e => { e.target.style.display = 'none' }}
      style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
    />
  )
  return (
    <div style={{
      width: size, height: size, borderRadius: '50%', background: avatarBaseColor(name),
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: size * 0.38, fontWeight: 700, flexShrink: 0, color: '#ffffff', userSelect: 'none',
    }}>
      {initials}
    </div>
  )
}

/* ══════════════════════════════════════
   AddressBookModal — 주소록 팝업
   GroupModal 선택 UI를 쪽지 받는사람 선택용으로 재활용
══════════════════════════════════════ */
function AddressBookModal({ onClose, onConfirm, already = [] }) {
  const { user, users: storeUsers, mergeUsers } = useStore()
  const [q,           setQ]           = useState('')
  const [selected,    setSelected]    = useState(new Set(already.map(u => u.id).filter(Boolean)))
  const [localUsers,  setLocalUsers]  = useState([])
  const [selTenantId, setSelTenantId] = useState('__all__')
  const [dropOpen,    setDropOpen]    = useState(false)
  const dropRef = useRef(null)
  // [추가] 파트너 유저 별도 상태
  const [partnerUsers, setPartnerUsers] = useState([])

  useEffect(() => {
    // [수정] partner API 추가 호출
    Promise.all([userAPI.list('tenant'), userAPI.list('global'), userAPI.list('partner')])
      .then(([tList, gList, pList]) => {
        const all = [...(Array.isArray(tList) ? tList : []), ...(Array.isArray(gList) ? gList : [])]
        // [FIX 2026-07-14] 알림 발신 전용 계정 제외 — 시스템 알림 계정에는 쪽지를 보낼 수 없다.
        const _notifySender = u => (u.isNotifySender ?? u.is_notify_sender) === true
        // [NEW 2026-07-22] 재정리 #3 — 주소록목록과 동일 규칙을 쪽지 수신자 선택창에도 적용.
        //   비공개 협업 회원은 제외하되, '그대로 유지' 관계(기존 1:1 방 OR 내가 방장으로 초대한
        //   그룹방 멤버)가 있으면 예외적으로 후보에 유지한다. 사내(같은 테넌트)는 제약 없음.
        const _myTenantId = user?.tenantId
        const _rooms = useStore.getState().rooms || []
        const _keepRel = new Set()
        for (const r of _rooms) {
          const mem = (r.members || []).map(String)
          if (r.type === 'direct') { mem.forEach(id => _keepRel.add(id)) }
          else if (r.type === 'group' &&
                   String(r.ownerId ?? r.created_by ?? '') === String(user?.id ?? '')) {
            mem.forEach(id => _keepRel.add(id))
          }
        }
        const _extOk = u => (String(u.tenantId) === String(_myTenantId))
          || ((u.isExternalVisible ?? u.is_external_visible) !== false)
          || _keepRel.has(String(u.id))
        const partners = (Array.isArray(pList) ? pList : []).filter(u => u.id !== user?.id && !_notifySender(u) && _extOk(u))
        mergeUsers?.([...all, ...partners])
        setLocalUsers(all.filter(u => u.id !== user?.id && u.memberType !== 9 && !_notifySender(u) && _extOk(u)))
        setPartnerUsers(partners)
      }).catch(() => {})
  }, [])

  useEffect(() => {
    if (!storeUsers?.length) return
    setLocalUsers(storeUsers.filter(u => u.id !== user?.id && u.memberType !== 9))
  }, [storeUsers])

  useEffect(() => {
    if (!dropOpen) return
    const h = e => { if (dropRef.current && !dropRef.current.contains(e.target)) setDropOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [dropOpen])

  const allTenants = useMemo(() => {
    const tMap = new Map(), gMap = new Map()
    localUsers.forEach(u => {
      if (!u.tenantId) return
      if (u.tenantId === user?.tenantId) tMap.set(u.tenantId, u.tenantName || u.tenantId)
      else if (u.memberType !== 9)       gMap.set(u.tenantId, u.tenantName || u.tenantId)
    })
    const tList = [...tMap.entries()].map(([id, name]) => ({ id, name, type: 'tenant' })).sort((a, b) => a.name.localeCompare(b.name))
    const gList = [...gMap.entries()].map(([id, name]) => ({ id, name, type: 'global' })).sort((a, b) => a.name.localeCompare(b.name))
    return [
      { id: '__all__', name: '전체', type: 'all' },
      ...tList,
      ...gList,
      // [추가] 파트너 필터 항목
      ...(partnerUsers.length > 0 ? [{ id: '__partner__', name: '파트너', type: 'partner' }] : []),
    ]
  }, [localUsers, user, partnerUsers])

  const allUsers = useMemo(() => {
    const seen = new Set()
    return localUsers.filter(u => { if (seen.has(u.id)) return false; seen.add(u.id); return true })
  }, [localUsers])

  const listByTenant = useMemo(() => {
    if (selTenantId === '__all__')     return allUsers
    // [추가] 파트너 필터
    if (selTenantId === '__partner__') return partnerUsers
    return allUsers.filter(u => u.tenantId === selTenantId)
  }, [allUsers, selTenantId, partnerUsers])

  // [FIX 2026-06-30] 이메일 매칭 제거(이름·회사명만) + 이름순(가나다) 정렬, 테넌트 구분 없음
  const filtered = listByTenant
    .filter(u =>
      (u.username || u.name || '').toLowerCase().includes(q.toLowerCase()) ||
      (u.tenantName || '').toLowerCase().includes(q.toLowerCase())
    )
    .slice()
    .sort((a, b) => (a.username || a.name || '').localeCompare((b.username || b.name || ''), 'ko'))

  const toggle = u => {
    if (!u) return
    const s = new Set(selected)
    s.has(u.id) ? s.delete(u.id) : s.add(u.id)
    setSelected(s)
  }

  // [NEW 2026-06-30] 전체선택 — 범위 = 현재 필터/검색 결과(filtered). 검색어 없으면 전체.
  const allSelected = filtered.length > 0 && filtered.every(u => selected.has(u.id))
  const toggleAll = () => {
    const s = new Set(selected)
    if (allSelected) filtered.forEach(u => s.delete(u.id))
    else filtered.forEach(u => s.add(u.id))
    setSelected(s)
  }

  const selectedUsers = [...selected].map(id =>
    allUsers.find(u => u.id === id) || partnerUsers.find(u => u.id === id)
  ).filter(Boolean)
  const isExt = u => u.tenantId !== user?.tenantId
  const selectedLabel = allTenants.find(t => t.id === selTenantId)?.name || '전체'

  const handleConfirm = () => {
    if (selectedUsers.length === 0) return
    onConfirm(selectedUsers)
    onClose()
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(0,0,0,0.5)',
      display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 60, overflowY: 'auto' }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 420,
        maxHeight: 'calc(100vh - 80px)', display: 'flex', flexDirection: 'column', boxShadow: '0 12px 40px rgba(0,0,0,0.2)', marginBottom: 20 }}>

        {/* 헤더 — [통일 2026-06-08] 친구추가 헤더 스타일 (밝은 헤더 + 아이콘박스) */}
        <div style={{ padding: '14px 16px 12px', borderBottom: '1px solid #edf0f4',
          borderRadius: '16px 16px 0 0', display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0, background: '#fff' }}>
          <div style={{ width: 32, height: 32, borderRadius: 8, background: '#e8f0fc',
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Users size={16} color="#1e40af" strokeWidth={2.2} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#1a2433' }}>주소록</div>
            <div style={{ fontSize: 10, color: '#8d9baa', marginTop: 1 }}>받는 사람 선택</div>
          </div>
          <button onClick={onClose} aria-label="닫기"
            style={{ width: 26, height: 26, border: 'none', borderRadius: 7, background: 'transparent',
              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
            onMouseEnter={e => e.currentTarget.style.background = '#f0f0f0'}
            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
            <X size={14} color="#8d9baa" />
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '12px 10px', display: 'flex', flexDirection: 'column', gap: 8 }}>

          {/* 검색 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, border: '1px solid #dce1e8',
            borderRadius: 9, padding: '7px 10px', background: '#fff' }}>
            <SearchIcon size={13} style={{ color: '#8d9baa', flexShrink: 0 }} />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="이름 또는 회사 검색..."
              autoFocus
              style={{ flex: 1, border: 'none', background: 'none', fontSize: 12, outline: 'none', color: '#1a2433' }} />
          </div>

          {/* 회사 필터 드롭다운 */}
          <div style={{ position: 'relative' }} ref={dropRef}>
            <button onClick={() => setDropOpen(v => !v)}
              style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                padding: '8px 12px', border: '1px solid #dce1e8', borderRadius: 9, background: '#f0f2f5',
                fontSize: 13, color: '#1a2433', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 500 }}>
              <span>{selectedLabel}</span>
              <ChevronDown size={14} style={{ color: '#8d9baa', transform: dropOpen ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
            </button>
            {dropOpen && (
              <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200,
                background: '#fff', border: '1px solid #dce1e8', borderRadius: 9, marginTop: 3,
                maxHeight: 180, overflowY: 'auto', boxShadow: '0 4px 16px rgba(0,0,0,0.12)' }}>
                {allTenants.map(t => (
                  <div key={t.id} onClick={() => { setSelTenantId(t.id); setDropOpen(false); setQ('') }}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      padding: '9px 12px', fontSize: 13, cursor: 'pointer',
                      background: t.id === selTenantId ? '#dbeafe' : '#fff',
                      color: t.id === selTenantId ? '#1e3a8a' : '#1a2433',
                      fontWeight: t.id === selTenantId ? 700 : 400, borderBottom: '1px solid #f0f2f5' }}>
                    <span>{t.name}</span>
                    {/* [FIX 2026-05-08] 사내·ERP 모두 'ERP' 한 가지 라벨로 통일 */}
                    {t.type === 'tenant' && <span style={{ fontSize: 9, color: '#c07030', fontWeight: 600 }}>ERP</span>}
                    {t.type === 'global' && <span style={{ fontSize: 9, color: '#c07030', fontWeight: 600 }}>ERP</span>}
                    {t.type === 'partner' && <span style={{ fontSize: 9, color: '#166534', fontWeight: 600, background: '#f0fdf4', padding: '1px 5px', borderRadius: 4 }}>파트너</span>}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 선택된 사람 칩 */}
          {selectedUsers.length > 0 && (
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#8d9baa', marginBottom: 5 }}>선택됨 {selectedUsers.length}명</div>
              {/* [FIX 2026-06-30] 선택칩 2행 고정 + 초과 시 스크롤 */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, maxHeight: 54, overflowY: 'auto' }}>
                {selectedUsers.map(u => (
                  <span key={u.id} onClick={() => toggle(u)}
                    style={{ display: 'flex', alignItems: 'center', gap: 3, padding: '3px 8px',
                      background: '#dbeafe', color: '#1e3a8a', borderRadius: 10, fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
                    {u.username || u.name || ''} <X size={10} />
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* 전체선택 헤더 — [NEW 2026-06-30] 회색 띠 + 원형 체크. 범위=현재 필터 결과 */}
          {filtered.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '7px 8px', background: '#f0f2f5', borderRadius: 8, marginBottom: 4 }}>
              <span style={{ fontSize: 12, color: '#6b7787' }}>선택 {selected.size} · 전체 {filtered.length}명</span>
              <button onClick={toggleAll}
                style={{ display: 'flex', alignItems: 'center', gap: 7, border: 'none', background: 'none',
                  cursor: 'pointer', fontSize: 12, color: '#6b7787', fontFamily: 'inherit', padding: 0 }}>
                전체선택
                <span style={{ width: 18, height: 18, borderRadius: '50%', flexShrink: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: allSelected ? '#2455a4' : '#fff',
                  border: allSelected ? 'none' : '1.5px solid #c2cad4' }}>
                  {allSelected && <Check size={12} style={{ color: '#fff' }} />}
                </span>
              </button>
            </div>
          )}

          {/* 사용자 목록 */}
          <div>
            {filtered.length === 0
              ? <div style={{ textAlign: 'center', color: '#b0bac4', fontSize: 12, padding: '24px 0' }}>검색 결과 없음</div>
              : filtered.map(u => {
                  const isSel    = selected.has(u.id)
                  const ext      = isExt(u)
                  // [v3 2026-04-28] 외부 사용자 판별 — 파트너(2) + 1회성(9) + partnerUsers 배열
                  //   기존 "memberType===9" 만 잡았으나 v3 에서는 파트너=2, 1회성=9 분리됨
                  // [FIX 2026-06-30] ERP가 파트너로 오표시되던 문제 — partnerUsers 목록 멤버십
                  //   휴리스틱은 파트너 목록이 ERP를 포함하면 오판한다. memberType(권위 기준)만 사용.
                  const isPartner = isPartnerHelper(u) || isGuestUser(u)
                  return (
                    <button key={u.id} onClick={() => toggle(u)}
                      style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '9px 6px',
                        background: isSel ? '#f0f4ff' : 'none', border: 'none', borderRadius: 10,
                        cursor: 'pointer', textAlign: 'left', borderBottom: '1px solid #f4f5f7', fontFamily: 'inherit' }}
                      onMouseEnter={e => { if (!isSel) e.currentTarget.style.background = '#f4f5f7' }}
                      onMouseLeave={e => { if (!isSel) e.currentTarget.style.background = isSel ? '#f0f4ff' : 'none' }}>
                      {/* [NEW 2026-06-30] 좌측 원형 체크 — 선택=파란채움+흰체크 / 미선택=회색 테두리 원 */}
                      <span style={{ width: 18, height: 18, borderRadius: '50%', flexShrink: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: isSel ? '#2455a4' : '#fff',
                        border: isSel ? 'none' : '1.5px solid #c2cad4' }}>
                        {isSel && <Check size={12} style={{ color: '#fff' }} />}
                      </span>
                      <Avatar user={u} size={8} keepColor />{/* [통일 2026-06-30] 공용 Avatar 32px — 다른 화면과 동일 */}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#1a2433' }}>{u.username || u.name || ''}</div>
                        <div style={{ fontSize: 11, color: '#8d9baa', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.tenantName || ''}</div>
                      </div>
                      <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 8, flexShrink: 0,
                        background: isPartner ? '#e8f5ee' : '#fff0e8',
                        color:      isPartner ? '#27863a' : '#c07030' }}>
                        {/* [FIX 2026-05-08] 사내·ERP 통일 — 모든 ERP 사용자 'ERP' 한 라벨 */}
                        {isPartner ? '파트너' : 'ERP'}
                      </span>
                    </button>
                  )
                })
            }
          </div>
        </div>

        {/* 확인 버튼 — [통일 2026-06-30] [닫기][선택 완료 (N)] */}
        <div style={{ padding: '10px', borderTop: '1px solid #edf0f4', flexShrink: 0, display: 'flex', gap: 8 }}>
          <button onClick={onClose}
            style={{ flex: 1, padding: '10px', background: '#fff', color: '#5f6b7a',
              border: '1px solid #d8dee6', borderRadius: 10, fontSize: 13, fontWeight: 600,
              cursor: 'pointer', fontFamily: 'inherit' }}>
            닫기
          </button>
          <button onClick={handleConfirm} disabled={selectedUsers.length === 0}
            style={{ flex: 2, padding: '10px',
              background: selectedUsers.length > 0 ? '#2455a4' : '#b0bac4',
              color: '#fff', border: 'none', borderRadius: 10, fontSize: 13, fontWeight: 700,
              cursor: selectedUsers.length > 0 ? 'pointer' : 'default', fontFamily: 'inherit' }}>
            선택 완료 {selectedUsers.length > 0 ? `(${selectedUsers.length})` : ''}
          </button>
        </div>
      </div>
    </div>
  )
}

/* ══════════════════════════════════════
   ConfirmDialog
══════════════════════════════════════ */
/* ── Confirm 다이얼로그 ── */
function ConfirmDialog({ message, onConfirm, onCancel }) {
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(0,0,0,.5)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ background: 'var(--bg-surface)', borderRadius: 12, padding: '24px 28px', width: 340, border: '0.5px solid var(--border-s)' }}>
        <div style={{ fontSize: 14, color: 'var(--text-1)', lineHeight: 1.7, marginBottom: 20, whiteSpace: 'pre-wrap' }}>{message}</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={onCancel} style={{ height: 34, padding: '0 18px', border: '0.5px solid var(--border-s)', borderRadius: 8, background: 'var(--bg-page)', fontSize: 13, color: 'var(--text-2)', cursor: 'pointer', fontFamily: 'inherit' }}>취소</button>
          <button onClick={onConfirm} style={{ height: 34, padding: '0 18px', border: 'none', borderRadius: 8, background: 'var(--accent)', fontSize: 13, color: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700 }}>확인</button>
        </div>
      </div>
    </div>
  )
}

/* ── 팝업 오버레이: 오버레이 클릭 닫기 없음 ── */
const PopupOverlay = ({ children, wide, onClose }) => {
  const isMobile = window.innerWidth <= 767
  const { sheetRef, dragHandleProps } = useSwipeDown({ onClose, threshold: 80 })
  return (
    // [5f-mobile] 모바일에서 풀스크린 (bottom sheet → 풀스크린)
    //   기존 92dvh + 위쪽 둥근 모서리 → 100dvh + 모서리 없음, 아래 본체 화면 가림
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: isMobile ? '#fff' : 'rgba(0,0,0,.42)', display: 'flex', alignItems: isMobile ? 'stretch' : 'center', justifyContent: 'center', padding: isMobile ? 0 : 20 }}
      onClick={e => e.target === e.currentTarget && onClose?.()}
      onTouchEnd={e => { if (e.target === e.currentTarget) { e.preventDefault(); onClose?.() } }}>
      <div ref={isMobile ? sheetRef : null} style={{
        background: 'var(--bg-surface)',
        borderRadius: isMobile ? 0 : 12,
        border: isMobile ? 'none' : '0.5px solid var(--border-s)',
        width: isMobile ? '100%' : (wide ? 680 : 560),
        maxHeight: isMobile ? '100dvh' : '88vh',
        height: isMobile ? '100dvh' : undefined,
        display: 'flex', flexDirection: 'column', overflow: 'hidden',
        willChange: isMobile ? 'transform' : undefined,
      }}>
        {/* 모바일에서는 드래그 핸들 제거 — 풀스크린이라 swipe-to-close 의미 없음 */}
        {children}
      </div>
    </div>
  )
}

const PopHead = ({ title, icon: Icon, iconColor, onClose }) => {
  const { isMobile } = useBreakpoint()
  return (
    <div style={{ height: 46, borderBottom: '0.5px solid var(--border-s)', display: 'flex', alignItems: 'center', padding: '0 18px', gap: 10, flexShrink: 0 }}>
      {/* [5e-mobile] 모바일에서는 좌측 + 아이콘 제거하고 ← 뒤로가기 버튼 표시
          데스크탑에서는 기존대로 좌측 컬러 + 아이콘 */}
      {isMobile ? (
        <button onClick={onClose}
          style={{ width:32, height:32, borderRadius:'50%', border:'none',
            background:'transparent', cursor:'pointer',
            display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
            color:'var(--text-1)', WebkitTapHighlightColor:'transparent', marginLeft: -8 }}
          onMouseEnter={e => e.currentTarget.style.background='rgba(0,0,0,.06)'}
          onMouseLeave={e => e.currentTarget.style.background='transparent'}
          aria-label="뒤로가기">
          <ArrowLeft size={20} strokeWidth={2.2} />
        </button>
      ) : (
        Icon && (
          <span style={{ width:24, height:24, borderRadius:6, background: iconColor || 'var(--accent)',
            display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
            <Icon size={14} strokeWidth={2.5} color="#fff" />
          </span>
        )
      )}
      <span style={{ flex: 1, fontSize: 15, fontWeight: 700, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
      {/* 데스크탑에서만 우상단 X 표시 */}
      {!isMobile && (
        <button onClick={onClose}
          style={{ width:28, height:28, borderRadius:'50%', border:'none',
            background:'rgba(0,0,0,.06)', cursor:'pointer',
            display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
            color:'var(--text-2)', WebkitTapHighlightColor:'transparent' }}
          onMouseEnter={e => e.currentTarget.style.background='rgba(0,0,0,.12)'}
          onMouseLeave={e => e.currentTarget.style.background='rgba(0,0,0,.06)'}>
          <X size={13} />
        </button>
      )}
    </div>
  )
}

/* 폼 행 */
const FROW = { borderBottom: '0.5px solid var(--border-s)', display: 'flex', alignItems: 'flex-start', padding: '10px 18px', gap: 12, flexShrink: 0, minHeight: 44 }
const FLBL = { fontSize: 12.5, color: 'var(--text-3)', width: 60, flexShrink: 0, fontWeight: 500, paddingTop: 3 }

/* ══════════════════════════════════════
   NoteList — 1줄 목록
══════════════════════════════════════ */
function NoteList({ box, refresh, checkedIds, onCheck, onCheckAll, onCountChange, onMarkRead, onStarChange, onRowClick, filterUnread, readIds, userId, noteSearch }) {
  const [notes, setNotes] = useState([])
  const [loading, setLoading] = useState(true)
  const { users } = useStore()
  // [FIX ②] self는 isSentBox에서 제거 → 내게쓰기함도 읽음처리/배지 갱신 허용
  const isSentBox = box === 'sent' || box === 'receipt'

  const resolveAvatar = useCallback((userId, fallbackUrl) => {
    const u = (Array.isArray(users) ? users : []).find(u => String(u.id) === String(userId))
    return u?.avatarUrl || fallbackUrl || null
  }, [users])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      let list = []
      if (box === 'all') {
        const [inbox, sent] = await Promise.all([
          http.get('/notes/inbox').catch(() => []),
          http.get('/notes/sent').catch(() => []),
        ])
        const inboxList = (Array.isArray(inbox) ? inbox : []).filter(n => n.senderId !== n.receiverId)
        const sentList  = Array.isArray(sent) ? sent : []
        const ids = new Set(inboxList.map(n => n.id))
        list = [...inboxList, ...sentList.filter(n => !ids.has(n.id))].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      } else if (box === 'starred') {
        const [inbox, sent] = await Promise.all([
          http.get('/notes/inbox').catch(() => []),
          http.get('/notes/sent').catch(() => []),
        ])
        list = [...(Array.isArray(inbox) ? inbox : []), ...(Array.isArray(sent) ? sent : [])]
          .filter(n => n.isStarred)
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      } else if (box === 'attach') {
        // 첨부파일 있는 쪽지: inbox + sent 합산 후 필터
        const [inboxData, sentData] = await Promise.all([
          http.get('/notes/inbox').catch(() => []),
          http.get('/notes/sent').catch(() => []),
        ])
        list = [...(Array.isArray(inboxData) ? inboxData : []), ...(Array.isArray(sentData) ? sentData : [])]
                 .filter(n => n.attachments?.length > 0 || n.fileName)
                 .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      } else {
        const apiBox = (box === 'self' || box === 'unread' || box === 'receipt') ? 'sent' : box
        const d = await http.get(`/notes/${apiBox}`)
        list = Array.isArray(d) ? d : []
        if (box === 'self')    list = list.filter(n => n.recipients?.length === 1 && (n.recipients[0].id === n.senderId || n.recipients[0].username === n.senderName))
        if (box === 'unread')  { const id = await http.get('/notes/inbox').catch(() => []); list = (Array.isArray(id) ? id : []).filter(n => n.senderId !== n.receiverId && !n.isRead) }
        // [FIX 1-A] 수신확인: 전송 직후부터 표시 (미읽음 포함 전체 보낸 쪽지 표시)
        // isRead 상태는 목록 행의 배지로 구분 (미읽음=주황, 일부읽음=노랑, 전부읽음=초록)
        if (box === 'receipt') list = list.filter(n => n.senderId !== n.receiverId)
        if (box === 'inbox')   list = list.filter(n => n.senderId !== n.receiverId)
        if (box === 'sent')    list = list.filter(n => n.senderId !== n.receiverId)
      }
      setNotes(list)
      onCountChange?.(box, list.length)
      onCheckAll?.(list)
    } catch { } finally { setLoading(false) }
  }, [box])

  useEffect(() => { load() }, [load, refresh])

  // readIds: 부모가 즉시 읽음 처리한 ID 세트 → 서버 응답 전에도 UI 즉시 반영
  const effectiveNotes = readIds?.size
    ? notes.map(n => readIds.has(n.id) ? { ...n, isRead: true } : n)
    : notes
  const filtered0 = filterUnread ? effectiveNotes.filter(n => !n.isRead) : effectiveNotes
  const displayed = noteSearch
    ? filtered0.filter(n => {
        const q = noteSearch.toLowerCase()
        return (n.senderName||'').toLowerCase().includes(q)
          || (n.subject||'').toLowerCase().includes(q)
          || (n.content||'').toLowerCase().includes(q)
      })
    : filtered0

  /* [FIX] 읽음 처리 — 내가 수신자인 쪽지만 (다중수신자 지원) */
  function markAsRead(n) {
    // self 박스는 senderId===receiverId → 내가 보낸+받은 쪽지 → 읽음처리 허용
    const isSelfNote = n.senderId === n.receiverId
    if (n.isRead || (isSentBox && !isSelfNote)) return
    if (userId) {
      const inRecipients = n.recipients?.some(r => String(r.id || r.userId) === String(userId))
      const isSingleRx   = n.receiverId && String(n.receiverId) === String(userId)
      if (!inRecipients && !isSingleRx) return
    }
    setNotes(p => p.map(x => x.id === n.id ? { ...x, isRead: true } : x))
    onMarkRead?.(n.id)  // 즉시 카운트 감소
    // 비동기 HTTP 요청 (UI 블로킹 없음)
    http.put('/notes/' + n.id + '/read').catch(() => {
      // 실패 시 롤백
      setNotes(p => p.map(x => x.id === n.id ? { ...x, isRead: false } : x))
    })
  }

  async function toggleStar(e, n) {
    e.stopPropagation()
    const newVal = !n.isStarred
    setNotes(p => p.map(x => x.id === n.id ? { ...x, isStarred: newVal } : x))
    try {
      await http.put(`/notes/${n.id}/star`)
      onStarChange?.(n.id, newVal)
      window.dispatchEvent(new Event('at:note:star'))  // [FIX ①] 사이드바 카운트 즉시 갱신
    } catch { setNotes(p => p.map(x => x.id === n.id ? { ...x, isStarred: n.isStarred } : x)) }
  }

  async function cancelSend(e, n) {
    e.stopPropagation()
    // [FIX 1-B] 이미 읽은 쪽지 발송취소 불가 안내
    const allRead = n.recipients?.every(r => r.isRead)
    if (allRead) {
      window.alert('이미 상대방이 읽은 쪽지는 발송취소가 불가능합니다.')
      return
    }
    if (!await appConfirm('발송을 취소하시겠습니까?\n미읽음 수신자의 받은함에서 즉시 삭제됩니다.')) return
    try {
      await http.delete(`/notes/${n.id}`)
      setNotes(p => p.filter(x => x.id !== n.id))
    } catch { }
  }

  if (loading) return <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Loader size={20} color="var(--text-3)" /></div>
  if (!displayed.length) return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: 'var(--text-3)' }}>
      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
      <span style={{ fontSize: 13 }}>{filterUnread ? '미읽음 쪽지가 없습니다' : '쪽지가 없습니다'}</span>
    </div>
  )

  return (
    <div style={{ flex: 1, overflowY: 'auto' }}>
      {displayed.map(n => {
        const isUnread = !n.isRead && !isSentBox
        const isChecked = checkedIds?.has(n.id) || false
        const displayName = isSentBox
          ? (n.recipients?.map(r => r.username || r.name).join(', ') || n.receiverName || '나')
          : (n.senderName || n.sender?.username || '알 수 없음')
        const isReceipt = box === 'receipt'
        const rcpts = n.recipients || []
        const allRead = rcpts.length > 0 && rcpts.every(r => r.isRead)
        const someRead = rcpts.some(r => r.isRead)
        const readAt = rcpts.find(r => r.isRead)?.readAt || null

        return (
          <div key={n.id}
            onClick={() => {
              // 팝업 즉시 열기 + 읽음처리 비동기 병렬 실행
              onRowClick?.(n)
              if (!n.isRead) markAsRead(n)
            }}
            style={{
              display: 'flex', alignItems: 'center', height: 44,
              padding: '0 16px', gap: 8, cursor: 'pointer',
              borderBottom: '0.5px solid var(--border-s)',
              background: isChecked ? 'var(--accent-light)' : isUnread ? 'var(--bg-surface)' : 'transparent',
              transition: 'background .1s',
            }}
            onMouseEnter={e => { if (!isChecked) e.currentTarget.style.background = 'var(--list-hover-bg)' }}
            onMouseLeave={e => { e.currentTarget.style.background = isChecked ? 'var(--accent-light)' : isUnread ? 'var(--bg-surface)' : 'transparent' }}
          >
            <input type="checkbox" checked={isChecked}
              onClick={e => e.stopPropagation()}
              onChange={e => { e.stopPropagation(); onCheck?.(n.id, e.target.checked) }}
              style={{ width: 14, height: 14, cursor: 'pointer', accentColor: 'var(--accent)', flexShrink: 0 }}
            />
            <button onClick={e => toggleStar(e, n)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, flexShrink: 0, display: 'flex', alignItems: 'center', color: n.isStarred ? '#f59e0b' : 'var(--border-m,#d1d5db)', transition: 'color .1s' }}>
              <Star size={14} fill={n.isStarred ? '#f59e0b' : 'none'} />
            </button>
            <div style={{ width: 6, height: 6, borderRadius: '50%', background: isUnread ? 'var(--accent)' : 'transparent', flexShrink: 0 }} />
            <span style={{ width: 88, flexShrink: 0, fontSize: 13, fontWeight: isUnread ? 700 : 400, color: isUnread ? 'var(--text-1)' : 'var(--text-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {displayName}
            </span>
            <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: isUnread ? 700 : 400, color: isUnread ? 'var(--text-1)' : 'var(--text-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {n.subject || '(제목 없음)'}
            </span>
            {isReceipt && (
              allRead
                ? <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 10, flexShrink: 0, background: '#ecfdf5', color: '#065f46', fontWeight: 600, whiteSpace: 'nowrap' }}>읽음{readAt ? ` ${fmtDate(readAt)}` : ''}</span>
                : someRead
                  ? <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 10, flexShrink: 0, background: '#fef9e7', color: '#854d0e', fontWeight: 600, whiteSpace: 'nowrap' }}>일부읽음</span>
                  : <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 10, flexShrink: 0, background: '#fef3e2', color: '#9a3412', fontWeight: 600, whiteSpace: 'nowrap' }}>미읽음</span>
            )}
            {isReceipt && !allRead && (
              <button onClick={e => cancelSend(e, n)}
                style={{ fontSize: 11, padding: '3px 8px', border: '0.5px solid var(--border-s)', borderRadius: 6, background: 'transparent', color: 'var(--text-3)', cursor: 'pointer', flexShrink: 0, fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
                발송취소
              </button>
            )}
            <span style={{ fontSize: 11.5, color: isUnread ? 'var(--accent)' : 'var(--text-3)', fontWeight: isUnread ? 600 : 400, flexShrink: 0, minWidth: 46, textAlign: 'right', whiteSpace: 'nowrap' }}>
              {fmtDate(n.createdAt)}
            </span>
          </div>
        )
      })}
    </div>
  )
}

/* ══════════════════════════════════════
   DetailPopup — 새쪽지 양식과 동일 구조
   보낸사람 / 받는사람 / 제목 / 내용 (원본 전체)
   프로필: useStore.users 동기화
══════════════════════════════════════ */
function DetailPopup({ note, box, onClose, onReply, onForward, onMarkRead, onStarChange, onRequestConfirm }) {
  // [FIX ②] self는 isSentBox에서 제거 — 답장 버튼 표시 허용
  const isSentBox = box === 'sent' || box === 'receipt'
  const { users } = useStore()
  // [FIX 3] 중요 로컬 state
  const [starred, setStarred] = useState(note.isStarred || false)

  const resolveUser = (id, fallbackName, fallbackAvatar, fallbackTenant) => {
    const u = (Array.isArray(users) ? users : []).find(u => String(u.id) === String(id))
    return {
      name:   u?.username || u?.name || fallbackName || '알 수 없음',
      avatar: u?.avatarUrl || fallbackAvatar || null,
      tenant: u?.tenantName || u?.company || fallbackTenant || '',
    }
  }

  useEffect(() => {
    // [FIX 4] 상세 열기 시 읽음 처리: 전용 PUT /read 엔드포인트 사용
    if (!isSentBox && !note.isRead) {
      http.put('/notes/' + note.id + '/read')
        .then(() => onMarkRead?.(note.id))
        .catch(() => {})
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id])

  const sender = resolveUser(note.senderId, note.senderName, note.senderAvatar, note.senderTenant)

  const rcpts = note.recipients?.length
    ? note.recipients
    : note.receiverName ? [{ id: note.receiverId, username: note.receiverName, tenantName: note.receiverTenant || '' }]
    : []

  const Btn = ({ children, danger, primary, onClick, style: s }) => (
    <button onClick={onClick} style={{ height: 32, padding: '0 14px', border: primary ? 'none' : danger ? '0.5px solid #fca5a5' : '0.5px solid var(--border-s)', borderRadius: 7, background: primary ? 'var(--accent)' : 'var(--bg-surface)', fontSize: 12.5, cursor: 'pointer', color: primary ? '#fff' : danger ? '#b91c1c' : 'var(--text-2)', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 5, ...s }}>
      {children}
    </button>
  )

  // [FIX 추가#5] window.confirm → onRequestConfirm 콜백 (NoteModal ConfirmDialog 재사용)
  async function deleteNote() {
    const ok = onRequestConfirm
      ? await onRequestConfirm('이 쪽지를 삭제하시겠습니까?')
      : await appConfirm('이 쪽지를 삭제하시겠습니까?')
    if (!ok) return
    try { await http.delete(`/notes/${note.id}`); onClose(true) } catch { }
  }

  /* 수신자 프로필 해석 */
  const resolvedRcpts = rcpts.map(r => {
    const u = (Array.isArray(users) ? users : []).find(u => String(u.id) === String(r.id))
    return {
      name:   u?.username || u?.name || r.username || r.name || '',
      avatar: u?.avatarUrl || r.avatarUrl || null,
      tenant: u?.tenantName || u?.company || r.tenantName || r.company || '',
    }
  })

  const PersonChip = ({ name, avatar, tenant }) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <Av name={name} avatarUrl={avatar} size={22} />
      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>{name}</span>
      {tenant && <span style={{ fontSize: 11.5, color: 'var(--text-3)' }}>({tenant})</span>}
    </span>
  )

  // [FIX 2] 상단 PopHead: 쪽지 유형 표시 (제목은 본문 form row에만)
  const boxLabel = box === 'self' ? '내게 쓴 쪽지'
    : box === 'sent' ? '보낸 쪽지'
    : box === 'receipt' ? '수신확인'
    : '받은 쪽지'

  return (
    <PopupOverlay onClose={onClose}>
      <PopHead title={boxLabel} onClose={() => onClose(false)} />

      {/* 보낸사람 */}
      <div style={{ ...FROW, alignItems: 'center' }}>
        <span style={FLBL}>보낸사람</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
          <PersonChip name={sender.name} avatar={sender.avatar} tenant={sender.tenant} />
          <span style={{ fontSize: 11.5, color: 'var(--text-3)', marginLeft: 'auto', whiteSpace: 'nowrap' }}>{fmtFull(note.createdAt)}</span>
        </div>
      </div>

      {/* 받는사람 */}
      {resolvedRcpts.length > 0 && (
        <div style={{ ...FROW, alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span style={FLBL}>받는사람</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, flex: 1 }}>
            {resolvedRcpts.map((r, i) => (
              <PersonChip key={i} name={r.name} avatar={r.avatar} tenant={r.tenant} />
            ))}
          </div>
        </div>
      )}

      {/* 제목 */}
      <div style={{ ...FROW, alignItems: 'center' }}>
        <span style={FLBL}>제목</span>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-1)', flex: 1 }}>{note.subject || '(제목 없음)'}</span>
      </div>

      {/* 내용 원본 전체 */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 18px' }}>
        <div style={{ fontSize: 14, color: 'var(--text-1)', lineHeight: 1.9, whiteSpace: 'pre-wrap' }}>
          {note.content || ''}
        </div>
        {note.attachments?.length > 0 && (
          <div style={{ borderTop: '0.5px solid var(--border-s)', paddingTop: 12, marginTop: 16 }}>
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginBottom: 8 }}>첨부파일 {note.attachments.length}개</div>
            {note.attachments.map((a, i) => {
              const fname = a.fileName || a.name || ''
              const ext = fname.split('.').pop().toLowerCase()
              const isImg = /^(png|jpe?g|gif|webp|bmp|svg)$/i.test(ext)
              const fileUrl = a.fileUrl || a.url || ''
              const resolvedUrl = fileUrl.startsWith('/uploads/') ? '/talk' + fileUrl : fileUrl
              const iconColor =
                ext==='xlsx'||ext==='xls' ? '#217346' :
                ext==='docx'||ext==='doc' ? '#2b579a' :
                ext==='pptx'||ext==='ppt'||ext==='pptm' ? '#d24726' :
                ext==='pdf' ? '#e03c31' :
                ext==='zip'||ext==='rar' ? '#f59e0b' : '#6b7280'
              const fmtSize = b => b > 1048576 ? (b/1048576).toFixed(1)+' MB' : b > 1024 ? (b/1024).toFixed(1)+' KB' : (b||0)+' B'
              return (
                <div key={i} style={{ marginBottom: 6 }}>
                  {isImg ? (
                    <a href={resolvedUrl} target="_blank" rel="noreferrer" download={fname}
                      style={{ display:'block', cursor:'pointer' }}>
                      <img src={resolvedUrl} alt={fname}
                        style={{ maxWidth:'100%', maxHeight:200, borderRadius:8,
                          objectFit:'contain', border:'0.5px solid var(--border-s)',
                          display:'block', background:'#f5f5f5' }}
                        onError={e => { e.target.style.opacity='0.4' }} />
                      <div style={{ fontSize:11, color:'var(--text-3)', marginTop:3 }}>{fname}</div>
                    </a>
                  ) : (
                    <a href={resolvedUrl} target="_blank" rel="noreferrer" download={fname}
                      style={{ display:'flex', alignItems:'center', gap:10,
                        padding:'8px 10px 8px 8px', borderRadius:9,
                        border:'0.5px solid var(--border-s)', background:'var(--bg-page)',
                        textDecoration:'none', cursor:'pointer' }}>
                      <div style={{ width:34, height:38, borderRadius:5, background:iconColor,
                        display:'flex', flexDirection:'column', alignItems:'center',
                        justifyContent:'center', flexShrink:0, gap:1 }}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
                          stroke="rgba(255,255,255,.9)" strokeWidth="2" strokeLinecap="round">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                          <polyline points="14 2 14 8 20 8"/>
                        </svg>
                        <span style={{ fontSize:7, color:'#fff', fontWeight:700, letterSpacing:.5 }}>
                          {ext.toUpperCase()}
                        </span>
                      </div>
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ fontSize:12.5, fontWeight:600, color:'var(--text-1)',
                          overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                          {fname}
                        </div>
                        <div style={{ fontSize:11, color:'var(--text-3)', marginTop:2 }}>
                          {a.fileSize ? fmtSize(a.fileSize) : ''} · 클릭해서 다운로드
                          {/* [NEW 2026-12-05] 브라우저: 대화방 첨부 '열기' 와 같은 화면 안 미리보기 */}
                          <PreviewOpenButton name={fname} url={resolvedUrl} size={a.fileSize}
                            style={{ background:'none', border:'none', padding:0, marginLeft:6, cursor:'pointer',
                              fontSize:11, color:'var(--accent)', textDecoration:'underline', textUnderlineOffset:2, fontFamily:'inherit' }} />
                        </div>
                      </div>
                      <Download size={13} color="var(--text-3)" style={{ flexShrink:0 }} />
                    </a>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* 액션 */}
      <div style={{ padding: '10px 18px', borderTop: '0.5px solid var(--border-s)', display: 'flex', gap: 8, background: 'var(--bg-page)', flexShrink: 0 }}>
        {!isSentBox && <Btn primary onClick={() => onReply(note)}><CornerUpLeft size={13} />답장</Btn>}
        <Btn onClick={() => onForward(note)}><Forward size={13} />전달</Btn>
        {/* [FIX 3] 중요: 로컬 state 즉시 반영 + 실패 시 롤백 + 부모 목록 갱신 */}
        <Btn onClick={async () => {
          const next = !starred
          setStarred(next)
          try {
            await http.put(`/notes/${note.id}/star`)
            onStarChange?.()
            window.dispatchEvent(new Event('at:note:star'))  // [FIX ①] 사이드바 카운트 즉시 갱신
          } catch {
            setStarred(!next)
          }
        }} style={{ color: starred ? '#f59e0b' : undefined, borderColor: starred ? '#f59e0b' : undefined }}>
          <Star size={13} fill={starred ? '#f59e0b' : 'none'} color={starred ? '#f59e0b' : 'currentColor'} />
          {starred ? '중요 해제' : '중요'}
        </Btn>
        <Btn danger onClick={deleteNote} style={{ marginLeft: 'auto' }}><Trash2 size={13} />삭제</Btn>
      </div>
    </PopupOverlay>
  )
}

/* ══════════════════════════════════════
   ComposePopup — 새쪽지/답장/전달
══════════════════════════════════════ */
function ComposePopup({ users, initReceivers = [], initSubject = '', initContent = '', initAttachments = [], isReply = false, isSelf = false, isForward = false, isGuest, onClose, onSent, _inlineMode = false }) {
  const { user } = useStore()
  const [receivers,    setReceivers]    = useState(initReceivers)
  const [inputQ,       setInputQ]       = useState('')
  const [dropOpen,     setDropOpen]     = useState(false)
  const [dropIdx,      setDropIdx]      = useState(0)
  const [subject,      setSubject]      = useState(initSubject)
  const [content,      setContent]      = useState(initContent)
  const [attachments,  setAttachments]  = useState(initAttachments)
  const [sending,      setSending]      = useState(false)
  const [err,          setErr]          = useState('')
  const [showAddrBook, setShowAddrBook] = useState(false)   // [FIX 1] 주소록 팝업
  const inputRef    = useRef(null)
  const wrapRef     = useRef(null)
  const fileRef     = useRef(null)
  const dragCounter = useRef(0)
  const [isDragOver, setIsDragOver] = useState(false)

  const allUsers = Array.isArray(users) ? users : []
  const candidates = inputQ.trim() === '' ? [] : allUsers.filter(u => {
    if (u.id === user?.id) return false
    if (receivers.find(r => r.id === u.id)) return false
    const q = inputQ.toLowerCase()
    return u.username?.toLowerCase().includes(q) || (u.tenantName || '').toLowerCase().includes(q)
  }).slice(0, 8)

  useEffect(() => {
    const h = e => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setDropOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])
  useEffect(() => { setDropIdx(0); setDropOpen(candidates.length > 0) }, [candidates.length])

  // ── 클립보드 붙여넣기 (이미지) — 대화창과 동일 방식 ──
  useEffect(() => {
    const onPaste = e => {
      if (!wrapRef.current?.contains(document.activeElement)) return
      const items = Array.from(e.clipboardData?.items || [])
      const imgItem = items.find(i => i.type.startsWith('image/'))
      if (!imgItem) return
      e.preventDefault()
      e.stopPropagation()
      const blob = imgItem.getAsFile()
      if (!blob) return
      const ext  = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg')
      const file = new File([blob], `clipboard_${Date.now()}.${ext}`, { type: blob.type })
      addFiles([file])
    }
    document.addEventListener('paste', onPaste, true)
    return () => document.removeEventListener('paste', onPaste, true)
  }, [])

  const addR = u => { if (!u) return; setReceivers(p => p.find(r => r.id === u.id) ? p : [...p, u]); setInputQ(''); setDropOpen(false); setTimeout(() => inputRef.current?.focus(), 0) }
  const rmR  = id => setReceivers(p => p.filter(r => r.id !== id))
  const onKey = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setDropIdx(i => Math.min(i + 1, candidates.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setDropIdx(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter' && dropOpen && candidates[dropIdx]) { e.preventDefault(); addR(candidates[dropIdx]) }
    else if (e.key === 'Escape') setDropOpen(false)
    else if (e.key === 'Backspace' && inputQ === '' && receivers.length > 0) setReceivers(p => p.slice(0, -1))
  }
  const onFile = async e => {
    const file = e.target.files[0]; if (!file) return
    try { const up = await uploadFile(file); setAttachments(p => [...p, { fileName: file.name, fileSize: file.size, fileUrl: up.url }]) }
    catch { setErr('파일 업로드 실패') } finally { e.target.value = '' }
  }

  const addFiles = async (files) => {
    for (const file of files) {
      try {
        const up = await uploadFile(file)
        setAttachments(p => [...p, { fileName: file.name, fileSize: file.size, fileUrl: up.url }])
      } catch { setErr('파일 업로드 실패: ' + file.name) }
    }
  }
  const onDragEnter = e => {
    e.preventDefault(); e.stopPropagation()
    dragCounter.current += 1
    if (dragCounter.current === 1) setIsDragOver(true)
  }
  const onDragOver  = e => { e.preventDefault(); e.stopPropagation() }
  const onDragLeave = e => {
    e.preventDefault(); e.stopPropagation()
    dragCounter.current -= 1
    if (dragCounter.current === 0) setIsDragOver(false)
  }
  const onDrop = e => {
    e.preventDefault(); e.stopPropagation()
    dragCounter.current = 0; setIsDragOver(false)
    const files = Array.from(e.dataTransfer?.files || [])
    if (files.length) addFiles(files)
  }
  const send = async () => {
    if (isGuest) return setErr('비회원은 쪽지를 보낼 수 없습니다.')
    if (!receivers.length) return setErr('받는 사람을 선택하세요')
    if (!content.trim()) return setErr('내용을 입력하세요')
    setSending(true); setErr('')
    try { await http.post('/notes', { receiverIds: receivers.map(r => r.id), subject, content, attachments }); onSent?.(); onClose() }
    catch (e) { setErr(e.message || '전송 실패'); setSending(false) }
  }

  const toSrc = v => v ? (v.startsWith('data:') || v.startsWith('http') || v.startsWith('/') ? v : `data:image/jpeg;base64,${v}`) : null

  const inner = (
      <div style={{ display:'contents' }}
        onDragEnter={onDragEnter} onDragOver={onDragOver}
        onDragLeave={onDragLeave} onDrop={onDrop}>
      {isDragOver && (
        <div style={{
          position:'absolute', inset:0, zIndex:50,
          background:'rgba(37,99,235,0.08)',
          border:'2px dashed var(--accent,#2563eb)',
          borderRadius:12,
          display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:8,
          pointerEvents:'none',
        }}>
          <Paperclip size={28} color="var(--accent,#2563eb)" />
          <span style={{ fontSize:14, color:'var(--accent,#2563eb)', fontWeight:600 }}>
            파일을 여기에 놓으세요
          </span>
        </div>
      )}
      {/* _inlineMode: FloatingPanel이 이미 헤더 역할 → PopHead 숨김 */}
      {!_inlineMode && (
        <PopHead
          title={isSelf ? '내게 쓰기' : isReply ? '답장' : isForward ? '전달하기' : '새 쪽지'}
          icon={isSelf ? PenLine : isReply ? CornerUpLeft : isForward ? Forward : Plus}
          iconColor={isSelf ? '#8b5cf6' : isReply ? '#10b981' : isForward ? '#0ea5e9' : 'var(--accent)'}
          onClose={onClose}
        />
      )}

      {/* [FIX 1] 주소록 팝업 */}
      {showAddrBook && (
        <AddressBookModal
          already={receivers}
          onClose={() => setShowAddrBook(false)}
          onConfirm={(selected) => {
            // 기존 receivers에 없는 사람만 추가
            setReceivers(prev => {
              const existIds = new Set(prev.map(r => r.id))
              const toAdd = selected.filter(u => !existIds.has(u.id))
              return [...prev, ...toAdd]
            })
          }}
        />
      )}

      {/* 받는사람 */}
      {!isSelf && (
        <div style={{ ...FROW, position: 'relative' }} ref={wrapRef}>
          <span style={FLBL}>받는사람</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, flex: 1, cursor: 'text' }} onClick={() => inputRef.current?.focus()}>
            {receivers.map(r => {
              const nm = r.username || r.name || ''
              const co = r.tenantName || r.company || ''
              const av = toSrc(r.avatarUrl)
              return (
                <span key={r.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 8px 3px 4px', borderRadius: 12, background: 'var(--accent-light)', border: '0.5px solid var(--accent-border)', flexShrink: 0 }}>
                  {av ? <img src={av} alt={nm} onError={e => { e.target.style.display = 'none' }} style={{ width: 18, height: 18, borderRadius: '50%', objectFit: 'cover' }} /> : <Av name={nm} size={18} />}
                  <span style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 600 }}>{nm}</span>
                  {co && <span style={{ fontSize: 11, color: 'var(--text-3)' }}>({co})</span>}
                  <button onClick={() => rmR(r.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', padding: 0, display: 'flex', lineHeight: 1 }}><X size={10} /></button>
                </span>
              )
            })}
            <input ref={inputRef} value={inputQ} onChange={e => setInputQ(e.target.value)} onKeyDown={onKey}
              placeholder={receivers.length ? '' : '이름 또는 회사 검색...'}
              style={{ border: 'none', outline: 'none', fontSize: 13, background: 'transparent', color: 'var(--text-1)', minWidth: 80, maxWidth: 'calc(100% - 44px)', fontFamily: 'inherit' }} />
          </div>
          {dropOpen && candidates.length > 0 && (
            <div style={{ position: 'absolute', top: '100%', left: 18, right: 18, zIndex: 20, background: 'var(--bg-surface)', border: '0.5px solid var(--border-s)', borderRadius: 8, marginTop: 4 }}>
              {candidates.map((u, i) => (
                <div key={u.id} onMouseDown={() => addR(u)} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', cursor: 'pointer', background: i === dropIdx ? 'var(--list-hover-bg)' : 'transparent' }}>
                  <Av name={u.username || u.name || ''} avatarUrl={u.avatarUrl} size={26} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>{u.username || u.name || u.displayName}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-3)' }}>{u.tenantName || ''}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {/* [FIX 1] 주소록 버튼 — 받는사람 행 오른쪽 끝 */}
          <button
            type="button"
            onMouseDown={e => { e.preventDefault(); setShowAddrBook(true) }}
            title="주소록에서 선택"
            style={{
              position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)',
              width: 30, height: 30, borderRadius: 8, border: '0.5px solid var(--border-s)',
              background: 'var(--bg-page)', display: 'flex', alignItems: 'center',
              justifyContent: 'center', cursor: 'pointer', flexShrink: 0, zIndex: 5,
              color: 'var(--accent)',
            }}>
            <Users size={14} />
          </button>
        </div>
      )}

      {/* 제목 */}
      <div style={{ ...FROW, alignItems: 'center' }}>
        <span style={FLBL}>제목</span>
        <input value={subject} onChange={e => setSubject(e.target.value)} placeholder="제목 없음"
          style={{ flex: 1, border: 'none', outline: 'none', fontSize: 14, fontWeight: 600, color: 'var(--text-1)', background: 'transparent', fontFamily: 'inherit' }} />
      </div>

      {err && <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 18px', background: 'rgba(220,38,38,.06)', fontSize: 12, color: '#c62828', flexShrink: 0 }}><AlertCircle size={13} />{err}</div>}

      {/* 내용 */}
      <div style={{ flex: 1, padding: '14px 18px', overflow: 'hidden', position: 'relative' }}>
        <textarea value={content} onChange={e => setContent(e.target.value)} placeholder="쪽지 내용을 입력하세요..."
          onKeyDown={e => { if (e.ctrlKey && e.key === 'Enter') send() }}
          onPaste={e => {
            const items = Array.from(e.clipboardData?.items || [])
            const imgItem = items.find(i => i.type.startsWith('image/'))
            if (!imgItem) return
            e.preventDefault()
            const blob = imgItem.getAsFile()
            if (!blob) return
            const ext  = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg')
            const file = new File([blob], `clipboard_${Date.now()}.${ext}`, { type: blob.type })
            addFiles([file])
          }}
          style={{ width: '100%', height: '100%', minHeight: 200, border: 'none', outline: 'none', fontSize: 14, color: 'var(--text-1)', background: 'transparent', fontFamily: 'inherit', resize: 'none', lineHeight: 1.85 }} />
        {!content && attachments.length === 0 && (
          <div style={{ position: 'absolute', bottom: 10, right: 14, display: 'flex', alignItems: 'center', gap: 4, pointerEvents: 'none' }}>
            <Paperclip size={10} color="var(--text-3)" />
            <span style={{ fontSize: 10.5, color: 'var(--text-3)' }}>이미지 Ctrl+V 붙여넣기 지원</span>
          </div>
        )}
      </div>

      {attachments.length > 0 && (
        <div style={{ padding: '0 18px 8px', flexShrink: 0, maxHeight: 220, overflowY: 'auto' }}>
          <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginBottom: 6 }}>첨부파일 {attachments.length}개</div>
          {attachments.map((a, i) => {
            const fname = a.fileName || a.name || ''
            const ext = fname.split('.').pop().toLowerCase()
            const isImg = /^(png|jpe?g|gif|webp|bmp|svg)$/i.test(ext)
            const fileUrl = a.fileUrl || a.url || ''
            const resolvedUrl = fileUrl.startsWith('/uploads/') ? '/talk' + fileUrl : fileUrl
            const iconColor =
              ext==='xlsx'||ext==='xls' ? '#217346' :
              ext==='docx'||ext==='doc' ? '#2b579a' :
              ext==='pptx'||ext==='ppt'||ext==='pptm' ? '#d24726' :
              ext==='pdf' ? '#e03c31' :
              ext==='zip'||ext==='rar' ? '#f59e0b' : '#6b7280'
            const fmtSize = b => b > 1048576 ? (b/1048576).toFixed(1)+' MB' : b > 1024 ? (b/1024).toFixed(1)+' KB' : (b||0)+' B'
            return (
              <div key={i} style={{ marginBottom: 6, position: 'relative' }}>
                {/* 삭제 버튼 (공통) */}
                <button
                  onClick={() => setAttachments(p => p.filter((_, j) => j !== i))}
                  style={{ position: 'absolute', top: 4, right: 4, zIndex: 1, background: 'rgba(0,0,0,.35)', border: 'none', borderRadius: '50%', width: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0 }}>
                  <X size={10} color="#fff" />
                </button>

                {isImg ? (
                  /* 이미지 미리보기 */
                  <div style={{ borderRadius: 8, border: '0.5px solid var(--border-s)', overflow: 'hidden', background: '#f5f5f5' }}>
                    <img src={resolvedUrl} alt={fname}
                      style={{ maxWidth: '100%', maxHeight: 160, objectFit: 'contain', display: 'block' }}
                      onError={e => { e.target.style.opacity = '0.4' }} />
                    <div style={{ fontSize: 11, color: 'var(--text-3)', padding: '3px 8px 4px' }}>{fname}</div>
                  </div>
                ) : (
                  /* 파일 카드 */
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 36px 7px 8px', borderRadius: 9, border: '0.5px solid var(--border-s)', background: 'var(--bg-page)' }}>
                    <div style={{ width: 34, height: 38, borderRadius: 5, background: iconColor, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexShrink: 0, gap: 1 }}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,.9)" strokeWidth="2" strokeLinecap="round">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                        <polyline points="14 2 14 8 20 8"/>
                      </svg>
                      <span style={{ fontSize: 7, color: '#fff', fontWeight: 700, letterSpacing: .5 }}>{ext.toUpperCase()}</span>
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fname}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>{a.fileSize ? fmtSize(a.fileSize) : ''}</div>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <div style={{ padding: '10px 18px', borderTop: '0.5px solid var(--border-s)', display: 'flex', gap: 8, alignItems: 'center', background: 'var(--bg-page)', flexShrink: 0 }}>
        <button onClick={send} disabled={sending} style={{ height: 33, padding: '0 18px', border: 'none', borderRadius: 8, background: 'var(--accent)', color: '#fff', fontSize: 13, fontWeight: 700, cursor: sending ? 'not-allowed' : 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 6, opacity: sending ? .7 : 1 }}>
          <Send size={13} />{sending ? '전송 중...' : '전송'}
        </button>
        <button onClick={() => fileRef.current?.click()} style={{ height: 33, padding: '0 12px', border: '0.5px solid var(--border-s)', borderRadius: 8, background: 'var(--bg-surface)', fontSize: 12.5, color: 'var(--text-2)', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 5 }}>
          <Paperclip size={13} />첨부파일
        </button>
        <input ref={fileRef} type="file" multiple style={{ display: 'none' }} onChange={async e => { const files = Array.from(e.target.files||[]); if(!files.length) return; await addFiles(files); e.target.value='' }} />
        <span style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--text-3)' }}>Ctrl+Enter 전송</span>
      </div>
      </div>
  )

  if (_inlineMode) {
    return (
      <div style={{ display:'flex', flexDirection:'column', height:'100%', overflow:'hidden', background:'var(--bg-surface)', fontFamily:'inherit' }}>
        {inner}
      </div>
    )
  }

  return (
    <PopupOverlay wide onClose={onClose}>
      {inner}
    </PopupOverlay>
  )
}

/* ══════════════════════════════════════
   메인 NoteModal
   - 내부 사이드바 없음 (Sidebar.jsx NoteSubNav 담당)
   - box prop으로 폴더 전환 수신
══════════════════════════════════════ */
export default function NoteModal({
  onClose, initialCompose, initialNoteId = null,
  initialReceiver = null, initialReceivers = null, initialSelf = false, box = 'inbox', onSent, externalRefresh = 0,
  onDirectAccept = null,   // [NEW] 초대 받은함 수락 핸들러
}) {
  const { users, user, noteReadTick, noteCancelledId, setNoteUnread: storeSetNoteUnread } = useStore()
  // [v3 2026-04-28] 1회성 게스트 판별 — accountType 우선
  //   사양: 1회성은 쪽지 X. 파트너는 가능
  const isGuest  = isGuestUser(user)
  const allUsers = Array.isArray(users) ? users : []

  const [unread,       setUnread]      = useState(0)
  const [refresh,      setRefresh]     = useState(0)
  const [selNote,      setSelNote]     = useState(null)
  const [checkedIds,   setCheckedIds]  = useState(new Set())
  const [notesList,    setNotesList]   = useState([])
  const [boxCounts,    setBoxCounts]   = useState({})
  const [confirmDlg,   setConfirmDlg]  = useState(null)
  const [popup,        setPopup]       = useState(
    // initialSelf는 useEffect에서 user 로드 후 열기 (receivers 빈 채로 열리는 버그 방지)
    (initialCompose && !initialSelf) ? 'compose' : null
  )
  const [composeInit,  setComposeInit] = useState(
    initialCompose && Array.isArray(initialReceivers) && initialReceivers.length
      ? { receivers: initialReceivers }
      : initialCompose && initialReceiver ? { receivers: [initialReceiver] }
    : {}
  )
  const [filterUnread, setFilterUnread]= useState(false)
  const [readIds,       setReadIds]      = useState(new Set()) // 즉시 읽음 반영용
  const [noteSearch,   setNoteSearch]  = useState('')  // 쪽지 목록 검색

  /* box 변경 시 선택 초기화 */
  useEffect(() => { setCheckedIds(new Set()); setNotesList([]); setFilterUnread(false); setReadIds(new Set()); setNoteSearch('') }, [box])

  // 내게쓰기: user 로드 후 receivers 설정 + popup 동시 오픈 (순서 보장)
  useEffect(() => {
    if (initialSelf && user) {
      setComposeInit({ isSelf: true, receivers: [{ id: user.id, username: user.username, avatarUrl: user.avatarUrl }] })
      setPopup('compose')
    }
  }, [initialSelf, user?.id])

  /* [FIX] 외부 이벤트(전송/삭제/탭재클릭) → 현재 탭 목록 즉시 갱신 */
  useEffect(() => {
    if (externalRefresh > 0) setRefresh(v => v + 1)
  }, [externalRefresh])

  /* [FIX 이슈2] 수신자가 읽었을 때 → 수신확인 탭 실시간 갱신 */
  useEffect(() => {
    if (noteReadTick && box === 'receipt') setRefresh(v => v + 1)
  }, [noteReadTick, box])

  /* [FIX 1-C] 발송취소 WS 수신 시 → 받은함/전체 목록에서 해당 쪽지 즉시 제거 */
  useEffect(() => {
    if (!noteCancelledId) return
    // 수신자 입장: inbox/all에서 제거
    if (box === 'inbox' || box === 'all') {
      setRefresh(v => v + 1)
    }
  }, [noteCancelledId, box])

  useEffect(() => {
    http.get('/notes/unread-count').then(r => {
      const count = r.count || 0
      setUnread(count)
      storeSetNoteUnread?.(count)  // 사이드바 배지 즉시 동기화
    }).catch(() => { })
  }, [refresh])

  useEffect(() => {
    if (!initialNoteId) return
    http.get(`/notes/${initialNoteId}`).then(full => { setSelNote(full); setPopup('detail') }).catch(() => { })
  }, [initialNoteId])

  const confirm = msg => new Promise(res =>
    setConfirmDlg({ message: msg, onOk: () => { setConfirmDlg(null); res(true) }, onCancel: () => { setConfirmDlg(null); res(false) } })
  )

  function openCompose(self = false) {
    setComposeInit(self ? { isSelf: true, receivers: user ? [user] : [] } : {})
    setPopup('compose')
  }
  function openReply(note) {
    const replyTo = { id: note.senderId, username: note.senderName, avatarUrl: note.senderAvatar, tenantId: note.senderTenantId, tenantName: note.senderTenant }
    setComposeInit({ receivers: [replyTo], subject: `RE: ${note.subject || ''}`, content: '', isReply: true })
    setPopup('compose')
  }
  function openForward(note) {
    setComposeInit({ receivers: [], subject: `FW: ${note.subject || ''}`, content: `\n\n---\n원본 쪽지\n발신: ${note.senderName || ''}\n날짜: ${fmtFull(note.createdAt)}\n\n${note.content || ''}`, isReply: false, isForward: true, attachments: note.attachments || [] })
    setPopup('compose')
  }

  const TITLE_MAP = { inbox: '받은함', sent: '보낸함', receipt: '수신확인', self: '내게쓰기함', starred: '중요함', unread: '안읽음', all: '전체', attach: '첨부파일 있는 쪽지', inviteSent: '초대 보낸함', inviteRecv: '초대 받은함' }
  const folderTitle = TITLE_MAP[box] || '받은함'
  // [FIX ②] self는 isSentBox에서 제거
  const isSentBox = box === 'sent' || box === 'receipt'

  const Btn = ({ children, onClick, primary, danger, active, style: s }) => (
    <button onClick={onClick} style={{
      height: 30, padding: '0 10px',
      border: primary ? 'none' : danger ? '0.5px solid #fca5a5' : active ? '0.5px solid var(--accent)' : '0.5px solid var(--border-s)',
      borderRadius: 6,
      background: primary ? 'var(--accent)' : active ? 'var(--accent-light)' : 'transparent',
      fontSize: 12, color: primary ? '#fff' : danger ? '#b91c1c' : active ? 'var(--accent)' : 'var(--text-2)',
      cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap', ...s,
    }}>{children}</button>
  )

  // [NEW v12] 초대함 — 삭제/읽음/답장 툴바가 의미 없어 전용 화면으로 조기 반환.
  //   [경고] 이 분기를 위쪽(훅 선언부)으로 옮기면 훅 순서가 깨진다. 위치 고정.
  //   [경고] onDirectAccept 가 없으면 '수락' 버튼이 무반응 — ChatPage 에서 반드시 전달할 것.
  if (box === 'inviteSent' || box === 'inviteRecv') {
    return <InviteBox kind={box === 'inviteSent' ? 'sent' : 'recv'} onAcceptDirect={onDirectAccept} />
  }

  // [FIX 이슈1] compose 전용 모드: 목록/툴바 없이 ComposePopup만 렌더링
  if (popup === 'compose' && initialCompose && !selNote) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden', fontFamily: 'inherit', background: 'transparent' }}>
        {confirmDlg && <ConfirmDialog message={confirmDlg.message} onConfirm={confirmDlg.onOk} onCancel={confirmDlg.onCancel} />}
        <ComposePopup
          users={allUsers}
          initReceivers={composeInit.receivers || []}
          initSubject={composeInit.subject || ''}
          initContent={composeInit.content || ''}
          initAttachments={composeInit.attachments || []}
          isReply={composeInit.isReply || false}
          isSelf={composeInit.isSelf || false}
          isForward={composeInit.isForward || false}
          isGuest={isGuest}
          onClose={() => { setPopup(null); onClose?.() }}
          onSent={() => { setRefresh(v => v + 1); onSent?.() }}
          _inlineMode
        />
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden', fontFamily: 'inherit', background: '#fff' }}>

      {/* ── 팝업 레이어 ── */}
      {confirmDlg && <ConfirmDialog message={confirmDlg.message} onConfirm={confirmDlg.onOk} onCancel={confirmDlg.onCancel} />}
      {popup === 'detail' && selNote && (
        <DetailPopup note={selNote} box={box}
          onClose={deleted => { setPopup(null); if (deleted) setRefresh(v => v + 1) }}
          onReply={n => { setPopup(null); openReply(n) }}
          onForward={n => { setPopup(null); openForward(n) }}
          onMarkRead={() => {
            // 서버에서 정확한 카운트 재조회 → store + UI 동기화
            http.get('/notes/unread-count').then(r => {
              const count = typeof r?.count === 'number' ? r.count : Math.max(0, (unread ?? 0) - 1)
              setUnread(count)
              storeSetNoteUnread?.(count)
            }).catch(() => {
              const count = Math.max(0, (unread ?? 0) - 1)
              setUnread(count)
              storeSetNoteUnread?.(count)
            })
          }}
          onStarChange={() => setRefresh(v => v + 1)}
          onRequestConfirm={confirm}
        />
      )}
      {popup === 'compose' && (
        // [FIX] 목록 위 오버레이 — 완전히 덮어야 이중 타이틀 안 보임
        <div style={{ position:'absolute', inset:0, zIndex:10, background:'var(--bg-surface,#fff)', display:'flex', flexDirection:'column' }}>
          <ComposePopup
            users={allUsers}
            initReceivers={composeInit.receivers || []}
            initSubject={composeInit.subject || ''}
            initContent={composeInit.content || ''}
            initAttachments={composeInit.attachments || []}
            isReply={composeInit.isReply || false}
            isSelf={composeInit.isSelf || false}
            isForward={composeInit.isForward || false}
            isGuest={isGuest}
            onClose={() => setPopup(null)}
            onSent={() => { setRefresh(v => v + 1); onSent?.() }}
          />
        </div>
      )}

      {/* ── 폴더명(좌) + 검색창(우측 1/3) 한 줄 ── */}
      <div style={{ height: 46, borderBottom: '0.5px solid var(--border-s)', display: 'flex', alignItems: 'center', padding: '0 20px', gap: 10, background: '#fff', flexShrink: 0 }}>
        {/* 좌측: 폴더명 + 건수 */}
        <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-1)', whiteSpace: 'nowrap' }}>
          {folderTitle}
        </span>
        <span style={{ fontSize: 11, color: 'var(--text-3)' }}>
          {notesList.length > 0 ? `${notesList.length}건` : ''}
        </span>
        {/* 스페이서 */}
        <div style={{ flex: 1 }} />
        {/* 우측 1/3: 검색창 */}
        <div style={{ width: '33%', display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 10px', border: '0.5px solid var(--border-s)', borderRadius: 7, background: 'var(--bg-surface)', height: 28, width: '100%', maxWidth: 400 }}>
            <SearchIcon size={11} style={{ color: 'var(--text-3)', flexShrink: 0 }} />
            <input value={noteSearch} onChange={e => setNoteSearch(e.target.value)}
              placeholder={`${folderTitle} 내 검색...`}
              style={{ border: 'none', outline: 'none', fontSize: 12, color: 'var(--text-1)', background: 'transparent', width: '100%', fontFamily: 'inherit' }} />
            {noteSearch && <button onClick={() => setNoteSearch('')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--text-3)', padding: 0, lineHeight: 1, fontSize: 14 }}>×</button>}
          </div>
        </div>
      </div>

      {/* ── 툴바 ── */}
      <div style={{ height: 46, borderBottom: '0.5px solid var(--border-s)', display: 'flex', alignItems: 'center', padding: '0 16px', gap: 7, background: '#fff', flexShrink: 0 }}>
        {/* 전체선택 체크박스 (기존 '전체' h2 대체) */}
        <input type="checkbox"
          checked={notesList.length > 0 && checkedIds.size === notesList.length}
          ref={el => { if (el) el.indeterminate = checkedIds.size > 0 && checkedIds.size < notesList.length }}
          onChange={e => setCheckedIds(e.target.checked ? new Set(notesList.map(n => n.id)) : new Set())}
          title="전체 선택"
          style={{ width: 14, height: 14, cursor: 'pointer', accentColor: 'var(--accent)', flexShrink: 0 }}
        />
        <div style={{ width: .5, height: 16, background: 'var(--border-s)' }} />
        <Btn danger onClick={async () => {
          if (!checkedIds.size) return
          if (!await confirm(`선택한 쪽지 ${checkedIds.size}개를 삭제하시겠습니까?`)) return
          try { await Promise.all([...checkedIds].map(id => http.delete(`/notes/${id}`))); setCheckedIds(new Set()); setRefresh(v => v + 1) } catch { }
        }}><Trash2 size={12} />삭제</Btn>
        {/* [FIX 선택읽음] 일괄 읽음: bulk-read API → 즉시 UI 반영 → 서버 동기화 */}
        <Btn onClick={async () => {
          if (!checkedIds.size) return
          // 보낸함/수신확인/내게쓰기는 읽음 처리 불필요 → 안내
          if (isSentBox) return
          const ids = [...checkedIds]
          // [FIX] 선택 항목 중 미읽음 + 내가 수신자인 쪽지만 추출
          // 전체함/중요함에는 보낸 쪽지도 섞여있어 receiver가 다른 사람일 수 있음
          const unreadIds = ids.filter(id => {
            const note = notesList.find(n => n.id === id)
            if (!note) return false
            if (note.isRead) return false
            // receiverId가 나 자신인 경우만 읽음 처리 가능
            if (note.receiverId && String(note.receiverId) !== String(user?.id)) return false
            // senderId === receiverId (내게쓰기)는 제외
            if (note.senderId === note.receiverId) return false
            return true
          })
          if (!unreadIds.length) {
            setCheckedIds(new Set())
            return
          }
          // ① 즉시 UI 반영 (readIds prop으로 NoteList에 전달)
          setReadIds(new Set(unreadIds))
          setCheckedIds(new Set())
          // ② 서버에 bulk-read 요청
          try {
            const result = await http.put('/notes/bulk-read', { ids: unreadIds })
            // 서버가 반환한 실제 미읽음 수로 배지 동기화
            const newCount = typeof result?.unreadCount === 'number'
              ? result.unreadCount
              : Math.max(0, (unread ?? 0) - unreadIds.length)
            setUnread(newCount)
            storeSetNoteUnread?.(newCount)  // 사이드바 배지 실시간 동기화
          } catch {
            // 실패해도 readIds는 유지 (낙관적 업데이트) — 서버와 맞추기 위해 refresh
          } finally {
            // ③ 목록 새로고침 후 readIds 초기화
            setRefresh(v => v + 1)
            setTimeout(() => setReadIds(new Set()), 800)
          }
        }}><MailOpen size={12} />읽음</Btn>
        <Btn onClick={() => {
          if (!checkedIds.size) return
          const note = notesList.find(n => checkedIds.has(n.id))
          if (note) openForward(note)
        }}><Forward size={12} />전달</Btn>
        <Btn onClick={() => {
          if (!checkedIds.size) return
          const note = notesList.find(n => checkedIds.has(n.id))
          if (note) { isSentBox ? openCompose(false) : openReply(note) }
        }}><CornerUpLeft size={12} />답장</Btn>
        {/* [FIX 추가#7] 중요 일괄 토글 */}
        <Btn onClick={async () => {
          if (!checkedIds.size) return
          const ids = [...checkedIds]
          try {
            await Promise.all(ids.map(id => http.put(`/notes/${id}/star`)))
            setCheckedIds(new Set())
            setRefresh(v => v + 1)
          } catch { }
        }}><Star size={12} />중요</Btn>
        {/* 미읽음 필터 */}
        <Btn active={filterUnread} onClick={() => setFilterUnread(v => !v)}>
          <div style={{ width: 7, height: 7, borderRadius: '50%', background: filterUnread ? 'var(--accent)' : 'var(--border-m,#d1d5db)', flexShrink: 0 }} />
          미읽음
        </Btn>
      </div>

      {/* ── 컬럼 헤더 ── */}
      <div style={{ height: 28, borderBottom: '0.5px solid var(--border-s)', background: '#f8f9fc', display: 'flex', alignItems: 'center', padding: '0 16px', gap: 8, flexShrink: 0 }}>
        <span style={{ width: 14, flexShrink: 0 }} />
        {checkedIds.size > 0
          ? <span style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 600 }}>{checkedIds.size}개 선택됨</span>
          : <>
            <span style={{ fontSize: 13, color: 'var(--text-3)', width: 14 }} />
            <span style={{ fontSize: 13, color: 'var(--text-3)', width: 6 }} />
            <span style={{ fontSize: 13, color: 'var(--text-3)', width: 88, flexShrink: 0 }}>{isSentBox ? '받는사람' : '보낸사람'}</span>
            <span style={{ fontSize: 13, color: 'var(--text-3)', flex: 1 }}>제목</span>
            <span style={{ fontSize: 13, color: 'var(--text-3)', width: 46, textAlign: 'right', flexShrink: 0 }}>날짜</span>
          </>
        }
      </div>

      {/* ── 목록 ── */}
      <NoteList
        box={box}
        refresh={refresh}
        checkedIds={checkedIds}
        filterUnread={filterUnread}
        readIds={readIds}
        userId={user?.id}
        noteSearch={noteSearch}
        onCheck={(id, checked) => setCheckedIds(prev => { const next = new Set(prev); checked ? next.add(id) : next.delete(id); return next })}
        onCheckAll={notes => setNotesList(notes)}
        onCountChange={(b, count) => setBoxCounts(prev => ({ ...prev, [b]: count }))}
        onMarkRead={() => {
            // 서버에서 정확한 카운트 재조회 → store + UI 동기화
            http.get('/notes/unread-count').then(r => {
              const count = typeof r?.count === 'number' ? r.count : Math.max(0, (unread ?? 0) - 1)
              setUnread(count)
              storeSetNoteUnread?.(count)
            }).catch(() => {
              const count = Math.max(0, (unread ?? 0) - 1)
              setUnread(count)
              storeSetNoteUnread?.(count)
            })
          }}
        onStarChange={() => setRefresh(v => v + 1)}
        onRowClick={n => { setSelNote(n); setPopup('detail') }}
      />
    </div>
  )
}