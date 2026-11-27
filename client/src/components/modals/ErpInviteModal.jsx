// 경로: client/src/components/modals/ErpInviteModal.jsx
// [v3 2026-05-06] 친구 추가 (친구요청) — 멀티선택 모달
//
// 흐름:
//  1) 마운트 시 GET /api/contact-requests/invitable 로 초대 가능 사용자 목록 로드
//  2) 검색창으로 필터링 (서버측 ILIKE — q 파라미터)
//  3) 체크박스 멀티선택
//  4) 우하단 "초대" 버튼 → POST /api/contact-requests/bulk-invite
//  5) 성공/실패 카운트 토스트 → 모달 닫기 → 부모가 주소록 새로고침

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { avatarBaseColor } from '../ui/Avatar'
import { X, Search, Check, UserPlus2, Send, ArrowLeft, ChevronDown } from 'lucide-react'
import http from '../../api'
import useStore from '../../store/useStore'
import { useBreakpoint } from '../../hooks/useBreakpoint'

const AVATAR_BG = [
  { bg: '#1a4b8a', color: '#c3d9ff' },
  { bg: '#065f46', color: '#6ee7b7' },
  { bg: '#4a1d96', color: '#c4b5fd' },
  { bg: '#7c2d12', color: '#fca5a5' },
  { bg: '#1e3a5f', color: '#93c5fd' },
  { bg: '#713f12', color: '#fde68a' },
]
function avatarStyle(user) {
  // [UNIFY 2026-07-05] 앱 전역 아바타 색과 통일 (user.id 기반)
  return { bg: avatarBaseColor(user), color: '#fff' }
}

function MemberBadge({ memberType }) {
  // [FIX 2026-05-08] 사용자 테넌트 유형 라벨 통일 — 사내/ERP 모두 'ERP'
  //   memberType=1 (ERP, 같은/다른 테넌트 무관) → ERP 오렌지
  //   memberType=2 (파트너) → 녹색
  //   memberType=9 (1회성)  → 노랑
  const mt = Number(memberType)
  const cfg =
    mt === 9 ? { label: '1회성', bg: '#fef3c7', color: '#92400e' } :
    mt === 2 ? { label: '파트너', bg: '#e8f5ee', color: '#27863a' } :
               { label: 'ERP',    bg: '#fff0e8', color: '#c07030' }
  return (
    <span style={{
      fontSize: 9, padding: '1px 5px', borderRadius: 3,
      background: cfg.bg, color: cfg.color, fontWeight: 600,
    }}>
      {cfg.label}
    </span>
  )
}

// [NEW 2026-06-18] 이미 주소록에 있는(연락처/초대중) 멤버 판정
//   서버 invitable 응답이 alreadyAdded(또는 isContact) 플래그를 줘야 동작.
//   검색 결과엔 표시하되 '추가'는 신규(미등록) 대상만 가능.
const isAdded = (u) => !!(u && (u.alreadyAdded === true || u.isContact === true))

