// 경로: client/src/components/modals/ChatManagePanel.jsx
// 기능: 채팅방 관리 — 우측(메인영역 좌상단) 패널. 친구 추가/정렬 패널과 동일 위치·톤.
//   [NEW 2026-07-12]
//   · 카카오톡 '채팅방 관리'와 동일 — 다중선택 → 읽음(모두 읽음) / 나가기
//   · 즐겨찾기·알림은 대화방 부가기능(우측 패널)과 '즐겨찾기 순' 정렬에서 관리
//   · 기존엔 사이드바 위에 인라인 툴바를 얹어 레이아웃이 깨졌다 → 별도 패널로 분리
//   · 서버: POST /api/rooms/bulk (favorite|unfavorite|mute|unmute|read)
//           나가기는 정책이 얽혀 있어 bulk 미지원 → DELETE /rooms/:id/members/me 순차 호출
//   · 아이콘은 lucide 의존 최소화(설치 버전에 없는 아이콘 사용 시 런타임 ReferenceError 발생 이력)

import { useMemo, useState } from 'react'
import { appConfirm } from '../ui/AppDialog'
import { ArrowLeft, X, Check } from 'lucide-react'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { roomAPI } from '../../api'
import useStore from '../../store/useStore'
import { RoomAvatar } from '../chat/MainSidebar'   // [FIX 2026-07-12] 목록과 동일한 방 아바타 사용