export default function ErpInviteModal({ onClose, onInvited, mode = 'modal' }) {
  // [v3 2026-05-07] mode:
  //   'modal' (기본) - 화면 가운데 오버레이 (호환성)
  //   'panel'        - 메인 영역 좌측 상단 고정 (ActionPanel wrapper 안에 사용)
  const isPanel = mode === 'panel'
  const { isMobile } = useBreakpoint()  // [5f-mobile] 모바일에서 ← 헤더 통일
  const [q, setQ]               = useState('')
  const [users, setUsers]       = useState([])
  const [loading, setLoading]   = useState(false)
  const [selected, setSelected] = useState(() => new Set())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError]       = useState(null)
  const debounceRef = useRef(null)
  // [NEW 2026-09-15] 상호주의 안내 — 내가 외부 비공개면 타사 회원이 조회되지 않는다.
  //   서버가 목록에서 제외하므로, 빈 목록을 장애로 오인하지 않도록 이유를 표시한다.
  const meHidden = useStore(st => {
    const me = st.user
    if (!me) return false
    if (Number(me.memberType) === 0 || me.isAdmin === true) return false
    return (me.isExternalVisible === false) || (me.tenantExternalVisible === false)
  })

  // 데이터 로드 (q 변경 시 디바운스 300ms)
  const fetchInvitable = useCallback(async (keyword) => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      if (keyword) params.set('q', keyword)
      params.set('limit', '2000')
      const data = await http.get(`/contact-requests/invitable?${params.toString()}`)
      // [CHANGE 2026-07-22] 재정리 #1 — 친구 추가는 '외부공개(테넌트&사용자)된 멤버'로만 조회 제한.
      //   사내(같은 테넌트)는 서버가 isExternalVisible=true 로 내려주므로 그대로 통과.
      //   isExternalVisible 미제공(구버전 서버) 시 공개로 간주해 기존 동작 유지.
      const list = (Array.isArray(data) ? data : []).filter(u =>
        (u.isExternalVisible ?? u.is_external_visible) !== false
      )
      setUsers(list)
    } catch (e) {
      setError(e?.message || '로딩 실패')
      setUsers([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchInvitable('') }, [fetchInvitable])

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => fetchInvitable(q), 300)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [q, fetchInvitable])

  // 테넌트별 그룹핑 (시각적 정리용)
  const grouped = useMemo(() => {
    const groups = new Map()
    for (const u of users) {
      const key = u.tenantId
      if (!groups.has(key)) {
        groups.set(key, { tenantName: u.tenantName, items: [] })
      }
      groups.get(key).items.push(u)
    }
    return Array.from(groups.values())
  }, [users])

  const toggle = (id) => {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const toggleAll = () => {
    // [FIX 2026-06-30] 범위 = 현재 필터/검색 결과(filteredUsers) 중 추가 가능만. 토글식.
    const selectable = filteredUsers.filter(u => !isAdded(u))
    const allSel = selectable.length > 0 && selectable.every(u => selected.has(u.id))
    setSelected(prev => {
      const next = new Set(prev)
      if (allSel) selectable.forEach(u => next.delete(u.id))
      else selectable.forEach(u => next.add(u.id))
      return next
    })
  }

  // [FIX 2026-05-08 v6] 카카오톡 방식 — 즉시 추가
  //   기존: bulk-invite → 상대방이 알림 메뉴에서 수락 (대기)
  //   변경: bulk-invite → 발신자측 자동 수락 (서버 측 contact_request_id 알면 즉시 accept 가능)
  //         서버 변경 없이 클라이언트만 수정 — 발신자측에서 "친구 등록"을 발신과 동시 완료
  //         양방향 — 상대측은 정보 알림 (별도 카드 없이 자동 추가)
  const submit = async () => {
    if (!selected.size || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const result = await http.post('/contact-requests/bulk-invite', {
        // [NEW 2026-06-18] 이미 주소록에 있는 멤버는 제외하고 신규만 추가
        userIds: Array.from(selected).filter(id => !isAdded(users.find(u => u.id === id))),
        message: undefined, // [변경] 친구추가 메시지 입력 제거
      })

      // [FIX 2026-05-08 v6] 발신측 자동 처리 — 상대 응답 대기 없이 즉시 친구로 등록
      //   서버 응답 구조 다양성 대응 — created / contactRequests / requests / data 등 시도
      //   서버가 자동 수락한 (사내) 케이스는 autoAcceptedCount 로 표시
      const responseObj = result || {}
      const created = Array.isArray(responseObj.created) ? responseObj.created
                    : Array.isArray(responseObj.contactRequests) ? responseObj.contactRequests
                    : Array.isArray(responseObj.requests) ? responseObj.requests
                    : Array.isArray(responseObj.data) ? responseObj.data
                    : []

      // [카카오톡 방식] 발신측 즉시 자동 수락
      if (created.length > 0) {
        await Promise.all(created.map(async (cr) => {
          const crid = cr.id || cr.requestId || cr.contactRequestId || cr.contact_request_id
          if (!crid) return
          try {
            await http.post(`/contact-requests/${crid}/accept`, {})
          } catch (e) {
            console.log('[bulk-invite 자동수락 skip]', crid, e?.response?.status || e?.message)
          }
        }))
      }

      // [v3 2026-05-07] failures (already_pending, already_accepted 등) 도 함께 전달
      onInvited?.({
        successCount: result?.successCount || 0,
        autoAcceptedCount: (result?.autoAcceptedCount || 0) + created.length,
        failureCount: result?.failureCount || 0,
        failures: Array.isArray(result?.failures) ? result.failures : [],
      })
      // [FIX 2026-06-10] 재추가 성공 → 로컬 숨김(삭제) 목록에서도 해제해 주소록 재노출.
      //   (서버 user_hidden_contacts 는 bulk-invite 에서 해제하지만, 웹은 localStorage 숨김도 별도 필터함)
      try {
        const uid = useStore.getState().user?.id || 'anon'
        const key = `at:hiddenContacts:${uid}`
        const cur = JSON.parse(localStorage.getItem(key) || '[]')
        if (Array.isArray(cur) && cur.length) {
          const sel = new Set(Array.from(selected).map(String))
          const next = cur.filter(id => !sel.has(String(id)))
          if (next.length !== cur.length) {
            localStorage.setItem(key, JSON.stringify(next))
            window.dispatchEvent(new CustomEvent('at:hiddenContacts:changed'))
          }
        }
      } catch {}
      // 주소록 갱신 + 모달 닫기
      window.dispatchEvent(new CustomEvent('at:contacts:refresh', {
        detail: {
          inviteSuccess: true,
          newUserIds: Array.from(selected),
        }
      }))
      onClose?.()
    } catch (e) {
      setError(e?.message || '친구 추가 실패')
    } finally {
      setSubmitting(false)
    }
  }

  // [FIX 2026-06-30] 전체선택 판정은 filteredUsers 기준(allInViewSelected)으로 일원화

  // [통일 2026-06-08] 주소록(NoteModal) 스타일 — 회사 드롭다운 필터 + 선택칩
  const [selTenantId, setSelTenantId] = useState('__all__')
  const [dropOpen, setDropOpen] = useState(false)
  const dropRef = useRef(null)
  useEffect(() => {
    if (!dropOpen) return
    const h = e => { if (dropRef.current && !dropRef.current.contains(e.target)) setDropOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [dropOpen])
  const allTenants = useMemo(() => {
    const m = new Map()
    for (const u of users) m.set(u.tenantId, u.tenantName || u.tenantId)
    const list = [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => String(a.name).localeCompare(String(b.name)))
    return [{ id: '__all__', name: '전체' }, ...list]
  }, [users])
  const selectedLabel = allTenants.find(t => t.id === selTenantId)?.name || '전체'
  const filteredUsers = useMemo(
    () => {
      const base = (selTenantId === '__all__' ? users : users.filter(u => u.tenantId === selTenantId))
      // [FIX 2026-06-30] 테넌트 구분 없이 이름순(가나다) 정렬
      return [...base].sort((a, b) =>
        String(a.username || a.name || '').localeCompare(String(b.username || b.name || ''), 'ko'))
    },
    [users, selTenantId],
  )
  // [FIX 2026-06-30] 전체선택 범위 = 현재 필터(드롭다운/검색) 결과 중 추가 가능(신규)만
  const selectableInView = useMemo(() => filteredUsers.filter(u => !isAdded(u)), [filteredUsers])
  const allInViewSelected = selectableInView.length > 0 && selectableInView.every(u => selected.has(u.id))
  const selectedUserObjs = useMemo(() => users.filter(u => selected.has(u.id)), [users, selected])

  // [v3 2026-05-07] panel 모드: wrapper(ActionPanel)가 위치/크기/그림자 처리
  //   여기서는 컨텐츠 본문만 반환 (모달은 호환성용 fallback)
  if (isPanel) {
    return (
      <div style={{
        flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden',
        background: 'var(--bg-surface, #fff)',
      }}>
        {/* ── 헤더 ── [5f-mobile] 모바일: ← 좌측, X 제거 / 데스크톱: 기존 X 유지 */}
        <div style={{
          padding: isMobile ? '10px 12px' : '14px 16px 12px',
          borderBottom: '1px solid var(--border-s)',
          display: 'flex', alignItems: 'center', gap: 10,
          flexShrink: 0,
        }}>
          {isMobile ? (
            <button onClick={onClose}
              aria-label="뒤로가기"
              style={{
                width: 36, height: 36, border: 'none', borderRadius: 8,
                background: 'transparent', cursor: 'pointer', flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                marginLeft: -4,
              }}
              onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg,#f0f0f0)'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
              <ArrowLeft size={20} color="var(--text-1)" />
            </button>
          ) : (
            <div style={{
              width: 32, height: 32, borderRadius: 8,
              background: '#e8f0fc',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              flexShrink: 0,
            }}>
              <UserPlus2 size={16} color="#1e40af" strokeWidth={2.2} />
            </div>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: isMobile ? 15 : 13, fontWeight: 600, color: 'var(--text-1)' }}>친구 추가</div>
          </div>
          {/* 데스크톱에서만 우측 X 버튼 표시 */}
          {!isMobile && (
            <button onClick={onClose}
              aria-label="닫기"
              style={{
                width: 26, height: 26, border: 'none', borderRadius: 7,
                background: 'transparent', cursor: 'pointer', flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}
              onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg,#f0f0f0)'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
              <X size={14} color="var(--text-3)" />
            </button>
          )}
        </div>

        {/* ── 검색 + 전체선택 ── */}
        <div style={{ padding: '10px 16px 4px' }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8,
            background: 'var(--bg-base)', border: '1px solid var(--border-s)',
            borderRadius: 8, padding: '0 10px', height: 32,
          }}>
            <Search size={12} color="var(--text-4)" />
            <input
              autoFocus
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder="이름·회사명"
              style={{
                flex: 1, border: 'none', background: 'transparent', outline: 'none',
                fontSize: 12, color: 'var(--text-1)', fontFamily: 'inherit',
              }}
            />
            {q && (
              <button onClick={() => setQ('')}
                style={{ background:'none', border:'none', cursor:'pointer', display:'flex', padding:0 }}>
                <X size={11} color="var(--text-4)" />
              </button>
            )}
          </div>

          {/* 회사 필터 드롭다운 — 주소록 스타일 */}
          {users.length > 0 && (
            <div style={{ position: 'relative', marginTop: 8 }} ref={dropRef}>
              <button onClick={() => setDropOpen(v => !v)}
                style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  padding: '8px 12px', border: '1px solid var(--border-s)', borderRadius: 9, background: '#f0f2f5',
                  fontSize: 13, color: 'var(--text-1)', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 500 }}>
                <span>{selectedLabel}</span>
                <ChevronDown size={14} style={{ color: 'var(--text-4)', transform: dropOpen ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
              </button>
              {dropOpen && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200,
                  background: 'var(--bg-surface,#fff)', border: '1px solid var(--border-s)', borderRadius: 9, marginTop: 3,
                  maxHeight: 180, overflowY: 'auto', boxShadow: '0 4px 16px rgba(0,0,0,0.12)' }}>
                  {allTenants.map(t => (
                    <div key={t.id} onClick={() => { setSelTenantId(t.id); setDropOpen(false) }}
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        padding: '9px 12px', fontSize: 13, cursor: 'pointer',
                        background: t.id === selTenantId ? '#dbeafe' : 'transparent',
                        color: t.id === selTenantId ? '#1e3a8a' : 'var(--text-1)',
                        fontWeight: t.id === selTenantId ? 700 : 400 }}>
                      <span>{t.name}</span>
                      {t.id !== '__all__' && <span style={{ fontSize: 9, color: '#c07030', fontWeight: 600 }}>ERP</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 선택된 사람 칩 */}
          {selectedUserObjs.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-3)', marginBottom: 5 }}>선택됨 {selectedUserObjs.length}명</div>
              {/* [FIX 2026-06-30] 선택칩 2행 고정 + 초과 시 스크롤 */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, maxHeight: 54, overflowY: 'auto' }}>
                {selectedUserObjs.map(u => (
                  <span key={u.id} onClick={() => toggle(u.id)}
                    style={{ display: 'flex', alignItems: 'center', gap: 3, padding: '3px 8px',
                      background: '#dbeafe', color: '#1e3a8a', borderRadius: 10, fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
                    {u.displayName || u.username} <X size={10} />
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ── 사용자 목록 (스크롤) ── */}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 8px 10px' }}>
          {loading && (
            <div style={{ padding: '30px 0', textAlign: 'center', color: 'var(--text-4)', fontSize: 11 }}>
              로딩 중...
            </div>
          )}
          {!loading && error && (
            <div style={{ padding: '16px', color: '#a00', fontSize: 11, textAlign: 'center' }}>
              {error}
            </div>
          )}
          {!loading && !error && users.length === 0 && (
            <div style={{ padding: '30px 16px', textAlign: 'center', color: 'var(--text-4)', fontSize: 11, lineHeight: 1.6 }}>
              {q
                ? <>"{q}" 결과 없음</>
                : meHidden
                  ? <>내 정보 외부 공개가 꺼져 있어 사내·시스템 계정만 조회됩니다.<br/>환경설정에서 공개로 바꾸면 타사 회원을 찾을 수 있습니다.</>
                  : <>검색 결과가 없습니다.<br/>이미 등록된 사용자이거나 검색 권한이 없습니다.</>}
            </div>
          )}
          {/* 전체선택 헤더 — [NEW 2026-06-30] 회색 띠 + 원형 체크. 범위=현재 필터 결과 */}
          {!loading && !error && filteredUsers.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '7px 8px', margin: '0 0 4px', background: 'var(--bg-base, #f0f2f5)', borderRadius: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--text-3)' }}>선택 {selected.size} · 전체 {filteredUsers.length}명</span>
              <button onClick={toggleAll}
                style={{ display: 'flex', alignItems: 'center', gap: 7, border: 'none', background: 'none',
                  cursor: 'pointer', fontSize: 12, color: 'var(--text-2)', fontFamily: 'inherit', padding: 0 }}>
                전체선택
                <span style={{ width: 18, height: 18, borderRadius: '50%', flexShrink: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: allInViewSelected ? 'var(--accent)' : '#fff',
                  border: allInViewSelected ? 'none' : '1.5px solid var(--text-4)' }}>
                  {allInViewSelected && <Check size={12} color="#fff" strokeWidth={3} />}
                </span>
              </button>
            </div>
          )}
          {!loading && !error && filteredUsers.map(u => {
            const av = avatarStyle(u)
            const added = isAdded(u)               // [NEW] 이미 주소록에 있는 멤버
            const isSelected = selected.has(u.id)
            const isPartner = u.memberType === 2 || u.memberType === 9
            return (
              <button key={u.id} disabled={added} onClick={added ? undefined : () => toggle(u.id)}
                style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '9px 6px',
                  background: isSelected ? '#f0f4ff' : 'transparent', border: 'none', borderRadius: 10,
                  cursor: added ? 'default' : 'pointer', textAlign: 'left', borderBottom: '1px solid #f4f5f7',
                  fontFamily: 'inherit', opacity: added ? 0.55 : 1 }}
                onMouseEnter={e => { if (!added && !isSelected) e.currentTarget.style.background = '#f4f5f7' }}
                onMouseLeave={e => { if (!added) e.currentTarget.style.background = isSelected ? '#f0f4ff' : 'transparent' }}>
                {/* [CHANGE 2026-07-03] 원형 체크 — 항상 표시(내부 테넌트/추가완료 멤버 포함).
                    선택 or 추가완료(added) = 파란 채움 + 흰 체크 / 미선택 = 회색 테두리 원.
                    → 내부 멤버도 다른 테넌트 멤버와 동일 레이아웃(체크된 상태) 유지. */}
                <span style={{ width: 18, height: 18, borderRadius: '50%', flexShrink: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: (isSelected || added) ? '#2455a4' : '#fff',
                  border: (isSelected || added) ? 'none' : '1.5px solid #c2cad4' }}>
                  {(isSelected || added) && <Check size={12} style={{ color: '#fff' }} />}
                </span>
                {u.avatarUrl ? (
                  <img src={u.avatarUrl} alt=""
                    style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
                ) : (
                  <div style={{ width: 32, height: 32, borderRadius: '50%', background: av.bg, color: av.color,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 600, flexShrink: 0 }}>
                    {(u.username || '?').charAt(0)}
                  </div>
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {u.displayName || u.username}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {u.tenantName || ''}
                  </div>
                </div>
                <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 8, flexShrink: 0,
                  background: isPartner ? '#e8f5ee' : '#fff0e8', color: isPartner ? '#27863a' : '#c07030' }}>
                  {isPartner ? '파트너' : 'ERP'}
                </span>
                {added &&
                  <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 8, flexShrink: 0,
                      background: '#eef0f3', color: 'var(--text-3)' }}>추가완료</span>}
              </button>
            )
          })}
        </div>

        {/* ── 초대 버튼 ── */}
        <div style={{
          borderTop: '1px solid var(--border-s)',
          padding: '10px 14px 12px',
          background: 'var(--bg-base)',
          flexShrink: 0,
        }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button onClick={onClose}
              style={{
                flex: 1, height: 34, borderRadius: 8,
                border: '1px solid #d8dee6', background: '#fff',
                color: '#5f6b7a', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                fontFamily: 'inherit',
              }}>
              닫기
            </button>
            <button onClick={submit}
              disabled={!selected.size || submitting}
              style={{
                flex: 2, height: 34, borderRadius: 8,
                border: 'none',
                background: (!selected.size || submitting) ? 'var(--border-s)' : '#1e40af',
                color: (!selected.size || submitting) ? 'var(--text-4)' : '#fff',
                fontSize: 12, fontWeight: 700,
                cursor: (!selected.size || submitting) ? 'not-allowed' : 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                fontFamily: 'inherit',
              }}>
              <Send size={12} strokeWidth={2.4} />
              {submitting ? '추가 중...' : `친구 추가${selected.size > 0 ? ` (${selected.size})` : ''}`}
            </button>
          </div>
        </div>

      </div>
    )
  }

  // ─── 모달 모드 (기본 / 호환) ───────────────
  return (
    <div onClick={onClose}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        zIndex: 1000, padding: 16,
      }}>
      <div onClick={e => e.stopPropagation()}
        style={{
          width: '100%', maxWidth: 540, maxHeight: '85vh',
          background: 'var(--bg-surface, #fff)', borderRadius: 14,
          boxShadow: '0 20px 50px rgba(0,0,0,0.25)',
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
        }}>

        {/* ── 헤더 ── [5f-mobile] 모바일: ← 좌측 / 데스크톱: 기존 X 우측 */}
        <div style={{
          padding: isMobile ? '10px 12px' : '18px 20px 14px',
          borderBottom: '1px solid var(--border-s)',
          display: 'flex', alignItems: 'center', gap: 12,
        }}>
          {isMobile ? (
            <button onClick={onClose}
              aria-label="뒤로가기"
              style={{
                width: 36, height: 36, border: 'none', borderRadius: 8,
                background: 'transparent', cursor: 'pointer', flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                marginLeft: -4,
              }}
              onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg,#f0f0f0)'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
              <ArrowLeft size={20} color="var(--text-1)" />
            </button>
          ) : (
            <div style={{
              width: 38, height: 38, borderRadius: 9,
              background: '#e8f0fc',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              flexShrink: 0,
            }}>
              <UserPlus2 size={18} color="#1e40af" strokeWidth={2.2} />
            </div>
          )}
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-1)' }}>친구 추가</div>
          </div>
          {!isMobile && (
            <button onClick={onClose}
              aria-label="닫기"
              style={{
                width: 30, height: 30, border: 'none', borderRadius: 8,
                background: 'transparent', cursor: 'pointer', flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}
              onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg,#f0f0f0)'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
              <X size={16} color="var(--text-3)" />
            </button>
          )}
        </div>

        {/* ── 검색 + 전체선택 ── */}
        <div style={{ padding: '12px 20px 6px' }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8,
            background: 'var(--bg-base)', border: '1px solid var(--border-s)',
            borderRadius: 9, padding: '0 12px', height: 36,
          }}>
            <Search size={13} color="var(--text-4)" />
            <input
              autoFocus
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder="이름·회사명으로 검색"
              style={{
                flex: 1, border: 'none', background: 'transparent', outline: 'none',
                fontSize: 13, color: 'var(--text-1)', fontFamily: 'inherit',
              }}
            />
            {q && (
              <button onClick={() => setQ('')}
                style={{ background:'none', border:'none', cursor:'pointer', display:'flex', padding:0 }}>
                <X size={12} color="var(--text-4)" />
              </button>
            )}
          </div>

          {users.length > 0 && (
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '7px 8px', margin: '8px 0 4px', fontSize: 12,
              background: 'var(--bg-base, #f0f2f5)', borderRadius: 8,
            }}>
              <span style={{ color: 'var(--text-3)' }}>선택 {selected.size} · 전체 {filteredUsers.length}명</span>
              <button onClick={toggleAll}
                style={{
                  display: 'flex', alignItems: 'center', gap: 7,
                  background: 'none', border: 'none', cursor: 'pointer',
                  color: 'var(--text-2)', fontSize: 12, padding: 0,
                }}>
                전체선택
                <span style={{
                  width: 18, height: 18, borderRadius: '50%',
                  border: allInViewSelected ? 'none' : '1.5px solid var(--text-4)',
                  background: allInViewSelected ? 'var(--accent)' : 'var(--bg-panel, #fff)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  flexShrink: 0,
                }}>
                  {allInViewSelected && <Check size={12} color="#fff" strokeWidth={3} />}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* ── 사용자 목록 (스크롤) ── */}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 12px 12px' }}>
          {loading && (
            <div style={{ padding: '40px 0', textAlign: 'center', color: 'var(--text-4)', fontSize: 12 }}>
              로딩 중...
            </div>
          )}
          {!loading && error && (
            <div style={{ padding: '20px', color: '#a00', fontSize: 12, textAlign: 'center' }}>
              {error}
            </div>
          )}
          {!loading && !error && users.length === 0 && (
            <div style={{ padding: '40px 20px', textAlign: 'center', color: 'var(--text-4)', fontSize: 12, lineHeight: 1.6 }}>
              {q
                ? <>"{q}" 에 해당하는 사용자가 없습니다.</>
                : meHidden
                  ? <>내 정보 외부 공개가 꺼져 있어 사내·시스템 계정만 조회됩니다.<br/>
                      환경설정에서 공개로 바꾸면 타사 회원을 찾을 수 있습니다.</>
                  : <>검색 결과가 없습니다.<br/>
                      이미 초대된 사용자이거나, 협업 정책상 초대가 제한된 그룹입니다.</>}
            </div>
          )}
          {/* [FIX 2026-06-30] 테넌트 그룹 헤더 제거 → 이름순 평면 목록 */}
          {!loading && !error && filteredUsers.map(u => {
                const av = avatarStyle(u)
                const added = isAdded(u)             // [NEW] 이미 주소록에 있는 멤버
                const isSelected = selected.has(u.id)
                return (
                  <div key={u.id}
                    onClick={added ? undefined : () => toggle(u.id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 11,
                      padding: '8px 10px', borderRadius: 8,
                      cursor: added ? 'default' : 'pointer',
                      opacity: added ? 0.55 : 1,
                      background: isSelected ? 'var(--accent-light)' : 'transparent',
                      transition: 'background .1s',
                    }}
                    onMouseEnter={e => { if (!added && !isSelected) e.currentTarget.style.background = 'var(--list-hover-bg,#f5f5f5)' }}
                    onMouseLeave={e => { if (!added) e.currentTarget.style.background = 'transparent' }}>
                    {/* 체크박스 — [FIX 2026-06-30] 원형 */}
                    <span style={{
                      width: 18, height: 18, borderRadius: '50%',
                      border: isSelected ? 'none' : '1.5px solid var(--text-4)',
                      background: isSelected ? 'var(--accent)' : 'var(--bg-panel, #fff)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      flexShrink: 0,
                      transition: 'all .1s',
                    }}>
                      {isSelected && <Check size={12} color="#fff" strokeWidth={3} />}
                    </span>
                    {/* 아바타 */}
                    {u.avatarUrl ? (
                      <img src={u.avatarUrl} alt=""
                        style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
                    ) : (
                      <div style={{
                        width: 32, height: 32, borderRadius: '50%',
                        background: av.bg, color: av.color,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 13, fontWeight: 600, flexShrink: 0,
                      }}>
                        {(u.username || '?').charAt(0)}
                      </div>
                    )}
                    {/* 이름 / 회사 */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {u.displayName || u.username}
                        </span>
                        <MemberBadge memberType={u.memberType} />
                        {added && <span style={{ fontSize: 9, fontWeight: 600, padding: '1px 5px', borderRadius: 6,
                          background: '#eef0f3', color: 'var(--text-3)' }}>추가완료</span>}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {u.tenantName || ''}
                      </div>
                    </div>
                  </div>
                )
              })}
        </div>

        {/* ── 초대 버튼 ── */}
        <div style={{
          borderTop: '1px solid var(--border-s)',
          padding: '12px 20px 14px',
          background: 'var(--bg-base)',
        }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button onClick={onClose}
              style={{
                flex: 1, height: 38, borderRadius: 9,
                border: '1px solid #d8dee6', background: '#fff',
                color: '#5f6b7a', fontSize: 13, fontWeight: 600, cursor: 'pointer',
                fontFamily: 'inherit',
              }}>
              닫기
            </button>
            <button onClick={submit}
              disabled={!selected.size || submitting}
              style={{
                flex: 2, height: 38, borderRadius: 9,
                border: 'none',
                background: (!selected.size || submitting) ? 'var(--border-s)' : '#1e40af',
                color: (!selected.size || submitting) ? 'var(--text-4)' : '#fff',
                fontSize: 13, fontWeight: 700,
                cursor: (!selected.size || submitting) ? 'not-allowed' : 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                fontFamily: 'inherit',
              }}>
              <Send size={14} strokeWidth={2.4} />
              {submitting ? '추가 중...' : `${selected.size > 0 ? selected.size + '명 ' : ''}추가`}
            </button>
          </div>
        </div>

      </div>
    </div>
  )
}