export default function ChatManagePanel({ onClose }) {
  const { isMobile } = useBreakpoint()
  const rooms   = useStore(s => s.rooms) || []
  const users   = useStore(s => s.users) || []
  const me      = useStore(s => s.user)
  const setRooms = useStore(s => s.setRooms)
  // [FIX 2026-07-14] 뱃지 동기화용 — 읽음/나가기 후 unread Map 을 직접 정리해야 한다.
  const clearUnreadLocal = useStore(s => s.clearUnreadLocal)
  const removeRoom       = useStore(s => s.removeRoom)
  const onlineUsers = useStore(s => s.onlineUsers) || {}
  // [NEW 2026-07-12] 안읽음 뱃지 — 사이드바 목록과 동일한 값 사용
  const unread = useStore(s => s.unread)

  const [selected, setSelected] = useState(() => new Set())
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState('')

  // 표시 이름 (1:1 은 상대 이름)
  const displayName = (r) => {
    if (r._displayName) return r._displayName
    if (r.type === 'direct') {
      const otherId = (r.members || []).find(id => String(id) !== String(me?.id))
      const u = users.find(x => String(x.id) === String(otherId))
      return u?.username || u?.name || r.name || '대화'
    }
    return r.name || '대화'
  }

  const list = useMemo(() => {
    const kw = q.trim().toLowerCase()
    const base = rooms.filter(r => !kw || displayName(r).toLowerCase().includes(kw))
    return [...base].sort((a, b) => {
      const ta = a._last?.createdAt || a.createdAt || a.created_at || 0
      const tb = b._last?.createdAt || b.createdAt || b.created_at || 0
      return new Date(tb) - new Date(ta)
    })
  }, [rooms, users, q, me?.id])

  const selCount   = selected.size
  const allIds     = list.map(r => r.id)

  const toggle = (id) => setSelected(prev => {
    const n = new Set(prev)
    if (n.has(id)) n.delete(id); else n.add(id)
    return n
  })

  const refresh = async () => {
    const fresh = await roomAPI.list().catch(() => null)
    if (fresh) setRooms(fresh)
  }

  const toast = (msg, type = 'info') =>
    window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg, type } }))

  // [CHANGE 2026-07-12] 카카오톡 관리화면과 동일 —
  //   하단 액션은 '모두 읽음(선택 없음) / 읽음(선택 시)' + '나가기' 2개뿐.
  //   즐겨찾기·알림은 대화방 부가기능 / 정렬(즐겨찾기 순)에서 관리한다.
  const runRead = async () => {
    // [CHANGE 2026-07-12] 선택된 방만 읽음 처리. 선택이 없으면 버튼 자체가 비활성.
    const ids = [...selected]
    if (!ids.length || busy) return
    setBusy(true)
    try {
      await roomAPI.bulk(ids, 'read')
      // [FIX 2026-07-14] 뱃지 동기화 — 기존 at:unreadRefresh 이벤트는 리스너가 없는 dead event 였다.
      //   서버만 읽음 처리되고 클라 unread Map 은 그대로라 사이드바 방 뱃지 / 좌측 레일 합계가 stale.
      //   refresh() 는 rooms 만 갱신하므로 unread 는 여기서 직접 비운다.
      clearUnreadLocal(ids)
      await refresh()
      toast(`${ids.length}개 방을 읽음 처리했습니다`)
      setSelected(new Set())
    } catch {
      toast('처리에 실패했습니다', 'error')
    } finally {
      setBusy(false)
    }
  }

  const runLeave = async () => {
    const ids = [...selected]
    if (!ids.length || busy) return
    // [CHANGE 2026-07-12] 카카오톡과 동일한 확인 문구
    // [CHANGE 2026-07-12] OS confirm → 앱 다이얼로그
    if (!(await appConfirm({
      title: `채팅방 ${ids.length}개 나가기`,
      message: '채팅방을 나가시겠어요?\n나갈 수 없는 채팅방은 제외됩니다.',
      confirmLabel: '나가기',
      danger: true,
    }))) return
    setBusy(true)
    let done = 0, fail = 0
    for (const id of ids) {
      // [FIX 2026-07-14] 나간 방의 unread 잔존 제거 — removeRoom 이 unread/recentlyCleared 까지 정리.
      //   기존: refresh() 로 rooms 만 다시 받아 목록에선 사라지지만, 레일 '채팅' 합계 뱃지에는
      //   나간 방의 안읽음 수가 계속 더해졌다.
      try { await roomAPI.leave(id); removeRoom(id); done++ } catch { fail++ }
    }
    await refresh()
    toast(fail ? `${done}개 나감, ${fail}개 제외됨` : `${done}개 방에서 나갔습니다`, fail ? 'error' : 'info')
    setSelected(new Set())
    setBusy(false)
  }

  return (
    <div style={{
      flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden',
      background: 'var(--bg-surface, #fff)',
    }}>
      {/* ── 헤더 ── */}
      <div style={{
        padding: isMobile ? '10px 12px' : '14px 16px 12px',
        borderBottom: '1px solid var(--border-s)',
        display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0,
      }}>
        {isMobile ? (
          <button onClick={onClose} aria-label="뒤로가기"
            style={{ width: 36, height: 36, border: 'none', borderRadius: 8, background: 'transparent',
                     cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', marginLeft: -4 }}>
            <ArrowLeft size={20} color="var(--text-1)" />
          </button>
        ) : (
          <div style={{ width: 32, height: 32, borderRadius: 8, background: '#e8f0fc',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1e40af"
              strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 6l2 2 3-3" /><path d="M11 7h10" />
              <path d="M3 13l2 2 3-3" /><path d="M11 14h10" />
              <path d="M3 20l2 2 3-3" /><path d="M11 21h10" />
            </svg>
          </div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: isMobile ? 15 : 13, fontWeight: 600, color: 'var(--text-1)' }}>
            {selCount ? `${selCount}개 선택` : '채팅방 관리'}
          </div>
        </div>
        <button
          onClick={() => setSelected(selCount ? new Set() : new Set(allIds))}
          style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, color: '#1e40af', flexShrink: 0 }}>
          {selCount ? '선택 해제' : '전체 선택'}
        </button>
        {!isMobile && (
          <button onClick={onClose} aria-label="닫기"
            style={{ width: 26, height: 26, border: 'none', borderRadius: 7, background: 'transparent',
                     cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
            onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg,#f0f0f0)'}
            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
            <X size={14} color="var(--text-3)" />
          </button>
        )}
      </div>

      {/* ── 검색 ── */}
      <div style={{ padding: '10px 14px 6px', flexShrink: 0 }}>
        <input
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="채팅방 검색"
          style={{
            width: '100%', boxSizing: 'border-box', height: 32, padding: '0 10px',
            border: '1px solid var(--border-s)', borderRadius: 8, fontSize: 12.5,
            outline: 'none', background: 'var(--bg-input, #f7f8fa)', color: 'var(--text-1)',
          }} />
      </div>

      {/* ── 방 목록 ── */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0 6px' }}>
        {list.length === 0 && (
          <div style={{ padding: '24px 16px', textAlign: 'center', fontSize: 12.5, color: 'var(--text-3)' }}>
            채팅방이 없습니다
          </div>
        )}
        {list.map(r => {
          const on = selected.has(r.id)
          // [CHANGE 2026-07-12] button → div : 행 안에 개별 토글이 들어가므로 버튼 중첩(HTML 무효)을 피한다.
          //   행 클릭 = 선택 / 아이콘 클릭 = 행단위 토글(stopPropagation)
          return (
            <div key={r.id} role="button" tabIndex={0} onClick={() => toggle(r.id)}
              style={{
                display: 'flex', width: '100%', alignItems: 'center', gap: 8,
                padding: '9px 14px', cursor: 'pointer', textAlign: 'left', boxSizing: 'border-box',
                background: on ? 'rgba(30,64,175,0.06)' : 'none',
              }}
              onMouseEnter={e => { if (!on) e.currentTarget.style.background = 'var(--hover-bg,#f6f7f9)' }}
              onMouseLeave={e => { if (!on) e.currentTarget.style.background = 'none' }}>
              <span style={{
                width: 18, height: 18, borderRadius: '50%', flexShrink: 0, boxSizing: 'border-box',
                border: on ? '5.5px solid #1e40af' : '1.5px solid var(--border-s, #cbd5e1)', background: '#fff',
              }} />
              {/* [FIX 2026-07-12] 프로필 아바타 — 사이드바 목록과 동일 컴포넌트 */}
              <span style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
                <RoomAvatar room={r} users={users} currentUserId={me?.id} onlineUsers={onlineUsers} />
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{
                  display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--text-1)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>
                  {displayName(r)}
                </span>
                <span style={{ display: 'block', fontSize: 11, color: 'var(--text-3)', marginTop: 1,
                               overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {r.type === 'direct' ? '1:1 대화' : `그룹 · ${r.members?.length || 0}명`}
                </span>
              </span>

              {/* [NEW 2026-07-12] 안읽음 뱃지 */}
              {(() => {
                const n = unread?.get?.(r.id) || 0
                if (!n) return null
                return (
                  <span style={{
                    flexShrink: 0, minWidth: 18, height: 18, padding: '0 5px', borderRadius: 9,
                    background: '#e5484d', color: '#fff', fontSize: 10.5, fontWeight: 700,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    {n > 99 ? '99+' : n}
                  </span>
                )
              })()}

            </div>
          )
        })}
      </div>

      {/* ── 하단 액션바 — [CHANGE 2026-07-12] '친구 추가' 모달 푸터와 동일한 UI 테마.
             (height 38 / radius 9 / 보조=흰 배경+테두리 flex1 / 주=#1e40af 채움 flex2)
             카카오톡 기능 구성 유지: 읽음(모두 읽음) · 나가기 */}
      <div style={{
        borderTop: '1px solid var(--border-s)',
        padding: '12px 16px 14px',
        background: 'var(--bg-base)',
        flexShrink: 0,
      }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {/* 나가기 — 파괴적이라 보조(외곽선) 위치. 선택 없으면 비활성 */}
          <button onClick={runLeave} disabled={!selCount || busy}
            style={{
              flex: 1, height: 38, borderRadius: 9,
              border: `1px solid ${(!selCount || busy) ? 'var(--border-s)' : '#f0c2c2'}`,
              background: '#fff',
              color: (!selCount || busy) ? 'var(--text-4)' : '#dc2626',
              fontSize: 13, fontWeight: 600, fontFamily: 'inherit',
              cursor: (!selCount || busy) ? 'not-allowed' : 'pointer',
            }}>
            채팅방 나가기
          </button>

          {/* 읽음 — 주 액션(채움). 선택 없으면 '모두 읽음' */}
          <button onClick={runRead} disabled={!selCount || busy}
            style={{
              flex: 2, height: 38, borderRadius: 9, border: 'none',
              background: (!selCount || busy) ? 'var(--border-s)' : '#1e40af',
              color: (!selCount || busy) ? 'var(--text-4)' : '#fff',
              fontSize: 13, fontWeight: 700, fontFamily: 'inherit',
              cursor: (!selCount || busy) ? 'not-allowed' : 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
            }}>
            <Check size={14} strokeWidth={2.6} />
            {selCount ? `${selCount}개 읽음` : '읽음'}
          </button>
        </div>
      </div>
    </div>
  )
}
