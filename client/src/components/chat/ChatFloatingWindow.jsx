// 경로: client/src/components/chat/ChatFloatingWindow.jsx
// [Phase 1] SystemBadge 통합, voice_invite 레거시 제거
// [Phase 2] InviteBanner(토스트 배너) + CallRecordBubble 공통 컴포넌트 적용
// 기능: 멀티모드 플로팅 채팅창 — 카카오톡 스타일
//   헤더: 🔍검색 📞전화 📹화상 👥멤버(그룹) ≡더보기 ∨최소화 ✕닫기
//   👥 드롭다운: 온라인/오프라인 멤버 목록, 방장 초대
//   ≡ 드롭다운: 대화내용검색·알림토글·즐겨찾기·방설정(방장)·나가기

import { useRef, useState, useEffect, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import useStore from '../../store/useStore'
import InviteBanner from './InviteBanner'
import CallRecordBubble from './CallRecordBubble'
import FileOpenLinks, { FilePreviewTrigger } from './FileOpenLinks'   // [NEW 2026-12-01] 첨부파일 열기 · [2026-12-05] 말풍선 클릭 미리보기
import { PreviewBody, previewKind, officeOpenHref, openOfficeHref } from './FilePreviewModal'   // [NEW 2026-12-02] 첨부 파일함 미리보기
import { isDesktopFiles, desktopDownload, toastOpenError } from '../../utils/fileOpen'
import InviteCard from './InviteCard'
// [FIX 2026-05-08 v6] 멤버용 채팅방 URL 모달
import RoomUrlModal from '../modals/RoomUrlModal'
import { cfwLog } from '../../utils/debug'
import http, { directAPI, roomAPI, directRequestAPI, uploadFile } from '../../api'
import { displayName as getDisplayName } from '../../utils/user'
import { useFavorites, isRoomFavorited, toggleRoomFavorite } from '../../utils/favorites'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { useRingtone } from '../../hooks/useRingtone'
import VideoCallModal from '../modals/VideoCallModal'
import VoiceCallOverlay from './VoiceCallOverlay'
import VideoCallInline from './VideoCallInline'
import Avatar, { avatarBaseColor } from '../ui/Avatar'
import UserStatus from '../ui/UserStatus'
// ── 메시지 HTML 렌더 + 검색 하이라이트 ─────────────────
// [FIX 2026-04-28] 채팅창 내 검색(searchQ) 매칭 단어를 <mark> 으로 감싸 색상 구분
//   기존: HTML 이스케이프 + **bold** 변환만
//   변경: 동일 파이프라인 끝에 검색어 일치 부분 하이라이트 추가
function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
function renderMsgHtml(content, searchQ) {
  let html = (content || '').trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')

  // [FIX 2026-05-08 v6 Phase 2] 강의 입장 링크 패턴 → 클릭 가능 링크 변환
  //   원본 메시지 예: "● 원격강의를 시작했습니다\n>>입장<<"
  //   주의: 위 escape 단계에서 < → &lt;, > → &gt; 로 변환됨
  //   여러 패턴 모두 지원 — 이전 발송 메시지도 변환 (>>입장<<, >>강의입장<<, ▶▶강의실 입장◀◀ 등)
  //   디자인: 노란 배경(#facc15) + 검은 글자 — 어떤 말풍선 배경에서도 잘 보임 (볼드 X — 깔끔)
  //   클래스 'at-lecture-link' 로 클릭 핸들러 위임 (메시지 컨테이너에서 onClick 처리)
  const _lectureLinkHtml = '<a href="javascript:void(0)" class="at-lecture-link" style="display:inline-block;color:#1a1a1a;text-decoration:none;cursor:pointer;background:#facc15;padding:2px 10px;border-radius:6px;margin:0 2px;">▶ 입장</a>'
  html = html
    // 새 형식: >>입장<< / >>강의입장<< / >>강의실 입장<<
    .replace(/&gt;&gt;\s*(?:강의실?\s*)?(?:강의)?입장\s*&lt;&lt;/g, _lectureLinkHtml)
    // 이전 형식: ▶▶강의실 입장◀◀
    .replace(/▶▶\s*강의실?\s*입장\s*◀◀/g, _lectureLinkHtml)

  // [NEW 2026-07-06] http/https URL → 클릭 가능한 링크.
  //   초대 링크(/talk/invite/…)는 같은 탭에서 InvitePage 로 이동(로그인 회원 자동참여 흐름),
  //   그 외 URL 은 새 탭. (escape 단계 뒤라 <,> 는 이미 엔티티화되어 URL 경계 안전)
  html = html.replace(/(https?:\/\/[^\s<>"')]+)/g, (u) => {
    const _st = 'color:#2563eb;text-decoration:underline;word-break:break-all;'
    return /\/talk\/invite\//.test(u)
      ? `<a href="${u}" style="${_st}">${u}</a>`
      : `<a href="${u}" target="_blank" rel="noopener noreferrer" style="${_st}">${u}</a>`
  })

  const kw = (searchQ || '').trim()
  if (kw) {
    html = html.replace(
      new RegExp(`(${escapeRe(kw)})`, 'gi'),
      '<mark style="background:#fff3cd;color:#856404;padding:0 1px;border-radius:2px;font-weight:700;">$1</mark>'
    )
  }
  return html
}

// ── [NEW 2026-11-24] 텍스트 클립보드 복사 (공통) ──────────────
//   navigator.clipboard 는 https(보안 컨텍스트)에서만 존재한다. 내부 IP(http) 접속에서는
//   undefined 라 기존 우클릭 '복사'가 아무 일도 하지 않았다 → textarea + execCommand 폴백.
//   **굵게** 마크다운 기호는 빼고 복사한다(말풍선에 보이는 그대로).
function copyPlainText(raw) {
  const text = String(raw || '').replace(/\*\*(.+?)\*\*/g, '$1')
  const toast = (ok) => window.dispatchEvent(new CustomEvent('at:toast',
    { detail: ok ? { msg: '메시지가 복사되었습니다', type: 'success' }
                 : { msg: '복사하지 못했습니다', type: 'error' } }))
  const fallback = () => {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.cssText = 'position:fixed;top:-1000px;left:-1000px;opacity:0;'
    document.body.appendChild(ta)
    ta.select()
    let ok = false
    try { ok = document.execCommand('copy') } catch {}
    document.body.removeChild(ta)
    toast(ok)
  }
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(() => toast(true)).catch(fallback)
  } else {
    fallback()
  }
}

// ── 날짜+시간 포맷 헬퍼 ──────────────────────────────────
// 메시지 옆 시간: 오전/오후 HH:MM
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
function fmtTime(iso, showAmPm = true) {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const h = d.getHours(), m = String(d.getMinutes()).padStart(2,'0')
  const ampm = h < 12 ? '오전' : '오후'
  const h12 = h % 12 || 12
  return `${ampm} ${h12}:${m}`
}
function isAM(iso) { return iso ? new Date(iso).getHours() < 12 : true }
// 날짜 구분선: YYYY년 M월 D일 요일
function fmtDateSep(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const days = ['일','월','화','수','목','금','토']
  return `${d.getFullYear()}년 ${d.getMonth()+1}월 ${d.getDate()}일 ${days[d.getDay()]}요일`
}
// 시스템메시지용 전체 날짜+시간 (기존 호환)
function fmtDateTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const yyyy = d.getFullYear()
  const mm   = d.getMonth() + 1
  const dd   = d.getDate()
  const hh   = String(d.getHours()).padStart(2, '0')
  const mi   = String(d.getMinutes()).padStart(2, '0')
  return `${yyyy}년 ${mm}월 ${dd}일 ${hh}:${mi}`
}
// ─────────────────────────────────────────────────────────


/* ── 거절 배너 → 시스템 메시지 방식으로 대체됨 (하위 호환 유지용 빈 컴포넌트) ── */
function RejectedBar({ room }) { return null }  // [UX] 시스템 메시지 + 인라인 재요청 링크로 대체

/* ── 상대방이 나간 후 배너 → 시스템 메시지 방식으로 대체됨 ── */
function ClosedBar({ room }) { return null }  // [UX] 제거 — 채팅창 시스템 메시지 + 초대하기 링크로 대체

/* ── 요청자(A)용 — 수락 대기 + 요청 취소 버튼 ── */
/* ── 요청 전 안내 배너 (A측 — pre_request) ── */
function PreRequestBar({ room }) {
  const [busy, setBusy] = useState(false)
  const [sent, setSent]   = useState(false)
  const { ws } = useStore.getState ? useStore.getState() : {}
  const wsRef = useStore(s => s.ws)

  const sendRequest = async () => {
    if (busy || sent || !room?.id) return
    setBusy(true)
    try {
      const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('talk_ws') : null
      const payload = { type: 'message', roomId: room.id, msgType: 'system_request', content: '1:1 대화를 요청합니다.' }
      if (wsRef && wsRef.readyState === 1) wsRef.send(JSON.stringify(payload))
      else if (bc) bc.postMessage({ type: 'SEND_MESSAGE', payload })
      // 상태: pre_request → pending_sent
      useStore.setState(s => ({
        rooms: (s.rooms||[]).map(r =>
          r.id === room.id ? { ...r, status: 'pending_sent' } : r
        ),
        openWindows: (s.openWindows||[]).map(w =>
          w.id === room.id ? { ...w, room: { ...w.room, status: 'pending_sent' } } : w
        ),
      }))
      setSent(true)
    } catch(e) {
      console.error('[PreRequestBar]', e)
      alert(e?.message || '요청 실패')
    } finally { setBusy(false) }
  }

  return (
    <div style={{ padding:'9px 14px', background:'#eff6ff',
      borderBottom:'0.5px solid #bfdbfe', display:'flex', alignItems:'center',
      gap:8, flexShrink:0 }}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round" style={{flexShrink:0}}>
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
      </svg>
      <span style={{ fontSize:12, color:'#1d4ed8', flex:1 }}>
        {sent ? '요청을 보냈습니다. 수락을 기다리는 중...' : '요청 보내기 버튼을 눌러 대화를 시작하세요'}
      </span>
      {!sent && (
        <button onClick={sendRequest} disabled={busy}
          style={{ padding:'5px 12px', borderRadius:7, border:'none',
            background: busy ? '#93c5fd' : '#3b82f6', color:'#fff',
            fontSize:11.5, fontWeight:400, cursor: busy ? 'not-allowed' : 'pointer',
            fontFamily:'inherit', flexShrink:0 }}>
          {busy ? '전송 중...' : '요청 보내기'}
        </button>
      )}
    </div>
  )
}

// 취소 버튼만 — _pendingSent 카드에서 사용
function PendingSentCancelBtn({ room, onClose }) {
  const [busy, setBusy] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const cancel = async () => {
    if (busy) return
    setBusy(true)
    try {
      if (room._isPending || !room.id || String(room.id).startsWith('pending_')) {
        useStore.setState(s => ({
          rooms: (s.rooms||[]).filter(r => r.id !== room.id),
          openWindows: (s.openWindows||[]).filter(w => w.id !== room.id),
        }))
        return
      }
      await http.delete(`/rooms/${room.id}/members/me`)
      useStore.setState(s => ({
        rooms: (s.rooms||[]).filter(r => r.id !== room.id),
        openWindows: (s.openWindows||[]).filter(w => w.id !== room.id),
      }))
    } catch(e) {
      const st = e?.status || e?.response?.status
      if (st === 404) {
        useStore.setState(s => ({
          rooms: (s.rooms||[]).filter(r => r.id !== room.id),
          openWindows: (s.openWindows||[]).filter(w => w.id !== room.id),
        }))
      }
    } finally { setBusy(false) }
  }
  return (
    <>
      <button onClick={() => setShowConfirm(true)} disabled={busy}
        style={{ padding:'4px 10px', borderRadius:7, border:'.5px solid #bfdbfe',
          background:'#fff', color:'#3b82f6', fontSize:11, fontWeight:400,
          cursor:busy?'not-allowed':'pointer', fontFamily:'inherit', flexShrink:0 }}>
        {busy ? '취소 중...' : '취소'}
      </button>
      {showConfirm && (
        <CFWConfirm
          title="채팅 요청 취소"
          message="채팅 요청을 취소하시겠습니까?"
          confirmLabel="취소하기"
          confirmColor="#dc2626"
          onConfirm={() => { setShowConfirm(false); cancel() }}
          onCancel={() => setShowConfirm(false)}
        />
      )}
    </>
  )
}

function PendingSentBar({ room, onClose }) {
  const [busy, setBusy] = useState(false)

  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  const cancelRequest = async () => {
    if (busy) return
    setBusy(true)
    try {
      if (room._isPending || !room.id || String(room.id).startsWith('pending_')) {
        useStore.setState(s => ({
          rooms: (s.rooms||[]).filter(r => r.id !== room.id),
          openWindows: (s.openWindows||[]).filter(w => w.id !== room.id),
        }))
        return
      }
      await http.delete(`/rooms/${room.id}/members/me`)
      // [FIX] 취소 성공 시 store에서 방 제거 — 미처리 시 재초청→재취소 반복에서 404 발생
      useStore.setState(s => ({
        rooms: (s.rooms||[]).filter(r => r.id !== room.id),
        openWindows: (s.openWindows||[]).filter(w => w.id !== room.id),
      }))
    } catch(e) {
      console.error('[PendingSentBar cancel]', e)
      const status = e?.status || e?.response?.status
      if (status === 404) {
        // 이미 삭제된 방 → store에서도 제거
        useStore.setState(s => ({
          rooms: (s.rooms||[]).filter(r => r.id !== room.id),
          openWindows: (s.openWindows||[]).filter(w => w.id !== room.id),
        }))
      } else {
        alert(e?.message || '취소 실패')
      }
    } finally { setBusy(false) }
  }

  return (
    // [FIX] 2줄 배너 → 1줄 통합: 안내문 + 취소 버튼을 한 행으로
    <div style={{ padding:'9px 14px', background:'#eff6ff',
      borderBottom:'0.5px solid #bfdbfe', display:'flex', alignItems:'center',
      gap:8, flexShrink:0 }}>
      {/* 펄스 점 */}
      <span style={{ width:7, height:7, borderRadius:'50%', background:'#3b82f6',
        flexShrink:0, display:'inline-block',
        animation:'atpulse 1.4s ease-in-out infinite' }}/>
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:12, color:'#1d4ed8', fontWeight:400 }}>
          상대방이 요청을 확인하고 있습니다
        </div>
        <div style={{ fontSize:11, color:'#3b82f6', marginTop:1 }}>
          수락 시 대화가 시작됩니다
        </div>
      </div>
      <button onClick={() => setShowCancelConfirm(true)} disabled={busy}
        style={{ padding:'5px 11px', borderRadius:7, border:'0.5px solid #bfdbfe',
          background: busy ? '#dbeafe' : '#fff', color:'#3b82f6',
          fontSize:11.5, fontWeight:400, cursor: busy ? 'not-allowed' : 'pointer',
          fontFamily:'inherit', flexShrink:0, whiteSpace:'nowrap' }}>
        {busy ? '취소 중...' : '취소'}
      </button>
      {showCancelConfirm && (
        <CFWConfirm
          title="채팅 요청 취소"
          message="채팅 요청을 취소하시겠습니까?"
          confirmLabel="취소하기"
          confirmColor="#dc2626"
          onConfirm={() => { setShowCancelConfirm(false); cancelRequest() }}
          onCancel={() => setShowCancelConfirm(false)}
        />
      )}
    </div>
  )
}

/* ── 수신자(B)용 수락/거절 바 ── */
function PendingAcceptBar({ room }) {
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)  // 'accepted' | 'rejected'
  const { removePendingDirectRequest, setRooms } = useStore()

  const handle = async (action) => {
    if (busy) return
    setBusy(true)
    try {
      const myId = useStore.getState().user?.id
      const requesterId = room?.requesterId ||
        room?.members?.find(id => id !== myId)

      if (room?.requesterTenant && requesterId) {
        // 외부 테넌트
        await directRequestAPI.respond(requesterId, action)
        if (action === 'accept') {
          const list = await roomAPI.list().catch(()=>[])
          useStore.getState().setRooms(list)
          // 플로팅 창 상태도 즉시 갱신 (pending → open)
          const accepted = list.find(r => r.id === room.id)
          useStore.setState(s => ({
            openWindows: (s.openWindows||[]).map(w =>
              w.id === room.id
                ? { ...w, room: { ...(accepted || w.room), status: undefined, requesterName: undefined, created_by: null } }
                : w
            ),
          }))
        }
      } else {
        // 같은 테넌트
        if (action === 'accept') {
          await roomAPI.acceptDirect(room.id)
          // [FIX Bug2] 수락 후 창 status 초기화 + 미열림 시 강제 오픈
          useStore.setState(s => {
            const cleanRoom = { ...room, status: undefined, requesterName: undefined, created_by: null }
            const alreadyOpen = (s.openWindows||[]).find(w => w.id === room.id)
            return {
              rooms: (s.rooms||[]).map(r => r.id===room.id ? cleanRoom : r),
              openWindows: alreadyOpen
                ? (s.openWindows||[]).map(w => w.id===room.id ? {...w, room: cleanRoom} : w)
                : [...(s.openWindows||[]), { id: room.id, room: cleanRoom }],
            }
          })
        } else {
          // B(수신자)가 거절 → 서버에 알리고 B 창은 닫아버림 (B 화면에 rejected 표시 불필요)
          // A(요청자) 창에는 direct_status_changed로 rejected 전파됨
          const rejectRes = await http.post(`/rooms/${room.id}/reject`).catch(()=>{})
          // B 창: openWindows에서 제거 (창 닫기)
          useStore.setState(s => ({
            rooms: (s.rooms||[]).map(r =>
              r.id === room.id ? { ...r, status: 'rejected' } : r
            ),
            openWindows: (s.openWindows||[]).filter(w => w.id !== room.id),
          }))
        }
      }
      if (requesterId) removePendingDirectRequest(requesterId)
      setDone(action === 'accept' ? 'accepted' : 'rejected')
    } catch(e) { console.error('[PendingAcceptBar]', e) }
    finally { setBusy(false) }
  }

  if (done) {
    return (
      <div style={{ display:'flex', alignItems:'center', gap:8, flex:1 }}>
        <span style={{ fontSize:11, flex:1,
          color: done==='accepted' ? '#1d4ed8' : 'var(--text-3)' }}>
          {done==='accepted' ? '✓ 채팅 요청을 수락했습니다' : '✕ 채팅 요청을 거절했습니다'}
        </span>
      </div>
    )
  }
  return (
    <div style={{ display:'flex', alignItems:'center', gap:8, flex:1 }}>
      <span style={{ fontSize:11, color:'var(--accent)', flex:1 }}>
        1:1 채팅 요청이 왔습니다
      </span>
      <button onClick={()=>handle('accept')} disabled={busy||!!done}
        style={{ padding:'5px 12px', borderRadius:7, border:'none',
          background:'var(--accent)', color:'#fff', fontSize:11.5, fontWeight:400,
          cursor:(busy||done)?'not-allowed':'pointer', opacity:(busy||done)?0.5:1, fontFamily:'inherit' }}>
        수락
      </button>
      <button onClick={()=>handle('reject')} disabled={busy||!!done}
        style={{ padding:'5px 10px', borderRadius:7, border:'.5px solid var(--border)',
          background:'var(--search-bg)', color:'var(--text-2)', fontSize:11.5, fontWeight:400,
          cursor:(busy||done)?'not-allowed':'pointer', opacity:(busy||done)?0.5:1, fontFamily:'inherit' }}>
        거절
      </button>
    </div>
  )
}

const PALETTE = ['#3d6ecc','#3a8a4a','#7a4aaa','#c06030','#1a6a9a','#c07030']
/* ── 그룹 아바타: 멤버 수에 따른 프로필 이미지 or 이니셜 그리드 ── */
function GroupAvatar({ room, users, size = 38, currentUserId = null, currentUser = null }) {
  // [FIX 2026-04-30 v30] 그룹방 아바타 — 본인이 users 배열에 없을 때 currentUser 객체로 폴백
  //   증상: 헤더 그룹 아바타에 본인이 "?" 로 표시됨 (Sidebar 채팅목록은 정상)
  //   원인: users 배열에 본인이 보통 빠져있는데, 기존 GroupAvatar 는 currentUser 폴백 없음
  //         → 본인 셀이 u=undefined → nm='?' → 물음표 표시
  //   수정: Sidebar 의 RoomAvatar 와 동일하게 currentUser prop 추가하여 본인 객체 폴백
  //
  // [FIX 2026-04-30 v29] 그룹방 아바타 — 온/오프라인 상관 없이 항상 컬러
  //   기존: 멤버별 isOnline 으로 grayscale 필터 적용 → 채팅목록(Sidebar)과 비주얼 불일치
  //   변경: 흑백 처리 제거. 채팅목록·헤더 동일한 비주얼 보장.
  //         온/오프라인 표시는 멤버현황 팝업에서만 (현행 그대로)
  //
  // [FIX 2026-04-30 v29] 멤버 선정 순서를 Sidebar 와 동일하게
  //   기존: members.slice(0, 4) — 단순 앞 4명
  //   변경: 최근 발화자(_recentSenders) 우선 + 그 외 멤버 → Sidebar 의 MultiAvatar 와 동일
  //   효과: 채팅목록과 그룹방 헤더 아바타가 동일 멤버를 동일 순서로 표시

  const allMembers = room?.members || []
  const recentSenders = (room?._recentSenders || []).filter(id => allMembers.includes(id))
  const otherMembers = allMembers.filter(id => !recentSenders.includes(id))
  const memberIds = [...recentSenders, ...otherMembers].slice(0, 4)

  const isGlobal  = room?._scope === 'global' || room?.scope === 'global'
  const bgBase    = isGlobal ? '#3a2e1a' : '#2a3a5a'  // [FIX] 다크 테마
  const r         = size <= 30 ? 10 : 14   // squircle — 더 둥근 모서리
  const gap       = size <= 30 ? 1.5 : 2
  const pad       = size <= 30 ? 2.5 : 3
  const fs        = size <= 30 ? 8 : 11
  const bdr       = size <= 30 ? 5 : 7    // 셀 개별 모서리도 함께 증가

  const memberObjs = memberIds.map((id, i) => {
    const isSelf = id && currentUserId && id === currentUserId
    let u = users?.find(u => u.id === id)
    // [v30] 본인이 users 에 없으면 currentUser 객체로 폴백 (Sidebar 와 동일)
    if (!u && isSelf && currentUser) u = currentUser
    const nm = u?.username || u?.name || '?'
    const isExtra = i === 3 && allMembers.length > 4
    const color = avatarBaseColor(u || { id, username: nm })
    return { u, id, nm, isExtra, extraCount: allMembers.length - 3, color, isSelf }
  })

  // 셀: 프로필 이미지 있으면 이미지, 없으면 한글 이니셜
  // [v29] 흑백 필터 제거 — 항상 컬러
  // [v30] avatarUrl base64 prefix 처리 (avatar_base64 필드도 지원)
  const ACell = ({ m, st = {} }) => {
    if (m.isExtra) return (
      <div style={{ borderRadius:bdr, background:'#9ab0c8', display:'flex', alignItems:'center', justifyContent:'center', fontSize:fs-2, fontWeight:700, color:'#fff', ...st }}>+{m.extraCount}</div>
    )
    const cellStyle = { ...st }
    // [v30] avatarUrl 또는 avatar_base64 (raw base64 일 경우 data: prefix 추가)
    const rawAvatar = m.u?.avatarUrl || m.u?.avatar_base64 || null
    let imgSrc = null
    if (rawAvatar) {
      if (rawAvatar.startsWith('data:') || rawAvatar.startsWith('http') || rawAvatar.startsWith('blob:')) {
        imgSrc = rawAvatar
      } else if (rawAvatar.startsWith('/')) {
        imgSrc = rawAvatar
      } else if (rawAvatar.length > 100) {
        // raw base64 (data: prefix 없음) → prefix 추가
        imgSrc = `data:image/png;base64,${rawAvatar}`
      } else {
        imgSrc = `/${rawAvatar}`
      }
    }
    if (imgSrc) return (
      <img src={imgSrc} alt={m.nm}
        style={{ width:'100%', height:'100%', borderRadius:bdr, objectFit:'cover', display:'block', ...cellStyle }}
        onError={e=>{e.currentTarget.style.display='none'}}/>
    )
    const label = (m.nm || '?').charAt(0)
    return (
      <div style={{ borderRadius:bdr, background:m.color, display:'flex', alignItems:'center', justifyContent:'center', fontSize:fs, fontWeight:700, color:'#fff', ...cellStyle }}>
        {label}
      </div>
    )
  }

  // [FIX] 항상 4분할 (2×2) — 멤버 수 관계없이 고정 레이아웃
  // 4명 미만인 경우 빈 칸은 blank (투명)
  const FIXED_CELLS = 4
  let gridStyle = { gridTemplate: '1fr 1fr / 1fr 1fr', gap }
  let cellElems = Array.from({ length: FIXED_CELLS }).map((_, i) => {
    const m = memberObjs[i]
    if (!m) {
      // 빈 셀 — transparent
      return <div key={i} style={{ borderRadius:bdr, background:'transparent' }}/>
    }
    return <ACell key={i} m={m} st={{ width:'100%', height:'100%' }}/>
  })

  // 방 프로필 이미지 지정 여부
  const roomAvatarSrc = (() => {
    const raw = room?.avatar_base64 || room?.avatarUrl || null
    if (!raw) return null
    if (raw.startsWith('data:') || raw.startsWith('http') || raw.startsWith('/')) return raw
    if (raw.length > 100) return `data:image/png;base64,${raw}`
    return `/${raw}`
  })()

  return (
    <div style={{ width:size, height:size, borderRadius:r, flexShrink:0, overflow:'hidden', position:'relative',
      ...(roomAvatarSrc ? {} : { display:'grid', ...gridStyle, background:bgBase, padding:pad }) }}>
      {roomAvatarSrc
        ? <img src={roomAvatarSrc} alt={room?.name || ''}
            style={{ width:'100%', height:'100%', objectFit:'cover', display:'block' }}
            onError={e => { e.currentTarget.style.display='none' }}/>
        : cellElems
      }
    </div>
  )
}


const POSITIONS = [{x:80,y:60},{x:380,y:80},{x:660,y:55},{x:150,y:200},{x:450,y:190},{x:730,y:180}]
function avatarColor(n){ return avatarBaseColor(n) }
function initial(n){ return (n||'?').charAt(0).toUpperCase() }

/* ── 공통 헤더 아이콘 버튼 ── */
/* ── 채팅창 전용 확인 팝업 ── */
function CFWConfirm({ title, message, confirmLabel, confirmColor='#fecaca',
  cancelLabel='취소', onConfirm, onCancel, iconColor='#dc2626', iconBg='#fee2e2', iconType='warn',
  hideCancel = false, horizontal = false }) {
  const icons = {
    warn: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={iconColor} strokeWidth="2.2" strokeLinecap="round"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>,
    phone: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={iconColor} strokeWidth="2" strokeLinecap="round"><path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.9 10.9 19.79 19.79 0 01.85 2.27 2 2 0 012.82.09h3a2 2 0 012 1.72c.13.96.36 1.9.7 2.81a2 2 0 01-.45 2.11L7.09 7.91a16 16 0 006 6l.98-.98a2 2 0 012.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0122 16.92z"/></svg>,
    video: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={iconColor} strokeWidth="2" strokeLinecap="round"><rect x="2" y="7" width="13" height="10" rx="2"/><path d="M15 10l4.5-2.6a.8.8 0 011.5.4v7.2a.8.8 0 01-1.5.4L15 14V10z"/></svg>,
    leave: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={iconColor} strokeWidth="2" strokeLinecap="round"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>,
  }
  return (
    <div style={{ position:'absolute', inset:0, zIndex:4000, background:'rgba(0,0,0,0.45)',
      display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}
      onMouseDown={e=>e.stopPropagation()}>
      <div style={{ background:'#fff', borderRadius:14, padding:'22px 18px 16px',
        width:'100%', maxWidth:280, boxShadow:'0 8px 32px rgba(0,0,0,0.18)' }}>
        <div style={{ width:44, height:44, borderRadius:'50%', background:iconBg,
          display:'flex', alignItems:'center', justifyContent:'center', margin:'0 auto 10px' }}>
          {icons[iconType]}
        </div>
        <div style={{ fontSize:14, fontWeight:400, color:'#1a2433', textAlign:'center', marginBottom: message ? 6 : 18 }}>{title}</div>
        {message && (
          <div style={{ fontSize:12, color:'#6b7a8d', textAlign:'center', lineHeight:1.65,
            marginBottom:18, whiteSpace:'pre-line' }} dangerouslySetInnerHTML={{__html: message}} />
        )}        <div style={{ display:'flex', flexDirection: horizontal ? 'row' : 'column', gap:8 }}>
          {horizontal ? (
            <>
              <button onClick={onConfirm}
                style={{ padding:'10px', borderRadius:9, border:'none', background:confirmColor,
                  fontSize:13, fontWeight:600,
                  color: confirmColor==='#fecaca' ? '#dc2626' : '#fff',
                  cursor:'pointer', fontFamily:'inherit', flex:1 }}>
                {confirmLabel}
              </button>
              {!hideCancel && (
                <button onClick={onCancel}
                  style={{ padding:'10px', borderRadius:9, border:'1px solid #dde3ed', background:'#f7f9fc',
                    fontSize:13, fontWeight:400, color:'#4a6a8a', cursor:'pointer', fontFamily:'inherit', flex:1 }}>
                  {cancelLabel}
                </button>
              )}
            </>
          ) : (
            <>
              {!hideCancel && (
                <button onClick={onCancel}
                  style={{ padding:'10px', borderRadius:9, border:'1px solid #dde3ed', background:'#f7f9fc',
                    fontSize:13, fontWeight:400, color:'#4a6a8a', cursor:'pointer', fontFamily:'inherit', width:'100%' }}>
                  {cancelLabel}
                </button>
              )}
              <button onClick={onConfirm}
                style={{ padding:'10px', borderRadius:9, border:'none', background:confirmColor,
                  fontSize:13, fontWeight:400,
                  color: confirmColor==='#fecaca' ? '#dc2626' : '#fff',
                  cursor:'pointer', fontFamily:'inherit', width:'100%' }}>
                {confirmLabel}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function HBtn({ onClick, title, children, active, danger, subtle, compact, large, style: sx }) {
  const [hov, setHov] = useState(false)
  // [UPDATE 2026-04-26] compact=16 (창제어) / large=32 (헤더 기능버튼) / 기본=28
  const size = compact ? 16 : large ? 32 : 28
  const radius = compact ? 3 : large ? 7 : 6
  return (
    <button onClick={onClick} title={title}
      style={{
        width:size, height:size, borderRadius:radius, border:'none', cursor:'pointer',
        display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
        background: danger ? '#fecaca' : active ? 'rgba(38,93,166,.14)' : hov ? (subtle ? 'rgba(0,0,0,.05)' : 'rgba(38,93,166,.08)') : 'transparent',
        color: danger ? '#dc2626' : active ? 'var(--accent)'
          : subtle ? (hov ? 'rgba(0,0,0,.5)' : 'rgba(0,0,0,.35)')
          : (hov ? 'var(--accent)' : '#1c1c1e'),
        transition:'all .1s', ...sx,
      }}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}>
      {children}
    </button>
  )
}

/* ── [UPDATED 2026-04-24] 이미지 메시지 버블 — hover 오버레이 제거
 *    이유: 말풍선 바깥에 동일한 기능 버튼(답장/다운로드/삭제)이 이미 존재하여 중복
 *    다운로드는 이미지 클릭 시 새 탭 열기, 삭제는 외부 액션 바의 삭제 버튼 사용
 * ── */
// [v3.2 NEW] 메시지 정보 모달용 행 컴포넌트
function InfoRow({ label, value }) {
  return (
    <div style={{ display:'flex', gap:12, alignItems:'flex-start' }}>
      <span style={{
        fontSize:12, color:'#6b7280', minWidth:72, fontWeight:500,
        paddingTop:1,
      }}>{label}</span>
      <span style={{ flex:1, fontSize:13, color:'#111', wordBreak:'break-word' }}>
        {value}
      </span>
    </div>
  )
}

// ══════════════════════════════════════════════════════════════
//  [NEW 2026-09-13] 이미지 클립보드 복사 / 첨부 일괄 다운로드
//   · 클립보드 규격이 보장하는 이미지 타입은 image/png 뿐 → JPEG/GIF/WEBP 는
//     canvas 로 PNG 변환(애니메이션 GIF 는 첫 프레임).
//   · Safari 는 ClipboardItem 에 Blob 이 아니라 Promise 를 넣어야 사용자 제스처가
//     유지된다. await 를 먼저 하면 조용히 실패한다.
//   · Capacitor 웹뷰는 이미지 클립보드가 불안정 → 복사 버튼을 숨긴다.
// ══════════════════════════════════════════════════════════════
const CAN_COPY_IMAGE =
  typeof window !== 'undefined' &&
  typeof window.ClipboardItem !== 'undefined' &&
  !!navigator.clipboard?.write &&
  window.isSecureContext !== false &&
  import.meta.env.VITE_IS_CAPACITOR !== 'true'

function _atToast(msg, type = 'info') {
  try { window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg, type } })) } catch (_) {}
}

async function _toPngBlob(blob) {
  if (blob.type === 'image/png') return blob
  const bmp = await createImageBitmap(blob)
  const cv  = document.createElement('canvas')
  cv.width = bmp.width; cv.height = bmp.height
  cv.getContext('2d').drawImage(bmp, 0, 0)
  bmp.close?.()
  return await new Promise(r => cv.toBlob(r, 'image/png'))
}

async function copyImageToClipboard(url) {
  if (!CAN_COPY_IMAGE) {
    _atToast('이 브라우저는 이미지 복사를 지원하지 않습니다. 다운로드를 이용해 주세요.', 'error')
    return
  }
  try {
    const png = (async () => {
      const res = await fetch(url, { credentials: 'include' })
      if (!res.ok) throw new Error('fetch failed')
      return await _toPngBlob(await res.blob())
    })()
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': png })])
    _atToast('이미지를 복사했습니다', 'success')
  } catch (e) {
    console.error('[image-copy]', e)
    _atToast('이미지를 복사하지 못했습니다.', 'error')
  }
}

/* ── 첨부 일괄 다운로드 바 ─────────────────────────────────────
   연속 파일 메시지 묶음의 첫 메시지 위에 1회 렌더.
   서버가 ZIP 을 스트리밍한다 — POST /api/rooms/:roomId/files/zip */
function FileGroupBar({ files, roomId, isMine }) {
  const [busy, setBusy] = useState(false)
  const total = files.reduce((a, m) => a + (Number(m.fileSize ?? m.file_size) || 0), 0)
  // [CHANGE 2026-09-13] 최소 단위 KB — 파일 버블 표기와 통일
  const fmt = b => b >= 1048576 ? `${(b/1048576).toFixed(1)} MB`
                 : `${Math.max(0.1, b/1024).toFixed(1)} KB`

  const run = async () => {
    if (busy) return
    setBusy(true)
    try {
      const token = localStorage.getItem('at_token') || sessionStorage.getItem('at_token_s') || ''
      const res = await fetch(`/talk/api/rooms/${roomId}/files/zip`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        credentials: 'include',
        body: JSON.stringify({ messageIds: files.map(m => m.id) }),
      })
      if (!res.ok) {
        let msg = '파일을 받지 못했습니다.'
        try { msg = (await res.json())?.error || msg } catch (_) {}
        _atToast(msg, 'error'); return
      }
      const blob = await res.blob()
      const obj  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      const cd   = res.headers.get('content-disposition') || ''
      const m    = cd.match(/filename="([^"]+)"/)
      a.href = obj; a.download = m ? m[1] : 'attachments.zip'
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(obj), 1000)
    } catch (_) {
      _atToast('다운로드에 실패했습니다. 잠시 후 다시 시도해 주세요.', 'error')
    } finally { setBusy(false) }
  }

  return (
    <div style={{
      display:'flex', justifyContent: isMine ? 'flex-end' : 'flex-start',
      marginBottom:4, maxWidth:'100%',
    }}>
      {/* [DESIGN 2026-09-13] 아웃라인 알약.
          채도 높은 버튼은 채팅 화면에서 가장 진한 색이 되어, 정작 내용인 파일
          버블보다 먼저 눈에 들어온다. 보조 기능이므로 톤을 낮추고 아이콘 +
          명확한 레이블로 발견성만 확보한다. */}
      <button onClick={run} disabled={busy} style={{
        display:'inline-flex', alignItems:'center', gap:6,
        background:'transparent',
        border:'0.5px solid #c3cedd', borderRadius:20,
        padding:'5px 12px 5px 10px',
        color: busy ? '#9ca3af' : '#4a5a72',
        cursor: busy ? 'default' : 'pointer',
        whiteSpace:'nowrap', fontFamily:'inherit',
        transition:'background-color .12s, border-color .12s',
      }}
        onMouseEnter={e => { if (!busy) { e.currentTarget.style.background = 'rgba(36,85,164,0.05)'; e.currentTarget.style.borderColor = '#9fb3cc' } }}
        onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.borderColor = '#c3cedd' }}>
        {busy ? (
          <span style={{
            width:12, height:12, border:'2px solid rgba(74,90,114,0.25)',
            borderTopColor:'#4a5a72', borderRadius:'50%', display:'inline-block',
            animation:'atspin 0.8s linear infinite',
          }}/>
        ) : (
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M4 20h16"/>
          </svg>
        )}
        <span style={{ fontSize:11.5, fontWeight:500 }}>
          {busy ? '준비 중...' : '전체 다운로드'}
        </span>
        {!busy && (
          <span style={{ fontSize:10.5, color:'#8b97ad' }}>
            {files.length}개{total > 0 ? ` · ${fmt(total)}` : ''}
          </span>
        )}
      </button>
    </div>
  )
}

function ImageBubble({ msg, isMine, resolveUrl, onDelete, onPreview }) {
  const url = resolveUrl(msg.fileUrl)
  const [hover, setHover] = useState(false)
  const isMobileView = typeof window !== 'undefined' && window.innerWidth < 768

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{ position:'relative', display:'block', overflow:'visible',
        width:'100%', maxWidth:320, minWidth:0 }}>
      <img
        src={url}
        alt={msg.fileName || '이미지'}
        style={{ width:'100%', maxWidth:320, maxHeight:280, borderRadius:10,
          objectFit:'contain', border:'.5px solid var(--border)',
          display:'block', background:'#f0f2f5', cursor:'pointer' }}
        onClick={() => {
          // [v3 PATCH] 클릭 시 라이트박스 미리보기 (새 탭 X)
          if (onPreview) onPreview(msg, url)
          else { try { window.open(url, '_blank', 'noopener,noreferrer') } catch {} }
        }}
        onLoad={e => { e.target.style.display = 'block' }}
        onError={e => { e.target.style.opacity = '0.3' }}
      />

      {/* [v3 PATCH] 호버 액션 (데스크톱만) — 상세보기 + 다운로드 */}
      {!isMobileView && hover && (
        <div style={{
          position:'absolute', top:6, right:6,
          display:'flex', gap:4,
        }}>
          {/* [NEW 2026-09-13] 이미지 복사 */}
          {CAN_COPY_IMAGE && (
            <button
              onClick={e => { e.stopPropagation(); copyImageToClipboard(url) }}
              title="이미지 복사"
              style={{
                width:28, height:28, borderRadius:'50%',
                background:'rgba(255,255,255,0.95)',
                border:'0.5px solid #d1d5db',
                display:'flex', alignItems:'center', justifyContent:'center',
                cursor:'pointer', color:'#4b5563',
                transition:'background-color .12s, color .12s',
              }}
              onMouseEnter={e => { e.currentTarget.style.background='#fff'; e.currentTarget.style.color='#1f2937' }}
              onMouseLeave={e => { e.currentTarget.style.background='rgba(255,255,255,0.95)'; e.currentTarget.style.color='#4b5563' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="8.5" y="8.5" width="11" height="11" rx="2"/>
                <path d="M15.5 5.5H6a1.5 1.5 0 0 0-1.5 1.5v9.5"/>
              </svg>
            </button>
          )}

          {/* 상세보기 (NEW) */}
          <button
            onClick={e => {
              e.stopPropagation()
              if (onPreview) onPreview(msg, url)
            }}
            title="상세보기 (확대)"
            style={{
              width:28, height:28, borderRadius:'50%',
              background:'rgba(255,255,255,0.95)',
              border:'0.5px solid #d1d5db',
              display:'flex', alignItems:'center', justifyContent:'center',
              cursor:'pointer', color:'#4b5563',
              transition:'background-color .12s, color .12s',
            }}
            onMouseEnter={e => { e.currentTarget.style.background='#fff'; e.currentTarget.style.color='#1f2937' }}
            onMouseLeave={e => { e.currentTarget.style.background='rgba(255,255,255,0.95)'; e.currentTarget.style.color='#4b5563' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8"/>
              <line x1="21" y1="21" x2="16.65" y2="16.65"/>
              <line x1="11" y1="8" x2="11" y2="14"/>
              <line x1="8" y1="11" x2="14" y2="11"/>
            </svg>
          </button>

          {/* 다운로드 */}
          <a href={url} download={msg.fileName} target="_blank" rel="noreferrer" title="다운로드"
            onClick={e => e.stopPropagation()}
            style={{
              width:28, height:28, borderRadius:'50%',
              background:'rgba(255,255,255,0.95)',
              border:'0.5px solid #d1d5db',
              display:'flex', alignItems:'center', justifyContent:'center',
              textDecoration:'none', color:'#4b5563',
              transition:'background-color .12s, color .12s',
            }}
            onMouseEnter={e => { e.currentTarget.style.background='#fff'; e.currentTarget.style.color='#1f2937' }}
            onMouseLeave={e => { e.currentTarget.style.background='rgba(255,255,255,0.95)'; e.currentTarget.style.color='#4b5563' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
          </a>
        </div>
      )}

      {/* 모바일 — 다운로드만 항상 표시 (호버 X) */}
      {isMobileView && (
        <a href={url} download={msg.fileName} target="_blank" rel="noreferrer" title="다운로드"
          onClick={e => e.stopPropagation()}
          style={{ position:'absolute', top:6, right:6,
            width:28, height:28, borderRadius:'50%',
            background:'rgba(255,255,255,0.95)',
            border:'0.5px solid #d1d5db',
            display:'flex', alignItems:'center', justifyContent:'center',
            textDecoration:'none', color:'#4b5563',
          }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
        </a>
      )}
    </div>
  )
}

/* ── ≡ 더보기 드롭다운 ── */
/* [UPDATED 2026-04-24]
 * - 음성통화/원격강의 항목 추가 (상단)
 * - "대화 내용", "알림 토글" 제거
 */
// ─────────────────────────────────────────────────────────────────────────────
// [v19] ForwardModal — 메시지 전달 모달 (별도 컴포넌트)
//   기존 IIFE 패턴(useState 흉내 + forwardMsg 객체에 _q/_targets 저장)이
//   IME 한글 조합 도중 controlled input 동기화로 입력이 끊기는 문제를 일으켜
//   별도 컴포넌트 + 자체 useState 로 분리.
// ─────────────────────────────────────────────────────────────────────────────
function ForwardModal({ forwardMsg, onClose, roomId, rooms, users, user, onlineUsers }) {
  const [q, setQ] = useState('')
  const [note, setNote] = useState('')
  const [targets, setTargets] = useState([])
  const _allRooms = rooms || []

  const _normQ = (q || '').toLowerCase().trim()

  // 1:1 대화방 목록
  const _directRooms = _allRooms
    .filter(r => r.id !== roomId && r.type === 'direct')
    .map(r => {
      const other = (r.members||[]).find(m => (m?.id||m) !== user?.id)
      const otherUser = (users||[]).find(u => u.id === (other?.id||other))
      return { ...r, _displayName: otherUser?.username || other?.username || r.name || '대화',
        _tenantName: otherUser?.tenantName || r.tenantName || '',
        _avatarUser: otherUser || { username: r.name } }
    })
    .filter(r => !_normQ || r._displayName.toLowerCase().includes(_normQ) || r._tenantName.toLowerCase().includes(_normQ))

  // 주소록 회원 (users) — 이미 1:1방 있는 회원 제외 후 회사별 그룹핑
  const _directUserIds = new Set(_directRooms.map(r => {
    const other = (r.members||[]).find(m => (m?.id||m) !== user?.id)
    return other?.id || other
  }).filter(Boolean).map(String))

  const _contactUsers = (users||[])
    .filter(u => u.id !== user?.id && !_directUserIds.has(String(u.id)))
    .filter(u => !_normQ ||
      (u.username||'').toLowerCase().includes(_normQ) ||
      (u.tenantName||'').toLowerCase().includes(_normQ) ||
      (u.displayName||'').toLowerCase().includes(_normQ))
    .map(u => ({ ...u, _isVirtualUser: true, _displayName: u.username || u.displayName }))

  // 회사별 그룹핑
  const _grouped = new Map()
  for (const u of _contactUsers) {
    const key = u.tenantId || u.tenantName || '기타'
    if (!_grouped.has(key)) _grouped.set(key, { tenantName: u.tenantName || '기타', items: [] })
    _grouped.get(key).items.push(u)
  }

  const _filtered = (() => {
    if (!_normQ) {
      return _allRooms
        .filter(r => r.id !== roomId)
        .slice(0, 50)
        .map(r => ({
          ...r,
          _displayName: r.name || (r.members||[]).find(m=>m.id!==user?.id)?.username || '대화'
        }))
    }
    const _matchField = (val) => {
      if (val == null) return false
      return String(val).toLowerCase().trim().includes(_normQ)
    }
    // [DEBUG v21] 어떤 필드가 매칭되는지 추적
    const _DEBUG = true   // 콘솔에 검색 디버그 정보 출력
    const _debugLog = []
    const _matchFieldDbg = (val, fieldName, owner) => {
      if (val == null) return false
      const hit = String(val).toLowerCase().trim().includes(_normQ)
      if (hit && _DEBUG) {
        _debugLog.push({ owner, field: fieldName, value: String(val), match: _normQ })
      }
      return hit
    }
    // ① 채팅방 매칭 — 방 이름 / 회사명 / 멤버 username
    const roomMatches = _allRooms.filter(r => {
      if (r.id === roomId) return false
      const tag = `room:${r.id}|${r.name||'(no name)'}|type=${r.type}`
      if (_matchFieldDbg(r.name, 'r.name', tag)) return true
      if (_matchFieldDbg(r.tenantName, 'r.tenantName', tag)) return true
      const members = (r.members || [])
      for (const m of members) {
        if (typeof m === 'object') {
          if (_matchFieldDbg(m.username, 'm.username', tag)) return true
          if (_matchFieldDbg(m.displayName, 'm.displayName', tag)) return true
        }
      }
      return false
    })
    // ② 사용자 매칭 — 이름 / 회사명 / 부서
    const matchedRoomMemberIds = new Set()
    roomMatches.forEach(r => {
      if (r.type === 'direct') {
        ;(r.members||[]).forEach(m => {
          const mid = m?.id || m
          if (mid && mid !== user?.id) matchedRoomMemberIds.add(mid)
        })
      }
    })
    // [FIX 2026-04-30 v23] 중복 노출 방지 — ID 기준 단일 dedupe
    //   원칙: ID 가 다르면 다른 사용자(동명이인 포함). 둘 다 표시.
    //         ID 가 같은데 users 배열에 두 번 들어있는 경우만 중복으로 간주하고 첫 번째만 노출.
    //   이전 v22 의 name+tenant dedupe 는 동명이인을 잘못 가리는 부작용이 있어 제거.
    const _seenIds = new Set()
    const userMatches = (users||[])
      .filter(u => {
        if (!u || !u.id) return false
        if (u.id === user?.id) return false
        if (matchedRoomMemberIds.has(u.id)) return false
        // ID 중복 제거 — users 배열에 같은 ID 가 두 번 들어와도 첫 번째만
        if (_seenIds.has(u.id)) return false
        const tag = `user:${u.id}|${u.username||'(no username)'}|tenant=${u.tenantName||'-'}`
        const _matched =
             _matchFieldDbg(u.username, 'u.username', tag)
          || _matchFieldDbg(u.displayName, 'u.displayName', tag)
          || _matchFieldDbg(u.tenantName, 'u.tenantName', tag)
          || _matchFieldDbg(u.department, 'u.department', tag)
        if (_matched) {
          _seenIds.add(u.id)   // 매칭 통과한 ID 만 등록 (필터 통과 시점)
        }
        return _matched
      })
      .map(u => ({
        _isVirtualUser: true,
        id: `__user_${u.id}`,
        userId: u.id,
        name: u.username || u.displayName || '?',
        tenantName: u.tenantName,
        department: u.department,
        avatarUrl: u.avatarUrl,
        type: 'direct',
      }))
    if (_DEBUG) {
      console.group(`🔍 전달 검색 디버그 — q="${_normQ}"`)

      // 1) 입력 데이터 상태
      console.log(`📦 데이터: users=${(users||[]).length}명, rooms=${_allRooms.length}개, currentUser.id=${user?.id}`)

      // 2) 검색어가 username 에 부분 매칭되는 모든 사용자 (필터 통과 무관)
      //    여기에 김길동이 있으면 데이터는 정상 → 필터 로직이 제외 중
      //    여기에 김길동이 없으면 → users 배열에 김길동이 아예 없거나 username 필드 다름
      const allUsernameHits = (users||[]).filter(u =>
        u && u.username && String(u.username).toLowerCase().includes(_normQ)
      )
      console.log(`👤 username 에 "${_normQ}" 포함하는 사용자 ${allUsernameHits.length}명:`,
        allUsernameHits.map(u => ({
          id: u.id, username: u.username, displayName: u.displayName,
          tenantName: u.tenantName, department: u.department,
          memberType: u.memberType,
          isMe: u.id === user?.id,
        })))

      // [v23] 중복 검출 — 같은 ID 가 users 배열에 두 번 이상 들어있는지
      //   동명이인(다른 ID)은 정상 데이터이므로 dedupe 검사 대상이 아님
      const _idCount = {}
      ;(users||[]).forEach(u => {
        if (!u || !u.id) return
        _idCount[u.id] = (_idCount[u.id] || 0) + 1
      })
      const dupIds = Object.entries(_idCount).filter(([_, n]) => n > 1)
      if (dupIds.length > 0) {
        console.warn(`🔁 users 배열에 같은 ID 가 중복된 항목 ${dupIds.length}건:`)
        dupIds.forEach(([id, n]) => {
          const dups = (users||[]).filter(u => u.id === id)
          console.warn(`   • id=${id} → ${n}회 등록`,
            dups.map(u => ({ username: u.username, tenantName: u.tenantName,
              memberType: u.memberType, email: u.email, department: u.department })))
        })
        console.warn(`   ⚠️ 클라이언트는 ID dedupe 로 첫 번째만 표시. 백엔드 store 머지 로직 점검 권장.`)
      }

      // 3) 검색어가 포함된 사용자 중 최종 결과에서 빠진 사람
      const missingUsers = allUsernameHits
        .filter(u => u.id !== user?.id)
        .filter(u => !userMatches.find(m => m.userId === u.id))
        .filter(u => !roomMatches.find(r => r.type==='direct' &&
          (r.members||[]).some(m => (m?.id||m) === u.id)))
      if (missingUsers.length > 0) {
        console.warn(`⚠️ 결과에서 누락된 사용자 ${missingUsers.length}명:`)
        missingUsers.forEach(u => {
          // 누락 이유 진단
          const reasons = []
          if (matchedRoomMemberIds.has(u.id)) reasons.push('matchedRoomMemberIds 에 있음(중복 제거됨)')
          // userMatches.filter 통과 못한 이유 — 실제로 매칭되는 필드가 있는지 검증
          const hasUsernameHit = u.username && String(u.username).toLowerCase().trim().includes(_normQ)
          const hasDisplayNameHit = u.displayName && String(u.displayName).toLowerCase().trim().includes(_normQ)
          const hasTenantHit = u.tenantName && String(u.tenantName).toLowerCase().trim().includes(_normQ)
          const hasDeptHit = u.department && String(u.department).toLowerCase().trim().includes(_normQ)
          if (!hasUsernameHit && !hasDisplayNameHit && !hasTenantHit && !hasDeptHit) {
            reasons.push('필터 통과 가능 필드 매칭 0건 (한글 정규화 문제 가능?)')
          }
          if (!u.id) reasons.push('u.id 가 falsy')
          console.warn(`   • ${u.username} (id=${u.id})`, reasons.length ? reasons : '이유 불명', u)
        })
      }

      // 4) 매칭된 항목 상세 표
      if (_debugLog.length > 0) {
        console.log(`✅ 매칭된 필드 (${_debugLog.length}건):`)
        console.table(_debugLog)
      }

      // 5) roomMatches 데이터 형태 — members 가 객체배열인지 ID배열인지
      console.log(`🏠 roomMatches (${roomMatches.length}):`)
      roomMatches.forEach(r => {
        const memberShape = Array.isArray(r.members)
          ? (r.members.length === 0 ? 'empty' :
             typeof r.members[0] === 'object' ? `object[${r.members.length}]` :
             `${typeof r.members[0]}[${r.members.length}]`)
          : typeof r.members
        console.log(`   • ${r.name||'(no name)'} type=${r.type} membersShape=${memberShape}`, r.members)
      })

      // 6) 최종 사용자 매칭 결과
      console.log(`✅ 최종 userMatches (${userMatches.length}):`,
        userMatches.map(m => `${m.name}(${m.userId})`))

      // 7) matchedRoomMemberIds Set 내용
      console.log(`🚫 matchedRoomMemberIds (사용자 매칭에서 제외된 ID들):`, [...matchedRoomMemberIds])

      console.groupEnd()
    }
    return [...roomMatches, ...userMatches]
  })() // eslint-disable-line

  const _toggleTarget = (id) => {
    setTargets(prev => prev.includes(id) ? prev.filter(t => t !== id) : [...prev, id])
  }

  const _doSend = async () => {
    if (!targets.length) return
    const sock = useStore.getState().ws
    if (!sock || sock.readyState !== 1) return
    for (const tid of targets) {
      let actualRoomId = tid
      if (typeof tid === 'string' && tid.startsWith('__user_')) {
        const userIdToCreate = tid.slice('__user_'.length)
        try {
          const result = await roomAPI.createDirect(userIdToCreate)
          actualRoomId = result?.id || result?.roomId || result?.room?.id
          if (!actualRoomId) {
            console.warn('[forward] createDirect 응답에 roomId 없음', result)
            continue
          }
        } catch (e) {
          console.error('[forward] createDirect 실패', e)
          window.dispatchEvent(new CustomEvent('at:toast',
            { detail:{ msg:'대화방 생성 실패', type:'error' } }))
          continue
        }
      }
      if (note.trim()) {
        sock.send(JSON.stringify({ type:'message', roomId: actualRoomId, msgType:'text', content: note.trim() }))
      }
      if (forwardMsg.fileName) {
        sock.send(JSON.stringify({ type:'message', roomId: actualRoomId, msgType:'file',
          content: forwardMsg.fileName, fileName: forwardMsg.fileName,
          fileSize: forwardMsg.fileSize, fileUrl: forwardMsg.fileUrl, isForwarded: true }))
      } else {
        sock.send(JSON.stringify({ type:'message', roomId: actualRoomId, msgType:'text', content: forwardMsg.content, isForwarded: true }))
      }
    }
    onClose()
    window.dispatchEvent(new CustomEvent('at:toast', { detail:{ msg:`${targets.length}개 대화방에 전달했습니다.`, type:'success' } }))
  }

  return (
    <div style={{
      position:'absolute', inset:0, zIndex:9000,
      background:'rgba(0,0,0,0.35)',
      display:'flex', alignItems:'center', justifyContent:'center',
      borderRadius:'inherit',
    }} onMouseDown={e=>e.stopPropagation()}>
      <div style={{
        background:'#fff', borderRadius:14, padding:'0',
        width:'min(480px, 90%)', maxHeight:'80%',
        boxShadow:'0 8px 32px rgba(0,0,0,0.20)',
        display:'flex', flexDirection:'column',
      }}>
        {/* 헤더 */}
        <div style={{ display:'flex', alignItems:'center', padding:'16px 16px 10px',
          borderBottom:'0.5px solid var(--border-s,#e5e7eb)', flexShrink:0 }}>
          <span style={{ fontSize:15, fontWeight:600, color:'var(--text-1)', flex:1 }}>전달 메시지</span>
          <button onClick={onClose}
            style={{ width:28, height:28, border:'none', background:'transparent',
              display:'flex', alignItems:'center', justifyContent:'center',
              cursor:'pointer', borderRadius:7 }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="var(--text-3,#9ca3af)" strokeWidth="2.2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        {/* 선택된 항목 칩 — [FIX 2026-06-30] 2행 고정 + 초과 시 스크롤 */}
        {targets.length > 0 && (
          <div style={{ display:'flex', flexWrap:'wrap', gap:6, padding:'10px 14px 4px',
            borderBottom:'0.5px solid var(--border-s,#e5e7eb)', flexShrink:0, maxHeight:62, overflowY:'auto' }}>
            {targets.map(tid => {
              let tname
              if (typeof tid === 'string' && tid.startsWith('__user_')) {
                const uid = tid.slice('__user_'.length)
                const u = (users||[]).find(x => x.id === uid)
                tname = u?.username || u?.displayName || '사용자'
              } else {
                const tr = _allRooms.find(r=>r.id===tid)
                tname = tr?.name || (tr?.members||[]).find(m=>m.id!==user?.id)?.username || '대화'
              }
              return (
                <div key={tid} style={{ display:'flex', alignItems:'center', gap:4,
                  padding:'3px 8px 3px 5px', borderRadius:20,
                  background:'var(--accent-light,#e8f0fb)', border:'1px solid var(--accent)' }}>
                  <div style={{ width:18, height:18, borderRadius:'50%',
                    background:'var(--accent)', color:'#fff',
                    display:'flex', alignItems:'center', justifyContent:'center',
                    fontSize:9, fontWeight:500, flexShrink:0 }}>
                    {tname[0]}
                  </div>
                  <span style={{ fontSize:11, color:'var(--accent)', fontWeight:500 }}>{tname}</span>
                  <button onClick={()=>_toggleTarget(tid)}
                    style={{ border:'none', background:'transparent', cursor:'pointer',
                      padding:0, display:'flex', alignItems:'center', color:'var(--accent)' }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none"
                      stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round">
                      <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                    </svg>
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {/* 검색 */}
        <div style={{ padding:'10px 14px 6px', flexShrink:0 }}>
          <div style={{ position:'relative' }}>
            <svg style={{ position:'absolute', left:10, top:'50%', transform:'translateY(-50%)',
              width:14, height:14, stroke:'var(--text-4,#9ca3af)', fill:'none',
              strokeWidth:1.8, strokeLinecap:'round' }}
              viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>
            <input
              placeholder="이름, 회사명 입력"
              value={q}
              onChange={e => setQ(e.target.value)}
              autoFocus
              style={{ width:'100%', height:36, background:'var(--bg-2,#f5f7fa)',
                border:'0.5px solid var(--border-s,#e5e7eb)', borderRadius:10,
                padding:'0 12px 0 34px', fontSize:13, outline:'none', fontFamily:'inherit' }}
            />
          </div>
        </div>


        {/* 목록: 1:1 대화방 + 주소록 회원 (회사별 그룹핑) */}
        <div style={{ flex:1, overflowY:'auto' }}>
          {/* 1:1 대화방 섹션 */}
          {_directRooms.length > 0 && (
            <>
              <div style={{ padding:'5px 14px 3px', fontSize:11, fontWeight:600,
                color:'var(--text-3,#9ca3af)', background:'var(--bg-2,#f5f7fa)',
                borderBottom:'0.5px solid var(--border-s,#e5e7eb)',
                borderTop:'0.5px solid var(--border-s,#e5e7eb)' }}>
                1:1 대화방 ({_directRooms.length})
              </div>
              {_directRooms.map(r => {
                const _sel = targets.includes(r.id)
                const _av = r._avatarUser || { username: r._displayName }
                return (
                  <div key={r.id} onClick={() => _toggleTarget(r.id)}
                    style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 14px', cursor:'pointer',
                      borderBottom:'0.5px solid transparent',
                      background: _sel ? 'var(--accent-light,#eef3fc)' : 'transparent' }}
                    onMouseEnter={e=>{ if(!_sel) e.currentTarget.style.background='var(--hover-bg,#f7f9fc)' }}
                    onMouseLeave={e=>{ e.currentTarget.style.background=_sel?'var(--accent-light,#eef3fc)':'transparent' }}>
                    <div style={{ width:36, height:36, borderRadius:'50%', flexShrink:0,
                      background: avatarColor(_av?.username || r._displayName || ''),
                      display:'flex', alignItems:'center', justifyContent:'center',
                      fontSize:14, fontWeight:700, color:'#fff' }}>
                      {(r._displayName||'?')[0].toUpperCase()}
                    </div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:500, color:'var(--text-1)',
                        overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                        {r._displayName}
                      </div>
                      {r._tenantName && (
                        <div style={{ fontSize:11, color:'var(--text-3)', marginTop:1 }}>{r._tenantName}</div>
                      )}
                    </div>
                    <div style={{ width:20, height:20, borderRadius:'50%', flexShrink:0,
                      border: _sel ? 'none' : '1.5px solid var(--border,#d1d5db)',
                      background: _sel ? 'var(--accent)' : 'transparent',
                      display:'flex', alignItems:'center', justifyContent:'center' }}>
                      {_sel && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>}
                    </div>
                  </div>
                )
              })}
            </>
          )}

          {/* 주소록 회원 — 회사별 그룹핑 (회색 헤더 통일) */}
          {[..._grouped.entries()].map(([key, group]) => (
            <div key={key}>
              <div style={{ padding:'6px 14px 4px', fontSize:11, fontWeight:600,
                color:'#6b7787', background:'#f0f2f5',
                borderBottom:'0.5px solid var(--border-s,#e5e7eb)',
                borderTop:'0.5px solid var(--border-s,#e5e7eb)' }}>
                {group.tenantName} ({group.items.length})
              </div>
              {group.items.map(u => {
                const tid = `__user_${u.id}`
                const _sel = targets.includes(tid)
                const _av = { id: u.id, username: u.username || u.displayName, avatarUrl: u.avatarUrl }
                return (
                  <div key={u.id} onClick={() => _toggleTarget(tid)}
                    style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 14px', cursor:'pointer',
                      borderBottom:'0.5px solid transparent',
                      background: _sel ? 'var(--accent-light,#eef3fc)' : 'transparent' }}
                    onMouseEnter={e=>{ if(!_sel) e.currentTarget.style.background='var(--hover-bg,#f7f9fc)' }}
                    onMouseLeave={e=>{ e.currentTarget.style.background=_sel?'var(--accent-light,#eef3fc)':'transparent' }}>
                    <div style={{ width:36, height:36, borderRadius:'50%', flexShrink:0,
                      background: avatarColor(u.username || u.displayName || ''),
                      display:'flex', alignItems:'center', justifyContent:'center',
                      fontSize:14, fontWeight:700, color:'#fff' }}>
                      {(u.username || u.displayName || '?')[0].toUpperCase()}
                    </div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:500, color:'var(--text-1)',
                        overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                        {u.username || u.displayName}
                      </div>
                      {u.tenantName && (
                        <div style={{ fontSize:11, color:'var(--text-3)', marginTop:1 }}>{u.tenantName}</div>
                      )}
                    </div>
                    {(Number(u.memberType) === 1) && (
                      <span style={{ fontSize:9, padding:'1px 5px', borderRadius:3, flexShrink:0,
                        background:'#fff0e8', color:'#c07030', fontWeight:500 }}>ERP</span>
                    )}
                    {(Number(u.memberType) === 2) && (
                      <span style={{ fontSize:9, padding:'1px 5px', borderRadius:3, flexShrink:0,
                        background:'#e8f5ee', color:'#27863a', fontWeight:500 }}>파트너</span>
                    )}
                    <div style={{ width:20, height:20, borderRadius:'50%', flexShrink:0,
                      border: _sel ? 'none' : '1.5px solid var(--border,#d1d5db)',
                      background: _sel ? 'var(--accent)' : 'transparent',
                      display:'flex', alignItems:'center', justifyContent:'center' }}>
                      {_sel && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>}
                    </div>
                  </div>
                )
              })}
            </div>
          ))}

          {_directRooms.length === 0 && _grouped.size === 0 && (
            <div style={{ fontSize:12, color:'var(--text-4,#c0c4cc)', textAlign:'center', padding:'24px 0' }}>
              검색 결과가 없습니다
            </div>
          )}
        </div>


        {/* 메시지 추가 입력 */}
        <div style={{ padding:'8px 14px 0', borderTop:'0.5px solid var(--border-s,#e5e7eb)', flexShrink:0 }}>
          <textarea
            placeholder="메시지 추가(선택 사항)"
            value={note}
            onChange={e => setNote(e.target.value)}
            rows={2}
            style={{ width:'100%', padding:'8px 10px', fontSize:12,
              border:'0.5px solid var(--border-s,#e5e7eb)', borderRadius:8,
              background:'var(--bg-2,#f8f9fb)', resize:'none', outline:'none',
              fontFamily:'inherit', color:'var(--text-1)' }}
          />
        </div>
        <div style={{ display:'flex', gap:8, padding:'10px 14px 14px', flexShrink:0 }}>
          <button onClick={onClose}
            style={{ flex:1, padding:'12px 0', borderRadius:10, border:'0.5px solid var(--border-s)',
              background:'#fff', fontSize:14, color:'var(--text-2)', cursor:'pointer', fontFamily:'inherit' }}>
            취소
          </button>
          <button
            onClick={_doSend}
            disabled={!targets.length}
            style={{ flex:1, padding:'12px 0', borderRadius:10, border:'none',
              background: targets.length ? 'var(--accent)' : '#d1d5db',
              fontSize:14, color:'#fff', cursor: targets.length ? 'pointer' : 'not-allowed',
              fontWeight:600, fontFamily:'inherit' }}>
            {targets.length ? `전달하기 (${targets.length})` : '전달하기'}
          </button>
        </div>
      </div>
    </div>
  )
}

function MoreDropdown({ isGroup, isOwner, autoConverted, onLeave, onRoomSettings, starred, setStarred, onClose,
  onAddMember, onExternalInvite, onShowRoomUrl, onBlockUser, onUnblockUser, isBlocked,
  onVoiceCall, onVideoCall, voiceDisabledReason, videoDisabledReason,
  roomCallActive, roomLectureActive,
  isBotRoom, isSelf = false }) {
  const row = (icon, label, action, color, disabled, reason) => (
    <button onMouseDown={e=>e.stopPropagation()}
      onClick={()=>{ if (disabled) return; action?.(); onClose() }}
      disabled={disabled}
      title={disabled ? reason : undefined}
      style={{ width:'100%', padding:'9px 14px', border:'none', background:'none',
        display:'flex', alignItems:'center', gap:10,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.4 : 1,
        fontSize:12.5, color: color||'var(--text-1)', textAlign:'left', fontFamily:'inherit' }}
      onMouseEnter={e=>{ if (!disabled) e.currentTarget.style.background=color?'#fef2f2':'var(--list-hover-bg)' }}
      onMouseLeave={e=>e.currentTarget.style.background='none'}>
      <span style={{ color: color||'var(--text-3)', display:'flex', flexShrink:0 }}>{icon}</span>
      {label}
    </button>
  )
  const tog = (icon, label, val, setter) => (
    <div onMouseDown={e=>e.stopPropagation()} onClick={()=>setter(v=>!v)}
      style={{ display:'flex', alignItems:'center', gap:10, padding:'9px 14px', cursor:'pointer' }}
      onMouseEnter={e=>e.currentTarget.style.background='var(--list-hover-bg)'}
      onMouseLeave={e=>e.currentTarget.style.background='none'}>
      <span style={{ color: val?'var(--accent)':'var(--text-3)', display:'flex', flexShrink:0 }}>{icon}</span>
      <span style={{ flex:1, fontSize:12.5, color:'var(--text-1)' }}>{label}</span>
      <div style={{ width:34, height:18, borderRadius:9, background: val?'var(--accent)':'var(--border)',
        display:'flex', alignItems:'center', padding:'0 2px', transition:'background .2s', flexShrink:0 }}>
        <div style={{ width:14, height:14, borderRadius:'50%', background:'#fff',
          transform: val?'translateX(16px)':'translateX(0)', transition:'transform .2s' }}/>
      </div>
    </div>
  )
  const sep = <div style={{ height:'.5px', background:'var(--border)', margin:'3px 10px' }}/>
  return (
    <div onMouseDown={e=>e.stopPropagation()} style={{
      position:'absolute', top:32, right:0, width:210,
      background:'var(--bg-surface)', borderRadius:12, border:'.5px solid var(--border-s)',
      boxShadow:'0 8px 28px rgba(0,0,0,.18)', zIndex:300, overflow:'hidden', paddingBottom:6,
    }}>
      {/* ── [NEW 2026-04-24] 통화/강의 ── */}
      {!isBotRoom && !isSelf && onVoiceCall && row(
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.9 10.9 19.79 19.79 0 01.85 2.27 2 2 0 012.82.09h3a2 2 0 012 1.72c.127.96.361 1.903.7 2.81a2 2 0 01-.45 2.11L7.09 7.91a16 16 0 006 6l.98-.98a2 2 0 012.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0122 16.92z"/>
        </svg>,
        roomCallActive
          ? <span>통화 <span style={{ color:'#12b76a', fontWeight:600 }}>· 진행 중</span></span>
          : '통화',
        onVoiceCall, undefined, !!voiceDisabledReason, voiceDisabledReason
      )}
      {/* [REMOVED 2026-07-03] 원격강의 메뉴 항목 제거 — 항상 통화로 시작 후 창 안에서 방장이 강의모드로 전환 */}
      {!isBotRoom && !isSelf && onVoiceCall && sep}

      {/* 멤버 추가 — 항상 표시 */}
      {row(
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>,
        isGroup ? '멤버 초대' : '멤버 추가 (그룹 전환)',
        onAddMember
      )}
      {/* [FIX 2026-05-08 v6] 멤버용 채팅방 URL 복사 — 모달 호출 (부모에서 RoomUrlModal 렌더) */}
      {!autoConverted && row(
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>,
        '방 URL 복사',
        onShowRoomUrl
      )}
      {!autoConverted && row(
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#c2410c" strokeWidth="2" strokeLinecap="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>,
        '1회용 링크 생성',
        onExternalInvite,
        '#7c3aed'
      )}
      {/* [REMOVED 2026-04-24] 알림 토글 제거 — 환경설정에서 관리 */}
      {/* [REMOVED 2026-06-05] 더보기 메뉴 즐겨찾기 토글 제거 */}
      {sep}
      {isGroup && isOwner && row(
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93l-1.41 1.41M5.34 18.66l-1.41 1.41M4.93 4.93l1.41 1.41M18.66 18.66l1.41 1.41M21 12h-2M5 12H3M12 21v-2M12 5V3"/></svg>,
        '방 설정', onRoomSettings
      )}
      {/* 1:1 채팅방에서만 차단/차단해제 표시 */}
      {!isGroup && !isSelf && onBlockUser && (
        isBlocked ? (
          row(
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><path d="M9 12l2 2 4-4"/></svg>,
            '차단 해제', onUnblockUser, '#2563eb'
          )
        ) : (
          row(
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>,
            '차단하기', onBlockUser, '#dc2626'
          )
        )
      )}
      {!isSelf && row(   /* 나와의 채팅은 나갈 수 없음 */
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="3" y1="12" x2="15" y2="12"/></svg>,
        '채팅방 나가기', onLeave, '#e05252'
      )}
    </div>
  )
}

/* ── 👥 멤버 드롭다운 ── */
// [HELPER 2026-04-29 v4] 프로필 이미지 src 일원화
//   - avatarUrl: URL/path/data: 모두 처리 (절대 URL은 그대로, 상대경로는 / 접두사 보장)
//   - avatar_base64: 사용자가 업로드한 프로필 사진 (raw base64 또는 data: 접두사 포함)
//   - 둘 다 없으면 null → 호출부에서 색상 이니셜로 폴백
function resolveAvatarSrc(u) {
  if (!u) return null
  const url = u.avatarUrl
  if (url) {
    if (url.startsWith('data:') || url.startsWith('http') || url.startsWith('blob:')) return url
    return url.startsWith('/') ? url : `/${url}`
  }
  const b64 = u.avatar_base64 || u.avatarBase64
  if (b64) {
    return b64.startsWith('data:') ? b64 : `data:image/png;base64,${b64}`
  }
  return null
}

function MemberDropdown({ room, users, user, onlineUsers, isOwner, onInvite, onKick, onClose }) {
  const [invites, setInvites] = useState([])
  // [NEW 2026-04-24] 내부 확인 팝업 — 연속 작업 가능하도록 drop-down 유지
  // { kind: 'kick' | 'cancelInvite' | 'reinvite', uid?, invId?, name }
  const [confirmBox, setConfirmBox] = useState(null)
  const [busy, setBusy] = useState(false)
  const mergeUsers = useStore(s => s.mergeUsers)

  // [FIX] 드롭다운이 열릴 때 방 멤버 유저 정보를 즉시 fetch → users 스토어 보정
  // (창 최초 오픈 시 비동기 타이밍 차이로 users 스토어가 비어있을 수 있음)
  useEffect(() => {
    if (!room?.id) return
    http.get(`/rooms/${room.id}/members`)
      .then(d => {
        // [FIX 2026-06-07] 응답은 { members:[...], pendingIds:[...] } 객체.
        //   기존 Array.isArray(d) 가드는 항상 false → mergeUsers 미호출 →
        //   타 테넌트 멤버가 store.users 에 없어 '(알 수 없음)' 표시되던 원인.
        const arr = Array.isArray(d) ? d : (d?.members || [])
        if (arr.length) mergeUsers(arr)
      })
      .catch(() => {})
  }, [room?.id])

  // 방장이면 초대 목록 조회
  useEffect(() => {
    if (!isOwner || !room?.id) return
    http.get(`/rooms/${room.id}/invitations`)
      .then(list => setInvites(Array.isArray(list) ? list : []))
      .catch(() => {})
  }, [isOwner, room?.id])

  // [NEW 2026-04-24] 초대 목록 재조회 유틸
  const refreshInvites = async () => {
    try {
      const list = await http.get(`/rooms/${room?.id}/invitations`)
      setInvites(Array.isArray(list) ? list : [])
    } catch {}
  }

  // [CHANGED 2026-04-24] system confirm → 내부 confirmBox
  const cancelInvite = (invId, inviteeName) => {
    setConfirmBox({ kind: 'cancelInvite', invId, name: inviteeName || '해당 멤버' })
  }

  const reinvite = (inv) => {
    setConfirmBox({ kind: 'reinvite', invId: inv.id, inviteeId: inv.inviteeId, name: inv.inviteeName || '해당 멤버' })
  }

  // [NEW 2026-04-24] confirmBox 실제 실행 (onClose 호출 없음 → 드롭다운 유지)
  const runConfirm = async () => {
    if (!confirmBox || busy) return
    setBusy(true)
    try {
      if (confirmBox.kind === 'kick') {
        await onKick?.(confirmBox.uid)
      } else if (confirmBox.kind === 'cancelInvite') {
        await http.delete(`/invitations/${confirmBox.invId}/cancel`)
        setInvites(prev => prev.filter(i => i.id !== confirmBox.invId))
      } else if (confirmBox.kind === 'reinvite') {
        await http.post(`/rooms/${room?.id}/invite`, { memberIds: [confirmBox.inviteeId] })
        await refreshInvites()
      } else if (confirmBox.kind === 'kick2') {
        const { uid, roomId: kRoomId } = confirmBox
        await http.delete(`/rooms/${kRoomId}/members/${uid}`)
        useStore.setState(s=>({ rooms:(s.rooms||[]).map(r=>r.id===kRoomId?{...r,members:(r.members||[]).filter(id=>String(id)!==String(uid))}:r) }))
      } else if (confirmBox.kind === 'kick3') {
        const { uid, roomId: kRoomId } = confirmBox
        await http.delete(`/rooms/${kRoomId}/members/${uid}`)
        useStore.setState(s=>({ rooms:(s.rooms||[]).map(r=>r.id===kRoomId?{...r,members:(r.members||[]).filter(id=>String(id)!==String(uid))}:r) }))
      } else if (confirmBox.kind === 'cancelInvitePanel') {
        await http.delete(`/invitations/${confirmBox.invId}/cancel`)
        useStore.setState(s => ({ pendingInvitations: (s.pendingInvitations||[]).filter(i=>i.id!==confirmBox.invId) }))
      }
    } catch (e) {
      alert(e?.message || '처리 실패')
    } finally {
      setBusy(false)
      setConfirmBox(null)
    }
  }

  const members = room?.members || []
  const online  = members.filter(id => onlineUsers?.has(id))
  const offline = members.filter(id => !onlineUsers?.has(id))
  const ownerId = room?.ownerId || room?.created_by

  // 초대 중 (pending) / 거절됨 (rejected) 분리
  const pendingInvites  = invites.filter(i => i.status === 'pending')
  const rejectedInvites = invites.filter(i => i.status === 'rejected')

  const MRow = ({ uid }) => {
    // [FIX] 우선순위: ① users 스토어 ② props users ③ 본인(user) 객체 ④ 로딩 중
    // 본인(방장/나)은 users 스토어에 없고 user(로그인 객체)에만 존재하므로 별도 체크
    const storeUsers = useStore(s => s.users)
    const u = storeUsers.find(u => u.id === uid)
           || users.find(u => u.id === uid)
           || (uid === user?.id ? user : null)
    const name = getDisplayName(u) || u?.username || u?.displayName || '...'
    const isMe = uid === user?.id
    const isRoomOwner = uid === ownerId
    const isOn = onlineUsers?.has(uid)
    // [FIX 2026-04-29 v5] 멤버현황 프로필 아이콘 통일 — Avatar 컴포넌트 사용
    //   ① avatarUrl + avatar_base64 모두 지원 (resolveAvatarSrc 통과)
    //   ② Avatar 내부에서 useStore.users 자동 구독 → 프로필 사진 변경 시 즉시 반영
    //      WS 'user_profile_updated' → patchUser → store.users 갱신 → 이 컴포넌트 re-render
    //   ③ 폴백 시 채팅창 다른 곳과 동일한 한글 초성 기반 그라데이션 (avatarColor 해시 색상 → 시안 일관성 향상)
    //   ④ 온/오프라인 점은 기존 디자인(--online/--offline 변수, 28px 우하단 8px) 유지 → forceOnline로 Avatar 흑백필터와 동기
    const avatarSrcResolved = resolveAvatarSrc(u)
    const avatarUserObj = u ? { ...u, avatarUrl: avatarSrcResolved || u?.avatarUrl } : { username: name }
    return (
      <div style={{ display:'flex', alignItems:'center', gap:10, padding:'7px 12px', cursor:'default',
        background:'none', transition:'background .1s' }}
        onMouseEnter={e=>e.currentTarget.style.background='var(--list-hover-bg)'}
        onMouseLeave={e=>e.currentTarget.style.background='none'}>
        {/* [FIX 2026-04-30 v32] 멤버 아바타 사이즈 확장 28 → 36px (size 7 → 9) */}
        <div style={{ position:'relative', flexShrink:0 }}>
          <Avatar user={avatarUserObj} size={9} rounded="circle" forceOnline={isOn} />
          <span style={{ position:'absolute', bottom:-1, right:-1, width:10, height:10, borderRadius:'50%',
            background: isOn?'var(--online)':'var(--offline)', border:'1.5px solid var(--bg-surface)' }}/>
        </div>
        <div style={{ flex:1, minWidth:0 }}>
          {/* [FIX 2026-04-30 v30] 멤버현황 폰트 사이즈 확대 + 검정색
              이전: 11.5px / var(--text-1) (회색)
              변경: 13px / #1a2233 (거의 검정) — 가독성 향상 */}
          <div style={{ fontSize:13, fontWeight:500, color:'#1a2233', display:'flex', alignItems:'center', gap:4 }}>
            <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{name}</span>
            {isRoomOwner && <span style={{ fontSize:9, padding:'1px 5px', borderRadius:3, background:'rgba(255,255,255,0.08)', color:'rgba(255,255,255,0.40)', fontWeight:400, flexShrink:0 }}>방장</span>}
            {isMe && <span style={{ fontSize:9.5, padding:'1px 5px', borderRadius:3, background:'rgba(38,93,166,0.1)', color:'#1d4ed8', fontWeight:500, flexShrink:0 }}>나</span>}
          </div>
          {/* [UPDATED 2026-04-24] 회사명 + 실시간 상태 표시 */}
          {/* [v30] 회사명 폰트 9.5 → 11px, 색 진하게 */}
          {/* [FIX 2026-04-30 v32] 행 레벨 ●온라인/오프라인 코멘트 제거 — 섹션 분류로 충분 */}
          <div style={{ fontSize:11, color:'#4b5563', marginTop:1, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
            {u?.tenantName || ''}
          </div>
        </div>
        {isOwner && !isMe && (
          <button title="내보내기"
            onClick={(e)=>{
              e.stopPropagation()
              // [CHANGED 2026-04-24] 내부 확인 팝업 사용 + 드롭다운 유지
              setConfirmBox({ kind: 'kick', uid, name })
            }}
            style={{ width:22, height:22, borderRadius:5, border:'none', background:'#fef2f2',
              color:'#e05252', cursor:'pointer', display:'flex', alignItems:'center',
              justifyContent:'center', flexShrink:0, transition:'background .1s' }}
            onMouseEnter={e=>e.currentTarget.style.background='#fde8e8'}
            onMouseLeave={e=>e.currentTarget.style.background='#fef2f2'}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>
              <polyline points="10 17 15 12 10 7"/>
              <line x1="3" y1="12" x2="15" y2="12"/>
            </svg>
          </button>
        )}
      </div>
    )
  }

  // 초대 대기 / 거절 항목 행
  const InviteRow = ({ inv, statusColor, statusLabel }) => {
    // [FIX 2026-04-29 v5] 초대 대기 행도 프로필 이미지 + 실시간 동기화
    //   ① users 스토어 구독으로 inviteeId 의 최신 avatarUrl/avatar_base64 자동 반영
    //   ② Avatar 컴포넌트로 일원화 — 이미지 없으면 한글 초성 그라데이션
    //   ③ pending/rejected 상태이므로 흐릿한 표현 유지(opacity:0.7) + forceOnline=false 로 흑백
    const storeUsers = useStore(s => s.users)
    const inviteeUser = storeUsers.find(u => u.id === inv.inviteeId)
                     || users.find(u => u.id === inv.inviteeId)
                     || null
    const avatarSrcResolved = resolveAvatarSrc(inviteeUser) || resolveAvatarSrc({
      avatarUrl:     inv.inviteeAvatarUrl     || inv.avatarUrl,
      avatar_base64: inv.inviteeAvatarBase64  || inv.avatar_base64,
    })
    const avatarUserObj = {
      ...(inviteeUser || {}),
      username: inviteeUser?.username || inv.inviteeName || '?',
      avatarUrl: avatarSrcResolved || inviteeUser?.avatarUrl || null,
    }
    return (
    <div style={{ display:'flex', alignItems:'center', gap:10, padding:'7px 12px',
      background:'none', transition:'background .1s' }}
      onMouseEnter={e=>e.currentTarget.style.background='var(--list-hover-bg)'}
      onMouseLeave={e=>e.currentTarget.style.background='none'}>
      {/* [v32] 사이즈 28 → 36 (MRow 와 통일) */}
      <div style={{ position:'relative', width:36, height:36, flexShrink:0, opacity:0.7 }}>
        <Avatar user={avatarUserObj} size={9} rounded="circle" forceOnline={false} />
      </div>
      <div style={{ flex:1, minWidth:0 }}>
        {/* [v30] 폰트 확대 + 검정 */}
        {/* [FIX 2026-04-30 v31] 행 레벨 statusLabel 제거 — 섹션 헤더(초대 대기 중/초대 거절됨)와 중복 */}
        <div style={{ fontSize:13, fontWeight:500, color:'#1a2233', display:'flex', alignItems:'center', gap:5 }}>
          <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
            {inv.inviteeName||'알 수 없음'}
          </span>
        </div>
        <div style={{ fontSize:11, color:'#4b5563', marginTop:1 }}>{inv.inviteeTenant||''}</div>
      </div>
      {inv.status === 'pending' && (
        <button title="초대 취소"
          onClick={(e)=>{ e.stopPropagation(); cancelInvite(inv.id, inv.inviteeName) }}
          style={{ width:22, height:22, borderRadius:5, border:'none', background:'#fff7ed',
            color:'#c2700a', cursor:'pointer', display:'flex', alignItems:'center',
            justifyContent:'center', flexShrink:0, transition:'background .1s' }}
          onMouseEnter={e=>e.currentTarget.style.background='#fdecd4'}
          onMouseLeave={e=>e.currentTarget.style.background='#fff7ed'}>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      )}
      {inv.status === 'rejected' && isOwner && (
        <button title="재초대"
          onClick={(e)=>{ e.stopPropagation(); reinvite(inv) }}
          style={{ width:22, height:22, borderRadius:5, border:'none', background:'#eff6ff',
            color:'#2563eb', cursor:'pointer', display:'flex', alignItems:'center',
            justifyContent:'center', flexShrink:0, transition:'background .1s' }}
          onMouseEnter={e=>e.currentTarget.style.background='#dbeafe'}
          onMouseLeave={e=>e.currentTarget.style.background='#eff6ff'}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="1 4 1 10 7 10"/>
            <path d="M3.51 15a9 9 0 102.13-9.36L1 10"/>
          </svg>
        </button>
      )}
    </div>
    )
  }

  return (
    <div onMouseDown={e=>e.stopPropagation()} style={{
      /* [UPDATED 2026-04-29 v2] 좌측 인원 배지 앵커로 변경 — 우측 그룹아이콘 제거에 따라 좌→우로 펼쳐지도록 left:0 */
      position:'absolute', top:30, left:0, width:240,
      background:'var(--bg-surface)', borderRadius:12, border:'.5px solid var(--border-s)',
      boxShadow:'0 8px 28px rgba(0,0,0,.20)', zIndex:300, overflow:'hidden',
      maxHeight:380, display:'flex', flexDirection:'column',
    }}>
      {/* 헤더 — [FIX 2026-04-30 v31] 단순화
          이전: 1줄(👤 N + 대기/거절 알약) + 2줄(온라인 N · 오프라인 N) — 섹션 라벨과 중복
          변경: 사람 아이콘 + 총원 카운트만 표시. 섹션별 카운트는 섹션 라벨에 알약으로 통합.
                초대 아이콘 28 → 36px (멤버 아이콘 사이즈와 동등) */}
      <div style={{ padding:'10px 12px', borderBottom:'.5px solid var(--border)',
        flexShrink:0, display:'flex', alignItems:'center', justifyContent:'space-between', gap:6 }}>
        <div style={{ minWidth:0, display:'flex', alignItems:'center', gap:6 }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="#1a2233" style={{flexShrink:0}}>
            <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/>
          </svg>
          <span style={{ fontSize:13, fontWeight:600, color:'#1a2233', lineHeight:1 }}>{members.length}</span>
        </div>
        {/* 초대 아이콘 버튼 (방장 전용) — [v31] 사이즈 28 → 36 */}
        {isOwner && (
          <button
            onMouseDown={e=>e.stopPropagation()}
            onClick={()=>{ onInvite?.(); onClose() }}
            title="대화상대 초대하기"
            style={{ width:36, height:36, borderRadius:9, border:'.5px solid var(--accent-border)',
              background:'var(--accent-light)', color:'var(--accent)', cursor:'pointer',
              display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
              transition:'background .12s' }}
            onMouseEnter={e=>{ e.currentTarget.style.background='var(--accent)'; e.currentTarget.style.color='#fff' }}
            onMouseLeave={e=>{ e.currentTarget.style.background='var(--accent-light)'; e.currentTarget.style.color='var(--accent)' }}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/>
              <circle cx="9" cy="7" r="4"/>
              <line x1="19" y1="8" x2="19" y2="14"/>
              <line x1="16" y1="11" x2="22" y2="11"/>
            </svg>
          </button>
        )}
      </div>

      {/* 멤버 목록 — 많을 경우 스크롤 */}
      <div style={{ overflowY:'auto', flex:1, maxHeight:260,
        scrollbarWidth:'thin', scrollbarColor:'var(--border) transparent' }}>
        {/* [FIX] ONLINE/OFFLINE 라벨 제거 — 온라인 점(color) + 정렬(online 우선)으로만 구분 */}
        {online.map(id => <MRow key={id} uid={id}/>)}
        {offline.map(id => <MRow key={id} uid={id}/>)}

        {/* 초대중 (방장 전용 — 0명일 때도 표시) */}
        {isOwner && <>
          <div style={{ height:'.5px', background:'var(--border)', margin:'4px 10px' }}/>
          <div style={{ padding:'10px 12px 4px', display:'flex', alignItems:'center', gap:6 }}>
            <span style={{ fontSize:10.5, fontWeight:600, color:'#c2700a',
              letterSpacing:'.5px' }}>초대중</span>
            <span style={{ fontSize:10, fontWeight:600, padding:'1px 7px', borderRadius:9,
              background:'#fff7ed', color:'#c2700a', lineHeight:1.4 }}>
              {pendingInvites.length}명
            </span>
          </div>
          {pendingInvites.map(inv => (
            <InviteRow key={inv.id} inv={inv}
              statusColor={{ bg:'#fff7ed', text:'#c2700a' }}
              statusLabel="대기"/>
          ))}
        </>}

        {/* 거절됨 (방장 전용 — 거절 건 있을 때만 표시) */}
        {isOwner && rejectedInvites.length > 0 && <>
          <div style={{ height:'.5px', background:'var(--border)', margin:'4px 10px' }}/>
          <div style={{ padding:'10px 12px 4px', display:'flex', alignItems:'center', gap:6 }}>
            <span style={{ fontSize:10.5, fontWeight:600, color:'#e05252',
              letterSpacing:'.5px' }}>초대 거절</span>
            <span style={{ fontSize:10, fontWeight:600, padding:'1px 7px', borderRadius:9,
              background:'#fef2f2', color:'#e05252', lineHeight:1.4 }}>
              {rejectedInvites.length}명
            </span>
          </div>
          {rejectedInvites.map(inv => (
            <InviteRow key={inv.id} inv={inv}
              statusColor={{ bg:'#fef2f2', text:'#e05252' }}
              statusLabel="거절"/>
          ))}
        </>}
      </div>

      {/* [NEW 2026-04-24] 내부 확인 팝업 — 드롭다운 유지하며 즉시 처리 */}
      {confirmBox && (
        <div onMouseDown={e=>e.stopPropagation()}
          style={{ position:'absolute', inset:0, zIndex:5000,
            background:'rgba(0,0,0,0.35)', display:'flex',
            alignItems:'center', justifyContent:'center', padding:10 }}>
          <div style={{ background:'#fff', borderRadius:12, padding:'16px 14px 12px',
            width:'100%', boxShadow:'0 8px 24px rgba(0,0,0,0.2)' }}>
            <div style={{ width:36, height:36, borderRadius:'50%',
              background: (confirmBox.kind === 'kick' || confirmBox.kind === 'kick2' || confirmBox.kind === 'kick3') ? '#fee2e2' : '#fff7ed',
              display:'flex', alignItems:'center', justifyContent:'center', margin:'0 auto 8px' }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
                stroke={(confirmBox.kind === 'kick' || confirmBox.kind === 'kick2' || confirmBox.kind === 'kick3') ? '#dc2626' : '#c2700a'}
                strokeWidth="2" strokeLinecap="round">
                {(confirmBox.kind === 'kick' || confirmBox.kind === 'kick2' || confirmBox.kind === 'kick3') ? (
                  <>
                    <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>
                    <polyline points="10 17 15 12 10 7"/>
                    <line x1="3" y1="12" x2="15" y2="12"/>
                  </>
                ) : confirmBox.kind === 'cancelInvite' ? (
                  <>
                    <line x1="18" y1="6" x2="6" y2="18"/>
                    <line x1="6" y1="6" x2="18" y2="18"/>
                  </>
                ) : (
                  <>
                    <polyline points="1 4 1 10 7 10"/>
                    <path d="M3.51 15a9 9 0 102.13-9.36L1 10"/>
                  </>
                )}
              </svg>
            </div>
            <div style={{ fontSize:13, fontWeight:500, color:'#1a2433',
              textAlign:'center', marginBottom:4 }}>
              {(confirmBox.kind === 'kick' || confirmBox.kind === 'kick2' || confirmBox.kind === 'kick3') && `${confirmBox.name}님 내보내기`}
              {(confirmBox.kind === 'cancelInvite' || confirmBox.kind === 'cancelInvitePanel') && `${confirmBox.name}님 초대 취소`}
              {confirmBox.kind === 'reinvite'     && `${confirmBox.name}님 재초대`}
            </div>
            <div style={{ fontSize:11, color:'#6b7a8d', textAlign:'center',
              marginBottom:12, lineHeight:1.55 }}>
              {(confirmBox.kind === 'kick' || confirmBox.kind === 'kick2' || confirmBox.kind === 'kick3') && '채팅방에서 내보내시겠습니까?'}
              {(confirmBox.kind === 'cancelInvite' || confirmBox.kind === 'cancelInvitePanel') && '초대를 취소하시겠습니까?'}
              {confirmBox.kind === 'reinvite'     && '다시 초대하시겠습니까?'}
            </div>
            <div style={{ display:'flex', gap:6 }}>
              <button onClick={()=>setConfirmBox(null)} disabled={busy}
                style={{ flex:1, padding:'8px', borderRadius:7, border:'1px solid #dde3ed',
                  background:'#f7f9fc', fontSize:12, color:'#4a6a8a',
                  cursor: busy ? 'not-allowed' : 'pointer', fontFamily:'inherit' }}>
                취소
              </button>
              <button onClick={runConfirm} disabled={busy}
                style={{ flex:1, padding:'8px', borderRadius:7, border:'none',
                  background: (confirmBox.kind === 'kick' || confirmBox.kind === 'kick2' || confirmBox.kind === 'kick3') ? '#e05252' : '#2563eb',
                  color:'#fff', fontSize:12, fontWeight:500,
                  cursor: busy ? 'not-allowed' : 'pointer', fontFamily:'inherit',
                  opacity: busy ? 0.6 : 1 }}>
                {busy ? '처리 중...' : '확인'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}

/* ── 방 설정 모달 (방장 전용) ── */
// ── 1회성 링크 패널 (컴포넌트로 분리 — useState 훅 규칙 준수) ──
// [FIX 2026-05-19] 게스트 1회성 링크 — 서버 API 발급 토큰 기반으로 변경
function RoomUrlPanel({ roomId, onClose, embed = false, onState }) {
  const [expiry, setExpiry] = useState('1d')
  const [maxUses, setMaxUses] = useState(1)   // [NEW 2026-07-06] 1=1회, 5/10=N명, 0=무제한
  const [url, setUrl]       = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError]   = useState('')
  const [copied, setCopied] = useState(false)
  const [allowInvite, setAllowInvite] = useState(false)  // [NEW] 비회원 링크 접속 허용 (기본 OFF, 조회 후 보정)
  const [savingAllow, setSavingAllow] = useState(false)
  const expiryMap = { '1h':'1시간', '6h':'6시간', '1d':'24시간', '7d':'7일' }
  const maxUsesMap = [[1,'1명'],[5,'5명'],[10,'10명'],[0,'무제한']]

  // [NEW 2026-07-06] 비회원 링크 접속 허용 상태 조회
  useEffect(() => {
    if (!roomId) return
    let cancelled = false
    http.get(`/rooms/${roomId}/joinable`)
      .then(r => { if (!cancelled) { const v = r?.allowInviteLink === true; setAllowInvite(v); onState?.({ allowInvite: v }) } })
      .catch(() => { if (!cancelled) setAllowInvite(false) })
    return () => { cancelled = true }
  }, [roomId])

  const toggleAllow = async (next) => {
    if (savingAllow) return
    setSavingAllow(true); setAllowInvite(next); onState?.({ allowInvite: next })
    try {
      const r = await http.patch(`/rooms/${roomId}/joinable`, { allowInviteLink: next })
      const v = r?.allowInviteLink === true
      setAllowInvite(v); onState?.({ allowInvite: v })
    } catch {
      setAllowInvite(!next); onState?.({ allowInvite: !next })
      window.dispatchEvent(new CustomEvent('at:toast', { detail:{ msg:'변경 실패: 방장만 설정할 수 있습니다', type:'error' } }))
    } finally { setSavingAllow(false) }
  }

  // expiry 변경 시 서버에서 새 토큰 발급 (접속 허용 ON 일 때만)
  useEffect(() => {
    let cancelled = false
    const fetchLink = async () => {
      if (!roomId) return
      if (allowInvite === false) { setUrl(''); setError(''); setLoading(false); return }
      setLoading(true); setError(''); setUrl('')
      try {
        const res = await http.post('/external-invite', {
          roomId,
          guestLink: true,
          expire: expiry,
          maxUses,
        })
        if (cancelled) return
        const inviteUrl = res?.inviteUrl || ''
        if (!inviteUrl) throw new Error('링크 발급 실패')
        setUrl(inviteUrl)
      } catch (e) {
        if (cancelled) return
        console.error('[RoomUrlPanel] 게스트 링크 발급 실패:', e)
        setError(e?.response?.data?.error || e?.message || '링크 발급에 실패했습니다.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    fetchLink()
    return () => { cancelled = true }
  }, [roomId, expiry, maxUses, allowInvite])

  const tryCopy = () => {
    if (!url) return
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url)
        .then(()=>{ setCopied(true); setTimeout(()=>setCopied(false), 2000) })
        .catch(()=>{
          try { const ta=document.createElement('textarea'); ta.value=url; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); setCopied(true); setTimeout(()=>setCopied(false),2000) } catch {}
        })
    }
  }

  // [요청] 임베드(카드) 모드에서는 내부 박스 배경을 카드와 동일하게(흰색) —
  //   회색(--bg-page) 박스가 섞여 보이지 않도록 테두리로만 구분
  const fieldBg = embed ? 'transparent' : 'var(--bg-page)'
  const Body = (
    <div style={{ flex:1, padding: embed ? (allowInvite === false ? '12px 14px' : '12px 14px 14px') : 20, overflowY:'auto' }}>
      {/* [NEW 2026-07-06] 비회원 링크 접속 허용 — 회원 링크와 동일하게 부제/안내 없이 토글만 */}
      <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom: allowInvite === false ? 0 : 16 }}>
        <div style={{ flex:1 }}>
          <div style={{ fontSize:12.5, fontWeight:600, color:'var(--text-1)' }}>접속 허용</div>
        </div>
        <div onClick={() => !savingAllow && toggleAllow(!(allowInvite !== false))} aria-label="비회원 링크 접속 허용"
          style={{ width:40, height:22, borderRadius:11, cursor: savingAllow ? 'default' : 'pointer', flexShrink:0,
            background: allowInvite !== false ? 'var(--accent)' : 'var(--border)',
            display:'flex', alignItems:'center', padding:'0 2px', transition:'background .2s', opacity: savingAllow ? 0.7 : 1 }}>
          <div style={{ width:18, height:18, borderRadius:'50%', background:'#fff',
            transform: allowInvite !== false ? 'translateX(18px)' : 'translateX(0)', transition:'transform .2s', boxShadow:'0 1px 4px rgba(0,0,0,.2)' }} />
        </div>
      </div>
      {allowInvite === false ? null : (
      <>
      {/* 유효 접속시간 */}
      <div style={{ marginBottom:12 }}>
        <div style={{ fontSize:11, fontWeight:600, color:'var(--text-3)', marginBottom:6 }}>유효 접속시간</div>
        <div style={{ display:'flex', flexWrap:'wrap', gap:5 }}>
          {Object.entries(expiryMap).map(([val, label]) => (
            <button key={val} onClick={() => setExpiry(val)} disabled={loading}
              style={{ padding:'4px 9px', borderRadius:14, fontSize:11, fontFamily:'inherit', whiteSpace:'nowrap',
                cursor: loading ? 'wait' : 'pointer',
                opacity: loading ? 0.6 : 1,
                border: expiry===val ? 'none' : '.5px solid var(--border)',
                background: expiry===val ? 'var(--accent)' : fieldBg,
                color: expiry===val ? '#fff' : 'var(--text-2)',
                fontWeight: expiry===val ? 600 : 400, transition:'all .15s' }}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {/* 최대 참여 인원 */}
      <div style={{ marginBottom:12 }}>
        <div style={{ fontSize:11, fontWeight:600, color:'var(--text-3)', marginBottom:6 }}>최대 참여 인원</div>
        <div style={{ display:'flex', flexWrap:'wrap', gap:5 }}>
          {maxUsesMap.map(([val, label]) => (
            <button key={val} onClick={() => setMaxUses(val)} disabled={loading}
              style={{ padding:'4px 9px', borderRadius:14, fontSize:11, fontFamily:'inherit', whiteSpace:'nowrap',
                cursor: loading ? 'wait' : 'pointer',
                opacity: loading ? 0.6 : 1,
                border: maxUses===val ? 'none' : '.5px solid var(--border)',
                background: maxUses===val ? 'var(--accent)' : fieldBg,
                color: maxUses===val ? '#fff' : 'var(--text-2)',
                fontWeight: maxUses===val ? 600 : 400, transition:'all .15s' }}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {/* URL */}
      <div style={{ fontSize:11, fontWeight:600, color:'var(--text-3)', marginBottom:8 }}>링크</div>
      <div style={{ display:'flex', gap:8, marginBottom:12 }}>
        <input readOnly value={loading ? '링크 생성 중...' : (error ? '' : url)}
          placeholder={error ? '링크 발급 실패' : ''}
          style={{ flex:1, minWidth:0, padding:'6px 11px', fontSize:12.5, fontWeight:500, fontFamily:'inherit',
            color: error ? '#dc2626' : 'var(--text-1)',
            background:fieldBg, border:'.5px solid var(--border-s)',
            borderRadius:8, outline:'none', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}
          onClick={e=>e.target.select()}/>
        <button onClick={tryCopy} disabled={loading || !url} title={copied ? '복사됨' : '링크 복사'}
          style={{ width:32, height:32, borderRadius:8, border:'none', flexShrink:0,
            background: (loading || !url) ? '#9ca3af' : (copied ? '#16a34a' : 'var(--accent)'),
            color:'#fff', display:'flex', alignItems:'center', justifyContent:'center',
            cursor: (loading || !url) ? 'not-allowed' : 'pointer', transition:'background .2s' }}>
          {copied
            ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>}
        </button>
      </div>
      {error && (
        <div style={{ fontSize:11, color:'#dc2626', background:'#fef2f2',
          border:'.5px solid #fecaca', borderRadius:6, padding:'7px 10px',
          marginBottom:12, lineHeight:1.5 }}>
          {error}
        </div>
      )}
      <div style={{ fontSize:10.5, color:'var(--text-3)', lineHeight:1.5 }}>
        비회원 링크는 브라우저로 제공됩니다.
      </div>
      </>
      )}
    </div>
  )

  // 아코디언 임베드 모드 — 오버레이/헤더 없이 본문만 (배경은 카드와 동일)
  if (embed) {
    return (
      <div style={{ background:'transparent' }}>
        {Body}
      </div>
    )
  }

  return (
    <div style={{ position:'fixed', inset:0, zIndex:2000, display:'flex', justifyContent:'flex-end' }}
      onClick={onClose}>
      <div style={{ width:Math.min(400, window.innerWidth-40), height:'100%', background:'var(--bg-surface)',
        display:'flex', flexDirection:'column', boxShadow:'-4px 0 32px rgba(0,0,0,.15)', overflow:'hidden' }}
        onClick={e=>e.stopPropagation()}>
        {/* 헤더 */}
        <div style={{ height:52, display:'flex', alignItems:'center', justifyContent:'space-between',
          padding:'0 20px', borderBottom:'.5px solid var(--border-s)', flexShrink:0 }}>
          <span style={{ fontSize:15, fontWeight:700, color:'var(--text-1)' }}>비회원 링크</span>
          <button onClick={onClose} style={{ width:32, height:32, border:'none', background:'none', cursor:'pointer',
            display:'flex', alignItems:'center', justifyContent:'center', color:'var(--text-3)', borderRadius:8 }}>
            <svg width="16" height="16" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M2 2l8 8M10 2l-8 8"/></svg>
          </button>
        </div>
        {Body}
      </div>
    </div>
  )
}

function RoomSettingsModal({ room, onClose, onSaved, users, user, onlineUsers, inline = false, embed = false }) {
  const [name,    setName]    = useState(room?.name || '')
  const [saving,  setSaving]  = useState(false)
  const [imgSrc,  setImgSrc]  = useState(room?.avatarUrl || room?.avatar_base64 || null)
  const [imgFile, setImgFile] = useState(null)
  const [resetAvatar, setResetAvatar] = useState(false)  // [NEW 2026-07-06] 방 이미지 기본값 초기화 플래그
  const imgRef = useRef(null)
  const { setRooms } = useStore()

  const pickImg = () => imgRef.current?.click()
  const onImgChange = (e) => {
    const f = e.target.files?.[0]
    if (!f) return
    setResetAvatar(false)
    setImgFile(f)
    const reader = new FileReader()
    reader.onload = (ev) => setImgSrc(ev.target.result)
    reader.readAsDataURL(f)
  }
  // [NEW 2026-07-06] 방 프로필 이미지를 기본(멤버 조합)으로 초기화
  const resetImg = () => { setResetAvatar(true); setImgFile(null); setImgSrc(null) }

  const save = async () => {
    if (!name.trim()) return
    setSaving(true)
    try {
      await http.patch(`/rooms/${room.id}/name`, { name: name.trim() })
      if (resetAvatar) {
        // [NEW 2026-07-06] 방 이미지 기본값 초기화 — 서버 커스텀 아바타 제거
        await http.delete(`/rooms/${room.id}/avatar`).catch(async () => {
          await http.post(`/rooms/${room.id}/avatar/reset`).catch(() => {})
        })
        useStore.setState(s => ({
          rooms: (s.rooms||[]).map(r => r.id === room.id
            ? { ...r, avatarUrl: null, avatar_base64: null } : r),
          openWindows: (s.openWindows||[]).map(w =>
            w.id === room.id ? { ...w, room: { ...w.room, avatarUrl: null, avatar_base64: null } } : w
          )
        }))
      } else if (imgFile) {
        const fd = new FormData()
        fd.append('avatar', imgFile)
        await http.post(`/rooms/${room.id}/avatar`, fd, { headers: { 'Content-Type': undefined } }).catch(() => {})
      }
      const updated = await roomAPI.list()
      setRooms(updated)
      if (imgFile) {
        const saved = updated.find(r => r.id === room.id)
        // [FIX 2026-07-05] 서버 list 응답에 방 아바타가 없어도 즉시 반영되도록,
        //   방금 업로드한 로컬 이미지(imgSrc=data URL)를 우선 사용 (낙관적 업데이트)
        const newAvatar = saved?.avatarUrl || saved?.avatar_base64 || imgSrc || null
        useStore.setState(s => ({
          rooms: (s.rooms||[]).map(r => r.id === room.id
            ? { ...r, avatarUrl: newAvatar, avatar_base64: newAvatar } : r),
          openWindows: (s.openWindows||[]).map(w =>
            w.id === room.id ? { ...w, room: { ...w.room,
              avatarUrl: newAvatar, avatar_base64: newAvatar } } : w
          )
        }))
      }
      onSaved?.(name.trim())
      onClose()
    } catch(e) { alert(e?.message || e?.error || '저장 실패') }
    finally { setSaving(false) }
  }

  const Content = () => (
    <>
      {!embed && (
      <div style={{ height:44, display:'flex', alignItems:'center', justifyContent:'space-between',
        padding:'0 14px', borderBottom:'.5px solid var(--border-s)', flexShrink:0 }}>
        <span style={{ fontSize:13, fontWeight:500, color:'var(--text-1)' }}>방 설정</span>
        <button onClick={onClose} style={{ width:28, height:28, border:'none', background:'none', cursor:'pointer',
          display:'flex', alignItems:'center', justifyContent:'center', color:'var(--text-3)', borderRadius:6 }}>
          <svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M2 2l8 8M10 2l-8 8"/></svg>
        </button>
      </div>
      )}
      <div style={{ flex:1, padding: embed ? '16px 14px 6px' : 20, overflowY:'auto' }}>
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', marginBottom:24 }}>
          <div onClick={pickImg} style={{ width:80, height:80, borderRadius:14, cursor:'pointer',
            position:'relative', overflow:'hidden', flexShrink:0 }}>
            {imgSrc
              ? <img src={imgSrc} alt="방 프로필" style={{ width:'100%', height:'100%', objectFit:'cover' }}/>
              : <GroupAvatar room={room} users={users} currentUserId={user?.id} onlineUsers={onlineUsers} size={80} />
            }
            <div style={{ position:'absolute', inset:0, background:'rgba(0,0,0,0.4)',
              display:'flex', alignItems:'center', justifyContent:'center',
              opacity:0, transition:'opacity .15s' }}
              onMouseEnter={e=>e.currentTarget.style.opacity=1}
              onMouseLeave={e=>e.currentTarget.style.opacity=0}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round">
                <path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/>
                <circle cx="12" cy="13" r="4"/>
              </svg>
            </div>
          </div>
          <div style={{ marginTop:8, display:'flex', alignItems:'center', gap:10 }}>
            <button onClick={pickImg} style={{ fontSize:11, color:'var(--accent)', border:'none',
              background:'none', cursor:'pointer', fontFamily:'inherit' }}>사진 변경</button>
            {/* [NEW 2026-07-06] 방 이미지 기본값 초기화 — 커스텀 이미지가 있거나 새로 골랐을 때 노출 */}
            {(room?.avatarUrl || room?.avatar_base64 || imgSrc) && !resetAvatar && (
              <button onClick={resetImg} style={{ fontSize:11, color:'var(--text-3)', border:'none',
                background:'none', cursor:'pointer', fontFamily:'inherit' }}>기본 이미지로 초기화</button>
            )}
            {resetAvatar && (
              <span style={{ fontSize:11, color:'var(--text-3)' }}>기본 이미지로 초기화됨</span>
            )}
          </div>
          <input ref={imgRef} type="file" accept="image/*" onChange={onImgChange} style={{ display:'none' }}/>
        </div>
        <div style={{ fontSize:11, fontWeight:600, color:'var(--text-3)', marginBottom:6 }}>방 이름</div>
        <input value={name} onChange={e=>!room?.autoConverted&&setName(e.target.value)}
          onKeyDown={e=>e.key==='Enter'&&!room?.autoConverted&&save()}
          disabled={!!room?.autoConverted}
          style={{ width:'100%', border:'1px solid var(--border-s)', borderRadius:8, padding:'10px 12px',
            fontSize:13, color: room?.autoConverted ? 'var(--text-3)' : 'var(--text-1)',
            outline:'none', background: room?.autoConverted ? 'var(--bg-page)' : 'var(--bg-surface)',
            fontFamily:'inherit', boxSizing:'border-box',
            cursor: room?.autoConverted ? 'not-allowed' : 'text' }}/>
        {room?.autoConverted && (
          <div style={{ fontSize:10.5, color:'var(--text-4)', marginTop:5 }}>
            ℹ️ 1:1 대화에서 전환된 그룹방은 방 이름을 변경할 수 없습니다
          </div>
        )}
      </div>
      <div style={{ padding: embed ? '10px 14px 14px' : '12px 20px', borderTop:'.5px solid var(--border-s)', display:'flex', gap:8 }}>
        <button onClick={onClose}
          style={{ flex:1, padding:'10px 0', borderRadius:8, border:'.5px solid var(--border)',
            background:'var(--bg-page)', color:'var(--text-2)', fontSize:13, cursor:'pointer', fontFamily:'inherit' }}>
          {embed ? '닫기' : '취소'}
        </button>
        <button onClick={save} disabled={saving||!name.trim()||!!room?.autoConverted}
          style={{ flex:1, padding:'10px 0', borderRadius:8, border:'none', background:'var(--accent)',
            color:'#fff', fontSize:13, fontWeight:600, cursor:saving?'not-allowed':'pointer',
            opacity:saving?0.6:1, fontFamily:'inherit' }}>
          {saving ? '저장 중...' : '저장'}
        </button>
      </div>
    </>
  )

  if (embed) return <div style={{ background:'transparent' }}>{Content()}</div>

  if (inline) return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%', overflow:'hidden',
      background:'var(--bg-surface)' }}>
      {Content()}
    </div>
  )

  return (
    <div style={{ position:'fixed', inset:0, zIndex:2000, display:'flex', justifyContent:'flex-end' }}
      onClick={e=>e.target===e.currentTarget && onClose()}>
      <div style={{ width:Math.min(400, window.innerWidth-40), height:'100%', background:'var(--bg-surface)',
        display:'flex', flexDirection:'column', boxShadow:'-4px 0 32px rgba(0,0,0,.15)', overflow:'hidden' }}
        onClick={e=>e.stopPropagation()}>
        {Content()}
      </div>
    </div>
  )
}

/* ═══════════════════════════════════════════════════
   ChatFloatingWindow 메인
═══════════════════════════════════════════════════ */

// 반응형 훅 → useBreakpoint (hooks/useBreakpoint.js)

export default function ChatFloatingWindow({ win, index, onClose, onFocus, isFocused, onOpenInvite, onAddMember, onExternalInvite, singleMode = false }) {
  const MINIMIZED_CHIP_W = 270  // 접힌창 고정 너비 (전체접기/최소화/세로정렬 통일)
  const resizeRef = useRef(null)
  const rootRef   = useRef(null)   // 루트 div ref — VoiceCallOverlay portal 대상
  const winIdRef  = useRef(`cfw_${Date.now()}_${Math.random().toString(36).slice(2,7)}`)  // 창 고유 ID
  // [FIX 2026-05-19] singleMode에서 minimized 미사용 — 더미 상태로 참조 오류 방지
  const [minimized, setMinimized] = useState(false)
  const [winDragOver,    setWinDragOver]    = useState(false)   // 전체 창 드래그오버
  const [forwardMsg,     setForwardMsg]     = useState(null)    // 전달할 메시지
  const [dropConfirmFiles, setDropConfirmFiles] = useState(null) // 드롭 확인창 파일 목록
  const winDragCounter = useRef(0)

  const { isMobile, isTablet } = useBreakpoint()
  const rooms = useStore(s => s.rooms || [])   // 전달 모달용
  const activeCallRoomId    = useStore(s => s.activeCallRoomId)
  const setActiveCallRoomId = useStore(s => s.setActiveCallRoomId)
  const videoParticipants   = useStore(s => s.videoParticipants || {})
  const pendingInvite       = useStore(s => s.pendingInvite)    // video_invite 수신 대기
  const { user, users, mergeUsers, clearUnread, setRooms, unread: storeUnread,
    pendingInvitations, removePendingInvitation, updateRoomMembers,
    setPendingInvitations } = useStore()

  // onlineUsers, ws, unread를 selector로 구독 → 변경 시 즉시 리렌더
  const onlineUsers = useStore(s => s.onlineUsers)
  const ws          = useStore(s => s.ws)
  const unread      = useStore(s => s.unread)
  const typingUsers = useStore(s => s.typingUsers)   // [NEW 2026-06-05] 입력 중 표시
  const [messages,  setMessages]   = useState([])
  // ══════════════════════════════════════════════════════════════════════
  // [FIX 2026-08-07] ★ 과거 메시지 무한 스크롤 (카카오톡 방식).
  //   증상: 대화가 많은 방에서 과거 메시지가 아예 보이지 않음. 실제 사례로 8월 131건이
  //         서버의 고정 LIMIT 100 을 모두 채워 7월 231건이 한 건도 내려오지 않았다.
  //   원인: 서버·클라이언트 어디에도 '이전 구간 요청' 수단이 없었다. 위로 스크롤해도
  //         더 불러올 방법이 구조적으로 부재.
  //   대책: 서버에 before 커서를 추가하고(GET /rooms/:id/messages?before=&limit=),
  //         스크롤이 상단에 닿으면 가장 오래된 메시지 시각으로 이전 구간을 이어받는다.
  //   [경고] 과거분을 앞에 붙이면 스크롤이 튄다. _prependingRef 로 하단 자동스크롤을
  //          한 번 건너뛰고, 높이 증가분만큼 scrollTop 을 보정해야 화면이 고정된다.
  const [hasMoreMsgs,  setHasMoreMsgs]  = useState(false)
  const [loadingMore,  setLoadingMore]  = useState(false)
  const _prependingRef = useRef(false)   // 하단 자동스크롤 억제 플래그
  const messagesRef = useRef([])
  const [videoCallOpen,   setVideoCallOpen]   = useState(false)
  const [videoCallEnded,  setVideoCallEnded]  = useState(false)
  const [videoCallInline, setVideoCallInline] = useState(true)   // true=CFW인라인, false=별도창(강의모드)
  // [FIX 2026-07-01] 강의(별도창) 오픈 시각 — 직전 세션의 stale '종료' 메시지가 방금 연 창을 닫는 레이스 방지용
  const lectureOpenedAtRef = useRef(0)
  // 통화 중인 방이면 voiceCallOpen 복원 (CFW 재마운트 시)
  const _savedVoiceRoomId = useStore.getState().voiceCallRoomId
  // [FIX v2] voiceCall 상태를 store로 올림 → CFW remount 시 소실 방지
  const voiceCallOpen  = useStore(s => s.voiceCallOpen)
  const voiceExpanded  = useStore(s => s.voiceExpanded)
  const voiceEnding    = useStore(s => s.voiceEnding)
  const setVoiceCallOpen  = useStore(s => s.setVoiceCallOpen)
  const setVoiceExpanded  = useStore(s => s.setVoiceExpanded)
  const setVoiceEnding    = useStore(s => s.setVoiceEnding)
  const [callElapsed,    setCallElapsed]    = useState(0)       // 통화 경과 시간(초)
  const [cfwConfirm,    setCfwConfirm]    = useState(null)    // { type } 확인 팝업
  const [longPressMenu, setLongPressMenu] = useState(null)
  // [대화방관리 아코디언] 'url' | 'media' | 'noti' | null — 한 번에 하나만 펼침
  const [panelAcc, setPanelAcc] = useState(null)
  // [NEW 2026-07-06] 링크 접속 허용 상태 — 섹션 메뉴명에 (허용)/(제한) 동기화용
  const [linkState, setLinkState] = useState({ allowInvite: false, joinable: false })
  const applyLinkState = (patch) => setLinkState(v => ({ ...v, ...patch }))
  const [messageInfo,   setMessageInfo]   = useState(null)    // 상세 정보 모달
  const [imagePreview,  setImagePreview]  = useState(null)    // 이미지 미리보기 라이트박스 — { msg, url }    // 상세 정보 모달 — { id, content, createdAt, ... }    // 모바일 길게 누름 팝업 { msg, roomId, fileHref, isMine, isFile, top, left }
  // [NEW 2026-09-15] 보낸 메시지 편집 — { id, draft } (편집 중인 말풍선 1개)
  const [editingMsg, setEditingMsg] = useState(null)
  const ringtone = useRingtone()          // 통화 연결음
  const incomingTimerRef = useRef(null)
  const callerIdRef     = useRef(null)   // [FIX] 실제 발신자 ID 추적 (양쪽이 동일한 callerId 사용)   // 30초 부재중 타이머
  const callEndedAtRef  = useRef(null)   // [FIX] 마지막 통화 종료 시각 — 재통화 쿨다운용
  const [videoInvitePopup, setVideoInvitePopup] = useState(null)  // { senderName, roomId } 영상채팅 참여 요청 팝업
  const [callBusy,        setCallBusy]         = useState(false) // 상대방 통화 중 표시
  const [lastLeftRoomId,   setLastLeftRoomId]   = useState(null)   // 나만나가기 후 재참여 가능한 roomId
  const [callRejoinBanner, setCallRejoinBanner] = useState(false)  // 재참여 배너 표시
  const [lectureInitiatorId, setLectureInitiatorId] = useState(null) // 강의모드 시작자(방장) ID
  const [roomInviteBanner, setRoomInviteBanner] = useState(null)  // { inviterName, invitationId } 채팅방 초대 배너
  const [editingName,   setEditingName]   = useState(false)
  const [openMenu,  setOpenMenu]   = useState(null) // null | 'more' | 'member'
  const [searching, setSearching]  = useState(false)
  const [searchIdx, setSearchIdx]  = useState(0)   // 현재 포커스 match 번호
  const [searchQ,   setSearchQ]    = useState('')
  const [searchFocused, setSearchFocused] = useState(false)

  // [FIX 2026-04-28] 사이드바 검색에서 진입 시 메시지 내 단어 하이라이트
  //   searchQ 와 달리 메시지 필터링은 하지 않고 색상 구분만 적용
  //   사이드바에서 'at:setMsgHighlight' 이벤트를 디스패치 → 여기서 수신
  const [msgHighlight, setMsgHighlight] = useState('')
  useEffect(() => {
    const handler = (e) => {
      const { roomId, keyword } = e.detail || {}
      if (roomId && win.room?.id && roomId !== win.room.id) return
      setMsgHighlight(keyword || '')
    }
    window.addEventListener('at:setMsgHighlight', handler)
    return () => window.removeEventListener('at:setMsgHighlight', handler)
  }, [win.room?.id])
  const [msgAreaDragOver, setMsgAreaDragOver] = useState(false)  // [수정3] 메시지 목록 드래그 오버
  // [FIX 2026-10-06] 오버레이가 남는 문제 — 드래그가 목록 밖(입력창 등)에서 끝나 dragleave 가 안 오는 경우 대비
  useEffect(() => {
    if (!msgAreaDragOver) return
    const off = () => setMsgAreaDragOver(false)
    window.addEventListener('dragend', off, true)
    window.addEventListener('drop', off, true)
    window.addEventListener('mouseup', off, true)
    window.addEventListener('blur', off)
    return () => {
      window.removeEventListener('dragend', off, true)
      window.removeEventListener('drop', off, true)
      window.removeEventListener('mouseup', off, true)
      window.removeEventListener('blur', off)
    }
  }, [msgAreaDragOver])
  const [notifOn,   setNotifOn]    = useState(true)
  // [FIX 2026-04-28] 통합 즐겨찾기 (utils/favorites.js)
  //   기존: at_starred_<roomId> 로컬 상태 — 주소록 즐겨찾기와 별개라 동기화 안됨
  //   변경: useFavorites() 훅으로 일원화 — 1:1 방은 상대 userId, 그룹방은 roomId 로 저장
  //         3곳(주소록·대화목록·채팅창) 어디서 토글해도 즉시 동기화
  const _favs = useFavorites()
  const _meId = useStore.getState().user?.id
  const starred = isRoomFavorited(win.room, _meId, _favs)
  const setStarred = useCallback(() => {
    toggleRoomFavorite(win.room, _meId)
  }, [win.room, _meId])
  // 우측 패널 통합 state: null|'manage'|'settings'|'url'|'media'|'file'|'noti'|'members'
  // 기본값: singleMode면 항상 'manage' 오픈
  // [FIX 2026-06-15] 모바일은 방 오픈 시 관리패널 자동표시 안 함 — 대화창부터 보이고 ≡ 클릭 시에만 패널.
  //   (데스크톱 singleMode 는 기존처럼 우측 패널 기본 표시)
  const [activePanel, setActivePanel] = useState((singleMode && !isMobile) ? 'manage' : null)
  const closePanel    = () => setActivePanel(null)
  const showRightPanel = activePanel === 'manage'

  // [FIX 2026-05-19] 함수형 업데이트 지원 — setShowRightPanel(v=>!v) 처럼 호출 시 토글 정상 동작
  //   기존: (v) => setActivePanel(v ? 'manage' : null) — v 에 함수가 들어오면 항상 truthy → 토글 안 됨
  const setShowRightPanel = (v) => {
    const next = typeof v === 'function' ? v(showRightPanel) : v
    setActivePanel(next ? 'manage' : null)
  }
  const showSettings  = activePanel === 'settings'
  const setShowSettings = (v) => setActivePanel(v ? 'settings' : null)
  const showRoomUrl   = activePanel === 'url'
  const setShowRoomUrl  = (v) => setActivePanel(v ? 'url' : null)
  const drawerTab     = ['media','file','noti'].includes(activePanel) ? activePanel : null
  const showMembersPanel = activePanel === 'members'
  const setDrawerTab  = (tab) => setActivePanel(tab || null)
  const [pendingInviteCount, setPendingInviteCount] = useState(0)
  const dragRef   = useRef({ dragging:false })
  const bottomRef = useRef(null)
  const msgListRef  = useRef(null)   // 메시지 목록 스크롤 컨테이너
  const searchRef = useRef(null)

  const room   = win.room

  // 알림봇 방 감지 — room 선언 이후에 처리 (초기화 순서 오류 방지)
  // [PERF] isBotRoom useMemo — room 변경 시에만 재계산
  const isBotRoom = useMemo(() => !!(
    room?.isBotRoom ||
    (() => {
      if (!room?.members || !users?.length) return false
      const _myId = user?.id
      const otherId = room.members.find(id => String(id) !== String(_myId))
      if (!otherId) return false
      return users.find(u => String(u.id) === String(otherId))?.email === 'alimtalk@system.talk'
    })()
  ), [room, users, user?.id])
  const roomId = room?.id
  useEffect(() => { setMsgAreaDragOver(false) }, [roomId])   // [FIX 2026-10-06] 방 전환 시 드래그 오버레이 초기화

  // [NEW 2026-07-12] 채팅방 즐겨찾기 — 서버(room_members.favorite) 저장.
  //   채팅목록 ★ / '채팅방 관리' / '즐겨찾기 순' 정렬과 같은 값(브라우저·Flutter 동기화).
  //   ※ 이 컴포넌트(ChatFloatingWindow)의 부가기능 패널에서 렌더하므로 여기에 선언해야 한다.
  //     (직전 버전은 RoomDrawer 안에 선언해 "toggleFavorite is not defined" 런타임 오류 발생)
  const [favorite, setFavorite] = useState(false)
  // [NEW 2026-07-12] 방 알림(muted) — 우측 패널에서 한 행 토글로 표시. 서버 room_members.notify_muted.
  const [roomMuted, setRoomMuted] = useState(false)
  useEffect(() => {
    if (!roomId) return
    http.get(`/rooms/${roomId}/favorite`)
      .then(d => { if (d && typeof d.favorite === 'boolean') setFavorite(d.favorite) })
      .catch(() => {})
    http.get(`/rooms/${roomId}/notify`)
      .then(d => { if (d && typeof d.muted === 'boolean') setRoomMuted(d.muted) })
      .catch(() => {})
  }, [roomId])

  // [NEW 2026-07-12] '채팅방 관리' 패널에서 일괄 변경 시 이 패널도 즉시 동기화
  useEffect(() => {
    const hNoti = (e) => {
      const { roomIds, muted } = e.detail || {}
      if (!Array.isArray(roomIds) || !roomIds.map(String).includes(String(roomId))) return
      setRoomMuted(!!muted)
    }
    const hFav = (e) => {
      const { roomIds, favorite: fav } = e.detail || {}
      if (!Array.isArray(roomIds) || !roomIds.map(String).includes(String(roomId))) return
      setFavorite(!!fav)
    }
    window.addEventListener('at:roomNotifyChanged', hNoti)
    window.addEventListener('at:roomFavoriteChanged', hFav)
    return () => {
      window.removeEventListener('at:roomNotifyChanged', hNoti)
      window.removeEventListener('at:roomFavoriteChanged', hFav)
    }
  }, [roomId])

  const toggleRoomMuted = async () => {
    if (!roomId) return
    const next = !roomMuted
    setRoomMuted(next)
    try {
      await http.patch(`/rooms/${roomId}/notify`, { muted: next })
      try { localStorage.setItem(`at_noti_${roomId}`, next ? 'off' : 'on') } catch {}
      window.dispatchEvent(new CustomEvent('at:roomNotifyChanged', {
        detail: { roomIds: [roomId], muted: next } }))
      const fresh = await roomAPI.list().catch(() => null)
      if (fresh) useStore.getState().setRooms(fresh)   // 목록 🔕 즉시 반영
    } catch {
      setRoomMuted(!next)
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: '알림 설정 저장에 실패했습니다', type: 'error' } }))
    }
  }
  const toggleFavorite = async () => {
    if (!roomId) return
    const next = !favorite
    setFavorite(next)   // 낙관적 반영
    try {
      await http.patch(`/rooms/${roomId}/favorite`, { favorite: next })
      window.dispatchEvent(new CustomEvent('at:roomFavoriteChanged', {
        detail: { roomIds: [roomId], favorite: next } }))
      const fresh = await roomAPI.list().catch(() => null)
      if (fresh) useStore.getState().setRooms(fresh)   // 목록 ★ 즉시 반영
    } catch {
      setFavorite(!next)
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: '즐겨찾기 저장에 실패했습니다', type: 'error' } }))
    }
  }

  // [NEW 2026-07-06] 링크 접속 허용 상태 조회 — 섹션 메뉴명 (허용)/(제한) 동기화 (roomId 선언 이후에 위치)
  useEffect(() => {
    if (!roomId) return
    let cancelled = false
    http.get(`/rooms/${roomId}/joinable`)
      .then(r => { if (!cancelled) setLinkState({ allowInvite: r?.allowInviteLink === true, joinable: r?.isJoinable === true }) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [roomId])

  // [FIX] 대화창 열릴때 + 다른 방으로 전환시 패널 오픈 (데스크톱 singleMode 한정)
  //   [FIX 2026-06-15] 모바일 제외 — 모바일은 방 오픈 시 대화창부터, 관리패널은 ≡ 클릭 시에만.
  useEffect(() => {
    if (singleMode && !isMobile) {
      setActivePanel('manage')
    }
  }, [roomId, singleMode, isMobile])  // eslint-disable-line react-hooks/exhaustive-deps

  // [FIX] 우측 패널 초대 목록 — API 직접 조회 (pendingInvitations store는 수신 초대만 포함)
  const [panelInvites, setPanelInvites] = useState([])
  useEffect(() => {
    if (!singleMode || !roomId) return
    const fetchInvites = () => {
      http.get(`/rooms/${roomId}/invitations`)
        .then(list => setPanelInvites(Array.isArray(list) ? list : []))
        .catch(() => setPanelInvites([]))
    }
    fetchInvites()
    // 방 멤버 변경 / 초대 완료 시 재조회
    const handler = (e) => {
      const d = e.detail
      if (e.type !== 'at:room:invited:force') {
        if (d && d.roomId && String(d.roomId) !== String(roomId)) return
      }
      fetchInvites()
    }
    window.addEventListener('at:room:members:changed', handler)
    window.addEventListener('at:room:invited', handler)
    window.addEventListener('at:room:invited:force', handler)
    // member_joined 소켓 이벤트 → panelInvites 재조회
    const wsHandler = (e) => {
      const d = e.detail
      if (!d || String(d.roomId) !== String(roomId)) return
      if (['member_joined','invitation_accepted','room_type_changed'].includes(d.type)) {
        fetchInvites()
      }
    }
    window.addEventListener('_wsBus', wsHandler)
    return () => {
      window.removeEventListener('at:room:members:changed', handler)
      window.removeEventListener('at:room:invited', handler)
      window.removeEventListener('at:room:invited:force', handler)
      window.removeEventListener('_wsBus', wsHandler)
    }
  }, [roomId, singleMode])  // eslint-disable-line react-hooks/exhaustive-deps


  // [FIX 2026-10-01] 대화창 재조회 시 안읽음 숫자 사라짐.
  //   원인: GET /rooms/:id/messages 응답엔 read_count/total_recipients 가 없어,
  //         다시 열면 내 메시지의 read_count 가 null → 숫자 미표시.
  //         (실시간 전송분만 read_count:0 으로 주입돼 있었고, 서버 재조회는 타인 read_sync 때만 실행)
  //   대책: 목록이 바뀌었는데 read_count 가 비어 있는 내 메시지가 있으면 read-counts 로 채운다.
  useEffect(() => {
    if (!roomId || !messages.length) return
    const myId = String(user?.id ?? '')
    const missing = messages.some(m =>
      m?.id && String(m.senderId) === myId && (m.read_count ?? m.readCount) == null)
    if (!missing) return
    const t = setTimeout(() => {
      roomAPI.readCounts(roomId).then(map => {
        if (!map) return
        setMessages(prev => {
          const next = prev.map(msg => {
            const c = msg?.id ? map[msg.id] : null
            if (!c || String(msg.senderId) !== myId) return msg
            return { ...msg, read_count: c.read_count, total_recipients: c.total_recipients }
          })
          messagesRef.current = next
          return next
        })
      }).catch(() => {})
    }, 150)
    return () => clearTimeout(t)
  }, [roomId, messages.length])  // eslint-disable-line react-hooks/exhaustive-deps

  // [FIX 2026-06-11 v4] 읽음 동기화 — read_sync 시 서버 권위값을 재조회해 패치(추정 +1 폐기).
  //   기존: read_sync 마다 read_count+1 로 "추정" → 같은 사람이 여러 번 읽거나 같은 계정을
  //         다중 탭/브라우저로 열어두면 같은 읽음이 여러 번 +1 되어 카운트가 드리프트(12→9)했다.
  //         (서버는 reader 중복을 자동 제거하므로 재조회하면 항상 정확)
  //   변경: 타인이 읽었다는 read_sync(readerId 존재)가 오면, 디바운스 후
  //         GET /rooms/:id/read-counts 로 정확한 total_recipients/read_count 를 받아 그대로 반영.
  useEffect(() => {
    if (!roomId) return
    let timer = null
    const doRefetch = () => {
      roomAPI.readCounts(roomId).then(map => {
        if (!map) return
        setMessages(prev => prev.map(msg => {
          const c = msg.id ? map[msg.id] : null
          if (!c) return msg
          if (String(msg.senderId) !== String(user?.id)) return msg
          return { ...msg, read_count: c.read_count, total_recipients: c.total_recipients }
        }))
        if (typeof window !== 'undefined' && window.__READDBG) {
          console.log('[READDBG][read-counts refetch]', { roomId, patched: Object.keys(map).length })
        }
      }).catch(() => {})
    }
    const handler = (e) => {
      const d = e.detail
      if (!d || String(d.roomId) !== String(roomId)) return
      const _willSkip = (!d.readerId || String(d.readerId) === String(user?.id))
      if (typeof window !== 'undefined' && window.__READDBG) {
        console.log('[READDBG][at:read:sync] recv', { roomId: d.roomId, readerId: d.readerId ?? null, me: user?.id, willSkip: _willSkip })
      }
      // readerId 없는 read_sync(=내 자신/다중탭 동기화)는 무시 — 입력창 포커스 시 차감 버그 방지.
      // 타인이 읽은 경우만 서버 재조회.
      if (_willSkip) return
      // 디바운스 — read_sync 가 몰려도 서버 조회는 1회만.
      if (timer) clearTimeout(timer)
      timer = setTimeout(doRefetch, 400)
    }
    window.addEventListener('at:read:sync', handler)
    return () => { if (timer) clearTimeout(timer); window.removeEventListener('at:read:sync', handler) }
  }, [roomId])  // eslint-disable-line react-hooks/exhaustive-deps

  // 길게 누름 팝업 — 외부 클릭/터치/스크롤 시 닫기
  // [FIX 2026-04-28] 캡처 단계 리스너가 팝업 내부 탭을 가로채서
  //   이모지/전달/검색/상세/삭제 버튼의 onClick 이 발사되지 않던 문제 수정.
  //   타겟이 팝업([data-lp-menu]) 내부면 닫지 않도록 분기.
  useEffect(() => {
    if (!longPressMenu) return
    const closeOnPointer = (e) => {
      // 팝업 내부에서 발생한 포인터 이벤트는 무시 (버튼 클릭이 살아있도록)
      if (e?.target?.closest?.('[data-lp-menu]')) return
      setLongPressMenu(null)
    }
    const closeOnScroll = () => setLongPressMenu(null)
    // 팝업 생성과 동시에 발생한 이벤트가 바로 close를 부르지 않도록 지연
    const t = setTimeout(() => {
      document.addEventListener('mousedown',  closeOnPointer, true)
      document.addEventListener('touchstart', closeOnPointer, true)
      document.addEventListener('scroll',     closeOnScroll,  true)
    }, 80)
    return () => {
      clearTimeout(t)
      document.removeEventListener('mousedown',  closeOnPointer, true)
      document.removeEventListener('touchstart', closeOnPointer, true)
      document.removeEventListener('scroll',     closeOnScroll,  true)
    }
  }, [longPressMenu])

  // document 레벨에서 드롭 캡처 — 창 위에 드롭 시 확인창 표시
  // [FIX] singleMode가 아닌 CFW는 display:none 상태여도 DOM에 마운트되어 있으므로
  //       document drop 리스너를 등록하지 않음 → 중복 처리 방지
  useEffect(() => {
    if (!singleMode) return  // hidden 플로팅창은 리스너 등록 안 함
    const root = rootRef.current
    if (!root) return

    const onDocDragOver = (e) => {
      if (!root.contains(e.target) && e.target !== root) return
      e.preventDefault()
    }

    const onDocDrop = (e) => {
      // rootRef 영역 위에서 드롭된 경우만 처리
      if (!root.contains(e.target) && e.target !== root) return
      // [FIX] display:none 상태인 CFW(hidden 플로팅창)는 무시 — 중복 처리 방지
      const rect = root.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) return
      e.preventDefault(); e.stopPropagation()
      winDragCounter.current = 0; setWinDragOver(false)
      const files = Array.from(e.dataTransfer?.files || [])
      if (files.length > 0) setDropConfirmFiles([...files])
    }

    document.addEventListener('dragover', onDocDragOver, true)
    document.addEventListener('drop', onDocDrop, true)
    return () => {
      document.removeEventListener('dragover', onDocDragOver, true)
      document.removeEventListener('drop', onDocDrop, true)
    }
  }, [roomId])

  // 메시지 전달 이벤트 수신 — 이 창에서 발생한 이벤트만 처리
  useEffect(() => {
    const handler = (e) => {
      if (e.detail?.targetRoomId && e.detail.targetRoomId !== roomId) return
      setForwardMsg(e.detail?.msg || null)
    }
    window.addEventListener('at:forwardMsg', handler)
    return () => window.removeEventListener('at:forwardMsg', handler)
  }, [roomId])

  // 메시지 삭제 동기화 — roomId를 ref로 관리해서 deps 재등록 방지
  const roomIdRef = useRef(roomId)
  useEffect(() => { roomIdRef.current = roomId }, [roomId])

  useEffect(() => {
    console.log('[DEL] 리스너 등록 (1회)', {roomId: roomIdRef.current, winId: winIdRef.current})
    const handler = (e) => {
      const { msgId, roomId: deletedRoomId, sourceWinId } = e.detail || {}
      const myRoomId = roomIdRef.current
      const myWinId  = winIdRef.current
      console.log('[DEL] recv', {msgId, deletedRoomId, sourceWinId, myRoomId, myWinId})
      if (!msgId) return
      if (deletedRoomId && deletedRoomId !== myRoomId) {
        console.log('[DEL] skip - different room')
        return
      }
      // [CHANGE 2026-06-23] 자기 창도 isDeleted 마킹 (skip 제거 — 말풍선 사라지는 버그 수정)
      // sourceWinId === myWinId 여도 로컬 상태를 마킹해야 '삭제된 메시지'로 교체됨
      console.log('[DEL] applying delete ✅', {self: sourceWinId === myWinId})
      setMessages(prev => prev.map(m => m.id === msgId ? { ...m, isDeleted: true } : m))
    }
    window.addEventListener('at:msgDeleted', handler)
    return () => {
      console.log('[DEL] 리스너 제거', winIdRef.current)
      window.removeEventListener('at:msgDeleted', handler)
    }
  }, [])  // deps 빈 배열 — 마운트/언마운트 1회만

  // [NEW 2026-09-15] 메시지 편집 동기화 — 다른 창/탭/상대방 편집을 이 창에도 반영
  useEffect(() => {
    const handler = (e) => {
      const { msgId, roomId: editedRoomId, content, editedAt } = e.detail || {}
      if (!msgId) return
      if (editedRoomId && editedRoomId !== roomIdRef.current) return
      setMessages(prev => prev.map(m => m.id === msgId
        ? { ...m, content: content ?? m.content, editedAt: editedAt || new Date().toISOString() }
        : m))
    }
    window.addEventListener('at:msgEdited', handler)
    return () => window.removeEventListener('at:msgEdited', handler)
  }, [])

  // [NEW 2026-09-15] 편집 저장 — 서버 PATCH 성공 후에만 로컬 반영(낙관적 갱신 안 함).
  const saveEdit = useCallback(async (msg, draft) => {
    const next = (draft ?? '').trim()
    if (!next) return
    if (next === (msg.content ?? '')) { setEditingMsg(null); return }
    try {
      const r = await http.patch('/messages/' + msg.id, { content: next })
      const editedAt = r?.editedAt || new Date().toISOString()
      setMessages(prev => prev.map(m => m.id === msg.id ? { ...m, content: next, editedAt } : m))
      window.dispatchEvent(new CustomEvent('at:msgEdited', {
        detail: { msgId: msg.id, roomId: roomIdRef.current, content: next, editedAt,
                  sourceWinId: winIdRef.current }
      }))
      setEditingMsg(null)
    } catch (err) {
      window.dispatchEvent(new CustomEvent('at:toast',
        { detail: { msg: err?.message || '편집 실패', type: 'error' } }))
    }
  }, [])

  // FloatInputBar에서 드롭된 파일을 수신해 확인창 표시
  useEffect(() => {
    const handler = (e) => {
      console.log('[DROP] at:dropFilesConfirm 수신 roomId:', e.detail?.roomId, 'current:', roomId, 'match:', e.detail?.roomId === roomId)
      if (e.detail?.roomId !== roomId) return
      if (e.detail?.files?.length) setDropConfirmFiles([...e.detail.files])
    }
    window.addEventListener('at:dropFilesConfirm', handler)
    return () => window.removeEventListener('at:dropFilesConfirm', handler)
  }, [roomId])

  // [NEW 2026-06-24] FloatInputBar의 낙관적 업로드 말풍선 — setMessages 가 메인 컴포넌트에만 있어
  //   이벤트로 위임받아 처리. (add / progress / remove)
  useEffect(() => {
    const onAdd = (e) => {
      if (e.detail?.roomId !== roomId) return
      const m = e.detail?.msg
      if (m) setMessages(prev => [...prev, m])
    }
    const onProgress = (e) => {
      if (e.detail?.roomId !== roomId) return
      const { tempId, progress, status } = e.detail || {}
      setMessages(prev => prev.map(x => x.id === tempId
        ? { ...x, ...(progress != null ? { _uploadProgress: progress } : {}), ...(status ? { _uploadStatus: status } : {}) }
        : x))
    }
    const onRemove = (e) => {
      if (e.detail?.roomId !== roomId) return
      const ids = e.detail?.tempIds || []
      setMessages(prev => prev.filter(x => !ids.includes(x.id)))
    }
    window.addEventListener('at:upload:add', onAdd)
    window.addEventListener('at:upload:progress', onProgress)
    window.addEventListener('at:upload:remove', onRemove)
    return () => {
      window.removeEventListener('at:upload:add', onAdd)
      window.removeEventListener('at:upload:progress', onProgress)
      window.removeEventListener('at:upload:remove', onRemove)
    }
  }, [roomId])
  // unreadCount: roomId 선언 후 계산 (TDZ 방지)
  const unreadCount = (unread instanceof Map ? unread.get(roomId) : 0) || 0
  // store에서 최신 room 상태 (수락 후 즉시 반영)
  const liveRoomFromStore = useStore(s =>
    s.rooms?.find(r=>r.id===roomId)
    || (s.openWindows||[]).find(w=>w.id===roomId)?.room
  )
  const liveRoom = liveRoomFromStore || room
  // [NEW 2026-06-05] 상대방 입력 중 표시가 뜰 때, 하단 근처면 자동 스크롤 (안 그러면 가려짐)
  const _typingActive = (() => {
    const _tm = typingUsers?.get?.(liveRoom?.id)
    return !!(_tm && [..._tm.keys()].some(uid => String(uid) !== String(_meId)))
  })()
  // ── [FIX 2026-08-07] 과거 메시지 로드 ─────────────────────────────────
  const loadOlderMessages = useCallback(async () => {
    if (loadingMore || !hasMoreMsgs) return
    const el = msgListRef.current
    // [FIX 2026-08-07] 커서는 '배열 첫 원소'가 아니라 '실제 최소 createdAt' 이어야 한다.
    //   증상: 과거분을 불러오면 7월 24일이 7월 6일보다 위에 붙고 '대화의 시작입니다'가
    //         중간에 끼어드는 날짜 역전.
    //   원인: WS 수신분이 배열 앞에 끼거나 초기 로드 순서가 흐트러지면 [0] 이 최소가 아니다.
    //         그 시각으로 before 를 보내면 이미 가진 구간을 다시 받아 순서가 엉킨다.
    const _oldestAt = messagesRef.current?.reduce(
      (m, x) => (x?.createdAt && (!m || new Date(x.createdAt) < new Date(m))) ? x.createdAt : m,
      null)
    if (!el || !_oldestAt) return
    setLoadingMore(true)
    const prevHeight = el.scrollHeight
    const prevTop    = el.scrollTop
    try {
      const res = await http.get(`/rooms/${roomId}/messages`, {
        params: { before: _oldestAt, limit: 100 },
      })
      const list = Array.isArray(res) ? res : (res?.messages || [])
      const older = list.map(msg => ({
        ...msg,
        total_recipients: msg.total_recipients ?? msg.totalRecipients ?? null,
        read_count:       msg.read_count       ?? msg.readCount       ?? null,
      }))
      if (older.length) {
        _prependingRef.current = true          // 하단 자동스크롤 1회 억제
        // [FIX 2026-08-07] 병합 후 id 중복 제거 + createdAt 오름차순 정렬을 강제한다.
        //   단순 앞붙이기(prepend)는 서버 응답 순서·WS 수신분·재요청 중복이 겹치면
        //   날짜가 역전된다. 화면의 날짜 구분선과 '대화의 시작입니다' 위치가 배열 순서를
        //   그대로 따르므로, 여기서 정렬이 깨지면 UI 가 곧바로 어긋난다.
        //   [경고] 정렬 키는 createdAt 하나뿐이다. 동일 시각이면 원래 순서를 유지해야 하므로
        //          비교 결과 0 일 때 뒤섞지 말 것(Array.sort 는 안정 정렬).
        const _byId = new Map()
        for (const m of [...older, ...messagesRef.current]) {
          if (m?.id != null) _byId.set(String(m.id), m)
        }
        const merged = [..._byId.values()]
          .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
        setMessages(merged)
        messagesRef.current = merged
        // 높이 증가분만큼 내려 화면 고정 (레이아웃 반영 후)
        requestAnimationFrame(() => {
          const el2 = msgListRef.current
          if (el2) el2.scrollTop = prevTop + (el2.scrollHeight - prevHeight)
        })
      }
      setHasMoreMsgs(Array.isArray(res) ? older.length >= 100 : !!res?.hasMore)
    } catch { /* 실패 시 다음 스크롤에서 재시도 */ }
    finally { setLoadingMore(false) }
  }, [roomId, hasMoreMsgs, loadingMore])

  // 상단 근접 감지 — 스크롤이 위쪽 80px 안에 들어오면 이전 구간 요청
  useEffect(() => {
    const el = msgListRef.current
    if (!el) return
    const onScroll = () => { if (el.scrollTop < 80) loadOlderMessages() }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [loadOlderMessages])

  useEffect(() => {
    if (!_typingActive) return
    const el = msgListRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    if (nearBottom) setTimeout(() => { el.scrollTop = el.scrollHeight }, 30)
  }, [_typingActive])
  // [FIX 2026-07-14] ★ 헤더/프로필 소스를 liveRoom 으로 통일.
  //   기존: isGroup 은 liveRoom(최신), otherId·roomName·isGlobal 은 room(prop, stale) 을 봤다.
  //   새 그룹방은 store(rooms)에 반영되기 전 짧은 구간이 있어 liveRoom = room(prop, 이전 1:1 방)
  //   으로 떨어지고, 그 사이 헤더만 '이전 1:1 방 프로필'로 그려졌다(메시지는 새 roomId 로 정상).
  //   새로고침하면 store 가 채워져 정상 — 보고된 증상과 일치. 소스를 하나로 맞춰 근본 차단.
  //   추가 방어: type 이 아직 안 실린 방 객체(신규 그룹 생성 직후 등)는 기존 로직에서
  //   'group' 이 아니므로 곧바로 1:1 로 떨어져 상대 프로필을 그렸다. type 을 모를 때는
  //   멤버 수로 판정하고, '직접(direct)' 은 type 이 명시된 경우에만 인정한다.
  const isGroup = (() => {
    const t = liveRoom?.type ?? room?.type
    if (t === 'group')  return true
    if (t === 'direct') return false
    const mems = (liveRoom?.members ?? room?.members)?.length ?? 0
    return mems > 2      // type 미상 → 3명 이상이면 그룹, 아니면 1:1 로 취급
  })()
  const isGlobal = (liveRoom?.scope ?? room?.scope) === 'global'
  const isPending = liveRoom?.status==='pending_sent' || liveRoom?._isPending || liveRoom?.status==='pending'
  // [개선] 역할 판단: liveRoom에 저장된 requesterRole 사용 (서버에서 명시적 전달)
  // fallback: created_by 기반 추론 (requesterRole 없는 구버전 호환)
  const amIRequester = (() => {
    const role = liveRoom?.requesterRole
    if (role === 'sender') return true
    if (role === 'receiver') return false
    // fallback: created_by 추론
    if (liveRoom?.created_by === user?.id) return true
    if (liveRoom?.status === 'rejected' && !liveRoom?.requesterName && liveRoom?.created_by == null) return true
    return false
  })()
  const isRejected = liveRoom?.status === 'rejected' && amIRequester
  // [FIX 2026-07-14] members 도 liveRoom 우선 — prop 의 이전 방 멤버로 상대를 잡던 문제.
  const otherId  = !isGroup
    ? (liveRoom?.members ?? room?.members)?.find(id => id !== user?.id)
    : null


  // ── 음성통화 / 원격강의 핸들러 — 컴포넌트 레벨 (우측 패널에서도 접근 가능) ──
  // 비활성 사유 (컴포넌트 레벨 — 우측 패널/MoreDropdown 공유)
  const _lectureActiveRooms = useStore(s => s.lectureActiveRooms || {})
  const _isRoomLectureActive = !!(roomId && _lectureActiveRooms[roomId])  // 이 방에 강의 진행 중
  // [NEW 2026-07-03] 이 방에 통화 진행 중 = 활성 참가자 있음 AND 강의 아님. (강의↔통화 대칭 disable용)
  const _isRoomCallActive = !!(roomId && (videoParticipants[roomId] || 0) > 0 && !_isRoomLectureActive)
  // [MOVE 2026-07-03] ownerId/isOwner 를 disable·핸들러(방장 예외)보다 앞에서 선언 (TDZ 방지)
  const ownerId  = liveRoom?.ownerId || liveRoom?.created_by || liveRoom?.creatorId
  const isOwner  = !!(ownerId && String(ownerId) === String(user?.id))
  const _lecActive   = videoCallOpen && !videoCallInline
  const _inCall      = voiceCallOpen || (videoCallOpen && videoCallInline)
  // [FIX 2026-07-02] 전역 기준 disable — activeCallRoomId 가 있으면(=사용자가 어느 방에서든
  //   통화/강의 중) 모든 대화방의 통화·강의 아이콘을 비활성. 전역 플로팅 통화창은 방 전환 시
  //   CFW 가 리마운트되어 로컬 voiceCallOpen/videoCallOpen 이 유실되므로, 로컬 대신 전역
  //   activeCallRoomId 로 판단해야 같은 방에서도 확실히 disable 된다.
  //   (아이콘은 '열기' 전용 — 닫기는 통화창 내부 종료/나가기로만. 창이 닫혀 activeCallRoomId 가
  //    null 이 되어야 다시 enable)
  const _callBusy     = !!activeCallRoomId                 // 전역: 어느 방이든 통화/강의 진행 중
  const _thisRoomBusy = _callBusy && activeCallRoomId === roomId
  const _busyLabelVoice = _thisRoomBusy
    ? (voiceCallOpen ? '통화가 진행 중입니다'
       : videoCallOpen ? '강의가 진행 중입니다'
       : '통화·강의가 진행 중입니다')
    : '다른 대화방에서 통화가 진행 중입니다'
  const _busyLabelVideo = _thisRoomBusy
    ? (videoCallOpen ? '강의가 진행 중입니다'
       : voiceCallOpen ? '통화가 진행 중입니다'
       : '통화·강의가 진행 중입니다')
    : '다른 대화방에서 통화가 진행 중입니다'
  // [FIX 2026-07-03] 방장 예외는 '그룹방'에서만 — 1:1 은 방장 override 없음(먼저 입장 우선/나중 차단).
  const _ownerOverride = isOwner && isGroup
  // [NEW] 나와의 채팅 — 통화·강의 전면 제한(헤더/메뉴/패널 모두 이 사유로 비활성, 핸들러도 차단)
  const _isSelfRoom = !!(liveRoom?.isSelf ?? room?.isSelf)
  const _selfCallReason = '나와의 채팅에서는 통화를 사용할 수 없습니다'
  const voiceDisabledReason = _isSelfRoom ? _selfCallReason
    : _callBusy
    ? _busyLabelVoice
    : _lecActive ? '강의모드 종료 후 통화 가능'
    : (_isRoomLectureActive && !_ownerOverride) ? '강의 진행 중입니다 (강의 종료 후 통화 가능)'
    : null
  const videoDisabledReason = _isSelfRoom ? _selfCallReason
    : _callBusy
    ? _busyLabelVideo
    : (_isRoomCallActive && !_ownerOverride) ? '통화 진행 중입니다 (통화 종료 후 강의 가능)'
    : (_inCall && !_lecActive && !_ownerOverride) ? '통화 종료 후 강의 시작 가능'
    : null
  const handleVoiceCall = useCallback((force = false) => {
    if (_isSelfRoom) return   // 나와의 채팅: 통화 불가
    if (!voiceCallOpen) {
      // 영상통화 중에는 음성통화 시작/참여 불가
      if (videoCallOpen) { setCfwConfirm('voice-from-video'); return }
      // [NEW 2026-07-03] 방장 override — 강의 진행 중인 방에서 통화 시작 시 경고. 확인 시 강의 전원 종료.
      if (!force && _isRoomLectureActive && isOwner && isGroup) { setCfwConfirm('voice-override-lecture'); return }

      const activeInRoom = (videoParticipants[roomId] || 0) > 0
      const iJustLeft = lastLeftRoomId === roomId

      // [FIX 2026-06-04] 1:1/그룹 판단 — 진행 중 통화 '재참여'는 통화요청(invite)이 아니라 재연결.
      //   그룹: 진행 중(활성)이거나 내가 방금 나간 방이면, call_invite/ringtone 없이 통화창만 열어
      //   LiveKit 에 재연결한다. (기존엔 그룹이 항상 call_invite 를 보내 멤버를 재호출하는 버그)
      //   Flutter voice_call_screen._maybeSendInvite 와 동일 로직.
      if (isGroup && (activeInRoom || iJustLeft)) {
        cfwLog.log('그룹 통화 재참여(재연결) roomId:', roomId)
        setLastLeftRoomId(null); setCallRejoinBanner(false)
        useStore.getState().setGlobalCall({ type:'voice', room: liveRoom || room, callType:'voice', startedFrom: roomId })
        // [FIX 2026-06-12] 그룹 음성은 그룹 통화창(VideoCallModal audio)으로 — VoiceCallOverlay(1:1) 아님
        setActiveCallRoomId(roomId)
        window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: 'voice' } }))
        return
      }

      // [FIX 2026-06-17] 재통화 쿨다운 5초 → 2초 단축 (종료 직후 재발신 race 방지 + 체감 지연 최소화)
      const lastEnded = callEndedAtRef.current
      if (lastEnded && Date.now() - lastEnded < 2000) {
        const remain = Math.ceil((2000 - (Date.now() - lastEnded)) / 1000)
        window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg: `통화가 방금 종료됐습니다. ${remain}초 후 다시 시도해주세요.`, type: 'info' } }))
        return
      }

      // 1:1 — 상대가 이미 통화중: 내가 나간 방이면 재참여 배너, 아니면 통화중 안내
      // [2026-06-21] '상대방 통화중' 차단 제거 — 진행 중인 통화면 바로 입장(재참여)
      if (!isGroup && activeInRoom) {
        setActiveCallRoomId(roomId)
        window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: 'voice' } }))
        return
      }

      // 1:1 신규 발신 — 통화중/강의중(busy)만 차단. 오프라인/자리비움은 푸시로 깨워 발신(카톡 패턴)
      // [FIX 2026-06-13] 기존: !== 'online' 이면 무조건 차단 → 백그라운드 상대가 offline 으로 보여
      //   call_invite 자체를 안 보내 서버 푸시 폴백까지 도달 못 함 (browser→mobile 백그라운드 통화 실패).
      // [2026-06-21] '상대방 통화중/강의중' 차단 제거 — 상대가 통화·강의 중이어도 발신 허용

      cfwLog.log('음성통화 시작 roomId:', roomId)
      // 신규 시작 — call_invite 브로드캐스트 (그룹: 방 전체 / 1:1: 동일 형식, 서버가 roomId 로 라우팅)
      const senderName = user?.username || user?.displayName || '참가자'
      ws?.send(JSON.stringify({ type:'video_signal', roomId, event:'call_invite', callType:'voice', from: user?.id, fromName: senderName, isGroup, roomName: (liveRoom?.name || room?.name || ''), ...(otherId ? { to: otherId } : {}) }))
      callerIdRef.current = user?.id
      useStore.getState().setGlobalCall({ type:'voice', room: liveRoom || room, callType:'voice', startedFrom: roomId })
      if (isGroup) {
        // [FIX 2026-06-12] 그룹 음성 — 링백 없이 그룹 통화창(VideoCallModal audio = 보이스그리드) 오픈
        setActiveCallRoomId(roomId)
        window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: 'voice' } }))
      } else {
        void 0 /* [REMOVED 2026-06-21] 발신 연결음 제거 */
        setVoiceCallOpen(true); setVoiceExpanded(true); setActiveCallRoomId(roomId)
        useStore.getState().setVoiceCallRoom(roomId, otherId || null)
      }
    }
    // [FIX 2026-07-01] 아이콘 클릭은 '열기'만 — 이미 열려있어도 닫지 않음(토글 제거).
    //   닫기는 통화창 내부 종료/나가기 버튼으로만 처리.
  }, [voiceCallOpen, videoCallOpen, isGroup, otherId, roomId, videoParticipants, lastLeftRoomId, user, ws, liveRoom, room, _isRoomLectureActive, isOwner])

  // [통합 2026-06-19] 통화창은 그룹 통화창(VideoCallModal) 하나로 공통 사용 — 모바일과 동일.
  //   1:1 음성도 VoiceCallOverlay 대신 여기서 그룹 통화창으로 보낸다(중앙 1곳).
  //   기존 발신/수락/재참여 로직은 그대로 두고, 열리는 창만 그룹창으로 전환.
  useEffect(() => {
    if (voiceCallOpen && !isGroup && roomId && activeCallRoomId === roomId) {
      setVoiceCallOpen(false); setVoiceExpanded(false)
      useStore.getState().clearVoiceCallRoom?.()  // 재마운트 시 VoiceCallOverlay 복원 방지
      window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: 'voice' } }))
    }
  }, [voiceCallOpen, isGroup, roomId, activeCallRoomId, _isSelfRoom])

  const handleVideoCall = useCallback((force = false) => {
    if (_isSelfRoom) return   // 나와의 채팅: 강의 불가
    if (!videoCallOpen) {
      // [FIX 2026-06-13] 통화중/강의중(busy)만 차단. 오프라인/자리비움은 푸시로 깨워 발신.
      // [2026-06-21] '상대방 통화중/강의중' 차단 제거 — 상대가 통화·강의 중이어도 발신 허용
      cfwLog.log('원격강의 시작 roomId:', roomId)
      if (voiceCallOpen || voiceEnding) { setCfwConfirm('video-from-voice'); return }
      // [NEW 2026-07-03] 방장 override — 통화 진행 중인 방에서 강의 시작 시 경고. 확인 시 통화 전원 종료.
      if (!force && _isRoomCallActive && isOwner && isGroup) { setCfwConfirm('video-override-call'); return }
      // [FIX 2026-06-29] 강의 시작자(=먼저 입장=방장) 를 자신으로 확정 → 1:1 방장 판정이
      //   self-claim 타이밍에 의존하지 않게 한다. (수신자는 위 수락 경로에서 발신자로 확정)
      const _hostId = user?.id || null
      if (_hostId) setLectureInitiatorId(_hostId)
      useStore.getState().setGlobalCall({ type:'lecture', room: liveRoom || room, callType:'lecture', startedFrom: roomId, initiatorId: _hostId || lectureInitiatorId })
      setVideoCallOpen(true); setVideoCallInline(false); setActiveCallRoomId(roomId)
      // [FIX] ChatPage VideoCallModal 열기
      window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: 'lecture' } }))
    }
    // [FIX 2026-07-01] 아이콘 클릭은 '열기'만 — 이미 열려있어도 닫지 않음(토글 제거).
    //   닫기는 강의창 내부 종료/나가기 버튼으로만 처리.
  }, [videoCallOpen, voiceCallOpen, isGroup, otherId, roomId, liveRoom, room, lectureInitiatorId, _isRoomCallActive, isOwner])
  const otherUser= otherId ? users.find(u => u.id === otherId) : null
  // [NEW 2026-09-16] 시스템 계정과의 1:1 — 차단·나가기 불가.
  //   관리자/알림 계정은 모든 사용자에게 열려 있어야 하므로 관계를 끊을 수단을 두지 않는다.
  //   [경고] 화면만 막으면 API 직접 호출로 뚫린다. 서버(blocks, rooms/:id/leave)도 같이 막혀 있다.
  //   [경고] 회원사 이름으로 판정하지 말 것 — 이름이 바뀌면 예외가 조용히 풀린다.
  const isSystemPeer = !isGroup && otherUser
    ? (Number(otherUser.memberType) === 0 || otherUser.accountType === 'system')
    : false
  const isOnline = otherId ? onlineUsers?.has(otherId) : false
  const memberCount  = liveRoom?.members?.length || 0
  const onlineCount  = (liveRoom?.members || []).filter(id => onlineUsers?.has?.(id)).length

  // 통화 중 타이머
  useEffect(() => {
    const isInCall = voiceCallOpen || videoCallOpen
    if (!isInCall) { setCallElapsed(0); return }
    setCallElapsed(0)
    const t = setInterval(() => setCallElapsed(v => v + 1), 1000)
    return () => clearInterval(t)
  }, [voiceCallOpen, videoCallOpen])

  const fmtElapsed = (s) => {
    const m = Math.floor(s/60), ss = s%60
    return `${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`
  }
  // [FIX 2026-07-14] 그룹명도 liveRoom 우선 — prop 의 이전 방 이름이 헤더에 남던 문제.
  const roomName = _isSelfRoom
    ? `${getDisplayName(user) || user?.username || ''} (나)`   // 나와의 채팅 — 주소록과 동일 표기
    : isGroup
    ? (liveRoom?.name || room?.name || '그룹 채팅')
    : getDisplayName(otherUser) || liveRoom?.name || room?.name || '대화'
    // [FIX] liveRoom.name 우선 — 서버가 파트너 이름(상대 username)을 name 필드로 반환
    // member_left 이벤트에서도 partnerName으로 갱신되므로 상대 나간 후에도 올바른 이름 표시

  // [헤더 변경 감지 — 시안D] roomName 바뀔 때 아바타 펄스 링 1회 + 이름 강조
  const [headerChanged, setHeaderChanged] = useState(false)
  const prevRoomNameRef = useRef(null)
  useEffect(() => {
    if (prevRoomNameRef.current !== null && prevRoomNameRef.current !== roomName) {
      setHeaderChanged(true)
      const t = setTimeout(() => setHeaderChanged(false), 800)
      prevRoomNameRef.current = roomName
      return () => clearTimeout(t)
    }
    prevRoomNameRef.current = roomName
  }, [roomName])

  // ── 메시지 로드 + 창 닫힐 때 store 정리
  // ── pendingInvite — 창 새로 열릴 때 놓친 video_invite 처리 ──
  // ── 알림 클릭 → callRoom 파라미터 → InviteBanner 재표시 ──
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const callRoomId = params.get('callRoom')
    if (!callRoomId || callRoomId !== roomId || !ws) return
    const token = useStore.getState().token
    if (!token) return
    const url = new URL(window.location.href)
    url.searchParams.delete('callRoom')
    window.history.replaceState({}, '', url)
    fetch(`/talk/api/rooms/${callRoomId}/pending-call`, {
      headers: { Authorization: `Bearer ${token}` }
    }).then(r => r.json()).then(data => {
      if (!data.active) return
      if (data.callerId === user?.id) return
      ringtone.startIncoming()
      clearTimeout(incomingTimerRef.current)
      incomingTimerRef.current = setTimeout(() => {
        ringtone.stop()
        useStore.setState({ pendingInvite: null })  // [FIX] 타임아웃 후 벨 재시작 방지
        setVideoInvitePopup(null)
        // [call_channels] no_answer → 서버가 call_channels.status=missed + call_record 자동 처리
        ws?.send(JSON.stringify({ type:'video_signal', roomId: callRoomId, event:'no_answer', to: data.callerId, callType: data.callType || 'voice', callerId: data.callerId }))
      }, 30000)
      setVideoInvitePopup({
        senderName: data.callerName || '상대방',
        senderId:   data.callerId,
        roomId:     callRoomId,
        callType:   data.callType || 'voice',
      })
      setMinimized(false)  // 통화 수신 시 채팅창 자동 펼침
    }).catch(() => {})
  }, [roomId, ws])

  useEffect(() => {
    if (!pendingInvite) return
    if (pendingInvite.roomId !== roomId) return
    // [DEBUG 2026-06-29] 이 방 초대가 CFW에서 어떻게 처리/제거되는지 추적
    console.log('[🔔배너디버그] CFW effect 진입(초대방 일치)', {
      roomId, senderId: pendingInvite.senderId, myId: user?.id,
      videoCallOpen, voiceCallOpen, videoInvitePopup,
      ageMs: Date.now() - (pendingInvite._ts || 0),
      autoAccept: pendingInvite._autoAccept,
      callPending: useStore.getState().rooms?.find(r => r.id === roomId)?._callPending ?? '(undefined)',
    })
    if (pendingInvite.senderId === user?.id) { console.log('[🔔배너디버그] CFW return — 내가 발신자'); return }
    if (videoCallOpen || voiceCallOpen || videoInvitePopup) { console.log('[🔔배너디버그] CFW return — 이미 통화창 열림(videoCallOpen/voiceCallOpen/popup)'); return }
    if (Date.now() - (pendingInvite._ts || 0) > 30000) { console.log('[🔔배너디버그] CFW return — 초대 30초 만료'); return }

    const invCallType = pendingInvite.callType || 'voice'

    // [BUG A+B FIX] _autoAccept 먼저 처리 — _callPending null 체크보다 앞에 있어야 함
    // 사이드바/토스트 수락 시 _callPending이 이미 null로 세팅되어 있어도 통화 시작해야 함
    if (pendingInvite._autoAccept) {
      useStore.setState({ pendingInvite: null })
      ringtone.stop()
      if (window._wsCallTimers?.[roomId]) { clearTimeout(window._wsCallTimers[roomId]); delete window._wsCallTimers[roomId] }
      callerIdRef.current = pendingInvite.senderId || null
      // [FIX] call_accept WS 신호 발송 → 발신자가 call_accepted_sync 수신하여 통화 시작
      const _myIdAA = useStore.getState().user?.id
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'video_signal', roomId,
          event: 'call_accept',
          from: _myIdAA,
          to: pendingInvite.senderId,
          targetUserId: _myIdAA,
          callType: invCallType,
        }))
      }
      if (invCallType === 'voice') {
        // [FIX 2026-06-12] 그룹 음성 → 그룹 통화창(VideoCallModal audio), 1:1 음성은 VoiceCallOverlay
        if (isGroup) {
          setActiveCallRoomId(roomId)
          window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: 'voice' } }))
        } else {
          setVoiceCallOpen(true); setVoiceExpanded(true); setActiveCallRoomId(roomId)
        }
      } else if (invCallType === 'lecture') {
        // [FIX 2026-06-29] 1:1 강의 방장=발신자(=먼저 입장) 확정 — 수신자는 발신자(senderId)를
        //   lectureInitiatorId 로 잡아 VideoCallModal initiatorId 로 전달 → 자기 self-claim 방지.
        //   (group_call_invite/call_invite_notice 경로는 call_invite 이벤트가 아니라 기존엔 미설정이었음)
        if (pendingInvite.senderId) setLectureInitiatorId(pendingInvite.senderId)
        // [FIX] 기존 음성통화 강제 종료 후 강의 진입
        if (voiceCallOpen || voiceEnding) {
          setVoiceCallOpen(false); setVoiceExpanded(false); setVoiceEnding(false)
        }
        const micOnAccept = pendingInvite.micPolicy === 'force_on'
          || (pendingInvite.micPolicy === 'user_choice' && pendingInvite._micOnAccept === true)
        window._lectureInitialMic = micOnAccept
        http.put(`/rooms/${roomId}/accept`).catch(() => {})
        setVideoCallInline(false); setVideoCallOpen(true); setActiveCallRoomId(roomId)
        window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: 'lecture', micOnAccept } }))
        setTimeout(() => window.dispatchEvent(new CustomEvent('_openLectureMode', { detail:{ roomId, micOnAccept } })), 200)
      } else {
        // video: VideoCallModal 사용, 기존 음성통화 강제 종료
        if (voiceCallOpen || voiceEnding) {
          setVoiceCallOpen(false); setVoiceExpanded(false); setVoiceEnding(false)
        }
        setVideoCallInline(true); setVideoCallOpen(true); setActiveCallRoomId(roomId)
        window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: invCallType } }))
      }
      return
    }

    // [카카오톡 방식] _callPending이 null이면 사이드바에서 이미 거절/처리된 것 → CFW는 무시
    const currentRoom = useStore.getState().rooms?.find(r => r.id === roomId)
    if (currentRoom && currentRoom._callPending === null) {
      console.log('[🔔배너디버그] ❌ CFW가 pendingInvite 제거 — currentRoom._callPending===null (배너 안뜨는 주범 후보)', { roomId, callType: pendingInvite.callType })
      useStore.setState({ pendingInvite: null })
      return
    }

    // [FIX 2026-05-19] CFW 자체 InviteBanner 비활성화
    //   기존: 채팅창 열려있으면 CFW 내부에 InviteBanner 표시 + GlobalCallInviteBanner 숨김
    //   변경: 좌측 하단 GlobalCallInviteBanner 하나로 통일 → CFW 는 자체 표시 안 함
    //   - ringtone/timer 등은 GlobalCallInviteBanner 가 모두 처리
    //   - _autoAccept 흐름은 위쪽(2218~)에서 이미 처리되고 return 함
    return

    // ── 아래 코드는 [FIX 2026-05-19] 로 비활성화 (CFW 자체 InviteBanner) ──
    // eslint-disable-next-line no-unreachable
    if (invCallType === 'lecture' && roomId !== currentRoom?.id) {
      return  // 다른 채팅창 보고 있음 → 글로벌 배너가 처리
    }
    // 같은 방을 보고 있으면 아래 InviteBanner 흐름으로 진행 (lecture 도 CFW 의 토스트 사용)

    ringtone.startIncoming()
    useStore.setState(s => ({
      videoParticipants: { ...(s.videoParticipants||{}), [roomId]: -1 },
      videoCallTypes:    { ...(s.videoCallTypes||{}),    [roomId]: { _ringing: 'ringing' } },
    }))
    // CFW 타이머가 인계받으므로 WS 레벨 타이머는 제거 (중복 no_answer 방지)
    if (window._wsCallTimers?.[roomId]) { clearTimeout(window._wsCallTimers[roomId]); delete window._wsCallTimers[roomId] }
    clearTimeout(incomingTimerRef.current)
    incomingTimerRef.current = setTimeout(() => {
      ringtone.stop()
      useStore.setState(s => ({
        pendingInvite:     null,
        videoParticipants: { ...(s.videoParticipants||{}), [roomId]: 0 },
        videoCallTypes:    { ...(s.videoCallTypes||{}),    [roomId]: {} },
      }))
      setVideoInvitePopup(null)
      // [call_channels] no_answer → 서버 자동 처리
      ws?.send(JSON.stringify({ type:'video_signal', roomId, event:'no_answer', to: pendingInvite.senderId || null, callType: invCallType, callerId: pendingInvite.senderId || null }))
    }, 30000)
    setVideoInvitePopup({
      senderName: pendingInvite.senderName || '상대방',
      senderId:   pendingInvite.senderId || null,
      roomId: pendingInvite.roomId,
      avatarUrl: pendingInvite.avatarUrl,
      callType: invCallType,
      // [FIX 2026-05-08 v5] 강의 초대 — 마이크 정책 / 메시지 전달
      micPolicy: pendingInvite.micPolicy || null,
      inviteMessage: pendingInvite.inviteMessage || '',
    })
    setMinimized(false)
    useStore.setState({ pendingInvite: null })
  }, [pendingInvite, roomId]) // eslint-disable-line

  // ── 외부(툴바)에서 전달된 minimized 상태 동기화
  // ── 외부(정렬)에서 전달된 위치 동기화
  useEffect(() => {
    const handler = (e) => {
      // [FIX 1] 1:1 미승인 상태이면 외부에서 열리는 영상창도 차단
      if (e.detail?.roomId === roomId && !(isPending && !isGroup)) setVideoCallOpen(true)
    }
    window.addEventListener('_openVideoCall', handler)
    return () => window.removeEventListener('_openVideoCall', handler)
  }, [roomId])

  // [세로정렬] ChatPage resize → win._pos 업데이트 → pos 동기화
  const winPosX = win._pos?.x
  const winPosY = win._pos?.y


  useEffect(() => {
    if (!roomId || String(roomId).startsWith('pending_') || room._isPending) return
    // [버그수정] _invitePending 방은 수락 전 메시지 접근 권한 없음 → 수락 후(false로 변경 시) 재fetch
    if (liveRoom?._invitePending) return
    // [FIX 2026-08-07] paged=1 → { messages, hasMore } 응답. 구버전 서버는 배열을 주므로 둘 다 수용.
    setHasMoreMsgs(false); setLoadingMore(false); _prependingRef.current = false
    http.get(`/rooms/${roomId}/messages`, { params: { paged: 1, limit: 100 } }).then(res => {
      const list = Array.isArray(res) ? res : (res?.messages || [])
      const m = list.map(msg => ({
        ...msg,
        total_recipients: msg.total_recipients ?? msg.totalRecipients ?? null,
        read_count:       msg.read_count       ?? msg.readCount       ?? null,
      }))
      setMessages(m)
      messagesRef.current = m
      setHasMoreMsgs(Array.isArray(res) ? m.length >= 100 : !!res?.hasMore)
      clearUnread(roomId)
    }).catch(()=>{})
    http.get(`/rooms/${roomId}/members`).then(d => {
      // [FIX 2026-06-07] 응답은 { members:[...], pendingIds:[...] } 객체.
      //   기존: mergeUsers(d) → forEach 에러로 조용히 실패 → store.users 미갱신
      //   → 타 테넌트 멤버 이름이 '(알 수 없음)'으로 표시되던 근본 원인.
      const arr = Array.isArray(d) ? d : (d?.members || [])
      if (arr.length) mergeUsers(arr)
    }).catch(()=>{})
    setVideoCallEnded(false)  // 방 전환 시 종료 상태 초기화
    // 언마운트 시 정리 불필요 — 로컬 state는 창 닫힘과 함께 소멸
  }, [roomId, liveRoom?._invitePending])

  // [신규] 1:1 상태에서 대기 중인 초대 수 — 헤더 배지용
  useEffect(() => {
    if (!roomId || isGroup) { setPendingInviteCount(0); return }
    if (!isOwner) return
    http.get(`/rooms/${roomId}/invitations`)
      .then(list => {
        const pending = Array.isArray(list) ? list.filter(i => i.status === 'pending').length : 0
        setPendingInviteCount(pending)
      })
      .catch(() => setPendingInviteCount(0))
  }, [roomId, isGroup, isOwner])

  // ── 실시간 메시지 구독 — store.addMessage 호출 시 _msgBus 이벤트로 전달 ──
  // store.messages 배열 제거됨 → CustomEvent 버스로 교체
  useEffect(() => {
    if (!roomId) return
    const handler = (e) => {
      const m = e.detail
      if (!m || m.roomId !== roomId) return
      setMessages(cur => {
        const existingIds = new Set(cur.map(x => x.id).filter(Boolean))
        // 같은 id가 있으면: call_record인 경우 내용 교체(downloadUrl 주입 등), 아닌 경우 무시
        if (m.id && existingIds.has(m.id)) {
          const isCallRecord = m.type === 'call_record' || m.msg_type === 'call_record'
          if (!isCallRecord) return cur
          let _s = {}; try { _s = JSON.parse(m.content||'{}') } catch {}
          console.log('[📞 CFW _msgBus: call_record 내용교체(downloadUrl 등)]', { id: m.id, status: _s.status, channelId: m.channelId })
          const next = cur.map(x => x.id === m.id ? { ...x, ...m } : x)
          messagesRef.current = next
          return next
        }
        if (m.type === 'call_record' || m.msg_type === 'call_record') {
          let _s = {}; try { _s = JSON.parse(m.content||'{}') } catch {}
          console.log('[📞 CFW _msgBus: call_record 신규추가]', { id: m.id, status: _s.status, channelId: m.channelId })
        }
        // [FIX] 실시간 메시지에 total_recipients/read_count 주입
        // read_count: 내가 보낸 직후이므로 0 (본인 제외, 상대방 아직 안읽음)
        const enriched = {
          ...m,
          total_recipients: m.total_recipients ?? m.totalRecipients
            ?? (liveRoom?.members?.length ? liveRoom.members.length - 1 : null),
          read_count: m.senderId === user?.id ? 0 : (m.read_count ?? m.readCount ?? 0),
        }
        const next = [...cur, enriched]
        messagesRef.current = next
        return next
      })
      // [UX] video_invite 수신 시 시스템 메시지로 처리 (팝업 대신)
      // 모바일에서는 videoInvitePopup 팝업 유지
      const msgType = m.type || m.msg_type

      // ── 통화 중일 때 새 초대 수신 → 한 줄 시스템 메시지 ──
      if ((msgType === 'video_invite') && m.senderId !== user?.id && (videoCallOpen || voiceCallOpen)) {
        let ctType = 'voice'
        try { ctType = JSON.parse(m.content||'{}').callType || 'voice' } catch {}
        const callerName = m.senderName || '상대방'
        const waitMsg = {
          id: `wait_${Date.now()}`,
          type:'system', msg_type:'system',
          roomId,
          content: `${callerName} 님이 ${ctType==='video'?'영상':'음성'}통화를 요청했습니다`,
          createdAt: new Date().toISOString(),
          senderId: null,
        }
        setMessages(prev => [...prev, waitMsg])
      }

      if ((msgType === 'video_invite') && m.senderId !== user?.id && !videoCallOpen && !voiceCallOpen) {

        // callType 파싱 — 구형 텍스트 content도 하위 호환
        let invCallType = 'video'
        try {
          const parsed = JSON.parse(m.content || '{}')
          invCallType = parsed.callType || 'video'
        } catch { invCallType = 'voice' }  // 구형: 텍스트 content → 음성으로 간주

        // [수정2] 강의모드 초대는 팝업/링톤 없이 메시지 카드의 '입장' 버튼으로만 처리
        // [FIX 2026-05-08 v5] Phase 2 강의 초대 (micPolicy 있음) 는 팝업 표시
        let parsedMicPolicy = null
        try {
          const parsed = JSON.parse(m.content || '{}')
          parsedMicPolicy = parsed.micPolicy || null
        } catch {}
        if (invCallType === 'lecture' && !parsedMicPolicy) return

        ringtone.startIncoming()
        clearTimeout(incomingTimerRef.current)
        incomingTimerRef.current = setTimeout(() => {
          ringtone.stop()
          setVideoInvitePopup(null)
          // [call_channels] no_answer → 서버 자동 처리
          ws?.send(JSON.stringify({ type:'video_signal', roomId, event:'no_answer', to: m.senderId || null, callType: invCallType, callerId: m.senderId || null }))
        }, 30000)
        setVideoInvitePopup({
          senderName: m.senderName || '상대방',
          senderId:   m.senderId || null,
          roomId: m.roomId,
          avatarUrl: m.avatarUrl,
          callType: invCallType,   // 'voice' | 'video'
        })
      }
    }
    window.addEventListener('_msgBus', handler)
    return () => window.removeEventListener('_msgBus', handler)
  }, [roomId, user?.id, videoCallOpen, voiceCallOpen])

  // ── 탭 복귀 시 벨소리 재시작 (팝업이 살아있을 때만) ──
  // [FIX] 이미 수락/거절 처리 중에는 재시작하지 않도록 videoInvitePopup 체크 유지
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      // 팝업 없거나 통화 이미 열린 경우 → 벨소리 재시작 금지
      if (!videoInvitePopup || videoCallOpen || voiceCallOpen) return
      ringtone?.startIncoming?.()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [videoInvitePopup, videoCallOpen, voiceCallOpen, ringtone])

  // ── [신규] video_signal 직접 수신 — 발신자 취소 시 수신자 팝업 닫기 ──
  // 발신자가 통화 종료(leave) 또는 invite_cancelled 전송 → 수신자 videoInvitePopup 닫기
  useEffect(() => {
    if (!ws || !roomId) return
    const handleVidSignal = (e) => {
      let data
      try { data = JSON.parse(e.data) } catch { return }
      if (data.type !== 'video_signal' || data.roomId !== roomId) return
      const { event, from } = data

      // [Fix] call_invite 수신 → InviteBanner 트리거
      if (event === 'call_invite' && from !== user?.id) {
        const invCallType = data.callType || 'voice'
        if (invCallType === 'lecture') {
          // 강의모드: 채팅창 배너 표시 (lectureInitiatorId 설정)
          setLectureInitiatorId(from)
          return
        }
        // [FIX 2026-06-15] 수신 통화 알림 단일화 — 대화창 상단 InviteBanner(videoInvitePopup) 제거.
        //   ringtone/30초 타임아웃/_ringing 상태/수락·거절 UI 는 모두 좌측하단
        //   GlobalCallInviteBanner(pendingInvite) + 전역 useWebSocket 핸들러가 처리한다.
        //   (flutter→browser 포함 모든 1:1 수신 통화에서 상단 배너 미표시 → 좌측하단으로 통일)
        return
      }

      // 현재 팝업이 표시 중이고 발신자의 신호인 경우만 처리
      setVideoInvitePopup(prev => {
        if (!prev) return prev
        // 발신자 leave 또는 invite_cancelled → 팝업 닫기
        const isFromCaller = !prev.senderId || prev.senderId === from
        if (isFromCaller && (event === 'leave' || event === 'invite_cancelled')) {
          ringtone.stop()
          clearTimeout(incomingTimerRef.current)
          // [FIX] ringing 상태 제거 → 사이드바 "통화요청" 배너 사라짐
          const _rid = prev.roomId || roomId
          useStore.setState(s => ({
            pendingInvite:  null,
            videoCallTypes: { ...(s.videoCallTypes||{}), [_rid]: {} },
          }))
          return null  // 팝업 닫기
        }
        return prev
      })
    }
    ws.addEventListener('message', handleVidSignal)
    return () => ws.removeEventListener('message', handleVidSignal)
  }, [ws, roomId, ringtone, videoCallOpen, voiceCallOpen, videoInvitePopup])

  // [신규] member_joined / room_type_changed → pendingInviteCount 갱신
  useEffect(() => {
    if (!roomId) return
    const handleWs = (e) => {
      const d = e.detail
      if (!d || String(d.roomId) !== String(roomId)) return
      if (d.type === 'member_joined' || d.type === 'room_type_changed') {
        // 멤버 합류 또는 방 타입 변경 시 pending 카운트 재조회
        if (!isGroup) {
          http.get(`/rooms/${roomId}/invitations`)
            .then(list => {
              const cnt = Array.isArray(list) ? list.filter(i => i.status === 'pending').length : 0
              setPendingInviteCount(cnt)
            })
            .catch(() => setPendingInviteCount(0))
        } else {
          setPendingInviteCount(0)
        }
      }
    }
    window.addEventListener('_wsBus', handleWs)
    return () => window.removeEventListener('_wsBus', handleWs)
  }, [roomId, isGroup])

  // [UX] at:roomInvite 이벤트 수신 → 이 창의 roomId와 일치하면 인라인 배너 표시
  useEffect(() => {
    if (!roomId) return
    const handler = (e) => {
      const d = e.detail
      if (d?.roomId !== roomId) return
      setRoomInviteBanner({ inviterName: d.inviterName, inviterTenant: d.inviterTenant, invitationId: d.invitationId })
    }
    window.addEventListener('at:roomInvite', handler)
    return () => window.removeEventListener('at:roomInvite', handler)
  }, [roomId])

  // [FIX] at:closeVideoCall — ChatPage VideoCallModal 종료 시 CFW videoCallOpen 동기화
  useEffect(() => {
    const handler = () => {
      if (videoCallOpen) {
        setVideoCallOpen(false)
        setVideoCallInline(true)
        setActiveCallRoomId(null)
      }
    }
    window.addEventListener('at:closeVideoCall', handler)
    return () => window.removeEventListener('at:closeVideoCall', handler)
  }, [videoCallOpen])

  // [FIX 2026-07-01] 강의(별도창) 모달이 열리는 순간을 기록 → 아래 at:lectureForceEnd 의 stale 종료 무시 기준.
  useEffect(() => {
    if (videoCallOpen && !videoCallInline) lectureOpenedAtRef.current = Date.now()
  }, [videoCallOpen, videoCallInline])

  // [FIX #2] at:lectureForceEnd — 발표자 강의 종료 시 참여자 videoCallOpen 강제 리셋
  //   흐름: endAll() → lecture_ended 시스템메시지 → useStore.addMessage → at:lectureForceEnd dispatch
  //   이 방(roomId)의 강의 종료 이벤트일 때만 처리
  useEffect(() => {
    if (!roomId) return
    const handler = (e) => {
      if (e.detail?.roomId !== roomId) return
      // [FIX 2026-07-01] 방금 연 강의(<1.5s)는 직전 세션의 stale '종료' 메시지로 닫지 않는다.
      //   반복 시작/종료 시 직전 세션 종료 메시지가 새 모달 마운트 직후 도착 → 방금 연 창이 닫히는(오픈→즉시닫힘, 0:00) 레이스 방지.
      if (Date.now() - lectureOpenedAtRef.current < 1500) {
        console.log('[🎓 at:lectureForceEnd] 방금 오픈(<1.5s) — stale 종료 무시', { roomId })
        return
      }
      console.log('[🎓 at:lectureForceEnd] 강의 종료 → videoCallOpen 리셋', { roomId })
      if (videoCallOpen) {
        setVideoCallOpen(false)
        setVideoCallInline(false)
        setActiveCallRoomId(null)
        useStore.getState().clearGlobalCall?.()
      }
    }
    window.addEventListener('at:lectureForceEnd', handler)
    return () => window.removeEventListener('at:lectureForceEnd', handler)
  }, [roomId, videoCallOpen])

  // [카카오톡 방식] at:callCleanup — 사이드바 수락/거절 시 CFW 통화 상태 전체 정리
  useEffect(() => {
    if (!roomId) return
    const handler = (e) => {
      if (e.detail?.roomId !== roomId) return
      console.log('[📞 at:callCleanup 수신]', { roomId, voiceCallOpen })
      // ringtone 정지
      ringtone.stop()
      // incomingTimer 정리
      clearTimeout(incomingTimerRef.current)
      // videoInvitePopup 닫기
      setVideoInvitePopup(null)
      // [FIX 2026-05-08 v6] 음성통화 발신측 통화창 자동 종료 (거절/부재중 처리)
      //   기존 버그: 발신자가 거절/부재중 받아도 voiceCallOpen state 유지 → "연결 중..." 멈춤
      //   수정: voiceCallOpen 만 자동 close (videoCallOpen 은 안 건드림 — 화면공유 영향 방지)
      //   [FIX 2026-05-19] voiceEnding 중(종료 오버레이 표시 중)이면 건드리지 않음
      if (voiceCallOpen && !voiceEnding) {
        setVoiceCallOpen(false)
        setVoiceExpanded(false)
        setActiveCallRoomId(null)
      }
      // store 정리
      useStore.setState(s => ({
        pendingInvite: s.pendingInvite?.roomId === roomId ? null : s.pendingInvite,
        videoParticipants: { ...(s.videoParticipants||{}), [roomId]: 0 },
        videoCallTypes:    { ...(s.videoCallTypes||{}),    [roomId]: {} },
      }))
    }
    window.addEventListener('at:callCleanup', handler)
    return () => window.removeEventListener('at:callCleanup', handler)
  }, [roomId, ringtone, voiceCallOpen, voiceEnding])

  // 수신자 수락 → 발신자 ringtone.stop() + 통화 시작 동기화
  useEffect(() => {
    if (!roomId) return
    const handler = (e) => {
      console.log('[📞 DEBUG at:callAccepted 핸들러]', { detailRoom: e.detail?.roomId, thisRoom: roomId, match: e.detail?.roomId === roomId, hasRingtone: !!ringtone, stopType: typeof ringtone?.stop })
      if (e.detail?.roomId !== roomId) return
      console.log('[📞 DEBUG → ringtone.stop() 호출]')
      ringtone.stop()
      clearTimeout(incomingTimerRef.current)
      // [FIX 2026-06-03] WS 레벨 no_answer 타이머도 정리 — 수락 후 30초 뒤 자동 끊김 방지
      if (window._wsCallTimers?.[roomId]) {
        clearTimeout(window._wsCallTimers[roomId])
        delete window._wsCallTimers[roomId]
      }
    }
    window.addEventListener('at:callAccepted', handler)
    return () => window.removeEventListener('at:callAccepted', handler)
  }, [roomId, ringtone])

  // [FIX 2026-05-19] 사이드바 배너에서 수락/거절 처리
  useEffect(() => {
    if (!roomId) return
    const handleAccept = (e) => {
      if (e.detail?.roomId !== roomId) return
      clearTimeout(incomingTimerRef.current)
      ringtone.stop()
      window._stopCallRenotify?.(roomId)
      if (window._wsCallTimers?.[roomId]) { clearTimeout(window._wsCallTimers[roomId]); delete window._wsCallTimers[roomId] }
      const inv = e.detail
      callerIdRef.current = inv.senderId || null
      useStore.setState(s => ({
        pendingInvite: null,
        videoParticipants: { ...(s.videoParticipants||{}), [roomId]: 0 },
        videoCallTypes:    { ...(s.videoCallTypes||{}),    [roomId]: {} },
        rooms: (s.rooms||[]).map(r => r.id === roomId ? { ...r, _callPending: null } : r),
      }))
      // [FIX] call_accept WS 신호 발송 → 발신자가 call_accepted_sync 수신
      const _myId = useStore.getState().user?.id
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'video_signal', roomId,
          event: 'call_accept',
          from: _myId, to: inv.senderId,
          targetUserId: _myId, callType: inv.callType || 'voice',
        }))
      }
      if (inv.callType === 'voice') {
        // [FIX 2026-06-12] 그룹 음성 → 그룹 통화창(VideoCallModal audio)
        if (isGroup) {
          setActiveCallRoomId(roomId)
          window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: 'voice' } }))
        } else {
          setVoiceCallOpen(true); setVoiceExpanded(true); setActiveCallRoomId(roomId)
        }
      } else if (inv.callType === 'lecture') {
        // [FIX 2026-06-29] 1:1 강의 방장=발신자 확정 — sidebar 카드 수락 경로도 동일하게
        //   발신자(inv.senderId)를 lectureInitiatorId 로 잡아 수신자 self-claim 방지.
        if (inv.senderId) setLectureInitiatorId(inv.senderId)
        if (voiceCallOpen || voiceEnding) { setVoiceCallOpen(false); setVoiceExpanded(false); setVoiceEnding(false) }
        const micOnAccept = inv.micPolicy === 'force_on' || (inv.micPolicy === 'user_choice' && inv.micOnAccept === true)
        window._lectureInitialMic = micOnAccept
        http.put(`/rooms/${roomId}/accept`).catch(() => {})
        setVideoCallInline(false); setVideoCallOpen(true); setActiveCallRoomId(roomId)
        window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: 'lecture', micOnAccept } }))
        setTimeout(() => window.dispatchEvent(new CustomEvent('_openLectureMode', { detail:{ roomId, micOnAccept } })), 200)
      } else {
        if (voiceCallOpen || voiceEnding) { setVoiceCallOpen(false); setVoiceExpanded(false); setVoiceEnding(false) }
        setVideoCallInline(true); setVideoCallOpen(true); setActiveCallRoomId(roomId)
        window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: inv.callType || 'video' } }))
      }
      setVideoInvitePopup(null)
    }
    const handleReject = (e) => {
      if (e.detail?.roomId !== roomId) return
      clearTimeout(incomingTimerRef.current)
      ringtone.stop()
      window._stopCallRenotify?.(roomId)
      if (window._wsCallTimers?.[roomId]) { clearTimeout(window._wsCallTimers[roomId]); delete window._wsCallTimers[roomId] }
      useStore.setState(s => ({
        pendingInvite: null,
        videoParticipants: { ...(s.videoParticipants||{}), [roomId]: 0 },
        videoCallTypes:    { ...(s.videoCallTypes||{}),    [roomId]: {} },
        rooms: (s.rooms||[]).map(r => r.id === roomId ? { ...r, _callPending: null } : r),
      }))
      const callTypeForRecord = e.detail?.callType || 'voice'
      if (callTypeForRecord !== 'lecture') {
        ws?.send(JSON.stringify({ type:'video_signal', roomId,
          event:'call_reject', from: user?.id,
          fromName: user?.username || user?.displayName || '상대방',
          callType: callTypeForRecord, callerId: e.detail?.senderId || null }))
      }
      setVideoInvitePopup(null)
    }
    window.addEventListener('at:sidebarCallAccept', handleAccept)
    window.addEventListener('at:sidebarCallReject', handleReject)
    return () => {
      window.removeEventListener('at:sidebarCallAccept', handleAccept)
      window.removeEventListener('at:sidebarCallReject', handleReject)
    }
  }, [roomId, ringtone, ws, user])

  // [FIX] at:focusInput 이벤트는 FloatInputBar 내부로 이동 —
  //   textareaRef가 FloatInputBar 스코프에 있어 ChatFloatingWindow에서 접근 불가

  // [버그수정] 마운트 시 pendingInvitations에서 이 방의 초대 찾아 배너 초기화
  // at:roomInvite 이벤트를 놓친 경우(타이밍 이슈) 대비
  useEffect(() => {
    if (!roomId || roomInviteBanner) return  // 이미 배너 있으면 skip
    const inv = (pendingInvitations || []).find(i => String(i.roomId) === String(roomId))
    if (inv) {
      setRoomInviteBanner({
        inviterName:   inv.inviterName,
        inviterTenant: inv.inviterTenant,
        invitationId:  inv.id,
      })
    }
  }, [roomId, pendingInvitations, roomInviteBanner])

  useEffect(() => {
    // [FIX 2026-08-07] 과거분을 앞에 붙인 직후에는 하단으로 튀면 안 된다.
    //   messages.length 는 prepend 로도 변하므로 플래그로 1회 건너뛴다.
    if (_prependingRef.current) { _prependingRef.current = false; return }
    setTimeout(() => {
      // msgListRef 내부 스크롤 — 상위 컨테이너 레이아웃 영향 없음
      const el = msgListRef.current
      if (el) {
        el.scrollTop = el.scrollHeight
      } else {
        bottomRef.current?.scrollIntoView({ block:'end' })
      }
    }, 60)
  }, [messages.length])


  const leaveRoom = () => {
    cfwLog.log('나가기 시도 roomId:', roomId, '통화중:', voiceCallOpen||videoCallOpen)
    setOpenMenu(null)
    // 통화 중이면 경고 팝업, 아니면 단순 확인 팝업
    if (voiceCallOpen || videoCallOpen) {
      setCfwConfirm('leave-call')
    } else {
      setCfwConfirm('leave')
    }
  }

  const doLeaveRoom = async () => {
    setCfwConfirm(null)
    if (voiceCallOpen) { setVoiceCallOpen(false); setActiveCallRoomId(null) }
    if (videoCallOpen) { setVideoCallOpen(false); setVideoCallEnded(true); setActiveCallRoomId(null) }
    try {
      const leftRoomId = roomId
      await http.delete(`/rooms/${leftRoomId}/members/me`)
      const updated = await roomAPI.list().catch(()=>[])
      setRooms(updated); onClose()
      // ── 나가기 후 초대 링크 토스트 ──
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: {
          msg: '채팅방에서 나갔습니다',
          type: 'info',
          action: {
            label: '초대 링크 복사',
            onClick: async () => {
              try {
                const res = await http.post('/external-invite', {
                  roomId: leftRoomId,
                  guestLink: true,
                })
                const url = res?.inviteUrl || res?.data?.inviteUrl
                if (url) {
                  await navigator.clipboard.writeText(url)
                  window.dispatchEvent(new CustomEvent('at:toast', {
                    detail: { msg: '초대 링크가 클립보드에 복사됐습니다', type: 'success' }
                  }))
                }
              } catch (e) {
                window.dispatchEvent(new CustomEvent('at:toast', {
                  detail: { msg: '초대 링크 생성에 실패했습니다', type: 'error' }
                }))
              }
            }
          }
        }
      }))
    } catch(e) { alert(e?.message||'나가기 실패') }
  }

  const kickMember = async (uid) => {
    if (!isOwner) return  // 방장만 가능
    try {
      await http.delete(`/rooms/${roomId}/members/${uid}`)
      const updated = await roomAPI.list().catch(()=>[])
      setRooms(updated)
    } catch(e) {
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: e?.message || '내보내기 실패', type: 'error' }
      }))
    }
  }

  // [UX] 상태별 가상 메시지 카드 주입 — 모든 배너를 메시지 블록에서 통합 처리
  // ※ filteredMsgs 보다 먼저 선언해야 ReferenceError 방지
  const closedStatus      = ['closed','request_cancelled'].includes(liveRoom?.status)
  const rejectedStatus    = liveRoom?.status === 'rejected' && isRejected
  // [추가] B가 A를 차단한 상태 (A 입장) — status='blocked'
  const blockedByOtherStatus = liveRoom?.status === 'blocked' && liveRoom?.type === 'direct'
  const pendingAcceptStatus = liveRoom?.status === 'pending'    // B(수신자) — 수락/거절 카드
  const pendingSentStatus = liveRoom?.status === 'pending_sent' // A(요청자) — 대기중 + 취소 카드
  const preRequestStatus  = liveRoom?.status === 'pre_request'  // A — 요청 보내기 카드

  // [PERF] useMemo — messages/searchQ 변경 시에만 재계산
  // [FIX 2026-04-28] 시스템 메시지 필터 제거
  //   기존: '대화를 요청했습니다' 시스템 메시지를 무조건 숨김
  //   문제: 서버가 DB 에 INSERT 한 영구 시스템 메시지(요청/수락/거절) 가 화면에 표시 안 됨
  //         → 사용자가 빈 화면만 보게 됨 (Image 1의 오세권 채팅창 사례)
  //   변경: 필터 제거 → 서버 시스템 메시지 그대로 표시
  //         가상 메시지(_pendingSentMsg / _pendingAcceptMsg) 는 displayMsgs 에서
  //         서버 메시지 존재 여부 확인 후 중복 방지
  // ══════════════════════════════════════════════════════════════════════
  // [FIX 2026-08-07] ★ 대화 검색이 '로드된 메시지'에서만 동작하던 문제.
  //   증상: 무한 스크롤로 아직 안 불러온 과거 대화는 검색해도 '결과 없음'.
  //   원인: filteredMsgs 가 messages(현재 화면 배열)만 필터링했다. 초기 100건 밖은
  //         애초에 배열에 없으므로 찾을 수가 없다.
  //   대책: 서버 GET /rooms/:id/messages/search 로 방 전체를 검색해 결과를 목록에 쓴다.
  //         검색어를 지우면 즉시 원래 배열로 돌아간다.
  //   [경고] 로컬 필터로 되돌리지 말 것. 화면에 보이는 범위가 곧 검색 범위가 된다.
  const [searchResults, setSearchResults] = useState(null)   // null = 검색 안 함
  const [searchLoading, setSearchLoading] = useState(false)
  useEffect(() => {
    const q = searchQ.trim()
    if (!q || !roomId) { setSearchResults(null); setSearchLoading(false); return }
    let alive = true
    setSearchLoading(true)
    // IME(한글) 조합 중 과다 요청을 막는 디바운스
    const t = setTimeout(() => {
      http.get(`/rooms/${roomId}/messages/search`, { params: { q, limit: 200 } })
        .then(res => {
          if (!alive) return
          const list = Array.isArray(res) ? res : []
          setSearchResults(list)
          // [NEW 2026-08-07] 가장 최근 일치로 자동 이동 — 검색 직후 아무 반응이 없으면
          //   사용자는 '안 찾아졌다'고 느낀다. 목록이 필터되지 않으므로 이동이 유일한 피드백이다.
          if (list.length) {
            setSearchIdx(list.length - 1)
            setTimeout(() => jumpToMessage(list[list.length - 1].id), 60)
          }
        })
        .catch(() => { if (alive) setSearchResults([]) })
        .finally(() => { if (alive) setSearchLoading(false) })
    }, 300)
    return () => { alive = false; clearTimeout(t) }
  }, [searchQ, roomId])

  // 검색 매치 목록 (id 배열) — ▲▼ 이동용
  // 검색 매치 목록 (id 배열) — ▲▼ 이동용. 서버 검색 결과가 우선.
  const searchMatches = useMemo(() => {
    if (!searchQ.trim()) return []
    const src = searchResults ?? messages.filter(
      m => m.content?.toLowerCase().includes(searchQ.toLowerCase()))
    return src.filter(m => !m._isVirtual).map(m => m.id)
  }, [messages, searchQ, searchResults])

  // [CHANGE 2026-08-07] ★ 검색을 '필터'에서 '점프'로 (카카오톡 방식).
  //   기존: filteredMsgs 가 일치 메시지만 남기고 나머지를 화면에서 지웠다. 대화가 아니라
  //         검색 결과 목록이 되어 앞뒤 문맥이 사라졌고, Flutter(카카오톡식 n/m + ▲▼)와도
  //         동작이 달랐다.
  //   변경: 목록은 건드리지 않고 전체 대화를 그대로 보여준다. 일치 지점은 <mark> 하이라이트와
  //         현재 포커스 배경으로 표시하고, ▲▼ 로 이동한다.
  //   [경고] 여기서 다시 filter 를 걸지 말 것. 문맥이 사라지고 점프 대상도 화면에서 없어진다.
  const filteredMsgs = messages

  // 점프 대상이 아직 로드되지 않았으면 그 주변 구간을 서버에서 받아 교체한다.
  //   before 커서만으로는 순차 이동만 가능해 오래된 결과로 바로 뛸 수 없다.
  const _jumpingRef = useRef(false)
  // [NEW 2026-10-01] 최신 구간이 아닌 곳(점프 구간)을 보고 있는지 + 그 구간의 서버 기준 마지막 id
  const _detachedRef   = useRef(false)
  const _segEndIdRef   = useRef(null)
  const jumpToMessage = useCallback(async (msgId) => {
    if (!msgId) return
    const el = document.getElementById('msg-' + msgId)
    if (el) { el.scrollIntoView({ behavior:'smooth', block:'center' }); return }
    if (_jumpingRef.current || !roomId) return
    _jumpingRef.current = true
    try {
      const res = await http.get(`/rooms/${roomId}/messages/around/${msgId}`, {
        params: { half: 50 },
      })
      const list = Array.isArray(res) ? res : (res?.messages || [])
      if (list.length) {
        const mapped = list.map(m => ({
          ...m,
          total_recipients: m.total_recipients ?? m.totalRecipients ?? null,
          read_count:       m.read_count       ?? m.readCount       ?? null,
        }))
        setMessages(mapped)
        messagesRef.current = mapped
        // [NEW 2026-10-01] 아래쪽(최신)이 더 있으면 점프 구간 — 아래로 스크롤 시 이어 받기
        _detachedRef.current = res?.hasMoreNewer === true
        _segEndIdRef.current = mapped[mapped.length - 1]?.id ?? null
        // 점프한 구간의 위쪽은 다시 이어서 로드할 수 있어야 한다.
        setHasMoreMsgs(res?.hasMoreOlder !== false)
        _prependingRef.current = true   // 하단 자동스크롤 억제
        requestAnimationFrame(() => {
          document.getElementById('msg-' + msgId)
            ?.scrollIntoView({ behavior:'auto', block:'center' })
        })
      }
    } catch { /* 실패 시 현재 화면 유지 */ }
    finally { _jumpingRef.current = false }
  }, [roomId])

  // ══════════════════════════════════════════════════════════════════════
  // [NEW 2026-10-01] 상단/하단 이동 버튼 · 아래쪽 새 메시지 수 · 스크롤 날짜 (모바일 앱과 동일)
  // ══════════════════════════════════════════════════════════════════════
  const [scrollUi, setScrollUi]       = useState({ top:false, bottom:false })
  const [newBelow, setNewBelow]       = useState(0)
  const [newBelowLast, setNewBelowLast] = useState(null)
  const [scrollDate, setScrollDate]   = useState(null)
  const _atBottomRef    = useRef(true)
  const _newestRef      = useRef(null)
  const _dateTimerRef   = useRef(null)
  const _loadingNewerRef = useRef(false)

  const _mapMsg = (m) => ({
    ...m,
    total_recipients: m.total_recipients ?? m.totalRecipients ?? null,
    read_count:       m.read_count       ?? m.readCount       ?? null,
  })

  // 점프 구간에서 아래로 내려가면 다음 구간을 이어 받는다 (around 를 구간 끝 기준으로 재사용)
  const loadNewerMessages = useCallback(async () => {
    if (!_detachedRef.current || _loadingNewerRef.current || !roomId || !_segEndIdRef.current) return
    _loadingNewerRef.current = true
    try {
      const res = await http.get(`/rooms/${roomId}/messages/around/${_segEndIdRef.current}`, {
        params: { half: 100 },
      })
      const list = (res?.messages || []).map(_mapMsg)
      if (list.length) {
        const byId = new Map()
        for (const m of [...(messagesRef.current || []), ...list]) {
          if (m?.id != null) byId.set(String(m.id), m)
        }
        const merged = [...byId.values()]
          .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
        _segEndIdRef.current = list[list.length - 1]?.id ?? _segEndIdRef.current
        _newestRef.current = merged[merged.length - 1]?.createdAt ?? null   // 새 메시지로 오인 방지
        _prependingRef.current = true                                        // 자동 하단 스크롤 억제
        setMessages(merged)
        messagesRef.current = merged
      }
      if (res?.hasMoreNewer !== true) _detachedRef.current = false
    } catch { /* 다음 스크롤에서 재시도 */ }
    finally { _loadingNewerRef.current = false }
  }, [roomId])  // eslint-disable-line react-hooks/exhaustive-deps

  // 스크롤 상태 계산 (버튼 표시 · 날짜 · 점프 구간 이어받기)
  useEffect(() => {
    const el = msgListRef.current
    if (!el) return
    let raf = 0
    const calc = () => {
      raf = 0
      const distBottom = el.scrollHeight - el.scrollTop - el.clientHeight
      const atBottom = distBottom < 120 && !_detachedRef.current
      _atBottomRef.current = atBottom
      const showTop = el.scrollTop > 200
      setScrollUi(p => (p.top === showTop && p.bottom === !atBottom) ? p : { top: showTop, bottom: !atBottom })
      if (atBottom) { setNewBelow(0); setNewBelowLast(null) }
      if (_detachedRef.current && distBottom < 80) loadNewerMessages()
      // 화면 맨 위 메시지의 날짜
      if (!atBottom) {
        const viewTop = el.scrollTop + 8
        let at = null
        for (const m of (messagesRef.current || [])) {
          const node = m?.id != null ? document.getElementById('msg-' + m.id) : null
          if (!node) continue
          if (node.offsetTop + node.offsetHeight >= viewTop) { at = m.createdAt; break }
        }
        if (at) {
          const d = new Date(at)
          setScrollDate(`${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`)
          clearTimeout(_dateTimerRef.current)
          _dateTimerRef.current = setTimeout(() => setScrollDate(null), 1000)
        }
      }
    }
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(calc) }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (raf) cancelAnimationFrame(raf)
      clearTimeout(_dateTimerRef.current)
    }
  }, [roomId, messages.length > 0, loadNewerMessages])  // eslint-disable-line react-hooks/exhaustive-deps

  // 방 전환 시 초기화
  useEffect(() => {
    _detachedRef.current = false; _segEndIdRef.current = null
    _atBottomRef.current = true;  _newestRef.current = null
    setNewBelow(0); setNewBelowLast(null); setScrollDate(null)
    setScrollUi({ top:false, bottom:false })
  }, [roomId])

  // 위를 보는 중 새로 도착한 메시지 수 (타인 메시지만)
  useEffect(() => {
    const list = messages
    const newest = list.length ? list[list.length - 1]?.createdAt : null
    const prev = _newestRef.current
    _newestRef.current = newest
    if (!prev || !newest || _atBottomRef.current) return
    const prevT = new Date(prev).getTime()
    const added = list.filter(m =>
      m?.createdAt && new Date(m.createdAt).getTime() > prevT &&
      String(m.senderId) !== String(user?.id) &&
      (m.type || m.msg_type) !== 'system' && !m._isVirtual)
    if (added.length) {
      setNewBelow(n => n + added.length)
      setNewBelowLast(added[added.length - 1])
      setScrollUi(p => p.bottom ? p : { ...p, bottom: true })
    }
  }, [messages])  // eslint-disable-line react-hooks/exhaustive-deps

  // ⌃ 맨 위로 — 대화방의 첫 메시지
  const jumpToTop = useCallback(async () => {
    const el = msgListRef.current
    if (!el || !roomId) return
    if (!hasMoreMsgs) { el.scrollTo({ top: 0, behavior: 'smooth' }); return }
    try {
      const r = await http.get(`/rooms/${roomId}/messages/first`)
      if (!r?.id) { el.scrollTo({ top: 0, behavior: 'smooth' }); return }
      await jumpToMessage(r.id)
      setTimeout(() => { const e2 = msgListRef.current; if (e2) e2.scrollTop = 0 }, 80)
    } catch { el.scrollTo({ top: 0, behavior: 'smooth' }) }
  }, [roomId, hasMoreMsgs, jumpToMessage])

  // ⌄ 맨 아래로 — 점프 구간이면 최신 구간을 다시 받는다
  const jumpToBottom = useCallback(async () => {
    setNewBelow(0); setNewBelowLast(null)
    if (_detachedRef.current && roomId) {
      try {
        const res = await http.get(`/rooms/${roomId}/messages`, { params: { paged: '1', limit: 100 } })
        const list = (Array.isArray(res) ? res : (res?.messages || [])).map(_mapMsg)
        _detachedRef.current = false
        _segEndIdRef.current = null
        _atBottomRef.current = true
        _newestRef.current = list[list.length - 1]?.createdAt ?? null
        setMessages(list)
        messagesRef.current = list
        setHasMoreMsgs(Array.isArray(res) ? list.length >= 100 : !!res?.hasMore)
      } catch { /* 현재 화면 유지 */ }
      setTimeout(() => { const e2 = msgListRef.current; if (e2) e2.scrollTop = e2.scrollHeight }, 80)
      return
    }
    const el = msgListRef.current
    el?.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [roomId])  // eslint-disable-line react-hooks/exhaustive-deps

  // [Fix] 가상카드 createdAt: 마지막 실제 메시지 시각 + delta초
  const virtualAt = (deltaMs = 0) => {
    const real = [...filteredMsgs].filter(m => !m._isVirtual)
    const last = real[real.length - 1]
    const base = last?.createdAt ? new Date(last.createdAt).getTime() : Date.now()
    return new Date(base + deltaMs).toISOString()
  }

  // [PERF] useMemo — 상태 변경 시에만 재계산
  const displayMsgs = useMemo(() => {
    let msgs = filteredMsgs

    // [FIX 2026-04-29 v6] 통화/강의 시스템 메시지 제거 — call_record 말풍선과 중복
    //   서버 server.js insertSystemMsg('video_joined'|'video_left'|'video_invited' ...) 가
    //   영상통화 입장/종료/초대 마다 별도 system 메시지를 INSERT 함.
    //   문제: 동일 이벤트에 대해 call_record 말풍선과 system 알약이 동시에 표시 → 중복 노이즈.
    //   요구사항(2/3): 통화/강의 거절·취소·종료·초대 시 말풍선만 남기고 system 메시지 제거.
    //   서버 수정과 별개로 클라이언트에서도 방어 — 기존 DB에 누적된 시스템 메시지도 화면에서 정리.
    msgs = msgs.filter(m => {
      const t = m.type || m.msg_type
      if (t !== 'system') return true
      const c = String(m.content || '')
      // 영상/음성통화·강의 관련 시스템 메시지 패턴(서버 server.js:4521-4523 templates)
      // - "음성통화를 요청하였습니다" (video_joined)
      // - "X님이 영상채팅을 종료했습니다" (video_left)
      // - "X님이 영상채팅을 초대했습니다" (video_invited)
      // - 보수적으로 "통화를 요청" / "영상채팅" 키워드 매칭
      if (/원격강의를 시작했습니다|원격강의를 종료했습니다/.test(c)) return true
      if (/음성통화를 요청|영상통화를 요청|영상채팅을 종료|영상채팅을 초대|통화를 (거절|취소|종료)/.test(c)) {
        return false
      }
      return true
    })

    // [NEW 2026-07-22] 1:1 입장 시스템 메시지 통일.
    //   요구사항: '대화방이 생성되었습니다' + 'XXX님이 채팅/대화를 요청하였습니다' 두 개가 겹쳐 뜨던 것을
    //   '대화방이 생성되었습니다' 하나로 정리한다.
    //   - '대화방이 생성되었습니다' 시스템 메시지가 이미 있으면 요청 메시지는 숨긴다.
    //   - 없으면 요청 메시지를 '대화방이 생성되었습니다' 로 치환(문구 통일)한다.
    {
      const hasCreated = msgs.some(m =>
        (m.type === 'system' || m.msg_type === 'system') &&
        String(m.content || '').includes('대화방이 생성되었습니다'))
      const isReqMsg = (c) => /(채팅|대화)를 요청(했|하였)습니다/.test(String(c || ''))
      if (hasCreated) {
        msgs = msgs.filter(m => {
          const t = m.type || m.msg_type
          return !(t === 'system' && isReqMsg(m.content))
        })
      } else {
        msgs = msgs.map(m => {
          const t = m.type || m.msg_type
          if (t === 'system' && isReqMsg(m.content)) {
            return { ...m, content: '대화방이 생성되었습니다.' }
          }
          return m
        })
      }
    }
    if (preRequestStatus) {
      msgs = [...msgs, {
        id: '__virtual_pre_request',
        type: 'system', msg_type: 'system',
        content: '요청 보내기 버튼을 눌러 대화를 시작하세요',
        _isVirtual: true,
        _preRequest: true,
        _room: liveRoom,
        createdAt: virtualAt(1000),
      }]
    }

    // [FIX 2026-04-28] 1:1 요청/수락 시스템 메시지 추가
    //   사용자 요청: 요청자(A) / 수신자(B) 모두 채팅창에서 현재 상태를 명확히 인지할 수 있도록
    //   기존: pending 상태 카드 제거 → 빈 화면만 보임 (혼란)
    //   변경: 서버 시스템 메시지가 우선, 누락 시 가상 메시지로 보완
    //
    // 서버 시스템 메시지 존재 여부 확인 (server.js: '${myName}님이 1:1 대화를 요청했습니다.')
    const hasServerRequestMsg = msgs.some(m =>
      (m.type === 'system' || m.msg_type === 'system') &&
      m.content?.includes('대화를 요청했습니다')
    )

    // ② pending_sent → A(요청자) 입장: "○○님에게 채팅을 요청했습니다"
    //    서버 시스템 메시지가 이미 있으면 (정상 케이스) 가상 메시지 추가 안 함
    if (pendingSentStatus && !hasServerRequestMsg) {
      const alreadyHas = msgs.some(m => m._pendingSentMsg)
      if (!alreadyHas) {
        msgs = [{
          id: '__virtual_pending_sent',
          type: 'system', msg_type: 'system',
          content: '대화 상대가 추가되었습니다. 대화를 시작해보세요 👋',
          _isVirtual: true,
          _pendingSentMsg: true,
          createdAt: new Date(0).toISOString(),  // 항상 맨 앞에 위치
        }, ...msgs]
      }
    }

    // ③ pending → B(수신자) 입장: "○○님이 채팅을 요청했습니다"
    //    서버 시스템 메시지가 이미 있으면 (정상 케이스) 가상 메시지 추가 안 함
    if (pendingAcceptStatus && !hasServerRequestMsg) {
      const requesterName = liveRoom?.requesterName
        || (otherUser ? (otherUser.username || otherUser.displayName) : '')
        || liveRoom?.name || '상대방'
      const alreadyHas = msgs.some(m => m._pendingAcceptMsg)
      if (!alreadyHas) {
        msgs = [...msgs, {
          id: '__virtual_pending_accept',
          type: 'system', msg_type: 'system',
          content: `${requesterName}님이 채팅을 요청했습니다.`,
          _isVirtual: true,
          _pendingAcceptMsg: true,
          createdAt: virtualAt(500),
        }]
      }
    }

    // ④-a [REMOVED 2026-06-24] '상대방이 메시지 수신을 차단했습니다' 가상 시스템 메시지 제거.
    //   서버의 '○○님이 차단했습니다.' + 입력창 '차단되어 메시지를 보낼 수 없습니다' 안내와 중복이고,
    //   blockedByOtherStatus 가 단순 room.status==='blocked' 라 차단한 본인에게도 노출되던 문제.

    // ④ closed/rejected → 나갔습니다 / 거절했습니다 pill
    if (closedStatus || rejectedStatus) {
      const otherName = otherUser
        ? (otherUser.username || otherUser.displayName || '상대방')
        : (liveRoom?.name || '상대방')
      const alreadyHas = msgs.some(m =>
        (m.type === 'system' || m.msg_type === 'system') &&
        (m.content?.includes('나갔습니다') || m.content?.includes('거절했습니다'))
      )
      if (!alreadyHas) {
        msgs = [...msgs, {
          id: `__virtual_${liveRoom?.status}`,
          type: 'system', msg_type: 'system',
          content: rejectedStatus
            ? `${liveRoom?.rejectedBy || otherName}님이 요청을 거절했습니다.`
            : `${otherName}님이 대화방을 나갔습니다.`,
          targetUserId: otherId,
          _isVirtual: true,
          createdAt: new Date().toISOString(),
        }]
      }
    }

    // ④-2 [FIX 2026-06-03] 강퇴당함 → "내보내졌습니다" 안내 (본인 화면)
    if (liveRoom?._kicked || liveRoom?.status === 'kicked') {
      const alreadyKick = msgs.some(m =>
        (m.type === 'system' || m.msg_type === 'system') &&
        m.content?.includes('내보내졌습니다')
      )
      if (!alreadyKick) {
        msgs = [...msgs, {
          id: '__virtual_kicked',
          type: 'system', msg_type: 'system',
          content: '채팅방에서 내보내졌습니다.',
          _isVirtual: true,
          createdAt: new Date().toISOString(),
        }]
      }
    }

    // ⑤ roomInviteBanner → 그룹초대 수락/거절 카드
    if (roomInviteBanner) {
      msgs = [...msgs, {
        id: `__virtual_invite_${roomInviteBanner.invitationId}`,
        type: 'system', msg_type: 'system',
        content: `${roomInviteBanner.inviterName}님이 채팅방으로 초대했습니다.`,
        _isVirtual: true,
        _inviteAccept: true,
        _invitationId: roomInviteBanner.invitationId,
        _inviterTenant: roomInviteBanner.inviterTenant,
        createdAt: new Date().toISOString(),
      }]
    }

    // [Fix4] createdAt 기준 오름차순 정렬 → 요청/수락/거절 순서 보장
    // [Fix5] video_invite는 동일 초(±1s) 내 다른 메시지보다 항상 뒤에 출력
    msgs = [...msgs].sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0
      if (ta !== tb) return ta - tb
      // 같은 타임스탬프: video_invite를 뒤로
      const aInv = (a.type==='video_invite'||a.msg_type==='video_invite') ? 1 : 0
      const bInv = (b.type==='video_invite'||b.msg_type==='video_invite') ? 1 : 0
      return aInv - bInv
    })
    // 타임스탬프가 1초 이내 차이인 경우에도 video_invite가 일반 메시지 앞에 오지 않도록 보정
    for (let k = msgs.length - 1; k > 0; k--) {
      const cur = msgs[k - 1]
      const nxt = msgs[k]
      const curIsInv = cur.type==='video_invite' || cur.msg_type==='video_invite'
      const nxtIsInv = nxt.type==='video_invite' || nxt.msg_type==='video_invite'
      const tCur = cur.createdAt ? new Date(cur.createdAt).getTime() : 0
      const tNxt = nxt.createdAt ? new Date(nxt.createdAt).getTime() : 0
      // video_invite가 일반 메시지보다 앞에 있고 1초 이내면 swap
      if (curIsInv && !nxtIsInv && (tNxt - tCur) <= 1000) {
        msgs[k - 1] = nxt
        msgs[k] = cur
      }
    }
    return msgs
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredMsgs, preRequestStatus, pendingSentStatus, pendingAcceptStatus, liveRoom, messages, roomInviteBanner, blockedByOtherStatus])

  const toggleMenu = (name) => setOpenMenu(v => v===name ? null : name)

  // ── 창제어 버튼 렌더러 (단일모드에서는 숨김)

  return (
    <>
      <div
        ref={rootRef}
        onDragEnter={e => {
          e.preventDefault(); e.stopPropagation()
          winDragCounter.current++
          if (e.dataTransfer?.types?.includes('Files')) setWinDragOver(true)
        }}
        onDragOver={e => { e.preventDefault(); e.stopPropagation() }}
        onDragLeave={e => {
          e.preventDefault(); e.stopPropagation()
          winDragCounter.current--
          if (winDragCounter.current <= 0) { winDragCounter.current = 0; setWinDragOver(false) }
        }}
        onDrop={e => {
          // [FIX] rootRef onDrop 는 preventDefault만 — 실제 처리는 winDragOver overlay에서 1회만
          e.preventDefault(); e.stopPropagation()
          winDragCounter.current = 0; setWinDragOver(false)
        }}
        onMouseDown={(e) => {
          onFocus()
          // [FIX U3] 창 클릭 시 focusedWindowId store 갱신 + 미읽음 즉시 초기화
          // addMessage 내 isFocused는 store.focusedWindowId 기준이므로 직접 갱신 필요
          if (roomId && !String(roomId).startsWith('pending_')) {
            useStore.setState({ focusedWindowId: roomId })
            clearUnread(roomId)
          }
        }}
        onClick={() => openMenu && setOpenMenu(null)}
        style={singleMode ? {
          // 단일 채팅방 모드: 부모 컨테이너를 꽉 채움
          position:'relative',
          flex:'1 1 0',
          width:'100%',
          height:'100%',
          minHeight:0,
          background:'var(--bg-surface)',
          borderRadius:0,
          border:'none',
          boxShadow:'none',
          display:'flex',
          flexDirection:'column', overflow:'hidden',
          zIndex:'auto',
        } : isMobile ? {
          // 모바일: 전체화면 모달
          position:'fixed', inset:0,
          width:'100%', height:'100dvh',
          zIndex: 1500,
          background:'var(--bg-surface)',
          borderRadius:0,
          border:'none',
          boxShadow:'none',
          display: 'flex',
          flexDirection:'column', overflow:'hidden',
        } : isTablet ? {
          // 태블릿: 화면 하단 슬라이드업 모달 (78vw × 68vh)
          position:'fixed',
          left:'50%', transform:'translateX(-50%)',
          bottom: 0,
          width:'78vw', maxWidth:480,
          height: '68vh',
          zIndex: isFocused ? 1500 : 1400,
          background:'var(--bg-surface)',
          borderRadius:'12px 12px 0 0',
          border: isFocused ? '1.5px solid var(--accent)' : '.5px solid var(--border-s)',
          boxShadow:'0 -4px 24px rgba(0,0,0,.18)',
          display:'flex', flexDirection:'column', overflow:'hidden',
          transition:'bottom .2s ease, height .15s ease, border-color .1s',
        } : {
          // 데스크탑: 플로팅 창 (singleMode에서 미사용)
          position:'fixed',
          left: 0, top: 0,
          width: 420,
          height: '100%',
          zIndex: isFocused ? 1500 : 1400,
          background:'var(--bg-surface)', borderRadius:12,
          border: isFocused ? '1.5px solid var(--accent)' : '.5px solid var(--border-s)',
          boxShadow:'0 8px 32px rgba(0,0,0,.18)',
          display:'flex', flexDirection:'column', overflow:'hidden',
          transition:'border-color .1s',
        }}>

        {/* [v3 2026-05-07 5e-3] 비활성 채팅창 오버레이
            - !isFocused 일 때 회색 마스크 표시
            - 클릭 시 활성화 (Windows/Mac 패턴 - 클릭으로 포커스 이동)
            - 모바일/태블릿은 어차피 1개만 보이므로 데스크탑에서만 적용 */}
        
        {/* ── 리사이즈 핸들 (우하단 모서리 ── */}
        {!singleMode && !isMobile && !isTablet && (
          <div
            onMouseDown={onResizeMouseDown}
            style={{
              position:'absolute', bottom:0, right:0,
              width:16, height:16, cursor:'nwse-resize',
              zIndex:10,
              display:'flex', alignItems:'flex-end', justifyContent:'flex-end',
              padding:'0 2px 2px 0',
            }}>
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <path d="M9 1L1 9M9 5L5 9M9 9H9" stroke="var(--border-s,rgba(0,0,0,.2))" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </div>
        )}

        {/* ── 전체 창 드래그 오버레이 ── */}
        {winDragOver && (
          <div
            onDragOver={e => { e.preventDefault(); e.stopPropagation() }}
            onDragLeave={e => {
              e.preventDefault(); e.stopPropagation()
              winDragCounter.current--
              if (winDragCounter.current <= 0) { winDragCounter.current = 0; setWinDragOver(false) }
            }}
            onDrop={e => {
              e.preventDefault(); e.stopPropagation()
              winDragCounter.current = 0; setWinDragOver(false)
              // [FIX] 파일 처리는 document capture onDocDrop에서 1회만 — 여기서 중복 호출 제거
            }}
            style={{
              position:'absolute', inset:0, zIndex:9000,
              background:'rgba(38,93,166,0.08)',
              border:'2.5px solid var(--accent)',
              borderRadius:'inherit',
              display:'flex', flexDirection:'column',
              alignItems:'center', justifyContent:'center',
              gap:10,
            }}>
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none"
              stroke="var(--accent)" strokeWidth="1.6" strokeLinecap="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
            <span style={{ fontSize:14, fontWeight:500, color:'var(--accent)' }}>파일을 놓아 전송</span>
            <span style={{ fontSize:11, color:'var(--text-3)' }}>여기에 파일을 드롭하세요</span>
          </div>
        )}

        {/* ── 메시지 전달 모달 ── */}
        {/* [FIX 2026-04-30 v19] IME(한글) 입력 시 한두 번 후 검색 결과가 갱신되지 않는 버그 수정
            원인: 기존 IIFE 패턴이 forwardMsg(부모 state)를 키스트로크마다 새 객체로 갱신 →
                  IME 조합 도중 controlled input 의 value 가 강제 동기화되며 조합이 끊김.
                  결과적으로 일부 입력이 onChange 누락 → _filtered 가 옛 _q 로 고정.
            해결: 별도 ForwardModal 컴포넌트로 추출 + 자체 useState 로 검색어 관리.
                  부모 forwardMsg 는 메시지 콘텐츠 trigger 용으로만 유지. */}
        {forwardMsg && (
          <ForwardModal
            forwardMsg={forwardMsg}
            onClose={() => setForwardMsg(null)}
            roomId={roomId}
            rooms={rooms}
            users={users}
            user={user}
            onlineUsers={onlineUsers}
          />
        )}

        {/* ── 파일 전송 확인창 ── */}
        {dropConfirmFiles && (
          <div style={{
            position:'absolute', inset:0, zIndex:9001,
            background:'rgba(0,0,0,0.35)',
            display:'flex', alignItems:'center', justifyContent:'center',
            borderRadius:'inherit',
          }} onMouseDown={e=>e.stopPropagation()}>
            <div style={{
              background:'#fff', borderRadius:14, padding:'20px 18px 16px',
              width:'calc(100% - 40px)', maxWidth:320,
              boxShadow:'0 8px 32px rgba(0,0,0,0.18)',
            }}>
              <div style={{ fontSize:14, fontWeight:600, color:'var(--text-1)', marginBottom:14 }}>
                파일 전송
              </div>
              <div style={{ display:'flex', flexDirection:'column', gap:8, maxHeight:200, overflowY:'auto', marginBottom:14 }}>
                {dropConfirmFiles.map((f, i) => (
                  <div key={i} style={{
                    display:'flex', alignItems:'center', gap:10,
                    padding:'8px 10px', background:'var(--bg-2,#f8f9fb)', borderRadius:8,
                  }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
                      stroke="#6b7280" strokeWidth="1.8" strokeLinecap="round">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                      <polyline points="14 2 14 8 20 8"/>
                    </svg>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:12, fontWeight:500, color:'var(--text-1)',
                        overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                        {f.name}
                      </div>
                      <div style={{ fontSize:10, color:'var(--text-4)' }}>
                        {f.size > 1048576 ? (f.size/1048576).toFixed(1)+' MB' : Math.round(f.size/1024)+' KB'}
                      </div>
                    </div>
                    {/* 삭제 버튼 */}
                    <button
                      onClick={() => {
                        const next = dropConfirmFiles.filter((_, j) => j !== i)
                        if (next.length === 0) setDropConfirmFiles(null)
                        else setDropConfirmFiles(next)
                      }}
                      style={{ width:22, height:22, borderRadius:6, border:'none',
                        background:'transparent', display:'flex', alignItems:'center',
                        justifyContent:'center', cursor:'pointer', flexShrink:0, padding:0 }}
                      onMouseEnter={e => e.currentTarget.style.background='rgba(220,38,38,0.08)'}
                      onMouseLeave={e => e.currentTarget.style.background='transparent'}
                      title="삭제">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
                        stroke="#dc2626" strokeWidth="2.2" strokeLinecap="round">
                        <line x1="18" y1="6" x2="6" y2="18"/>
                        <line x1="6" y1="6" x2="18" y2="18"/>
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
              <div style={{ fontSize:12, color:'var(--text-3)', marginBottom:14, textAlign:'center' }}>
                {dropConfirmFiles.length}개 전송
              </div>
              <div style={{ display:'flex', gap:8 }}>
                <button onClick={() => setDropConfirmFiles(null)}
                  style={{ flex:1, padding:'9px 0', borderRadius:8, border:'0.5px solid var(--border-s)',
                    background:'#fff', fontSize:13, color:'var(--text-2)', cursor:'pointer', fontFamily:'inherit' }}>
                  취소
                </button>
                <button
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent('at:dropFiles', {
                      detail: { files: dropConfirmFiles, roomId: liveRoom?.id, _ts: Date.now() }
                    }))
                    setDropConfirmFiles(null)
                  }}
                  style={{ flex:1, padding:'9px 0', borderRadius:8, border:'none',
                    background:'var(--accent)', fontSize:13, color:'#fff', cursor:'pointer',
                    fontWeight:500, fontFamily:'inherit' }}>
                  전송
                </button>
              </div>
            </div>
          </div>
        )}





        {/* ══ 헤더 (전체폭 — 메시지+패널 영역 위) — 2026-06-05 ══ */}
{/* ══ 헤더 ══ */}
        <div
          className="at-chdr"
          style={{
          /* [v3.3 PATCH] 모바일 헤더 높이 40 → 56 (카톡식) */
          height: isMobile ? 56 : 44,
          /* [CHANGE 2026-07-04] 배경색만 개선 — 테마 강조색의 '연한 틴트'(--accent-light)로 은은하게.
             텍스트/아이콘 색은 그대로(다크) → 가독성 유지. 테마별(navy·forest·ochre) 자동 대응.
             우측 패널과 동일 틴트로 통일. */
          background: 'var(--accent-light)',
          borderBottom: '.5px solid var(--border-s)',
          display:'flex', alignItems:'center', gap: isMobile ? 8 : 6,
          padding: isMobile ? '0 10px 0 6px' : '0 8px 0 10px',
          cursor: (singleMode || isMobile || isTablet) ? 'default' : 'grab', flexShrink:0, userSelect:'none', position:'relative', overflow:'visible',
        }}>
          {/* [시안D] 아바타 펄스 링 — roomName 변경 시 1회 */}
          {headerChanged && (
            <style>{`
              @keyframes at-pulse-ring {
                0%   { transform: scale(1);   opacity: 1;   }
                60%  { transform: scale(1.3); opacity: 0.5; }
                100% { transform: scale(1.6); opacity: 0;   }
              }
            `}</style>
          )}
          {/* 단일모드: 뒤로가기 (← 목록) — 모바일만 표시 */}
          {singleMode && isMobile && (
            <HBtn
              onClick={() => { onClose() }}
              title="채팅 목록"
              style={{ width:32, height:32 }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="19" y1="12" x2="5" y2="12"/>
                <polyline points="12 19 5 12 12 5"/>
              </svg>
            </HBtn>
          )}
          {/* [REMOVED 2026-06-18] 모바일 헤더 '대화방' 문구 제거 — 뒤로가기 화살표만 유지 */}
          {/* 뒤로가기 — 모바일 전용 (비단일모드) */}
          {!singleMode && isMobile && (
            <HBtn
              onClick={() => {
                if (voiceCallOpen || videoCallOpen) { setCfwConfirm('close-call') }
                else { onClose() }
              }}
              title="뒤로가기"
              style={{ width:36, height:36 }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="19" y1="12" x2="5" y2="12"/>
                <polyline points="12 19 5 12 12 5"/>
              </svg>
            </HBtn>
          )}

          {/* [FIX 2026-04-30 v26] 채팅창 헤더 아바타 — 데스크탑·모바일 공통 노출
              이전: isMobile 가드로 모바일만 표시 → 데스크탑 헤더에 아바타 누락 (시안 화살표 위치)
              변경: 가드 제거 + Avatar 컴포넌트 사용 (v18 의 circle 정책 + 실시간 동기화)
              사이즈: 모바일 size=8.5, 데스크탑 size=7 (헤더 비율 적합) */}
          {(() => {
            // 1:1 → otherUser, 그룹 → 그룹 이니셜 폴백
            const isDirect = !isGroup
            // v18 정책: GroupAvatar 4분할은 그룹방에서만 squircle 유지
            // 1:1 은 Avatar 컴포넌트 → circle 자동
            if (isDirect) {
              return (
                <div
                  onClick={() => setOpenMenu(openMenu === 'member' ? null : 'member')}
                  style={{
                    flexShrink: 0, marginRight: isMobile ? 4 : 6,
                    cursor: 'pointer', position: 'relative',
                  }}>
                  <Avatar
                    user={otherUser || { username: roomName }}
                    size={isMobile ? 8.5 : 7}
                    rounded="circle"
                    keepColor
                  />
                  {/* [시안D] 펄스 링 — 1회만 */}
                  {headerChanged && (
                    <span style={{
                      position:'absolute', inset:-2, borderRadius:'50%',
                      border:'1.5px solid #4F78FF',
                      animation:'at-pulse-ring 0.8s ease-out 1 forwards',
                      pointerEvents:'none',
                      zIndex:10,
                    }}/>
                  )}
                  {/* [FIX 2026-06-24] 채팅목록과 동일: 아바타는 항상 칼라(keepColor),
                      온/오프라인은 점으로 구분(온라인 초록 / 오프라인 회색, 항상 표시) */}
                  {(!isGroup && otherId) && (
                    <span style={{
                      position:'absolute', bottom:-1, right:-1,
                      width:10, height:10, borderRadius:'50%',
                      background: onlineUsers?.has?.(otherId) ? '#22c55e' : '#9ca3af',
                      border:'2px solid var(--accent-light)',
                      pointerEvents:'none', zIndex:11,
                    }}/>
                  )}
                </div>
              )
            }
            // 그룹방 — GroupAvatar 4분할 사용 (좌측 채팅 목록과 동일한 비주얼)
            return (
              <div
                onClick={() => setOpenMenu(openMenu === 'member' ? null : 'member')}
                style={{
                  flexShrink: 0, marginRight: isMobile ? 4 : 6,
                  cursor: 'pointer', position: 'relative',
                }}>
                <GroupAvatar
                  room={liveRoom}
                  users={users}
                  size={isMobile ? 34 : 28}
                  currentUserId={user?.id}
                  currentUser={user}
                />
                {headerChanged && (
                  <span style={{
                    position:'absolute', inset:-2,
                    borderRadius: (isMobile ? 34 : 28) <= 30 ? 10 : 12,
                    border:'1.5px solid #4F78FF',
                    animation:'at-pulse-ring 0.8s ease-out 1 forwards',
                    pointerEvents:'none',
                    zIndex:10,
                  }}/>
                )}
              </div>
            )
          })()}

          {/* 이름/상태 — 구조
               1:1    → 이름 + [인원배지]  /  회사명 · ● 온라인
               그룹   → 그룹명(절사) + [인원배지]
          */}
          <div style={{ flex:1, minWidth:0 }}>
            {/* 1줄: 이름 + 인원배지 + 메타
                [FIX 2026-04-29 v4] overflow:hidden → visible — 인원배지에서 펼쳐지는
                MemberDropdown 팝업이 행 경계로 잘리는 문제 해결.
                룸 이름 ellipsis 절사는 내부 <span>의 자체 overflow:hidden+textOverflow:ellipsis로 유지됨 */}
            <div style={{ display:'flex', alignItems:'center', gap:6,
              whiteSpace:'nowrap', overflow:'visible',
              }}>
              {/* 방장 인라인 이름 편집 */}
              {isGroup && isOwner && !room?.autoConverted && editingName ? (
                <input
                  autoFocus
                  defaultValue={roomName}
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter') {
                      const v = e.target.value.trim()
                      if (v && v !== roomName) {
                        try {
                          await http.patch(`/rooms/${roomId}/name`, { name: v })
                          useStore.setState(s => ({
                            rooms: (s.rooms||[]).map(r => r.id===roomId ? {...r, name:v} : r),
                            openWindows: (s.openWindows||[]).map(w => w.id===roomId ? {...w, room:{...w.room,name:v}} : w),
                          }))
                        } catch {}
                      }
                      setEditingName(false)
                    }
                    if (e.key === 'Escape') setEditingName(false)
                  }}
                  onBlur={e => {
                    const v = e.target.value.trim()
                    if (v && v !== roomName) {
                      http.patch(`/rooms/${roomId}/name`, { name: v })
                        .then(() => useStore.setState(s => ({
                          rooms: (s.rooms||[]).map(r => r.id===roomId ? {...r, name:v} : r),
                          openWindows: (s.openWindows||[]).map(w => w.id===roomId ? {...w, room:{...w.room,name:v}} : w),
                        })))
                        .catch(err => alert(err?.response?.data?.error || err?.message || '방 이름 변경 실패'))
                    }
                    setEditingName(false)
                  }}
                  onMouseDown={e=>e.stopPropagation()}
                  style={{ fontSize: isMobile ? 16 : 13, fontWeight: 400,
                    color:'var(--text-1)', background:'var(--search-bg)',
                    border:'.5px solid var(--accent)', borderRadius:5,
                    padding: isMobile ? '4px 8px' : '1px 6px', outline:'none', width:'100%', maxWidth:200,
                    fontFamily:'inherit' }}
                />
              ) : (
              <span
                onClick={isGroup && isOwner && !room?.autoConverted ? ()=>setEditingName(true) : undefined}
                title={isGroup && isOwner && !room?.autoConverted ? '클릭하여 방 이름 수정' : roomName}
                style={{ fontSize: isMobile ? 16 : 13.5,
                  fontWeight: 500,
                  color: 'var(--header-text)',
                  overflow:'hidden', textOverflow:'ellipsis', flexShrink:1, minWidth:0, lineHeight:1.2,
                  cursor: isGroup && isOwner && !room?.autoConverted ? 'text' : 'default',
                  textDecoration:'none',
                  }}>
                {roomName}
              </span>
              )}

              {/* [NEW 2026-06-16] 1:1 배지 (Flutter UI 정렬) — 모바일 전용. 이름 옆 파랑 1:1 */}
              {isMobile && !isGroup && (
                <span style={{ fontSize: isMobile?11:9.5, fontWeight:600, color:'var(--accent)',
                  background:'var(--accent-light, rgba(37,99,235,0.12))', padding:'1px 6px',
                  borderRadius:6, flexShrink:0, lineHeight:1.4 }}>1:1</span>
              )}

              {/* 참여인원 — [UPDATED 2026-04-29 v3] 시안 적용:
                  ① 클릭 시 멤버현황 팝업 오픈
                  ② 아이콘은 멤버현황 타이틀 아이콘과 동일 (size=검색아이콘 크기 18)
                  ③ 우측 헤더의 그룹(👥) 아이콘은 제거되고 이 배지로 일원화
                  ④ disabled 속성 제거 — 1:1→그룹 전환 직후 type 미반영 시점에도 동작 보장 */}
              {/* [CHANGE] 모든 대화방(1:1 포함)에서 멤버 배지/목록 표시 — 기존: 모바일 1:1 제외 */}
              {(() => {
                const interactive = true
                return (
                  <div style={{ position:'relative', flexShrink:0, overflow:'visible' }}>
                    <button
                      type="button"
                      onMouseDown={e=>e.stopPropagation()}
                      onClick={e => {
                        e.stopPropagation()
                        if (!interactive) return
                        toggleMenu('member')
                        setSearching(false)
                      }}
                      title={`참여 멤버 ${memberCount}명${interactive ? ' — 클릭하여 멤버현황' : ''}`}
                      style={{
                        display:'inline-flex', alignItems:'center', gap:4,
                        padding:'2px 7px', borderRadius:10,
                        background: openMenu === 'member' ? 'var(--accent-light, rgba(37,99,235,0.10))' : 'transparent',
                        color: openMenu === 'member' ? 'var(--accent)' : 'var(--text-2)',
                        border:'none', font:'inherit', lineHeight:1,
                        cursor: interactive ? 'pointer' : 'default',
                        transition:'background .12s, color .12s',
                      }}
                      onMouseEnter={e => { if (interactive && openMenu !== 'member') {
                        e.currentTarget.style.background = 'var(--hover-bg, rgba(0,0,0,0.05))'
                      }}}
                      onMouseLeave={e => { if (openMenu !== 'member') {
                        e.currentTarget.style.background = 'transparent'
                      }}}
                    >
                      {/* 멤버현황 팝업 타이틀과 동일한 단일 사용자 fill 아이콘 — 검색아이콘 크기(18)
                          pointerEvents:none — SVG/span이 click 타겟이 되어도 button onClick으로 전파 보장 */}
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="none" style={{flexShrink:0, pointerEvents:'none'}}>
                        <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/>
                      </svg>
                      <span style={{ fontSize:12, fontWeight:500, pointerEvents:'none' }}>{memberCount}</span>
                      {onlineCount != null && (
                        <span style={{ fontSize:10, color:'#22c55e', fontWeight:600, pointerEvents:'none',
                          background:'rgba(34,197,94,0.1)', borderRadius:4, padding:'1px 5px' }}>
                          {onlineCount}명 온라인
                        </span>
                      )}
                    </button>
                    {/* 멤버현황 드롭다운 — 배지 바로 아래에 앵커 */}
                    {openMenu === 'member' && interactive && (
                      <MemberDropdown
                        room={liveRoom || room} users={users} user={user}
                        onlineUsers={onlineUsers} isOwner={isOwner}
                        onInvite={() => onOpenInvite?.()}
                        onKick={kickMember}
                        onClose={() => setOpenMenu(null)}
                      />
                    )}
                  </div>
                )
              })()}

              {isGlobal && <span style={{ fontSize:8, padding:'1px 4px', borderRadius:3,
                background:'#fff0e8', color:'#c06030', fontWeight:400, flexShrink:0 }}>ERP</span>}

              {/* [REMOVED 2026-06-05] starred 별 표시 제거 */}
            </div>
            {/* 2줄: 1:1이면 회사명 · 온라인 / 그룹이면 표시 안함 */}
            {!isGroup && (
              <div style={{ fontSize: isMobile?13:10.5, color:'var(--text-3)',
                whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis',
                display:'flex', alignItems:'center', gap:5, marginTop:0, lineHeight:1.3 }}>
                {(() => {
                  const tenantName = otherUser?.tenantName || ''
                  // [NEW 2026-06-16] 온/오프라인 상태 점+텍스트 (Flutter UI 정렬)
                  const statusDot = (
                    <span style={{ display:'inline-flex', alignItems:'center', gap:3, flexShrink:0 }}>
                      <span style={{ width:7, height:7, borderRadius:'50%', background: isOnline ? '#22c55e' : '#cbd5e1' }} />
                      {isOnline ? '온라인' : '오프라인'}
                    </span>
                  )
                  // 초대 대기가 있으면 우선 표시
                  if (pendingInviteCount > 0) {
                    return (
                      <>
                        {tenantName && <span style={{ overflow:'hidden', textOverflow:'ellipsis' }}>{tenantName}</span>}
                        <span style={{ background:'#fff7ed', color:'#c2410c',
                          padding:'0px 5px', borderRadius:10, fontSize:9,
                          fontWeight:400, border:'0.5px solid #fed7aa' }}>
                          초대 대기 {pendingInviteCount}명
                        </span>
                      </>
                    )
                  }
                  return (
                    <>
                      {tenantName && <span style={{ overflow:'hidden', textOverflow:'ellipsis' }}>{tenantName}</span>}
                      {isMobile && tenantName && <span style={{ opacity:0.4, flexShrink:0 }}>·</span>}
                      {isMobile && statusDot}
                    </>
                  )
                })()}
              </div>
            )}
          </div>

          {/* 접힌창 or 비활성창 unread 뱃지 */}
          {(() => {
            const cnt = (storeUnread instanceof Map ? storeUnread.get(roomId) : (storeUnread?.[roomId])) || 0
            if (cnt <= 0) return null
            // 최소화 상태: 항상 표시 / 비활성(비포커스) 상태: 헤더에 표시
            if (isFocused) return null
            return (
              <div style={{ background:'var(--danger,#e05252)', color:'#fff', fontSize:10, fontWeight:800,
                borderRadius:10, padding:'1px 6px', minWidth:18, textAlign:'center',
                flexShrink:0, lineHeight:'16px', marginRight:4,
                animation: 'pulse 1.5s ease-in-out infinite',
              }}>{cnt > 99 ? '99+' : cnt}</div>
            )
          })()}

          {/* 아이콘 버튼 */}
          <div style={{ display:'flex', gap:0, alignItems:'center', flexShrink:0 }}>
            {/* [CHANGE 2026-06-16] 음성통화·원격강의 헤더 아이콘 — 모바일에서도 표시 (Flutter UI 정렬). 구분선만 데스크탑 */}
            {(
              <>
                {/* [REMOVED 2026-06-05] ☆ 즐겨찾기 버튼 제거 — 즐겨찾기 기능 폐지 */}
                <HBtn
                  large
                  title={voiceCallOpen ? '통화 중' : (voiceDisabledReason || '통화방')}
                  style={{ color: voiceDisabledReason ? 'var(--text-3, #9ca3af)' : 'var(--text-1)', opacity: voiceDisabledReason ? 0.45 : 1 }}
                  onClick={e=>{ e.stopPropagation(); if (voiceDisabledReason) return; handleVoiceCall(); setOpenMenu(null); setSearching(false) }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
                </HBtn>
                {/* ══════════════════════════════════════════════════════════════
                    [NEW 2026-08-08] 🖥 강의방 헤더 아이콘 복원.
                      · 2026-07-05 에 제거했었다(당시엔 '항상 통화로 시작 후 창 안에서 모드 전환'
                        구조라 헤더 진입이 모호했다). 2026-08-07 사이드 패널이 [통화방]/[강의방]
                        2분할로 바뀌면서 진입 시점에 모드가 확정되므로 헤더에서도 같은 두 갈래를
                        제공하는 것이 일관된다.
                      · 동작은 사이드 패널 [강의방] 카드와 완전히 동일하다 —
                        videoDisabledReason 가드 → handleVideoCall(). 별도 경로를 만들지 말 것
                        (강의창 2개가 열린다. 2026-08-07 FIX 참고).
                      [경고] 사유는 반드시 videoDisabledReason 을 쓴다. voiceDisabledReason 과
                             조건이 달라서(통화 중이면 강의만 막히고 그 반대도 성립) 한쪽 값으로
                             양쪽을 판단하면 잠겨야 할 아이콘이 열린다.
                      [경고] 아이콘 path 는 사이드 패널 [강의방] 카드와 같은 모니터 도형이다.
                             한쪽만 바꾸면 같은 기능이 다른 그림으로 보인다. */}
                <HBtn
                  large
                  title={videoCallOpen ? '강의 중' : (videoDisabledReason || '강의방')}
                  style={{ color: videoDisabledReason ? 'var(--text-3, #9ca3af)' : 'var(--text-1)', opacity: videoDisabledReason ? 0.45 : 1 }}
                  onClick={e=>{ e.stopPropagation(); if (videoDisabledReason) return; handleVideoCall(); setOpenMenu(null); setSearching(false) }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 3h20v12H2z"/><path d="M12 15v6"/><path d="M8 21h8"/></svg>
                </HBtn>
                {/* [RESTORED 2026-08-08] 원격강의 헤더 아이콘 — 위 참조 */}
                {/* [요청 2026-06-02] 1회용(비회원) 링크 아이콘 삭제 — 대화방관리 패널의 '비회원 링크'로 이용 */}
                {/* [요청 2026-06-30] 검색 아이콘 앞 구분선 제거 */}
              </>
            )}
            {/* 🔍 검색 */}
            {(
              <HBtn onClick={e=>{e.stopPropagation();setSearching(v=>!v);setOpenMenu(null)}} title="검색" active={searching} large style={{ color:'var(--text-1)' }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              </HBtn>
            )}

            {/* [REMOVED 2026-04-24] 📞 음성통화 + 🖥 원격강의 아이콘 제거 — MoreDropdown으로 이동 */}

            {/* [REMOVED 2026-04-29 v2] 👥 멤버 (그룹 전용) 아이콘 제거 — 좌측 인원 배지(프로필명 옆)로 일원화 */}
            {/* ≡ 더보기 */}
            {(() => {
              // [NEW 2026-04-24] 음성통화/원격강의 → MoreDropdown 이동
              // 비활성 조건 계산
              const otherCall = activeCallRoomId && activeCallRoomId !== roomId
              const lecActive = videoCallOpen && !videoCallInline
              const inCall    = voiceCallOpen || (videoCallOpen && videoCallInline)

              // 음성통화 비활성 사유
              // 비활성 사유 — 컴포넌트 레벨에서 계산됨
              const handleVoiceCall_ = handleVoiceCall  // 컴포넌트 레벨 핸들러 참조
              const handleVideoCall_ = handleVideoCall

              return (
              <div style={{ position:'relative' }}>
                {/* [요청 2026-06-05] 싱글모드에서도 ☰ 항상 표시 — 패널 열림/닫힘과 무관하게 헤더 아이콘 고정.
                    클릭 시 대화방관리 패널 열림↔닫힘 토글. */}
                <HBtn onClick={e=>{e.stopPropagation(); if (singleMode) { setShowRightPanel(v=>!v); setOpenMenu(null) } else { toggleMenu('more'); setSearching(false) }}} title={singleMode ? (showRightPanel ? '대화방관리 닫기' : '대화방관리') : '더보기'} active={singleMode ? showRightPanel : openMenu==='more'} large style={{ color:'var(--text-1)', ...(singleMode && showRightPanel ? { background:'rgba(38,93,166,.16)', boxShadow:'inset 0 0 0 1.5px rgba(38,93,166,.45)' } : {}) }}>
                  {/* [2026-06-18] 가로 햄버거(☰) 재적용 — 단일/더보기 공통. 열림 상태는 버튼 배경 강조로 표시 */}
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
                </HBtn>
                {!singleMode && openMenu === 'more' && (
                  <MoreDropdown
                    isGroup={isGroup} isOwner={isOwner}
                    autoConverted={room?.autoConverted}
                    isBotRoom={isBotRoom}
                    isSelf={!!(liveRoom?.isSelf ?? room?.isSelf)}
                    onLeave={leaveRoom}
                    onRoomSettings={() => { setOpenMenu(null); setShowSettings(true) }}
                    starred={starred} setStarred={setStarred}
                    onClose={() => setOpenMenu(null)}
                    onAddMember={() => { setOpenMenu(null); onAddMember?.() }}
                    onExternalInvite={() => { setOpenMenu(null); onExternalInvite?.() }}
                    onShowRoomUrl={() => { setOpenMenu(null); setShowRoomUrl(true) }}
                    isBlocked={otherUser?.contactStatus === 'blocked_by_me' || (liveRoom?.status === 'blocked' && otherUser?.contactStatus !== 'blocked_by_them')}
                    onBlockUser={!isGroup ? () => { setOpenMenu(null); setCfwConfirm('block') } : undefined}
                    onUnblockUser={!isGroup ? () => { setOpenMenu(null); setCfwConfirm('unblock') } : undefined}
                    onVoiceCall={handleVoiceCall_}
                    onVideoCall={handleVideoCall_}
                    voiceDisabledReason={voiceDisabledReason}
                    videoDisabledReason={videoDisabledReason}
                    roomCallActive={_isRoomCallActive}
                    roomLectureActive={_isRoomLectureActive}
                  />
                )}
              </div>
              )
            })()}
            {/* ✕ 대화창 닫기 — [요청 2026-06-05] 헤더 마지막 X = 대화창 닫기(onClose). 싱글모드 전용
                (멀티창 모드는 상단 창제어 스트립에 별도 닫기 버튼이 있음) */}
            {singleMode && (
              <HBtn onClick={e=>{ e.stopPropagation(); onClose?.() }} title="대화창 닫기" large style={{ color:'var(--text-1)' }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </HBtn>
            )}
            {/* ── 창제어 버튼 (접힘 상태 또는 모바일에서만 메인 헤더에 표시 */}
            {/* 펼침+데스크탑에서는 상단 얇은 스트립에 별도 렌더됨 */}
          </div>
        </div>

        {/* ══ 본문 — 헤더+채팅+패널을 함께 감싸는 flex row ══ */}
        {(
          <div style={{ display:'flex', flex:'1 1 0', minHeight:0, overflow:'hidden', position:'relative' }}>
          {/* 채팅 메인 (헤더 + 메시지 + 입력창) */}
          <div style={{ display:'flex', flexDirection:'column', flex:'1 1 0', minWidth:0, overflow:'hidden' }}>
          <>


            {/* 검색 바 — [요청 2026-06-02] 배경을 헤더와 동일(var(--accent-light))로 통일 */}
            {searching && (
              <div style={{ padding:'8px 10px', background:'var(--accent-light)',
                borderBottom:'.5px solid var(--border-s)',
                flexShrink:0 }}>
                <div style={{
                  display:'flex', alignItems:'center', gap:7,
                  background:'var(--bg-surface)',
                  border: searchFocused ? '1px solid var(--accent, #2563eb)' : '1px solid var(--border-s, rgba(0,0,0,0.1))',
                  borderRadius:8, padding:'6px 10px',
                  boxShadow: searchFocused ? '0 0 0 3px rgba(37,99,235,0.08)' : 'none',
                  transition:'border-color .15s, box-shadow .15s',
                }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2" strokeLinecap="round" style={{ flexShrink:0 }}><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                  <input ref={searchRef} value={searchQ} onChange={e=>{setSearchQ(e.target.value);setSearchIdx(0)}}
                    onFocus={() => setSearchFocused(true)}
                    onBlur={() => setSearchFocused(false)}
                    placeholder="대화 내용 검색..."
                    style={{ flex:1, border:'none', background:'transparent', fontSize:12,
                      color:'var(--text-1)', outline:'none', fontFamily:'inherit' }}/>
                  {searchQ && searchMatches.length > 0 && (
                    <>
                      <span style={{ fontSize:10, color:'var(--accent)', fontWeight:500, whiteSpace:'nowrap' }}>
                        {searchIdx+1}/{searchMatches.length}
                      </span>
                      <button title="이전 결과"
                        onClick={() => {
                          const ni = (searchIdx - 1 + searchMatches.length) % searchMatches.length
                          setSearchIdx(ni)
                          jumpToMessage(searchMatches[ni])
                        }}
                        style={{ border:'none', background:'none', cursor:'pointer', color:'var(--text-2)', padding:'1px 3px', display:'flex' }}>
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><polyline points="18 15 12 9 6 15"/></svg>
                      </button>
                      <button title="다음 결과"
                        onClick={() => {
                          const ni = (searchIdx + 1) % searchMatches.length
                          setSearchIdx(ni)
                          jumpToMessage(searchMatches[ni])
                        }}
                        style={{ border:'none', background:'none', cursor:'pointer', color:'var(--text-2)', padding:'1px 3px', display:'flex' }}>
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><polyline points="6 9 12 15 18 9"/></svg>
                      </button>
                    </>
                  )}
                  {/* [FIX 2026-08-07] 서버 검색 중에는 '결과 없음' 대신 진행 표시.
                      로컬 필터가 0건이어도 서버에 과거 대화가 남아 있을 수 있어,
                      응답 전에 '결과 없음'을 띄우면 사실과 다른 안내가 된다. */}
                  {searchQ && searchLoading && (
                    <span style={{ fontSize:10, color:'var(--text-3)', whiteSpace:'nowrap' }}>검색 중…</span>
                  )}
                  {searchQ && !searchLoading && searchMatches.length === 0 && (
                    <span style={{ fontSize:10, color:'var(--text-3)', whiteSpace:'nowrap' }}>결과 없음</span>
                  )}
                  <button onClick={()=>{setSearching(false);setSearchQ('');setSearchIdx(0)}}
                    style={{ border:'none', background:'none', cursor:'pointer', color:'var(--text-3)', padding:2, display:'flex' }}>
                    <X size={12}/>
                  </button>
                </div>
              </div>
            )}

            {/* ★ 상대방 통화 중 알림 배너 */}
            {callBusy && (
              <div style={{ background:'rgba(239,68,68,0.08)', padding:'7px 12px',
                display:'flex', alignItems:'center', gap:8, flexShrink:0,
                borderBottom:'.5px solid rgba(239,68,68,0.15)' }}>
                <svg width="13" height="13" viewBox="0 0 20 20" fill="#ef4444" stroke="none">
                  <path d="M3 4a2 2 0 012-2h1.5l2 4.5-2 1.5a9 9 0 004.5 4.5L12.5 11l4.5 2V15a2 2 0 01-2 2C7 17 3 11.5 3 4z"/>
                  <line x1="2" y1="2" x2="18" y2="18" stroke="#ef4444" strokeWidth="1.5"/>
                </svg>
                <span style={{ fontSize:11, color:'#dc2626', fontWeight:400 }}>상대방이 통화 중입니다</span>
              </div>
            )}

            {/* ★ [신규] 나만나가기 후 재참여 배너 */}
            {callRejoinBanner && lastLeftRoomId === roomId && videoParticipants[roomId] > 0 && (
              <div style={{ background:'rgba(34,197,94,0.08)', padding:'7px 12px',
                display:'flex', alignItems:'center', justifyContent:'space-between', gap:8,
                flexShrink:0, borderBottom:'.5px solid rgba(34,197,94,0.2)' }}>
                <div style={{ display:'flex', alignItems:'center', gap:7 }}>
                  <div style={{ width:7, height:7, borderRadius:'50%', background:'#22c55e', flexShrink:0,
                    animation:'vcbpulse 1.5s ease-in-out infinite' }} />
                  <span style={{ fontSize:11, color:'#16a34a', fontWeight:400 }}>진행 중인 강의가 있습니다</span>
                </div>
                <button
                  onClick={() => {
                    setCallRejoinBanner(false)
                    setLastLeftRoomId(null)
                    setVideoCallInline(false)
                    setVideoCallOpen(true)
                    setActiveCallRoomId(roomId)
                  }}
                  style={{ padding:'3px 10px', borderRadius:6, border:'none', cursor:'pointer',
                    background:'#16a34a', color:'#fff', fontSize:10.5, fontWeight:400,
                    flexShrink:0, fontFamily:'inherit' }}>
                  다시 참여
                </button>
                <button onClick={() => { setCallRejoinBanner(false); setLastLeftRoomId(null) }}
                  style={{ background:'none', border:'none', cursor:'pointer', color:'#6b7280',
                    padding:'2px 4px', fontSize:14, lineHeight:1 }}>×</button>
              </div>
            )}

            {/* ★ 통화 수신 InviteBanner — videoInvitePopup 세팅 시 렌더 */}
            {videoInvitePopup && !videoCallOpen && !voiceCallOpen && (
              <InviteBanner
                invite={{
                  roomId:       videoInvitePopup.roomId,
                  senderId:     videoInvitePopup.senderId,
                  senderName:   videoInvitePopup.senderName,
                  callType:     videoInvitePopup.callType || 'voice',
                  micPolicy:    videoInvitePopup.micPolicy || null,
                  inviteMessage: videoInvitePopup.inviteMessage || '',
                  avatarUrl:    videoInvitePopup.avatarUrl || null,
                  _ts:          Date.now(),
                }}
                onAccept={() => {
                  const inv = videoInvitePopup
                  if (!inv) return
                  setVideoInvitePopup(null)
                  ringtone.stop()
                  clearTimeout(incomingTimerRef.current)
                  if (window._wsCallTimers?.[roomId]) { clearTimeout(window._wsCallTimers[roomId]); delete window._wsCallTimers[roomId] }
                  const _myId = useStore.getState().user?.id
                  if (ws && ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type:'video_signal', roomId, event:'call_accept', from: _myId, to: inv.senderId, callType: inv.callType || 'voice' }))
                  }
                  if ((inv.callType || 'voice') === 'voice') {
                    if (isGroup) {
                      setActiveCallRoomId(roomId)
                      window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: 'voice' } }))
                    } else {
                      setVoiceCallOpen(true); setVoiceExpanded(true); setActiveCallRoomId(roomId)
                    }
                  } else {
                    setVideoCallInline(true); setVideoCallOpen(true); setActiveCallRoomId(roomId)
                    window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: inv.callType } }))
                  }
                  useStore.setState({ pendingInvite: null })
                }}
                onReject={() => {
                  const inv = videoInvitePopup
                  if (!inv) return
                  setVideoInvitePopup(null)
                  ringtone.stop()
                  clearTimeout(incomingTimerRef.current)
                  if (window._wsCallTimers?.[roomId]) { clearTimeout(window._wsCallTimers[roomId]); delete window._wsCallTimers[roomId] }
                  if (ws && ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type:'video_signal', roomId, event:'call_reject', from: useStore.getState().user?.id, callType: inv.callType || 'voice', callerId: inv.senderId }))
                  }
                  useStore.setState(s => ({
                    pendingInvite: null,
                    rooms: (s.rooms||[]).map(r => r.id === roomId ? { ...r, _callPending: null } : r),
                  }))
                }}
                onDismiss={() => {
                  setVideoInvitePopup(null)
                  ringtone.stop()
                  clearTimeout(incomingTimerRef.current)
                  useStore.setState({ pendingInvite: null })
                }}
                compact={true}
              />
            )}

            {/* ★ 음성통화 배너 — 헤더 바로 아래 (통화 중 + 오버레이 접힌 상태 */}
            {voiceCallOpen && !voiceExpanded && (
              <div
                onClick={() => setVoiceExpanded(true)}
                style={{ background:'#1e1a2e', padding:'7px 10px 7px 12px',
                  display:'flex', alignItems:'center', gap:9, cursor:'pointer',
                  borderBottom:'1px solid rgba(249,208,0,0.12)', flexShrink:0,
                  transition:'background .12s' }}>
                <div style={{ width:7, height:7, borderRadius:'50%', background:'#f9d000', flexShrink:0,
                  animation:'vcbpulse 1.5s ease-in-out infinite' }}/>
                <style>{`@keyframes vcbpulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.5;transform:scale(.8)}}`}</style>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:11, fontWeight:400, color:'#f9d000', display:'flex', alignItems:'center', gap:6 }}>
                    통화 진행 중
                    <span style={{ fontSize:10, color:'rgba(249,208,0,0.65)', fontVariantNumeric:'tabular-nums' }}>
                      {fmtElapsed(callElapsed)}
                    </span>
                  </div>
                  <div style={{ fontSize:10, color:'rgba(255,255,255,0.42)', marginTop:1, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                    탭하여 통화 화면 열기
                  </div>
                </div>
                <div style={{ width:20, height:20, background:'rgba(255,255,255,0.08)', borderRadius:'50%',
                  display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                  <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="1.8" strokeLinecap="round"><path d="M2 4l4 4 4-4"/></svg>
                </div>
              </div>
            )}

            {/* 메시지 목록 — 모든 배너는 displayMsgs 가상 카드로 처리 */}

            {/* 메시지 목록 */}
            <div ref={msgListRef} style={{ flex:1, overflowY:'auto', padding:'10px 12px',
              display:'flex', flexDirection:'column', gap:'var(--msg-gap, 8px)',
              zoom:'var(--text-scale, 1)',   /* [NEW 2026-07-03] 환경설정 글꼴 크기/채팅 간격 반영 (이 창은 .at-msgs 미사용) */
              background:'var(--chat-bg, var(--bg-page))',
              position:'relative',
              scrollbarWidth:'thin', scrollbarColor:'rgba(0,0,0,.22) transparent' }}
              onDragOver={e=>{
                e.preventDefault(); e.stopPropagation()
                // [FIX 2026-10-06] 파일 드래그일 때만 오버레이 — 말풍선·텍스트 드래그(답장 클릭 중 살짝 끌림 등)는 무시
                const types = Array.from(e.dataTransfer?.types || [])
                if (types.includes('Files')) { if (!msgAreaDragOver) setMsgAreaDragOver(true) }
                else if (msgAreaDragOver) setMsgAreaDragOver(false)
              }}
              onDragLeave={e=>{ if(!e.currentTarget.contains(e.relatedTarget)) setMsgAreaDragOver(false) }}
              onDrop={e=>{
                e.preventDefault(); e.stopPropagation(); setMsgAreaDragOver(false)
                const files = Array.from(e.dataTransfer?.files || [])
                if (!files.length) return
                // [수정] 즉시 전송 → InputBar 첨부 카드 방식으로 라우팅
                window.dispatchEvent(new CustomEvent('at:addAttachment', { detail: { roomId, files } }))
              }}
              onClick={() => openMenu && setOpenMenu(null)}>
              {/* [NEW 2026-10-01] 상단 레이어 — 맨 위로 버튼 · 스크롤 날짜 */}
              <div style={{ position:'sticky', top:0, height:0, zIndex:6, flexShrink:0 }}>
                {scrollDate && (
                  <div style={{ position:'absolute', top:6, right:48, padding:'4px 10px', borderRadius:12,
                    background:'rgba(0,0,0,.45)', color:'#fff', fontSize:11, whiteSpace:'nowrap',
                    pointerEvents:'none' }}>{scrollDate}</div>
                )}
                {scrollUi.top && (
                  <button type="button" title="맨 위로 (첫 대화)" aria-label="맨 위로"
                    onClick={e => { e.stopPropagation(); jumpToTop() }}
                    style={{ position:'absolute', top:4, right:2, width:34, height:34, borderRadius:'50%',
                      border:'0.5px solid var(--border-s, #d1d5db)', background:'var(--bg-card, #fff)',
                      boxShadow:'0 2px 6px rgba(0,0,0,.12)', cursor:'pointer', display:'flex',
                      alignItems:'center', justifyContent:'center', color:'var(--text-2, #555)', padding:0 }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="18 15 12 9 6 15"/></svg>
                  </button>
                )}
              </div>
              {/* [FIX 2026-08-07] 과거 메시지 로딩 표시 / 시작 지점 안내 */}
              {loadingMore && (
                <div style={{ padding:'8px 0', textAlign:'center', fontSize:11,
                  color:'var(--text-3, #8e8e93)' }}>이전 대화를 불러오는 중…</div>
              )}
              {!hasMoreMsgs && !loadingMore && messages.length >= 100 && (
                <div style={{ padding:'8px 0', textAlign:'center', fontSize:11,
                  color:'var(--text-3, #8e8e93)' }}>대화의 시작입니다</div>
              )}
              {/* [수정3] 드래그 오버 오버레이 */}
              {msgAreaDragOver && (
                <div style={{ position:'absolute',inset:0,zIndex:10,
                  background:'rgba(38,93,166,0.08)',border:'2px solid var(--accent,#265DA6)',
                  borderRadius:8,display:'flex',flexDirection:'column',alignItems:'center',
                  justifyContent:'center',gap:6,pointerEvents:'none' }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent,#265DA6)" strokeWidth="2" strokeLinecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                  <span style={{fontSize:12,color:'var(--accent,#265DA6)',fontWeight:400}}>파일을 입력창으로 이동합니다</span>
                </div>
              )}
              {/* [Phase 3] 강의 진행 중 배너 — 참가하기 버튼 */}
              {/* [FIX 2026-08-07] 강의 진행 배너 — 표시 조건과 색상 모두 수정.
                  · 조건: 기존 `lectureInitiatorId && !videoCallOpen` 은 두 값 다 신뢰할 수 없었다.
                    lectureInitiatorId 는 강의가 끝나도 지워지지 않고, videoCallOpen 은
                    강의창을 이벤트 경로로만 열도록 바꾼 뒤 항상 false 라 배너가 영구히 남았다.
                    → 서버가 관리하는 lectureActiveRooms(_isRoomLectureActive) 로 판정하고,
                      내가 그 방에 들어가 있으면(activeCallRoomId === roomId) 숨긴다.
                  · 색상: #5eead4 계열은 다크 테마용이라 밝은 배경에서 거의 안 보였다.
                    같은 초록 계열의 진한 스톱(#0F6E56)으로 교체.
                  [경고] 배너를 lectureInitiatorId 로 되돌리지 말 것. 종료 시 해제되지 않는다. */}
              {_isRoomLectureActive && activeCallRoomId !== roomId && (
                <div style={{ margin:'6px 4px 4px', borderRadius:10,
                  background:'rgba(13,148,136,0.10)', border:'.5px solid rgba(13,148,136,0.30)',
                  padding:'9px 12px', display:'flex', alignItems:'center', gap:10 }}>
                  <div style={{ width:8, height:8, borderRadius:'50%', background:'#0d9488',
                    flexShrink:0, boxShadow:'0 0 0 3px rgba(13,148,136,0.25)',
                    animation:'pulse-teal 2s ease-in-out infinite' }}/>
                  <style>{`@keyframes pulse-teal{0%,100%{box-shadow:0 0 0 3px rgba(13,148,136,0.25)}50%{box-shadow:0 0 0 5px rgba(13,148,136,0.10)}}`}</style>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:13, fontWeight:700, color:'#0F6E56' }}>강의 진행 중</div>
                    <div style={{ fontSize:11.5, color:'var(--text-3)', marginTop:1,
                      overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                      발표자가 강의방을 열었습니다
                    </div>
                  </div>
                  <button onClick={() => {
                    // [FIX 2026-08-07] 강의창은 handleVideoCall 한 경로로만 연다(창 2개 방지).
                    if (videoDisabledReason) return
                    handleVideoCall()
                    setTimeout(() => window.dispatchEvent(
                      new CustomEvent('_openLectureMode', { detail:{ roomId } })
                    ), 200)
                  }} style={{ flexShrink:0, padding:'6px 12px', borderRadius:7,
                    background:'rgba(13,148,136,0.16)', border:'.5px solid rgba(13,148,136,0.45)',
                    color:'#0F6E56', fontSize:12, fontWeight:700, cursor:'pointer',
                    fontFamily:'inherit' }}>
                    참가하기
                  </button>
                </div>
              )}

              {displayMsgs.length === 0 && (
                <div style={{ textAlign:'center', color:'var(--text-4)', fontSize:11, marginTop:24 }}>
                  {searchQ ? `"${searchQ}" 검색 결과 없음` : '대화를 시작하세요'}
                </div>
              )}
              {/* 메시지 전처리:
                  1 인접 중복 call_record 제거 (발신/수신 각각 1개만
                  2 call_record + rec_share 병합 → 하나의 버블 */}
              {(() => {
                const merged = []
                for (let i = 0; i < displayMsgs.length; i++) {
                  const msg = displayMsgs[i]
                  const type = msg.type || msg.msg_type

                  // ── rec_share: 5분 이내 가장 가까운 call_record에 병합 ──
                  if (type === 'rec_share') {
                    let merged_flag = false
                    for (let j = merged.length - 1; j >= Math.max(0, merged.length - 15); j--) {
                      const prev = merged[j]
                      const pt = prev.type || prev.msg_type
                      if (pt === 'call_record' && !prev._recShare) {
                        const diff = (msg.createdAt && prev.createdAt)
                          ? Math.abs(new Date(msg.createdAt) - new Date(prev.createdAt)) : 999999
                        if (diff < 5 * 60 * 1000) {
                          merged[j] = { ...prev, _recShare: msg }
                          merged_flag = true; break
                        }
                      }
                    }
                    if (merged_flag) continue
                    continue
                  }
                  // ── rec_saved: 5분 이내 call_record(ended)에 _recSaved 병합 → 다운로드 아이콘 표시
                  if (type === 'rec_saved') {
                    let sv = {}; try { sv = JSON.parse(msg.content||'{}') } catch {}
                    // [FIX] ownerOnly=true: 녹취한 본인(senderId===myId)만 다운로드 아이콘 표시
                    // 상대방이 rec_saved를 받더라도(서버 버그 대비) 무시
                    if (sv.ownerOnly && msg.senderId !== user?.id) continue
                    const dlUrl = sv.recordingId
                      ? `/talk/api/recordings/${sv.recordingId}/download` : null
                    let merged_flag = false
                    for (let j = merged.length - 1; j >= Math.max(0, merged.length - 15); j--) {
                      const prev = merged[j]
                      const pt = prev.type || prev.msg_type
                      if (pt === 'call_record') {
                        let pd = {}; try { pd = JSON.parse(prev.content||'{}') } catch {}
                        if (pd.status === 'ended') {  // [FIX] ended 버블에만 다운로드 아이콘 주입
                          const diff = (msg.createdAt && prev.createdAt)
                            ? Math.abs(new Date(msg.createdAt) - new Date(prev.createdAt)) : 999999
                          if (diff < 5 * 60 * 1000) {
                            // call_record content에 downloadUrl 주입
                            const newContent = JSON.stringify({ ...pd, downloadUrl: dlUrl, fileName: sv.fileName })
                            merged[j] = { ...prev, content: newContent }
                            merged_flag = true; break
                          }
                        }
                      }
                    }
                    // [FIX] rec_saved는 call_record에 downloadUrl 주입만 — 자체 버블 없음
                    // call_record 버블에 다운로드 아이콘이 표시됨
                    continue  // rec_saved 자체 버블 미표시
                  }

                  // ── video_invite: 이후 30분 이내 call_record 있으면 숨김 ──
                  if (type === 'video_invite') {
                    const hasCallRec = displayMsgs.slice(i+1).some(nm => {
                      const nt = nm.type || nm.msg_type
                      if (nt !== 'call_record') return false
                      const diff = (nm.createdAt && msg.createdAt)
                        ? Math.abs(new Date(nm.createdAt) - new Date(msg.createdAt)) : 999999
                      return diff < 30 * 60 * 1000
                    })
                    if (hasCallRec) continue  // call_record가 대신 표시하므로 invite 숨김
                  }

                  // ── call_record 표시 로직 (이벤트별 독립 메시지 방식) ──────────
                  // 각 이벤트(calling/rejected/missed/cancelled/ended)마다 새 메시지가 INSERT됨
                  // calling 버블: 이후 같은 채널에 다른 상태 메시지가 있으면 숨김
                  if (type === 'call_record') {
                    let md = {}; try { md = JSON.parse(msg.content||'{}') } catch {}
                    const chanId = msg.channelId || msg.channel_id || md.channelId

                    if (md.status === 'calling' && chanId) {
                      // calling 버블은 이후 동일 채널에 결과 메시지(missed/rejected/cancelled/ended)가 있으면 숨김
                      const hasResult = displayMsgs.slice(i+1).some(nm => {
                        if ((nm.type||nm.msg_type) !== 'call_record') return false
                        const nmChanId = nm.channelId || nm.channel_id || (() => { try { return JSON.parse(nm.content||'{}').channelId } catch { return null } })()
                        if (nmChanId !== chanId) return false
                        let nd = {}; try { nd = JSON.parse(nm.content||'{}') } catch {}
                        return ['ended','cancelled','missed','rejected'].includes(nd.status)
                      })
                      if (hasResult) continue  // calling 버블 숨김
                    }
                  }

                  merged.push(msg)
                }
                return merged
              })().map((msg, i, _msgs) => {
                const isMine      = msg.senderId === user?.id
                const isDeleted   = !!msg.isDeleted
                const _uplStatus  = msg._uploadStatus  // 'uploading'|'failed'|undefined


                const isVideoInvite = msg.type==='video_invite' || msg.msg_type==='video_invite'
                const isSystem = msg.type==='system' || msg.msg_type==='system'
                  || /님이 참여했습니다|님이 나갔습니다|통화에 참여|통화에서 나갔/.test(msg.content||'')
                const isCallRecord = msg.type==='call_record' || msg.msg_type==='call_record'
                const isRecShare   = msg.type==='rec_share'   || msg.msg_type==='rec_share'
                const isRecSaved   = msg.type==='rec_saved'   || msg.msg_type==='rec_saved'
                const isRecRecord  = msg.type==='rec_record'  || msg.msg_type==='rec_record'  // [NEW 2026-06-25] 사용자녹취 완료
                const isMatch  = searchQ && msg.content?.toLowerCase().includes(searchQ.toLowerCase())

                // ── 카카오톡 규칙 ──────────────────────────────────────────
                // 같은 발신자 + 1분 이내 연속 → 아바타/이름: 첫번째만 / 시간: 마지막만
                // system 메시지는 체인 참여하지 않음 (날짜구분선, 입장/퇴장 등)
                const _isSystemType = (m) => {
                  if (!m) return true
                  const t = m.type || m.msg_type
                  return t === 'system' || /님이 참여했습니다|님이 나갔습니다/.test(m.content||'')
                }
                // 실제 이전/다음 메시지 — merged 배열(_msgs) 기준
                const _prevReal = (() => {
                  for (let j = i-1; j >= 0; j--) {
                    if (!_isSystemType(_msgs[j])) return _msgs[j]
                  }
                  return null
                })()
                const _nextReal = (() => {
                  for (let j = i+1; j < _msgs.length; j++) {
                    if (!_isSystemType(_msgs[j])) return _msgs[j]
                  }
                  return null
                })()

                // ── 카카오톡: 동일 분(minute) + 동일 발신자 → 같은 그룹 ──────────
                // 60초가 아닌 HH:MM 기준 — 5:03:59 → 5:04:00 은 다른 그룹
                const _sameMin = (a, b) => {
                  if (!a || !b) return false
                  const da = new Date(a), db = new Date(b)
                  return da.getFullYear() === db.getFullYear()
                    && da.getMonth()      === db.getMonth()
                    && da.getDate()       === db.getDate()
                    && da.getHours()      === db.getHours()
                    && da.getMinutes()    === db.getMinutes()
                }

                // [CHANGE 2026-09-13] 프로필 기준과 시간 기준을 분리한다.
                //   기존: sameAsPrev 하나가 프로필(아바타·이름)과 시간 표시를 동시에 결정.
                //         → 분이 바뀌면 프로필까지 다시 그려졌다. 한 번에 올린 파일이
                //           12:49→12:50 으로 넘어가면 같은 사람인데 프로필이 두 번 나온다.
                //   변경: 프로필은 '발신자 전환' 만 본다(카카오톡과 동일). 시간은 분 전환.
                //   기준은 '같은 분' 이 아니라 '직전 메시지와의 간격'.
                //   같은 분 기준은 경계가 시계에 걸려 있어, 3초 차이여도 12:49:58→12:50:01
                //   이면 갈라지고 57초 차이여도 12:50:01→12:50:58 이면 안 갈라졌다.
                //   간격 기준은 '방금 이어서 한 말' 과 '한참 뒤에 다시 한 말' 을 구분한다.
                //   날짜 조건은 불필요 — 날이 바뀌면 간격을 당연히 넘는다.
                const PROFILE_GAP = 5 * 60 * 1000   // 5분
                const _withinGap = (a, b) => {
                  if (!a || !b) return false
                  return Math.abs(new Date(b) - new Date(a)) <= PROFILE_GAP
                }
                const sameAsPrev = _prevReal && !_prevReal._preRequest && !_prevReal._pendingSent
                  && _prevReal.senderId === msg.senderId
                  && _withinGap(_prevReal.createdAt, msg.createdAt)

                const nextMsg = _msgs[i + 1]
                const sameAsNext = _nextReal
                  && _nextReal.senderId === msg.senderId
                  && _sameMin(msg.createdAt, _nextReal.createdAt)

                // ── 카카오톡 공통 레이아웃 헬퍼 ──────────────────────────────
                // 아바타+이름 렌더 (수신 메시지 첫 버블만)
                // [FIX 2026-04-30 v16] 메시지 말풍선 옆 아바타도 Avatar 컴포넌트로 일원화
                //   기존 문제: msg.senderAvatar (메시지 시점 박제값) 우선 → 프로필 변경 시 동기화 X
                //              + users 배열은 store 미구독 → 같은 사용자도 행마다 다르게 보임
                //   변경(A안): 항상 store(useStore.users) 의 최신 user 객체로 조회
                //              Avatar 컴포넌트가 useStore.users 자동 구독 → 프로필 변경 즉시 반영
                //   효과: 사용자가 사진을 바꾸면 모든 과거 메시지 옆 아바타까지 일괄 갱신 (멤버현황 팝업과 동일)
                const _storeUsers = users   // users 는 컴포넌트 상단에서 useStore() 로 구독됨 (라인 1180)
                const _senderUser = _storeUsers?.find(u => u.id === msg.senderId)
                                 || (msg.senderId === user?.id ? user : null)
                                 || (msg.senderId ? { id: msg.senderId, username: msg.senderName } : null)
                const _senderName = _senderUser?.displayName || _senderUser?.username || msg.senderName || ''
                // 온라인 상태 — 본인은 항상 온라인, 외 사용자는 onlineUsers 구독
                const _senderOnline = msg.senderId
                  ? (msg.senderId === user?.id || (onlineUsers && onlineUsers.has?.(msg.senderId)))
                  : true
                const AvatarCol = () => (
                  <Avatar
                    user={_senderUser || { id: msg.senderId, username: _senderName }}
                    size={8}
                    rounded="circle"
                    forceOnline={_senderOnline}
                    keepColor
                  />
                )
                const SenderName = () => (
                  <span style={{ fontSize:13, fontWeight:400, color:'var(--text-2)', marginBottom:2, display:'block' }}>{_senderName}</span>
                )
                // 시간 표시 (마지막 버블만)
                const isLastMsg = i === _msgs.length - 1
                // 읽음 카운트 (내 메시지 + 마지막 버블)
                // [FIX] total_recipients 없으면 방 멤버 수 - 1 (본인 제외)로 대체
                const _totalRecip = msg.total_recipients ?? msg.totalRecipients
                  ?? (liveRoom?.members?.length ? liveRoom.members.length - 1 : null)
                const _readCount  = msg.read_count ?? msg.readCount ?? null
                // [FIX] read_count가 본인 포함일 경우 -1 보정
                // 서버에 따라 본인도 읽음으로 카운트할 수 있으므로 max(0, ...) 로 안전하게 처리
                const unreadLeft  = isMine && _totalRecip != null && _readCount != null
                  ? Math.max(0, _totalRecip - _readCount)
                  : null
                // [READDBG 2026-06-11] 말풍선 안읽음 카운트 진단. 켜기: 콘솔에서 window.__READDBG=true
                //   제거: '[READDBG]' 검색해 일괄 삭제.
                if (typeof window !== 'undefined' && window.__READDBG && isMine) {
                  console.log('[READDBG][render]', {
                    msg: msg.id,
                    content: String(msg.content || '').slice(0, 14),
                    rawTot: msg.total_recipients ?? msg.totalRecipients ?? null,
                    totSource: (msg.total_recipients ?? msg.totalRecipients) != null ? 'server' : 'fallback(members-1)',
                    totUsed: _totalRecip,
                    readCount: _readCount,
                    unreadLeft,
                  })
                }

                const TimeTag = () => {
                  const showTime = (!sameAsNext || isLastMsg) && msg.createdAt
                  const showRead = isMine && unreadLeft != null
                  if (!showTime && !showRead) return null
                  return (
                    <div style={{ display:'flex', flexDirection:'column',
                      alignItems: isMine ? 'flex-end' : 'flex-start',
                      justifyContent:'space-between',
                      flexShrink:0, minWidth:36, alignSelf:'stretch' }}>
                      {/* 상단 고정: 안읽음 수 */}
                      <span style={{ fontSize:11, color:'#f59e0b', fontWeight:700, lineHeight:1,
                        whiteSpace:'nowrap',
                        visibility: (isMine && unreadLeft != null && unreadLeft > 0) ? 'visible' : 'hidden' }}>
                        {unreadLeft || 0}
                      </span>
                      {/* 하단 고정: 시간 */}
                      <span style={{ fontSize:11, color:'var(--text-3,#9ca3af)', whiteSpace:'nowrap',
                        lineHeight:1, visibility: showTime ? 'visible' : 'hidden' }}>
                        {showTime ? fmtTime(msg.createdAt, true) : '    '}
                      </span>
                    </div>
                  )
                }
                // 공통 래퍼: 아바타(외부열) + [이름+버블] + 시간
                const MsgWrap = ({ children, mine = isMine }) => (
                  <div id={`msg-${msg.id}`} style={{ display:'flex', justifyContent: mine?'flex-end':'flex-start', marginBottom: sameAsNext ? 2 : 8, marginTop: (!sameAsPrev && i > 0 && !isSystem) ? 10 : 0, transition:'background .2s', background: (searchQ && searchMatches[searchIdx]===msg.id) ? 'rgba(37,99,235,0.07)' : 'transparent', borderRadius:8, padding: (searchQ && searchMatches[searchIdx]===msg.id) ? '2px 4px' : '0 4px' }}>
                    <div style={{ display:'flex', flexDirection: mine?'row-reverse':'row',
                      alignItems:'stretch', gap:5, maxWidth:'70%', minWidth:0 }}>
                      {!mine && (
                        sameAsPrev
                          ? <div style={{ width:32, flexShrink:0 }}/>
                          : <div style={{ alignSelf:'flex-start' }}><AvatarCol/></div>
                      )}
                      <div style={{ display:'flex', flexDirection:'column',
                        alignItems: mine?'flex-end':'flex-start', gap:2, minWidth:0 }}>
                        {!mine && !sameAsPrev && <SenderName/>}
                        {children}
                      </div>
                      <TimeTag/>
                    </div>
                  </div>
                )

                // ── 개인 녹취 저장 완료 알림 버블 (나에게만 표시) ──
                if (isRecSaved) {
                  // [FIX] rec_saved는 녹취한 본인만 표시
                  if (msg.senderId !== user?.id) return null
                  let savedData = {}
                  try { savedData = JSON.parse(msg.content || '{}') } catch {}
                  const { fileName, recordingId } = savedData
                  const dlUrl = recordingId ? `/talk/api/recordings/${recordingId}/download` : null
                  return (
                    <div key={msg.id||i} style={{ display:'flex', justifyContent:'center', marginBottom:6 }}>
                      <div style={{
                        borderRadius:10, background:'rgba(99,102,241,0.08)',
                        border:'.5px solid rgba(99,102,241,0.2)', maxWidth:280, overflow:'hidden',
                      }}>
                        <div style={{ display:'flex', alignItems:'center', gap:8, padding:'7px 12px' }}>
                          <div style={{ width:26, height:26, borderRadius:7, background:'rgba(99,102,241,0.15)',
                            display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
                              stroke="#818cf8" strokeWidth="2" strokeLinecap="round">
                              <path d="M12 2a10 10 0 100 20A10 10 0 0012 2z"/>
                              <path d="M9 12l2 2 4-4"/>
                            </svg>
                          </div>
                          <div style={{ flex:1, minWidth:0 }}>
                            <div style={{ fontSize:11, fontWeight:400, color:'#818cf8' }}>녹취 저장 완료</div>
                            <div style={{ fontSize:10, color:'rgba(129,140,248,0.6)', marginTop:1,
                              overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                              {fileName || '녹취파일'}
                            </div>
                          </div>
                          <span style={{ fontSize:9, color:'rgba(129,140,248,0.4)', flexShrink:0 }}>나만 보임</span>
                        </div>
                        {dlUrl && (
                          <a href={dlUrl} target="_blank" rel="noreferrer"
                            onClick={e => { e.preventDefault(); window.open(dlUrl, '_blank') }}
                            style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:5,
                              padding:'5px 0',
                              borderTop:'.5px solid rgba(99,102,241,0.15)',
                              background:'rgba(99,102,241,0.06)',
                              color:'#6366f1', fontSize:11, textDecoration:'none', cursor:'pointer' }}>
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none"
                              stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
                              <polyline points="7 10 12 15 17 10"/>
                              <line x1="12" y1="15" x2="12" y2="3"/>
                            </svg>
                            녹취 다운로드
                          </a>
                        )}
                      </div>
                    </div>
                  )
                }

                // [NEW 2026-06-25] 사용자녹취 완료 말풍선 — 본인만 표시. 강의/녹화 아이콘 + 녹화 + 시간 + 다운로드
                if (isRecRecord) {
                  if (msg.senderId !== user?.id) return null
                  let recData = {}
                  try { recData = JSON.parse(msg.content || '{}') } catch {}
                  const { recordingId, durationSec } = recData
                  const fmt = s => (!s || s <= 0) ? '00:00'
                    : `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`
                  const dlUserRec = (e) => {
                    e.preventDefault(); e.stopPropagation()
                    if (!recordingId) return
                    const token = localStorage.getItem('at_token') || ''
                    fetch(`/talk/api/call-recordings/${recordingId}/download`, { headers: token ? { Authorization:`Bearer ${token}` } : {} })
                      .then(async r => { if (!r.ok) { const j = await r.json().catch(()=>({})); alert(j.error||'다운로드 실패'); return null } return r.blob() })
                      .then(blob => { if (!blob) return
                        const url = URL.createObjectURL(blob); const a = document.createElement('a')
                        a.href = url; a.download = `녹화_${String(recordingId).slice(0,8)}.wav`
                        document.body.appendChild(a); a.click()
                        setTimeout(()=>{ URL.revokeObjectURL(url); a.remove() }, 1000) })
                      .catch(()=>alert('다운로드 오류'))
                  }
                  return (
                    <div key={msg.id||i} style={{ display:'flex', justifyContent:'flex-end', marginBottom:6 }}>
                      <div style={{ display:'flex', alignItems:'flex-start', gap:9, padding:'10px 12px',
                        background:'#fff', border:'1px solid #d6deea', borderRadius:'16px 16px 4px 16px',
                        maxWidth:260, boxShadow:'0 1px 4px rgba(0,0,0,.08)' }}>
                        <div style={{ width:34, height:34, borderRadius:9, background:'rgba(24,95,165,0.10)',
                          display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#185FA5" strokeWidth="1.8">
                            <rect x="2" y="6" width="14" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z" fill="#185FA5" stroke="none"/>
                          </svg>
                        </div>
                        <div style={{ minWidth:0 }}>
                          <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                            <span style={{ fontSize:13, fontWeight:600, color:'#1F2937' }}>녹화</span>
                            <span style={{ fontSize:12, color:'#5B6675' }}>{fmt(durationSec)}</span>
                          </div>
                          <div style={{ fontSize:11, color:'#9AA5B4', marginTop:2 }}>본인만 다운로드</div>
                          <button onClick={dlUserRec} style={{ marginTop:8, display:'inline-flex', alignItems:'center', gap:5,
                            background:'#fff', border:'1px solid #185FA5', color:'#185FA5', fontSize:12, fontWeight:500,
                            padding:'5px 11px', borderRadius:8, cursor:'pointer', fontFamily:'inherit' }}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
                            </svg>
                            다운로드
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                }

                // ── 녹취 공유 링크 버블 ──
                if (isRecShare) {
                  let shareData = {}
                  try { shareData = JSON.parse(msg.content || '{}') } catch {}
                  const { fileName, durationMin, downloadUrl, callMode: recCallMode } = shareData
                  const isMine = msg.senderId === user?.id
                  // [Fix1] callMode 기반 레이블 — lecture='강의 녹취', 나머지='통화 녹취'
                  const recLabel = recCallMode === 'lecture' ? '강의 녹취 파일' : '통화 녹취 파일'
                  const recIcon = recCallMode === 'lecture'
                    ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="2" y1="8" x2="22" y2="8"/><path d="M8 21h8M12 17v4"/></svg>
                    : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                  return (
                    <MsgWrap key={msg.id||i} mine={isMine}>
                        <div style={{
                          background: isMine ? 'var(--accent-light)' : '#ffffff',
                          border: isMine ? '1px solid rgba(0,0,0,0.05)' : '0.5px solid #9ca3af',
                          overflow:'hidden', minWidth:0,
                          borderRadius: isMine ? '14px 4px 14px 14px' : '4px 14px 14px 14px',
                          boxShadow:'0 1px 2px rgba(0,0,0,0.05)',
                        }}>
                          <div style={{ padding:'8px 12px', display:'flex', alignItems:'center', gap:8 }}>
                            <div style={{ width:28, height:28, borderRadius:7, flexShrink:0,
                              background: 'var(--accent-light)',
                              display:'flex', alignItems:'center', justifyContent:'center',
                              color: 'var(--accent)' }}>
                              {recIcon}
                            </div>
                            <div style={{ flex:1, minWidth:0 }}>
                              <div style={{ fontSize:11, fontWeight:400,
                                color: 'var(--text-1,#1a1a1a)',
                                overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                                {recLabel}
                              </div>
                              <div style={{ fontSize:10, marginTop:1,
                                color: 'var(--text-3,#999)' }}>
                                {fileName || '녹취파일'}{durationMin ? ` · ${durationMin}분` : ''}
                              </div>
                            </div>
                          </div>
                          {downloadUrl && (
                            <a href={downloadUrl} target="_blank" rel="noreferrer"
                              style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:5,
                                padding:'6px 0',
                                borderTop: '.5px solid rgba(0,0,0,0.06)',
                                background: 'rgba(99,102,241,0.06)',
                                color: '#6366f1',
                                fontSize:11, fontWeight:400, textDecoration:'none' }}>
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                                <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
                                <polyline points="7 10 12 15 17 10"/>
                                <line x1="12" y1="15" x2="12" y2="3"/>
                              </svg>
                              다운로드
                            </a>
                          )}
                        </div>
                    </MsgWrap>
                  )
                }

                // ── [Phase 2] 통화 기록 버블 — 일반 메시지와 동일한 레이아웃 ──
                if (isCallRecord) {
                  let crData = {}
                  try { crData = JSON.parse(msg.content || '{}') } catch {}
                  // [FIX 2026-06-29] 1:1(다이렉트)에서는 '통화중(calling/ringing)' 초대 말풍선 숨김 —
                  //   좌측 하단 초대 배너로 대체(Flutter 동일). 종료/부재중 기록은 그대로 표시.
                  // [B 2026-07-08] 모든 방에서 초대(calling/ringing) 말풍선 숨김 (1:1·그룹 통일). 종료/부재중/거절 기록은 유지.
                  if (crData.status === 'calling' || crData.status === 'ringing') return null
                  const crCallerId   = crData.callerId
                  const crIsMine     = crCallerId ? (crCallerId === user?.id) : (msg.senderId === user?.id)
                  const crSenderId   = crCallerId || msg.senderId
                  // [FIX 2026-07-05] 아바타 색 일관성: callerId 로 못 찾으면 senderId(메시지 작성자)로도 스토어 사용자 매칭
                  //   → 통화/텍스트 메시지 모두 같은 사람은 동일 canonical id 로 색 결정
                  const crSenderUser = users?.find(u => u.id === crSenderId)
                                    || users?.find(u => u.id === msg.senderId)
                                    || (msg.senderId === user?.id ? user : null)
                  const crAvatarSrc  = crSenderUser?.avatarUrl
                    ? (crSenderUser.avatarUrl.startsWith('data:') || crSenderUser.avatarUrl.startsWith('http') || crSenderUser.avatarUrl.startsWith('/')
                      ? crSenderUser.avatarUrl : `/${crSenderUser.avatarUrl}`)
                    : null
                  const crSenderName = crSenderUser?.displayName || crSenderUser?.username || msg.senderName || ''
                  // [FIX] callerId 기준 아바타/이름 렌더링 - 발신자 쪽에 단일 버블
                  const crPrevMsg = _msgs[i-1]
                  const crPrevCallerId = (() => {
                    if (!crPrevMsg) return null
                    const pt = crPrevMsg.type || crPrevMsg.msg_type
                    if (pt === 'call_record') {
                      let pd = {}; try { pd = JSON.parse(crPrevMsg.content||'{}') } catch {}
                      return pd.callerId || crPrevMsg.senderId
                    }
                    return crPrevMsg.senderId
                  })()
                  const crSameAsPrev = crPrevCallerId === crSenderId
                    && _sameMin(crPrevMsg?.createdAt, msg.createdAt)
                  const crNextMsg = _msgs[i+1]
                  const crNextCallerId = (() => {
                    if (!crNextMsg) return null
                    const nt = crNextMsg.type || crNextMsg.msg_type
                    // [FIX] call_record끼리만 같은 그룹 — 다른 타입이면 항상 시간 표시
                    if (nt !== 'call_record') return null
                    let nd = {}; try { nd = JSON.parse(crNextMsg.content||'{}') } catch {}
                    return nd.callerId || crNextMsg.senderId
                  })()
                  const crSameAsNext = crNextCallerId === crSenderId
                    && _sameMin(msg.createdAt, crNextMsg?.createdAt)
                  const CrAvatarCol = () => (
                    <Avatar
                      user={crSenderUser || { id: crSenderId, username: crSenderName, avatarUrl: crAvatarSrc }}
                      size={8}
                      rounded="circle"
                      keepColor
                    />
                  )
                  const CrSenderName = () => (
                    <span style={{ fontSize:13, color:'var(--text-2)', marginBottom:2, display:'block' }}>{crSenderName}</span>
                  )
                  const crIsLast = i === _msgs.length - 1
                  const CrTimeTag = () => (!crSameAsNext || crIsLast) && msg.createdAt ? (
                    <span style={{ fontSize:11, color:'var(--text-3,#9ca3af)',
                      whiteSpace:'nowrap', flexShrink:0, marginBottom:2 }}>
                      {fmtTime(msg.createdAt, true)}
                    </span>
                  ) : null
                  return (
                    <div key={msg.id||i} style={{ display:'flex', justifyContent: crIsMine?'flex-end':'flex-start', marginBottom:4 }}>
                      <div style={{ display:'flex', flexDirection: crIsMine?'row-reverse':'row',
                        alignItems:'flex-end', gap:5, maxWidth:'70%', minWidth:0 }}>
                        {!crIsMine && (
                          crSameAsPrev
                            ? <div style={{ width:32, flexShrink:0 }}/>
                            : <div style={{ alignSelf:'flex-start' }}><CrAvatarCol/></div>
                        )}
                        <div style={{ display:'flex', flexDirection:'column',
                          alignItems: crIsMine?'flex-end':'flex-start', gap:2, minWidth:0 }}>
                          {!crIsMine && !crSameAsPrev && <CrSenderName/>}
                          <CallRecordBubble
                            msg={msg}
                            myId={user?.id}
                            onCallback={(callType) => {
                              if (callType === 'lecture') {
                                setVideoCallInline(false); setVideoCallOpen(true)
                              } else if (callType === 'voice') {
                                setVoiceCallOpen(true); setVoiceExpanded(true)
                              } else {
                                setVideoCallInline(true); setVideoCallOpen(true)
                              }
                            }}
                          />
                        </div>
                        <CrTimeTag/>
                      </div>
                    </div>
                  )
                }
                if (isVideoInvite) {
                  // 같은 발신자의 최신 초대 카드 1개만 표시
                  const laterInvite = _msgs.slice(i+1).some(nm =>
                    (nm.type==='video_invite'||nm.msg_type==='video_invite') && nm.senderId === msg.senderId
                  )
                  if (laterInvite) return null

                  // callType 파싱 (JSON 신형 / 텍스트 구형 호환)
                  let invCallType = 'video'
                  try {
                    const parsed = JSON.parse(msg.content || '{}')
                    invCallType = parsed.callType || 'video'
                  } catch { invCallType = 'voice' }

                  const _lastVInvId = [...messages].reverse()
                    .find(m => m.type==='video_invite'||m.msg_type==='video_invite')?.id
                  const _inCall = videoCallOpen || voiceCallOpen || (activeCallRoomId && activeCallRoomId === roomId)
                  const isEnded = videoCallEnded && !_inCall && msg.id === _lastVInvId && !(msg.content?.includes('초대') && isMine)

                  return (
                    <MsgWrap key={msg.id||i} mine={isMine}>
                      <InviteCard
                        msg={msg}
                        isMine={isMine}
                        callType={invCallType}
                        isEnded={isEnded || (videoCallEnded && !_inCall)}
                        inCall={_inCall}
                        onJoin={() => {
                          if (invCallType === 'voice') {
                            setVoiceCallOpen(true); setVoiceExpanded(true); setActiveCallRoomId(roomId)
                          } else if (invCallType === 'lecture') {
                            setCallBusy(false)
                            setCallRejoinBanner(false)
                            setVideoCallEnded(false)
                            setVideoCallInline(false); setVideoCallOpen(true); setActiveCallRoomId(roomId)
                            setTimeout(() => window.dispatchEvent(
                              new CustomEvent('_openLectureMode', { detail:{ roomId } })
                            ), 200)
                          } else {
                            setVideoCallInline(true); setVideoCallOpen(true); setActiveCallRoomId(roomId)
                          }
                        }}
                      />
                    </MsgWrap>
                  )
                }
                // [NEW 2026-06-24] 업로드 진행 말풍선 (낙관적)
                if (_uplStatus) {
                  const prog = msg._uploadProgress
                  const pct = prog != null ? Math.round(prog * 100) : null
                  const statusText = _uplStatus === 'failed'
                    ? '전송 실패'
                    : (pct != null ? `업로드 중 ${pct}%` : '업로드 중…')
                  return (
                    <div key={msg.id} style={{ display:'flex', justifyContent:'flex-end', marginBottom:8, padding:'0 4px' }}>
                      <div style={{
                        display:'flex', alignItems:'center', gap:10,
                        maxWidth:240, padding:'10px 14px',
                        borderRadius:10, background:'#265DA6', color:'#fff',
                      }}>
                        <span style={{
                          width:18, height:18, flexShrink:0,
                          display:'inline-flex', alignItems:'center', justifyContent:'center',
                        }}>
                          {_uplStatus === 'failed'
                            ? <span style={{ fontSize:16 }}>⚠</span>
                            : <span style={{
                                width:16, height:16,
                                border:'2px solid rgba(255,255,255,0.35)',
                                borderTopColor:'#fff', borderRadius:'50%',
                                display:'inline-block',
                                animation:'atspin 0.8s linear infinite',
                              }}/>
                          }
                        </span>
                        <span style={{ minWidth:0 }}>
                          <span style={{ display:'block', fontSize:13, fontWeight:500,
                            whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                            {msg.fileName || msg.content || '파일'}
                          </span>
                          <span style={{ display:'block', fontSize:11, color:'rgba(255,255,255,0.75)', marginTop:2 }}>
                            {statusText}
                          </span>
                        </span>
                      </div>
                    </div>
                  )
                }

                if (isDeleted) {
                  // [FIX 2026-06-23] isMine 에 따라 내/상대 위치 분기
                  const delBubble = (
                    <div style={{
                      padding:'8px 14px',
                      borderRadius: 10,  // [CHANGE 2026-06-24] 둥근 사각
                      background:'#e5e7eb', border:'none',
                      color:'#6b7280', fontSize:13, fontStyle:'italic',
                    }}>삭제된 메시지</div>
                  )
                  return (
                    <div key={msg.id} style={{ display:'flex', justifyContent: isMine?'flex-end':'flex-start', marginBottom: sameAsNext?2:8, marginTop: (!sameAsPrev && i>0)?10:0, padding:'0 4px' }}>
                      <div style={{ display:'flex', flexDirection: isMine?'row-reverse':'row', alignItems:'flex-start', gap:5, maxWidth:'70%', minWidth:0 }}>
                        {!isMine && (sameAsPrev
                          ? <div style={{ width:32, flexShrink:0 }}/>
                          : <div style={{ alignSelf:'flex-start', flexShrink:0 }}><AvatarCol/></div>
                        )}
                        <div style={{ display:'flex', flexDirection:'column', alignItems: isMine?'flex-end':'flex-start', gap:2, minWidth:0 }}>
                          {!isMine && !sameAsPrev && <SenderName/>}
                          {delBubble}
                        </div>
                        {/* [FIX 2026-09-13] 삭제되어도 송·수신 시각은 남긴다.
                            메시지 자체가 사라진 게 아니라 내용만 가려진 것이므로,
                            대화 흐름에서 시각이 빠지면 앞뒤 맥락을 읽기 어렵다.
                            표시 규칙(마지막 메시지에만)은 일반 버블과 동일. */}
                        <span style={{
                          fontSize:11, color:'var(--text-3,#9ca3af)', whiteSpace:'nowrap',
                          alignSelf:'flex-end', flexShrink:0, paddingBottom:2,
                        }}>
                          {(!sameAsNext || i === _msgs.length - 1) && msg.createdAt
                            ? fmtTime(msg.createdAt, true) : ''}
                        </span>
                      </div>
                    </div>
                  )
                }

                if (isSystem) {
                  // [FIX 2026-04-28] 시스템 메시지 렌더링 추가 — 카톡식 가운데 정렬 알약
                  //   기존: return null 로 모든 시스템 메시지 숨김 (빈 화면 원인)
                  //   변경: 가운데 정렬된 작은 회색 알약 형태로 표시
                  //
                  // 단, 일부 가상 시스템 메시지는 인라인 액션(버튼) 이 필요한데,
                  // 그것들은 _preRequest / _blockedByOther 등의 플래그로 별도 처리됨.
                  // 여기선 일반 텍스트 시스템 메시지만 단순 표시.

                  // 빈 콘텐츠는 무시
                  if (!msg.content || !String(msg.content).trim()) return null

                  // [FIX 2026-04-29 v6] 시스템 메시지 위에도 날짜 구분선 표시
                  //   기존: 시스템 메시지는 일반 메시지 분기 이전에 return → 날짜 구분선 누락
                  //         → 첫 메시지가 시스템 메시지면(예: 1:1 수락) 날짜가 절대 안 보임
                  //   수정: 시스템 메시지 분기에서도 동일한 날짜 계산 + 구분선 렌더
                  const _msgDateRaw = msg.createdAt || (i === 0 ? new Date().toISOString() : '')
                  const _msgDate = _msgDateRaw ? new Date(_msgDateRaw).toDateString() : ''
                  const _prevMsg = _msgs[i - 1]
                  const _prevDate = _prevMsg?.createdAt ? new Date(_prevMsg.createdAt).toDateString() : ''
                  const _showDateSep = i === 0 || (_msgDate && _msgDate !== _prevDate)

                  return (
                    <div key={msg.id || i}>
                      {_showDateSep && _msgDateRaw && (
                        <div style={{ display:'flex', alignItems:'center', gap:8, margin:'10px 0 6px', width:'100%' }}>
                          <div style={{ flex:1, height:'.5px', background:'rgba(0,0,0,.12)' }}/>
                          <span style={{
                            fontSize:11, color:'#374151', whiteSpace:'nowrap', fontWeight:400,
                            padding:'3px 13px', borderRadius:20,
                            background:'rgba(0,0,0,.06)', border:'.5px solid rgba(0,0,0,.12)',
                          }}>
                            {fmtDateSep(_msgDateRaw)}
                          </span>
                          <div style={{ flex:1, height:'.5px', background:'rgba(0,0,0,.12)' }}/>
                        </div>
                      )}
                      <div style={{ display:'flex', justifyContent:'center', alignItems:'center', gap:6, margin:'10px 0 6px', width:'100%' }}>
                        {/* [FIX 2026-04-30 v12] 시스템 메시지 알약 배경 제거 — 배경/보더/패딩 없이 순수 텍스트만
                            시안 요청: "채팅창 시스템메시지는 배경없이 텍스트만 출력"
                            텍스트 색은 #6b7280 (한 톤 옅게) — 배경 없이도 보조 정보로 자연스럽게 인식되도록 */}
                        <span style={{
                          fontSize: 11.5,
                          color: '#6b7280',
                          whiteSpace: 'normal',
                          textAlign: 'center',
                          maxWidth: '75%',
                          lineHeight: 1.4,
                        }}>
                          {msg.content}
                        </span>
                        {/* [FIX 2026-04-29 v7] 시스템 메시지에도 시:분 표시
                            [FIX 2026-07-22] 가상 메시지라도 유효한 createdAt(에폭 0 제외)이면 시간 표시.
                            기존엔 _isVirtual 이면 무조건 숨겨, 1:1 요청 안내처럼 실제 시각을 가진
                            가상 시스템 메시지의 시간이 누락됐다. 에폭(1970) 근처만 '가짜'로 보고 숨긴다. */}
                        {msg.createdAt && new Date(msg.createdAt).getTime() > 86400000 && (
                          <span style={{
                            fontSize: 9.5, color: '#9ca3af', flexShrink: 0,
                            whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums',
                          }}>
                            {fmtTime(msg.createdAt, true)}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                }
                const isFile  = msg.type==='file' || msg.msg_type==='file'
                const isImage = isFile && /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(msg.fileName||'')
                // [CHANGE 2026-09-13] 최소 단위를 KB 로. 'B' 표기는 쓰지 않는다.
                //   1KB 미만은 0.1KB 로 바닥을 잡아 '0.0 KB' 가 나오지 않게 한다.
                const fmtSize = (b) => {
                  if (!b) return ''
                  if (b < 1024*1024) return Math.max(0.1, b/1024).toFixed(1) + ' KB'
                  return (b/(1024*1024)).toFixed(1) + ' MB'
                }
                // [v3 PATCH 2026-04-28] 절대 URL 보장 (브라우저 + Capacitor 앱 대응)
                // - 브라우저: /talk/uploads/... (현재 origin)
                // - Capacitor: https://talk.k-fs.co.kr:50443/talk/uploads/... (절대 URL)
                const _resolveUrl = (u) => {
                  if (!u) return '#'
                  if (u.startsWith('http')) return u
                  // /uploads/xxx → /talk/uploads/xxx (vite base path 보정)
                  let path = u.startsWith('/uploads/') ? '/talk' + u : u
                  // Capacitor 앱은 file:// 또는 capacitor://localhost 환경
                  // → 절대 URL 필요 (서버 도메인 prefix 추가)
                  try {
                    const isCapacitor = (typeof import.meta !== 'undefined' &&
                                         import.meta.env?.VITE_IS_CAPACITOR === 'true') ||
                                        (typeof window !== 'undefined' &&
                                         window.Capacitor?.isNativePlatform?.())
                    if (isCapacitor && path.startsWith('/')) {
                      return 'https://talk.k-fs.co.kr:50443' + path
                    }
                  } catch (e) { /* fallback to relative */ }
                  return path
                }
                const fileHref = _resolveUrl(msg.fileUrl)

                // 날짜 구분선 표시 여부
                // [FIX 2026-04-26] msg.createdAt 없을 때 fallback — 첫 메시지에 날짜 안 뜨는 문제 수정
                const msgDateRaw = msg.createdAt || (i === 0 ? new Date().toISOString() : '')
                const msgDate = msgDateRaw ? new Date(msgDateRaw).toDateString() : ''
                const prevMsg = _msgs[i - 1]  // [FIX] merged 배열 기준
                const prevDate = prevMsg?.createdAt ? new Date(prevMsg.createdAt).toDateString() : ''
                const showDateSep = i === 0 || (msgDate && msgDate !== prevDate)
                // 오전/오후 구분선: 같은 날 내에서 오전→오후 전환 시점
                const showAmPmSep = !showDateSep && msg.createdAt && prevMsg?.createdAt
                  && isAM(prevMsg.createdAt) && !isAM(msg.createdAt)

                // ── [NEW 2026-09-13] 첨부 일괄 다운로드 묶음 ──────────────
                //   기준: 같은 발신자 + 연속된 file 메시지 + 앞 파일과 5분 이내 + 2개 이상.
                //   사이에 텍스트/시스템 메시지가 끼면 묶음이 끊긴다.
                //   묶음의 '첫' 메시지에서만 바를 렌더한다.
                const _fileGroup = (() => {
                  // [CHANGE 2026-09-13] 묶음 = 프로필 블록.
                  //   화면에 보이는 덩어리(아바타·이름이 한 번만 나오는 범위)와 바가
                  //   항상 일치하도록 프로필과 같은 판정(발신자 + PROFILE_GAP)을 쓴다.
                  //   분 경계와 무관하므로 한 번에 올린 파일이 12:49→12:50 으로 넘어가도
                  //   한 묶음이다. 중간에 다른 사람 메시지가 끼면 끊긴다.
                  const isF = m => m && (m.type || m.msg_type) === 'file' && !m._uploadStatus
                  if (!isF(msg)) return null
                  const linked = (a, b) => isF(a) && isF(b)
                    && a.senderId === b.senderId
                    && _withinGap(a.createdAt, b.createdAt)
                  // 앞 메시지와 이어지면 '첫'이 아니다 → 렌더하지 않는다
                  if (linked(_msgs[i - 1], msg)) return null
                  const run = [msg]
                  for (let j = i + 1; j < _msgs.length; j++) {
                    if (!linked(run[run.length - 1], _msgs[j])) break
                    run.push(_msgs[j])
                  }
                  return run.length >= 2 ? run : null
                })()

                return (
                  <div key={msg.id||i}>
                    {/* 날짜 구분선 — 항상 전체 너비 */}
                    {showDateSep && msgDateRaw && (
                      <div style={{ display:'flex', alignItems:'center', gap:8, margin:'10px 0 6px', width:'100%' }}>
                        <div style={{ flex:1, height:'.5px', background:'rgba(0,0,0,.12)' }}/>
                        <span style={{
                          fontSize:11, color:'#374151', whiteSpace:'nowrap', fontWeight:400,
                          padding:'3px 13px', borderRadius:20,
                          background:'rgba(0,0,0,.06)', border:'.5px solid rgba(0,0,0,.12)',
                        }}>
                          {fmtDateSep(msgDateRaw)}
                        </span>
                        <div style={{ flex:1, height:'.5px', background:'rgba(0,0,0,.12)' }}/>
                      </div>
                    )}
                    {/* 오전/오후 구분선 — 항상 전체 너비 */}
                    {showAmPmSep && (
                      <div style={{ display:'flex', alignItems:'center', gap:6, margin:'6px 0 4px', width:'100%' }}>
                        <div style={{ flex:1, height:'.5px', background:'rgba(0,0,0,.08)' }}/>
                        <span style={{ fontSize:11, color:'#9ca3af', whiteSpace:'nowrap' }}>오후</span>
                        <div style={{ flex:1, height:'.5px', background:'rgba(0,0,0,.08)' }}/>
                      </div>
                    )}
                    {/* 메시지 행 */}
                    <div style={{ display:'flex', justifyContent: isMine?'flex-end':'flex-start', position:'relative',
                      WebkitTouchCallout:'none', WebkitUserSelect: isMobile ? 'none' : 'auto' }}

                      onMouseEnter={isMobile ? undefined : e => {
                        const t = e.currentTarget.querySelector('.msg-time')
                        const a = e.currentTarget.querySelector('.msg-hover-actions')
                        if (t) t.style.display = 'none'
                        if (a) a.style.display = 'flex'
                      }}
                      onMouseLeave={isMobile ? undefined : e => {
                        const t = e.currentTarget.querySelector('.msg-time')
                        const a = e.currentTarget.querySelector('.msg-hover-actions')
                        // [FIX 2026-09-15] '' 로 지우면 React 가 준 display:flex 까지 날아가
                        //   기본값 inline 으로 돌아간다 → '수정됨'이 시간 옆에 붙어버린다.
                        //   [경고] 여기는 반드시 'flex' 로 되돌릴 것.
                        if (t) t.style.display = 'flex'
                        if (a) a.style.display = 'none'
                      }}
                      onTouchStart={e => {
                        const el = e.currentTarget
                        const rect = el.getBoundingClientRect()
                        el._lpTimer = setTimeout(() => {
                          try { navigator.vibrate?.(20) } catch {}
                          // [v3 PATCH] 메뉴 row 계산 — 카톡식 풀 메뉴
                          // 이모지 반응 (헤더) + 복사(텍스트) + 전달 + 검색 + 상세 + 삭제(내거)
                          const W = 240
                          const isText = !isFile && !isImage
                          const reactionRowH = 56  // 이모지 행 높이
                          const menuRows = (isText ? 1 : 0)     // 복사 (텍스트만)
                                         + 1                    // 전달 (항상)
                                         + 1                    // 채팅방 검색
                                         + 1                    // 상세 정보
                                         + (isMine ? 1 : 0)     // 삭제
                          const H = reactionRowH + 48 * menuRows + 16
                          const below = rect.bottom + H + 10 < window.innerHeight
                          const top  = below ? rect.bottom + 6 : rect.top - H - 6
                          const left = Math.min(Math.max(rect.left + rect.width/2 - W/2, 8),
                                                window.innerWidth - W - 8)
                          setLongPressMenu({ msg, roomId, fileHref, isMine, isFile, isImage, isText, top, left })
                        }, 500)
                      }}
                      onTouchEnd={e => clearTimeout(e.currentTarget._lpTimer)}
                      onTouchMove={e => clearTimeout(e.currentTarget._lpTimer)}
                      onContextMenu={isMobile ? e => e.preventDefault() : undefined}>
                  <div style={{ display:'flex',
                    flexDirection: isMine?'row-reverse':'row',
                    alignItems:'stretch', gap:5,
                    /* [FIX 2026-04-26] 말풍선 max 폭 — hover 액션 2개(전달+삭제, 약 80px) 공간 확보
                       (다운로드는 풍선 우측 상단 오버레이로 분리됨) */
                    maxWidth:`calc(100% - ${isMobile?56:72}px)`, minWidth:0,
                    outline: isMatch?'2px solid var(--accent)':'none',
                    outlineOffset:3, borderRadius:isMatch?10:0 }}>
                  {!isMine && (
                    sameAsPrev
                      ? <div style={{ width:32, flexShrink:0 }}/>
                      : <div style={{ alignSelf:'flex-start' }}><AvatarCol/></div>
                  )}
                  <div style={{ display:'flex', flexDirection:'column',
                    alignItems: isMine?'flex-end':'flex-start', gap:2,
                    minWidth:0, position:'relative',
                  }}>
                    {/* 이름: 연속 발신자 첫 메시지만 */}
                    {!isMine && !sameAsPrev && <SenderName/>}
                    {/* [NEW 2026-09-13] 첨부 일괄 다운로드 바 — 묶음 첫 파일 바로 위,
                        이름 헤더 아래의 버블 컬럼 안에 둔다(버블과 좌측 정렬이 맞는다). */}
                    {_fileGroup && (
                      <FileGroupBar files={_fileGroup} roomId={roomId} isMine={isMine} />
                    )}
                    {isImage ? (
                      /* [UPDATED 2026-04-24] 이미지 hover 시 다운로드 + 삭제 오버레이 */
                      <ImageBubble
                        msg={msg}
                        isMine={isMine}
                        resolveUrl={_resolveUrl}
                        onPreview={(m, u) => setImagePreview({ msg: m, url: u })}
                        onDelete={() => {
                          setCfwConfirm({
                            kind: 'delete-image',
                            onConfirm: async () => {
                              try {
                                await http.delete('/messages/' + msg.id)
                                // [CHANGE 2026-06-23] filter 제거 → isDeleted 마킹으로 교체
                                setMessages(prev => prev.map(m => m.id === msg.id ? { ...m, isDeleted: true } : m))
                                window.dispatchEvent(new CustomEvent('at:msgDeleted', {
                                  detail: { msgId: msg.id, roomId, sourceWinId: winIdRef.current }
                                }))
                              } catch(err) {
                                window.dispatchEvent(new CustomEvent('at:toast', {
                                  detail:{ msg: err?.message || '삭제 실패', type:'error' }
                                }))
                              }
                            }
                          })
                        }}
                      />
                    ) : isFile ? (() => {
                      /* 파일 버블 — 파일타입별 컬러 아이콘 */
                      const _ext = (msg.fileName||'').split('.').pop().toLowerCase()
                      const _iconColor = getFileIconColor(_ext)
                      const _extLabel = _ext.toUpperCase()
                      return (
                      <div style={{ position:'relative', display:'inline-flex', maxWidth:340 }}>
                      {/* [CHANGE 2026-12-05] 브라우저: 말풍선을 누르면 바로 미리보기 창('열기' 링크 삭제) */}
                      <FilePreviewTrigger msg={msg} href={fileHref} style={{
                          display:'flex', alignItems:'center', gap:10,
                          padding:'9px 10px 9px 9px',
                          paddingRight: 36,
                          borderRadius: isMine?'14px 4px 14px 14px':'4px 14px 14px 14px',
                          background: isMine ? 'var(--accent-light)' : '#ffffff',
                          border: isMine ? '1px solid rgba(0,0,0,0.05)' : '0.5px solid #9ca3af',
                          maxWidth:'100%', minWidth:240,
                        }}>
                        {/* 파일 타입 컬러 아이콘 */}
                        <div style={{
                          width:38, height:44, borderRadius:6, flexShrink:0,
                          background: _iconColor,
                          display:'flex', flexDirection:'column',
                          alignItems:'center', justifyContent:'center', gap:1,
                        }}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                            stroke="rgba(255,255,255,0.9)" strokeWidth="1.8" strokeLinecap="round">
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                            <polyline points="14 2 14 8 20 8"/>
                          </svg>
                          <span style={{ fontSize:8, color:'#fff', fontWeight:400, letterSpacing:.5 }}>{_extLabel}</span>
                        </div>
                        {/* 파일 정보 */}
                        <div style={{ minWidth:0, flex:1 }}>
                          <div style={{
                            fontSize:12, fontWeight:400,
                            color: '#1c1c1e',
                            overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
                          }}>{msg.fileName || msg.content}</div>
                          <div style={{
                            fontSize:10, marginTop:2,
                            color: 'var(--text-3)',
                          }}>{fmtSize(msg.fileSize)}</div>
                          {/* [NEW 2026-12-01] 열기 — 데스크톱 앱: 파일 열기·폴더 열기 (브라우저는 말풍선 클릭 미리보기) */}
                          <FileOpenLinks msg={msg} href={fileHref} />
                          {msg.caption && (
                            <div style={{
                              fontSize:11, marginTop:4, paddingTop:4,
                              borderTop: '1px solid var(--border)',
                              color: 'var(--text-1)',
                              whiteSpace:'normal', wordBreak:'break-word',
                            }}>{msg.caption}</div>
                          )}
                        </div>
                      </FilePreviewTrigger>
                      {/* [NEW 2026-04-26] 다운로드 오버레이 — 파일 풍선 우측 상단 항상 표시 */}
                      {fileHref && (
                        <a href={fileHref} download={msg.fileName} target="_blank" rel="noreferrer" title="다운로드"
                          onClick={e => {
                            e.stopPropagation()
                            // [NEW 2026-12-01] 데스크톱 앱 — 앱이 받아 저장해야 '파일 열기 · 폴더 열기' 가능
                            if (isDesktopFiles() && msg.id) {
                              e.preventDefault()
                              desktopDownload(msg.id, fileHref, msg.fileName).then(ok => { if (!ok) toastOpenError({ error: 'download' }) })
                            }
                          }}
                          style={{ position:'absolute', top:6, right:6,
                            width:24, height:24, borderRadius:'50%',
                            background:'#e5e7eb',
                            border:'0.5px solid #d1d5db',
                            display:'flex', alignItems:'center', justifyContent:'center',
                            textDecoration:'none',
                            color:'#4b5563',
                            cursor:'pointer',
                            transition:'background-color .12s, border-color .12s, color .12s' }}
                          onMouseEnter={e => { e.currentTarget.style.background='#d1d5db'; e.currentTarget.style.borderColor='#9ca3af'; e.currentTarget.style.color='#1f2937' }}
                          onMouseLeave={e => { e.currentTarget.style.background='#e5e7eb'; e.currentTarget.style.borderColor='#d1d5db'; e.currentTarget.style.color='#4b5563' }}>
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                            <polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
                          </svg>
                        </a>
                      )}
                      </div>
                      )
                    })() : (() => {
                      // 봇 메시지 여부 — 다중 조건으로 감지
                      const _senderUser = users?.find(u => u.id === msg.senderId)
                      // 봇 메시지 감지 — email 기준 (서버 판단) + senderName 폴백
                      const isBotMsg = !isMine && (
                        isBotRoom ||
                        liveRoom?.isBotRoom === true ||
                        _senderUser?.email === 'alimtalk@system.talk' ||
                        msg.senderName === '에셋톡 알림' ||
                        msg.senderName === '알림톡'
                      )

                      if (isBotMsg) {
                        // ── 알림봇 카드 — [LINK:url|label] 마커 파싱 + 시스템 카드 스타일
                        const linkMatch = (msg.content || '').match(/\[LINK:([^|\]]+)\|([^\]]+)\]/)
                        const linkUrl   = linkMatch?.[1]?.trim() || ''
                        const linkLabel = linkMatch?.[2]?.trim() || ''
                        // [FIX 2026-07-10] ERP 발신 알림의 링크 라벨은 'ERP바로가기'로 통일.
                        const linkLabelShown = (/ERP/.test(msg.senderName || '') && linkLabel) ? 'ERP바로가기' : linkLabel
                        const pureContent = (msg.content || '').replace(/\[LINK:[^\]]+\]/g, '').trim()
                        // [2026-07-02] 카테고리 배지 판별 = 첫 줄이 지정 라벨과 일치할 때만 배지로 분리.
                        //   일치 시: 첫 줄=배지 / 둘째 줄=제목 / 나머지=본문.  불일치 시: 첫 줄=제목 / 나머지=본문.
                        const CARD_CATEGORIES = ['결제완료', '승인신청', '결제문서', '기타']
                        const _lines = pureContent.split('\n').map(l => l.trim()).filter(Boolean)
                        const hasCategory  = _lines.length >= 2 && CARD_CATEGORIES.includes(_lines[0])
                        const cardCategory = hasCategory ? _lines[0] : ''
                        const cardTitle    = hasCategory ? (_lines[1] || '') : (_lines[0] || '')
                        const cardBody     = (hasCategory ? _lines.slice(2) : _lines.slice(1)).join('\n')
                        return (
                          <div key={msg.id||i} style={{
                            alignSelf:'stretch', margin:'4px 0',
                            width:300, maxWidth:'100%', boxSizing:'border-box',
                            background:'rgba(38,93,166,0.05)',
                            border:'0.5px solid rgba(38,93,166,0.18)',
                            borderRadius:'12px',
                            padding:'11px 14px',
                            display:'flex', alignItems:'flex-start', gap:11,
                          }}>
                            {/* 알림봇 아이콘 */}
                            <div style={{
                              width:38, height:38, borderRadius:9, flexShrink:0,
                              background:'rgba(38,93,166,0.1)',
                              display:'flex', alignItems:'center', justifyContent:'center',
                            }}>
                              {msg.senderAvatar?.startsWith('data:image') ? (
                                <img src={msg.senderAvatar} alt=""
                                  style={{ width:38, height:38, borderRadius:9, objectFit:'cover' }}/>
                              ) : (
                                <svg width="19" height="19" viewBox="0 0 24 24" fill="none"
                                  stroke="#265DA6" strokeWidth="2" strokeLinecap="round">
                                  <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
                                  <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                                </svg>
                              )}
                            </div>
                            {/* 카드 내용 */}
                            <div style={{ flex:1, minWidth:0 }}>
                              <div style={{ display:'flex', alignItems:'center', gap:5, marginBottom:3 }}>
                                {/* [CHANGE 2026-07-14] senderName → '방 이름'.
                                    기존: 발신 계정 username 이 도메인(erp.k-fs.co.kr)이라 카드에 그대로 노출됐다. */}
                                <span style={{ fontSize:10.5, fontWeight:400, color:'#265DA6' }}>
                                  {liveRoom?.name || room?.name || msg.senderName || '에셋톡 알림'}
                                </span>
                                <span style={{ fontSize:10, color:'var(--text-4)' }}>
                                  {msg.createdAt ? new Date(msg.createdAt)
                                    .toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'}) : ''}
                                </span>
                              </div>
                              {cardCategory && (
                                <div style={{
                                  display:'inline-block', marginBottom:6,
                                  padding:'2px 9px', borderRadius:6,
                                  background:'rgba(38,93,166,0.12)', color:'#265DA6',
                                  fontSize:11, fontWeight:600, lineHeight:1.4,
                                }}>
                                  {cardCategory}
                                </div>
                              )}
                              {cardTitle && (
                                <div style={{
                                  fontSize:14, fontWeight:700, color:'var(--text-1)',
                                  marginBottom: cardBody ? 5 : 0, lineHeight:1.4,
                                }}>
                                  {cardTitle}
                                </div>
                              )}
                              {cardBody && (
                                <div style={{
                                  fontSize:13, lineHeight:1.75, color:'var(--text-2)',
                                  whiteSpace:'normal', wordBreak:'break-word',
                                }}>
                                  {cardBody}
                                </div>
                              )}
                              {linkUrl && linkLabel && (
                                <a href={linkUrl} target="_blank" rel="noopener noreferrer"
                                  style={{
                                    display:'block', marginTop:9, padding:'7px 12px',
                                    borderRadius:7, background:'#265DA6', color:'#fff',
                                    fontSize:12, fontWeight:400, textDecoration:'none',
                                    textAlign:'center',
                                  }}
                                  onClick={e => e.stopPropagation()}>
                                  {linkLabelShown}
                                </a>
                              )}
                            </div>
                          </div>
                        )
                      }

                                            // ── 일반 텍스트 말풍선 ──
                      // [NEW 2026-09-15] 편집 중이면 같은 자리에 입력 박스를 띄운다.
                      if (editingMsg?.id === msg.id) {
                        return (
                          <div style={{ position:'relative', display:'inline-block', maxWidth:'100%',
                            width: isMobile ? 240 : 320, background:'#ffffff',
                            border:'1px solid var(--accent)', boxShadow:'0 1px 2px rgba(0,0,0,0.05)',
                            borderRadius: isMine ? '14px 4px 14px 14px' : '4px 14px 14px 14px',
                            padding:'8px 10px', textAlign:'left' }}>
                            <textarea
                              autoFocus
                              value={editingMsg.draft}
                              onChange={e => setEditingMsg(v => ({ ...v, draft: e.target.value }))}
                              onKeyDown={e => {
                                if (e.key === 'Escape') { e.preventDefault(); setEditingMsg(null) }
                                // Enter 저장 / Shift+Enter 줄바꿈 — 입력창과 동일 규약
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault(); saveEdit(msg, editingMsg.draft)
                                }
                              }}
                              rows={Math.min(8, Math.max(1, String(editingMsg.draft).split('\n').length))}
                              style={{ width:'100%', border:'none', outline:'none', resize:'none',
                                fontSize:13, lineHeight:1.5, color:'#1c1c1e', background:'transparent',
                                fontFamily:'inherit', padding:'2px 2px 6px' }}/>
                            <div style={{ display:'flex', alignItems:'center', justifyContent:'flex-end',
                              gap:8, borderTop:'.5px solid #e5e7eb', paddingTop:6 }}>
                              <span style={{ fontSize:11, color:'#9ca3af', marginRight:'auto' }}>Esc 취소 · Enter 저장</span>
                              <button onClick={() => setEditingMsg(null)}
                                style={{ fontSize:12, padding:'3px 10px', borderRadius:6, cursor:'pointer',
                                  border:'.5px solid #d1d5db', background:'#fff', color:'#374151', fontFamily:'inherit' }}>
                                취소
                              </button>
                              <button onClick={() => saveEdit(msg, editingMsg.draft)}
                                style={{ fontSize:12, padding:'4px 11px', borderRadius:6, cursor:'pointer',
                                  border:'none', background:'var(--accent)', color:'#fff', fontFamily:'inherit' }}>
                                저장
                              </button>
                            </div>
                          </div>
                        )
                      }
                      return (
                        <div style={{ position:'relative', display:'inline-block', maxWidth:'100%' }}>
                          <div
                            className="at-msg-text"   /* [FIX 2026-11-24] 링크 포함 드래그 선택·복사 허용 (index.css) */
                            onClick={(e) => {
                              // [FIX 2026-05-08 v6 Phase 2] >>강의입장<< 링크 클릭 위임
                              //   dangerouslySetInnerHTML 내의 <a class="at-lecture-link"> 클릭 → 강의 입장
                              //   closest() 사용 — 자식 텍스트 노드 클릭도 캡처
                              const link = e.target?.closest?.('.at-lecture-link')
                              if (link) {
                                e.preventDefault()
                                e.stopPropagation()
                                console.log('[🎓 강의실 입장 링크 클릭]', { roomId })
                                // [FIX 2026-05-08 v6] handleVideoCall 은 IIFE 내부 변수라 접근 불가
                                //   → 인라인으로 동일 로직 (videoCallOpen 토글 + activeCallRoomId 설정)
                                if (!videoCallOpen) {
                                  setVideoCallOpen(true)
                                  setVideoCallInline(false)
                                  setActiveCallRoomId(roomId)
                                }
                              }
                            }}
                            style={{
                            padding:'8px 12px', fontSize:13,
                            lineHeight:1.5, wordBreak:'break-word', whiteSpace:'pre-wrap',
                            background: isMine ? 'var(--accent-light)' : '#ffffff',
                            color: '#1c1c1e',
                            border: isMine ? '1px solid rgba(0,0,0,0.05)' : '0.5px solid #9ca3af',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                            // [CHANGE 2026-07-05] 옅은 테마 틴트 + 검정 폰트 + 방향 꼬리
                            borderRadius: isMine ? '14px 4px 14px 14px' : '4px 14px 14px 14px',
                          }} dangerouslySetInnerHTML={{ __html: renderMsgHtml(msg.content, searchQ || msgHighlight) }}/>
                        </div>
                      )
                    })()}
                  {/* meta: 버블 컬럼 내부 absolute - 발신=버블좌측, 수신=버블우측 */}
                  <div className="msg-meta" style={{
                    position:'absolute',
                    top:0, bottom:0,
                    right: isMine ? '100%' : 'auto',
                    left: isMine ? 'auto' : '100%',
                    display:'flex', flexDirection:'column',
                    alignItems: isMine ? 'flex-end' : 'flex-start',
                    justifyContent:'space-between',
                    width: isMobile ? 36 : 52,
                    paddingRight: isMine ? 4 : 0,
                    paddingLeft: isMine ? 0 : 4,
                  }}>
                    {/* 상단 고정: 안읽음 수 (항상 공간 차지 — visibility로 토글) */}
                    <span style={{ fontSize:11, color:'#f59e0b', fontWeight:700, lineHeight:1,
                      whiteSpace:'nowrap', alignSelf: isMine ? 'flex-end' : 'flex-start',
                      visibility: (isMine && unreadLeft != null && unreadLeft > 0) ? 'visible' : 'hidden' }}>
                      {unreadLeft || 0}
                    </span>
                    {/* 하단: 시간 + hover 액션 (같은 공간, 겹쳐서 흔들림 없음) */}
                    <div style={{ position:'relative', height:28,
                      display:'flex', alignItems:'flex-end',
                      justifyContent: isMine ? 'flex-end' : 'flex-start' }}>
                      <span className="msg-time" style={{
                        fontSize:11, color:'var(--text-3,#9ca3af)', whiteSpace:'nowrap', lineHeight:1.35,
                        position:'absolute', bottom:0,
                        display:'flex', flexDirection:'column',
                        alignItems: isMine ? 'flex-end' : 'flex-start',
                        right: isMine ? 0 : 'auto', left: isMine ? 'auto' : 0,
                      }}>
                        {/* [NEW 2026-09-15] 편집된 메시지 표시 — 작성일시 바로 위, 시간 기준 우측정렬 */}
                        {msg.editedAt && !msg.isDeleted && (
                          <span style={{ fontSize:10, color:'var(--accent)', alignSelf:'flex-end' }}
                            title={`수정: ${new Date(msg.editedAt).toLocaleString('ko-KR')}`}>수정됨</span>
                        )}
                        <span>{(!sameAsNext || i === _msgs.length - 1) && msg.createdAt ? fmtTime(msg.createdAt, true) : ''}</span>
                      </span>
                    {!isMobile && (
                      <div className="msg-hover-actions" style={{ display:'none', gap:4,
                        position:'absolute', bottom:0,
                        right: isMine ? 0 : 'auto', left: isMine ? 'auto' : 0 }}>
                        <button title="답장"
                          onClick={e => { e.stopPropagation()
                            window.dispatchEvent(new CustomEvent('at:replyMsg',{detail:{msg, roomId}})) }}
                          style={{ width:28, height:28, borderRadius:'50%',
                            border:'0.5px solid #d1d5db', background:'#ffffff',
                            display:'flex', alignItems:'center', justifyContent:'center',
                            cursor:'pointer', padding:0, color:'#374151',
                            transition:'background-color .12s, border-color .12s, color .12s' }}
                          onMouseEnter={ev=>{ev.currentTarget.style.background='#eff6ff';ev.currentTarget.style.borderColor='#93c5fd';ev.currentTarget.style.color='#2563eb'}}
                          onMouseLeave={ev=>{ev.currentTarget.style.background='#ffffff';ev.currentTarget.style.borderColor='#d1d5db';ev.currentTarget.style.color='#374151'}}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                            <polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>
                          </svg>
                        </button>
                        <button title="전달"
                          onClick={e => { e.stopPropagation()
                            window.dispatchEvent(new CustomEvent('at:forwardMsg',{detail:{msg, targetRoomId: roomId}})) }}
                          style={{ width:28, height:28, borderRadius:'50%',
                            border:'0.5px solid #d1d5db', background:'#ffffff',
                            display:'flex', alignItems:'center', justifyContent:'center',
                            cursor:'pointer', padding:0, color:'#374151',
                            transition:'background-color .12s, border-color .12s, color .12s' }}
                          onMouseEnter={ev=>{ev.currentTarget.style.background='#f3f4f6';ev.currentTarget.style.borderColor='#9ca3af';ev.currentTarget.style.color='#0f172a'}}
                          onMouseLeave={ev=>{ev.currentTarget.style.background='#ffffff';ev.currentTarget.style.borderColor='#d1d5db';ev.currentTarget.style.color='#374151'}}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                            <polyline points="15 17 20 12 15 7"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/>
                          </svg>
                        </button>
                        {/* [NEW 2026-11-24] 복사 — 텍스트 메시지 (내/상대 말풍선 공통) */}
                        {!msg.isDeleted && (msg.type || msg.msg_type) === 'text' && (
                          <button title="복사"
                            onClick={e => { e.stopPropagation(); copyPlainText(msg.content) }}
                            style={{ width:28, height:28, borderRadius:'50%',
                              border:'0.5px solid #d1d5db', background:'#ffffff',
                              display:'flex', alignItems:'center', justifyContent:'center',
                              cursor:'pointer', padding:0, color:'#374151',
                              transition:'background-color .12s, border-color .12s, color .12s' }}
                            onMouseEnter={ev=>{ev.currentTarget.style.background='#eff6ff';ev.currentTarget.style.borderColor='#93c5fd';ev.currentTarget.style.color='#2563eb'}}
                            onMouseLeave={ev=>{ev.currentTarget.style.background='#ffffff';ev.currentTarget.style.borderColor='#d1d5db';ev.currentTarget.style.color='#374151'}}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
                              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                            </svg>
                          </button>
                        )}
                        {/* [REMOVED 2026-04-26] 다운로드 — 이미지/파일 풍선 우측 상단 오버레이로 이동 */}
                        {/* [NEW 2026-09-15] 편집 — 내가 보낸 텍스트 메시지만 (파일/이미지/삭제건 제외) */}
                        {isMine && !msg.isDeleted && (msg.type || msg.msg_type) === 'text' && (
                          <button title="편집"
                            onClick={e => { e.stopPropagation()
                              setEditingMsg({ id: msg.id, draft: msg.content || '' }) }}
                            style={{ width:28, height:28, borderRadius:'50%',
                              border:'0.5px solid #d1d5db', background:'#ffffff',
                              display:'flex', alignItems:'center', justifyContent:'center',
                              cursor:'pointer', padding:0, color:'#374151',
                              transition:'background-color .12s, border-color .12s, color .12s' }}
                            onMouseEnter={ev=>{ev.currentTarget.style.background='#eff6ff';ev.currentTarget.style.borderColor='#93c5fd';ev.currentTarget.style.color='#2563eb'}}
                            onMouseLeave={ev=>{ev.currentTarget.style.background='#ffffff';ev.currentTarget.style.borderColor='#d1d5db';ev.currentTarget.style.color='#374151'}}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M12 20h9"/>
                              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>
                            </svg>
                          </button>
                        )}
                        {isMine && (
                          <button title="삭제"
                            onClick={e => { e.stopPropagation()
                              setCfwConfirm({
                                kind: 'delete-msg',
                                onConfirm: async () => {
                                  try {
                                    const http2 = (await import('./../../api')).default
                                    await http2.delete('/messages/'+msg.id)
                                    // [CHANGE 2026-06-23] filter 제거 → isDeleted 마킹
                                    setMessages(prev=>prev.map(m=>m.id===msg.id ? {...m,isDeleted:true} : m))
                                    window.dispatchEvent(new CustomEvent('at:msgDeleted',
                                      {detail:{msgId:msg.id, roomId, sourceWinId: winIdRef.current}}))
                                  } catch {
                                    window.dispatchEvent(new CustomEvent('at:toast',{detail:{msg:'삭제 실패',type:'error'}}))
                                  }
                                }
                              })
                            }}
                            style={{ width:28, height:28, borderRadius:'50%',
                              border:'0.5px solid #d1d5db', background:'#ffffff',
                              display:'flex', alignItems:'center', justifyContent:'center',
                              cursor:'pointer', padding:0, color:'#374151',
                              transition:'background-color .12s, border-color .12s, color .12s' }}
                            onMouseEnter={ev=>{ev.currentTarget.style.background='#fff5f5';ev.currentTarget.style.borderColor='#fecaca';ev.currentTarget.style.color='#dc2626'}}
                            onMouseLeave={ev=>{ev.currentTarget.style.background='#ffffff';ev.currentTarget.style.borderColor='#d1d5db';ev.currentTarget.style.color='#374151'}}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                              <polyline points="3 6 5 6 21 6"/>
                              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                            </svg>
                          </button>
                        )}
                      </div>
                    )}
                    </div>  {/* 하단 시간+액션 컨테이너 닫기 */}
                  </div>
                  </div>  {/* row-reverse 닫기 */}
                  </div>
                  </div>
                  </div>
                )
              })}
              {/* [NEW 2026-06-05] 상대방 입력 중 표시 — 점 애니메이션만 (이름 없음) */}
              {(() => {
                const _tm = typingUsers?.get?.(liveRoom?.id)
                const _names = _tm ? [..._tm.entries()].filter(([uid]) => String(uid) !== String(_meId)) : []
                if (_names.length === 0) return null
                return (
                  <div style={{ display:'flex', alignItems:'center', gap:8, padding:'4px 2px', marginTop:4 }}>
                    <div style={{ display:'inline-flex', gap:3, padding:'11px 13px',
                      background:'var(--bg-surface,#fff)', borderRadius:'4px 12px 12px 12px',
                      boxShadow:'0 1px 3px rgba(0,0,0,0.08)' }}>
                      {[0,1,2].map(i => (
                        <span key={i} style={{ width:6, height:6, borderRadius:'50%',
                          background:'var(--text-4,#88A4C4)', display:'inline-block',
                          animation:'at-typing 1.1s ease-in-out infinite', animationDelay:`${i*0.2}s` }} />
                      ))}
                    </div>
                    <style>{`@keyframes at-typing{0%,100%{opacity:.3}50%{opacity:.8}}`}</style>
                  </div>
                )
              })()}
              <div ref={bottomRef}/>
              {/* [NEW 2026-10-01] 하단 레이어 — 맨 아래로 버튼 · 새 메시지 수 · 미리보기 */}
              <div style={{ position:'sticky', bottom:0, height:0, zIndex:6, flexShrink:0 }}>
                {scrollUi.bottom && newBelowLast && (
                  <div onClick={e => { e.stopPropagation(); jumpToBottom() }}
                    style={{ position:'absolute', bottom:6, left:0, right:46, padding:'7px 10px', borderRadius:10,
                      background:'var(--bg-card, #fff)', border:'0.5px solid var(--border-s, #d1d5db)',
                      boxShadow:'0 2px 6px rgba(0,0,0,.08)', fontSize:12, cursor:'pointer',
                      whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', color:'var(--text-1, #222)' }}>
                    <b style={{ fontWeight:500, marginRight:6 }}>{newBelowLast.senderName || ''}</b>
                    {(newBelowLast.type || newBelowLast.msg_type) === 'text' || !(newBelowLast.type || newBelowLast.msg_type)
                      ? String(newBelowLast.content || '')
                      : (newBelowLast.fileName || '새 메시지')}
                  </div>
                )}
                {scrollUi.bottom && (
                  <button type="button" title="맨 아래로" aria-label="맨 아래로"
                    onClick={e => { e.stopPropagation(); jumpToBottom() }}
                    style={{ position:'absolute', bottom:4, right:2, width:34, height:34, borderRadius:'50%',
                      border:'0.5px solid var(--border-s, #d1d5db)', background:'var(--bg-card, #fff)',
                      boxShadow:'0 2px 6px rgba(0,0,0,.12)', cursor:'pointer', display:'flex',
                      alignItems:'center', justifyContent:'center', color:'var(--text-2, #555)', padding:0 }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                    {newBelow > 0 && (
                      <span style={{ position:'absolute', top:-6, right:-6, minWidth:16, padding:'1px 5px',
                        borderRadius:9, background:'var(--accent, #1E3A8A)', color:'#fff', fontSize:10,
                        fontWeight:600, lineHeight:'14px' }}>{newBelow > 999 ? '999+' : newBelow}</span>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* 입력창 */}
            <FloatInputBar room={liveRoom} isBotRoom={isBotRoom} />
          </>
          </div>

          {/* ── 대화창관리 우측 패널 ── */}
          {singleMode && showRightPanel && (() => {
            // [SYNC FIX Step6] 모든 멤버 ID를 String으로 정규화
            // liveRoom.members가 숫자 배열인 경우 onlineUsers.has()/users.find()에서 타입 불일치 → '?' 표시 버그
            const panelMembers  = (liveRoom?.members || []).map(id => String(id))
            const onlineList    = panelMembers.filter(id => onlineUsers?.has?.(String(id)))
            const offlineList   = panelMembers.filter(id => !onlineUsers?.has?.(String(id)))
            // [FIX] API 직접 조회한 panelInvites 사용 (store는 수신 초대만 포함)
            // [FIX] pending 상태 — status 없는 경우도 포함, 완료/거절/만료만 제외
            const DONE_STATUSES = ['used','joined','accepted','signup_approved','approved','rejected','expired','withdrawn','cancelled']
            const pendingList = panelInvites.filter(i => !DONE_STATUSES.includes(i.status))
            const ownerId_      = liveRoom?.ownerId || liveRoom?.created_by
            const roomCreated   = liveRoom?.createdAt || liveRoom?.created_at
            const fmtStartDate  = iso => { if(!iso) return null; const d=new Date(iso); return `${d.getFullYear()}년 ${d.getMonth()+1}월 ${d.getDate()}일에 대화 시작됨` }

            // 초대 취소
            const cancelInvite = (inv) => {
              setCfwConfirm({ kind: 'panel-cancelInvite', invId: inv.id, name: inv.inviteeName||'멤버' })
            }

            // [FIX] 내보내기 (방장 전용)
            const kickMember = (memberId, memberName) => {
              console.log('[kickMember] memberId:', memberId, 'name:', memberName, 'roomId:', roomId)
              setCfwConfirm({ kind: 'panel-kick', uid: String(memberId), name: memberName, roomId: String(roomId) })
            }

            // MemberRow - Avatar 동기화 + 방장 표시
            // [SYNC FIX Step5+6] Avatar 컴포넌트로 교체 — patchUser() 후 즉시 re-render
            // [Step6] ID 타입 정규화 — String() 통일로 숫자/문자열 혼재 시 find()/has() 불일치 해결
            // [Step7+8] store.users에 자신 없을 때 store.user 폴백 + getState()로 최신값 보장
            // [테마 통일] 멤버 행 — 헤더와 동일하게 테마 토큰 사용 (라이트/다크 자동)
            const renderMRow = (id, isLast = false) => {
              const sid      = String(id)
              const _me      = user || useStore.getState().user
              const isMe     = !!_me?.id && sid === String(_me.id)
              const u        = users?.find(u => String(u.id) === sid) || (isMe ? _me : null)
              const name     = u?.username || u?.displayName || u?.name
                            || (isMe ? (_me?.username || _me?.displayName || '나') : '(알 수 없음)')
              const isOwn    = sid === String(ownerId_)
              const isOn     = isMe || onlineUsers?.has?.(sid)
              const avatarUser = u || { id: sid, username: name }
              return (
                <div key={id}
                  style={{ display:'flex', alignItems:'center', gap:8, padding:'7px 2px',
                    cursor: isMe ? 'default' : 'pointer', borderRadius:6 }}
                  onMouseEnter={e=>e.currentTarget.style.background='var(--list-hover-bg)'}
                  onMouseLeave={e=>e.currentTarget.style.background='none'}
                  onClick={() => { if (isMe || !u) return
                    window.dispatchEvent(new CustomEvent('at:showProfile', { detail: { user: u } })) }}>
                  <div style={{ position:'relative', flexShrink:0 }}>
                    <Avatar user={avatarUser} size={7.5} rounded="circle" forceOnline={isOn} />
                    <span style={{ position:'absolute', bottom:-1, right:-1,
                      width:9, height:9, borderRadius:'50%',
                      background: isOn ? '#22c55e' : '#9ca3af',
                      border:'1.5px solid var(--bg-surface)' }}/>
                  </div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:12, color:'var(--text-1)', fontWeight:isMe?600:400,
                      overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', display:'flex', alignItems:'center', gap:4 }}>
                      {name}{isMe?' (나)':''}
                      {isOwn && <span style={{ fontSize:9, padding:'1px 4px', borderRadius:3, background:'var(--accent-light)', color:'var(--accent)', fontWeight:600, flexShrink:0 }}>방장</span>}
                    </div>
                    {u?.tenantName && <div style={{ fontSize:10, color:'var(--text-3)', marginTop:1 }}>{u.tenantName}</div>}
                  </div>
                  {!isMe && !isOwn && isOwner && (
                    <button title="내보내기"
                      onClick={e=>{ e.stopPropagation(); kickMember(sid, name) }}
                      style={{ width:22, height:22, borderRadius:5, border:'none',
                        background:'rgba(234,179,8,0.14)', color:'#b45309',
                        cursor:'pointer', display:'flex', alignItems:'center',
                        justifyContent:'center', flexShrink:0 }}
                      onMouseEnter={e=>{ e.currentTarget.style.background='rgba(234,179,8,0.24)' }}
                      onMouseLeave={e=>{ e.currentTarget.style.background='rgba(234,179,8,0.14)' }}>
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                        <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>
                        <polyline points="10 17 15 12 10 7"/>
                        <line x1="3" y1="12" x2="15" y2="12"/>
                      </svg>
                    </button>
                  )}
                </div>
              )
            }

            // [아코디언] 펼침 토글 (한 번에 하나)
            const toggleAcc = (k) => setPanelAcc(p => p === k ? null : k)

            return (
            <div style={{
              ...(isMobile
                ? { position:'absolute', top:0, left:0, right:0, bottom:0, width:'100%', zIndex:20, borderLeft:'none' }
                : { width:300, flexShrink:0, borderLeft:'.5px solid var(--border-s)' }),
              /* [FIX 2026-07-01] 헤더 배경(--accent-light)과 동일하게 */
              background:'var(--bg-panel)', display:'flex', flexDirection:'column', overflow:'hidden', height:'100%' }}>
              {/* [요청 2026-06-05] 패널 상단 스트립 제거 — 헤더가 행 위에서 전체폭으로 덮으므로 패널엔 별도 헤더영역 없음 */}

              {/* [요청 2026-06-05] 통화/원격강의 빠른액션 삭제 — 메인 헤더 아이콘으로 대체됨 */}

              {/* 스크롤 영역 */}
              <div style={{ flex:1, overflowY:'auto' }}>

                {/* [CHANGE 2026-08-07] '통화 · 강의 입장' 단일 CTA → [통화방] / [강의방] 2분할.
                    · 기존: 하나의 버튼으로 입장한 뒤 창 안에서 모드를 고르는 구조라
                      "지금 무엇으로 들어가는지"가 진입 시점에 드러나지 않았다.
                    · 변경: 진입 시점에 모드를 확정한다. 통화방=파랑(--accent), 강의방=초록(#059669).
                    [경고] 색상은 통화창 헤더 배지·초대 버튼과 짝을 이룬다. 한쪽만 바꾸지 말 것. */}
                {!isBotRoom && !(liveRoom?.isSelf ?? room?.isSelf) && (() => {
                  // [FIX 2026-08-07] 카드별로 각자의 사유를 쓴다.
                  //   통화=voiceDisabledReason / 강의=videoDisabledReason.
                  //   두 값은 조건이 다르다(예: 강의 진행 중이면 통화만 막히고, 통화 진행 중이면 강의만 막힘).
                  //   한쪽 값으로 양쪽을 판단하면 잠겨야 할 카드가 열리거나 그 반대가 된다.
                  //   [참고] 두 사유 모두 _callBusy(전역 activeCallRoomId) 를 먼저 보므로,
                  //          어느 방에서든 통화·강의에 들어가 있으면 두 카드가 함께 잠긴다.
                  const _cards = [
                    { key:'call',    label:'통화방', desc:'음성 · 영상 통화',
                      accent:'var(--accent)', open:voiceCallOpen, openLabel:'통화 진행 중',
                      reason: voiceDisabledReason,
                      onClick:()=>{ if (voiceDisabledReason) return; handleVoiceCall() } },
                    { key:'lecture', label:'강의방', desc:'화면 공유 · 원격 강의',
                      accent:'#059669', open:videoCallOpen, openLabel:'강의 진행 중',
                      reason: videoDisabledReason,
                      onClick:()=>{ if (videoDisabledReason) return; handleVideoCall() } },
                  ]
                  return (
                    <div style={{ padding:'12px 14px 6px', display:'flex', gap:8 }}>
                      {_cards.map(c => {
                        const _off = !!c.reason
                        return (
                          <button key={c.key}
                            title={c.open ? c.openLabel : (c.reason || c.label)}
                            disabled={_off}
                            onClick={c.onClick}
                            onMouseEnter={e=>{ if(!_off){ e.currentTarget.style.transform='translateY(-1px)'; e.currentTarget.style.boxShadow='0 5px 14px rgba(16,36,74,0.34)' } }}
                            onMouseLeave={e=>{ e.currentTarget.style.transform='none'; e.currentTarget.style.boxShadow = _off ? 'none' : '0 3px 10px rgba(16,36,74,0.26)' }}
                            style={{ flex:1, minWidth:0, display:'flex', flexDirection:'column', alignItems:'center',
                              gap:6, textAlign:'center',
                              background: _off ? 'var(--bg-surface)'
                                : `linear-gradient(135deg, ${c.accent}, color-mix(in srgb, ${c.accent} 55%, #000))`,
                              border: _off ? '.5px solid var(--border-s)' : 'none',
                              borderRadius:14, padding:'14px 10px', fontFamily:'inherit',
                              cursor: _off ? 'default' : 'pointer',
                              opacity: _off ? 0.55 : 1,
                              boxShadow: _off ? 'none' : '0 3px 10px rgba(16,36,74,0.26)',
                              transition:'transform .12s, box-shadow .15s' }}>
                            <div style={{ width:38, height:38, borderRadius:11, flexShrink:0,
                              background: _off ? 'var(--accent-light)' : 'rgba(255,255,255,0.22)',
                              color: _off ? 'var(--text-3, #9ca3af)' : '#ffffff',
                              display:'flex', alignItems:'center', justifyContent:'center' }}>
                              {c.key === 'call' ? (
                                <svg width="19" height="19" viewBox="0 0 24 24" fill={c.open ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
                              ) : (
                                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 3h20v12H2z"/><path d="M12 15v6"/><path d="M8 21h8"/></svg>
                              )}
                            </div>
                            <div style={{ minWidth:0, width:'100%' }}>
                              <div style={{ fontSize:13.5, fontWeight:700, lineHeight:1.25,
                                color: _off ? 'var(--text-2)' : '#ffffff',
                                overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                                {c.open ? c.openLabel : c.label}
                              </div>
                              <div style={{ fontSize:10.5, marginTop:2, lineHeight:1.3,
                                color: _off ? 'var(--text-3)' : 'rgba(255,255,255,0.82)',
                                overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                                {c.reason ? c.reason : c.desc}
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )
                })()}

                {/* 멤버 — 접기/펼치기 (panelAcc 통합: 다른 섹션 펼치면 자동 접힘, 기본 접힘) */}
                {(() => { const mOpen = panelAcc === 'members'; return (
                <div>
                  <div onClick={()=>toggleAcc('members')}
                    style={{ padding:'10px 14px', display:'flex', alignItems:'center', justifyContent:'space-between', cursor:'pointer' }}
                    onMouseEnter={e=>{ e.currentTarget.style.background='var(--list-hover-bg)' }}
                    onMouseLeave={e=>{ e.currentTarget.style.background='transparent' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                      <div style={{ width:32, height:32, borderRadius:9, background:'var(--accent-light)',
                        color:'var(--text-1)', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                          stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                          <circle cx="9" cy="7" r="4"/>
                          <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
                          <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                        </svg>
                      </div>
                      <span style={{ fontSize:12.5, fontWeight:500, color:'var(--text-1)' }}>멤버</span>
                      <span style={{ fontSize:11, fontWeight:600, color:'var(--accent)', background:'var(--accent-light)', borderRadius:10, padding:'1px 7px', lineHeight:1.4 }}>
                        {panelMembers.length}
                      </span>
                    </div>
                    <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                      {isOwner && (
                        <button onClick={e=>{ e.stopPropagation(); onAddMember?.() }}
                          style={{ display:'flex', alignItems:'center', gap:4,
                            fontSize:10, color:'var(--accent)',
                            border:'.5px solid var(--accent-border, var(--border))',
                            borderRadius:6, padding:'3px 9px',
                            background:'var(--accent-light)', cursor:'pointer',
                            fontFamily:'inherit', fontWeight:500 }}>
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                            <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
                          </svg>
                          초대
                        </button>
                      )}
                      <svg width="14" height="14" viewBox="0 0 24 24"
                        fill="none" stroke="var(--text-3)" strokeWidth="2" strokeLinecap="round"
                        style={{ transition:'transform .2s', flexShrink:0, transform: mOpen ? 'rotate(0deg)' : 'rotate(-90deg)' }}>
                        <polyline points="6 9 12 15 18 9"/>
                      </svg>
                    </div>
                  </div>
                  {mOpen && (
                  <div style={{ padding:'0 14px 12px' }}>
                  <div id={'pm-list-'+roomId} style={{ background:'var(--bg-surface)', border:'.5px solid var(--border-s)', borderRadius:10, padding:'2px 10px' }}>
                    {(() => {
                      const memberIds = [...onlineList, ...offlineList]
                      const hasPending = isOwner && pendingList.length > 0
                      return memberIds.map((id, i) =>
                        renderMRow(id, !hasPending && i === memberIds.length - 1))
                    })()}
                    {isOwner && pendingList.length > 0 && <>
                      <div style={{ fontSize:10, fontWeight:500, color:'#b45309',
                        padding:'7px 2px 5px', borderTop:'.5px solid var(--border-s)',
                        letterSpacing:'.2px' }}>
                        초대중 · {pendingList.length}
                      </div>
                      {pendingList.map((inv, pi) => {
                        const u2  = users?.find(u=>u.id===inv.inviteeId)
                        const nm  = u2?.username || inv.inviteeName || '?'
                        const avatarUser2 = u2 || { id: inv.inviteeId, username: nm }
                        const isLastPending = pi === pendingList.length - 1
                        return (
                          <div key={inv.id} style={{ display:'flex', alignItems:'center', gap:8, padding:'7px 2px', borderBottom: isLastPending ? 'none' : '.5px solid var(--border-s)' }}
                            onMouseEnter={e=>e.currentTarget.style.background='var(--list-hover-bg)'}
                            onMouseLeave={e=>e.currentTarget.style.background='transparent'}>
                            <Avatar user={avatarUser2} size={7.5} rounded="circle" keepColor />
                            <div style={{ flex:1, minWidth:0 }}>
                              <div style={{ fontSize:12, color:'var(--text-1)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{nm}</div>
                              <div style={{ fontSize:9.5, color:'var(--text-3)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                                {u2?.tenantName || '초대 대기 중'}
                              </div>
                            </div>
                            <button onClick={e=>{ e.stopPropagation(); cancelInvite(inv) }} title="초대 취소"
                              style={{ width:22, height:22, border:'none',
                                background:'rgba(245,158,11,0.12)', color:'#c2700a',
                                borderRadius:5, cursor:'pointer',
                                display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}
                              onMouseEnter={e=>e.currentTarget.style.background='rgba(245,158,11,0.22)'}
                              onMouseLeave={e=>e.currentTarget.style.background='rgba(245,158,11,0.12)'}>
                              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                                <path d="M2 2l8 8M10 2l-8 8"/>
                              </svg>
                            </button>
                          </div>
                        )
                      })}
                    </>}
                  </div>
                  </div>
                  )}
                </div>
                ); })()}

                {/* ── 접기/펼치기 기능: 비회원 링크 / 첨부 파일함 / 알림 설정 ──
                     [요청] 펼친 섹션은 카드형(accent 틴트 + 좌측 강조바)으로 색상 구분 */}
                {(() => {
                  // [FIX 2026-06-30] 첨부/알림 등 섹션을 멤버 패널과 동일한 시안B 스타일로 통일
                  //   — accent 틴트/좌측 강조바 제거. 플레인 헤더(hover) + 펼침 시 깨끗한 카드형 본문.
                  const renderSection = (k, icon, label, sub, body, muted = false) => {
                    const on = panelAcc === k
                    return (
                      <div key={k}>
                        <div onClick={()=>toggleAcc(k)}
                          style={{ padding:'10px 14px', display:'flex', alignItems:'center', gap:10, cursor:'pointer' }}
                          onMouseEnter={e=>{ e.currentTarget.style.background='var(--list-hover-bg)' }}
                          onMouseLeave={e=>{ e.currentTarget.style.background='transparent' }}>
                          <div style={{ width:32, height:32, borderRadius:9,
                            background: muted ? 'var(--border)' : 'var(--accent-light)',
                            color: muted ? 'var(--text-3)' : 'var(--text-1)', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>{icon}</div>
                          <div style={{ flex:1, minWidth:0 }}>
                            <div style={{ fontSize:12.5, color:'var(--text-1)', fontWeight:500 }}>{label}</div>
                            <div style={{ fontSize:10.5, color:'var(--text-3)' }}>{sub}</div>
                          </div>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2" strokeLinecap="round"
                            style={{ transition:'transform .2s', flexShrink:0, transform: on ? 'rotate(0deg)' : 'rotate(-90deg)' }}>
                            <polyline points="6 9 12 15 18 9"/></svg>
                        </div>
                        {on && (
                          <div style={{ padding:'0 14px 12px' }}>
                            <div style={{ background:'var(--bg-surface)', border:'.5px solid var(--border-s)', borderRadius:10, overflow:'hidden' }}>{body}</div>
                          </div>
                        )}
                      </div>
                    )
                  }
                  return (
                    <>
                      {/* [2026-07-06] 비회원 링크 — 메뉴명에 접속 허용/제한 동기화 (방장만) */}
                      {isGroup && isOwner && renderSection('url',
                        linkState.allowInvite
                          ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg>
                          : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/><line x1="3" y1="3" x2="21" y2="21"/></svg>,
                        <span>비회원 링크 <span style={{ fontWeight:500, color: linkState.allowInvite ? 'var(--success, #16a34a)' : 'var(--text-1)' }}>({linkState.allowInvite ? '허용' : '제한'})</span></span>,
                        '게스트 초대 링크 · 유효시간 · 인원',
                        <RoomUrlPanel roomId={roomId} embed onState={applyLinkState} />,
                        !linkState.allowInvite
                      )}
                      {renderSection('media',
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>,
                        '첨부 파일함', '사진 · 동영상 · 문서',
                        <RoomDrawer roomId={roomId} roomName={liveRoom?.name || room?.name} initialTab="media" only={['media','file']} embed />
                      )}
                      {/* [CHANGE 2026-07-12] 알림 설정 — 펼침 섹션 → 즐겨찾기와 동일한 '한 행 토글'.
                          (서버 room_members.notify_muted / 채팅방 관리·목록 🔕 와 동기화) */}
                      <button onClick={toggleRoomMuted}
                        style={{ width:'100%', padding:'9px 14px', border:'none', background:'none', cursor:'pointer',
                          display:'flex', alignItems:'center', gap:10, fontSize:12.5, fontWeight:500,
                          color:'var(--text-1)', fontFamily:'inherit', textAlign:'left' }}
                        onMouseEnter={e=>e.currentTarget.style.background='rgba(99,102,241,0.06)'}
                        onMouseLeave={e=>e.currentTarget.style.background='none'}>
                        <span style={{ width:32, height:32, borderRadius:9, display:'flex', alignItems:'center',
                                       justifyContent:'center', color: roomMuted ? '#9aa4b2' : '#6B7280' }}>
                          {roomMuted ? (
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                              strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M8.7 3A6 6 0 0118 8c0 2.3.3 4 .8 5.2"/><path d="M6 8c0 7-3 9-3 9h13"/>
                              <path d="M13.73 21a2 2 0 01-3.46 0"/><path d="M2 2l20 20"/>
                            </svg>
                          ) : (
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                              strokeWidth="2" strokeLinecap="round">
                              <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/>
                            </svg>
                          )}
                        </span>
                        <span style={{ flex:1, minWidth:0 }}>
                          <span style={{ display:'block' }}>알림</span>
                          <span style={{ display:'block', fontSize:10.5, color:'var(--text-3)', marginTop:1, fontWeight:400 }}>
                            {roomMuted ? '이 채팅방의 알림이 꺼져 있습니다' : '이 채팅방의 알림을 받습니다'}
                          </span>
                        </span>
                        <span style={{
                          width:34, height:18, borderRadius:20, flexShrink:0, position:'relative',
                          background: roomMuted ? 'var(--border-s, #cbd5e1)' : '#1e40af', transition:'background .15s',
                        }}>
                          <span style={{
                            position:'absolute', top:2, left: roomMuted ? 2 : 18,
                            width:14, height:14, borderRadius:'50%', background:'#fff', transition:'left .15s',
                          }} />
                        </span>
                      </button>
                      {/* [NEW 2026-07-12] 즐겨찾기 토글 — 목록 상단/정렬(즐겨찾기 순)과 연동 */}
                      <button onClick={toggleFavorite}
                        style={{ width:'100%', padding:'9px 14px', border:'none', background:'none', cursor:'pointer',
                          display:'flex', alignItems:'center', gap:10, fontSize:12.5, fontWeight:500,
                          color:'var(--text-1)', fontFamily:'inherit', textAlign:'left' }}
                        onMouseEnter={e=>e.currentTarget.style.background='rgba(99,102,241,0.06)'}
                        onMouseLeave={e=>e.currentTarget.style.background='none'}>
                        <span style={{ width:32, height:32, borderRadius:9, display:'flex', alignItems:'center',
                                       justifyContent:'center', color: favorite ? '#f5b300' : '#6B7280' }}>
                          <svg width="16" height="16" viewBox="0 0 24 24"
                            fill={favorite ? 'currentColor' : 'none'} stroke="currentColor"
                            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
                          </svg>
                        </span>
                        <span style={{ flex:1, minWidth:0 }}>
                          <span style={{ display:'block' }}>즐겨찾기</span>
                          <span style={{ display:'block', fontSize:10.5, color:'var(--text-3)', marginTop:1, fontWeight:400 }}>
                            {favorite ? '목록에서 즐겨찾기로 표시됩니다' : '자주 쓰는 방을 위로 모아볼 수 있습니다'}
                          </span>
                        </span>
                        {/* 스위치 */}
                        <span style={{
                          width:34, height:18, borderRadius:20, flexShrink:0, position:'relative',
                          background: favorite ? '#1e40af' : 'var(--border-s, #cbd5e1)', transition:'background .15s',
                        }}>
                          <span style={{
                            position:'absolute', top:2, left: favorite ? 18 : 2,
                            width:14, height:14, borderRadius:'50%', background:'#fff', transition:'left .15s',
                          }} />
                        </span>
                      </button>

                      {isGroup && isOwner && renderSection('settings',
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93l-1.41 1.41M4.93 4.93l1.41 1.41M19.07 19.07l-1.41-1.41M4.93 19.07l1.41-1.41M12 2v2M12 20v2M2 12h2M20 12h2"/></svg>,
                        '방 설정', '사진 · 이름 변경',
                        <RoomSettingsModal
                          room={liveRoom || room}
                          users={users}
                          user={user}
                          onlineUsers={onlineUsers}
                          embed
                          onClose={()=>setPanelAcc(null)}
                          onSaved={(newName)=>{
                            useStore.setState(s => ({
                              rooms: (s.rooms||[]).map(r => r.id===roomId ? {...r, name:newName} : r),
                              openWindows: (s.openWindows||[]).map(w => w.id===roomId ? {...w, room:{...w.room,name:newName}} : w),
                            }))
                            setPanelAcc(null)
                          }}
                        />
                      )}
                    </>
                  )
                })()}

                {/* (방 설정은 위 아코디언 카드 섹션으로 이동) */}

                {/* [NEW 2026-06-24] 1:1 차단/차단해제 — 우측 패널에서도 접근 */}
                {!isGroup && otherId && (() => {
                  // [NEW 2026-09-16] 시스템 계정은 차단 대상이 아니다 → 비활성 행으로 표시
                  if (isSystemPeer) {
                    return (
                      <div title="시스템 계정은 차단할 수 없습니다"
                        style={{ width:'100%', padding:'9px 14px', display:'flex', alignItems:'center',
                          gap:10, fontSize:12.5, fontWeight:500, color:'#9CA3AF', cursor:'not-allowed' }}>
                        <span style={{ width:32, height:32, borderRadius:9, display:'flex', alignItems:'center', justifyContent:'center', color:'#9CA3AF' }}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
                        </span>
                        차단하기
                      </div>
                    )
                  }
                  // 서버는 차단된 방 status 를 'blocked'(방향 무관)으로 내려줌.
                  //   방향은 otherUser.contactStatus 로만 구분: blocked_by_me=내가 / blocked_by_them=상대가
                  const blockedByThem = otherUser?.contactStatus === 'blocked_by_them'
                  const blockedByMe = otherUser?.contactStatus === 'blocked_by_me'
                  const roomBlocked = liveRoom?.status === 'blocked'
                  // 상대가 나를 차단 → 내가 해제 불가 (안내만)
                  if (blockedByThem) {
                    return (
                      <div style={{ width:'100%', padding:'9px 14px',
                        display:'flex', alignItems:'center', gap:10, fontSize:12.5, color:'#6B7280' }}>
                        <span style={{ width:32, height:32, borderRadius:9, display:'flex', alignItems:'center', justifyContent:'center', color:'#6B7280' }}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
                        </span>
                        상대방이 차단함
                      </div>
                    )
                  }
                  const blocked = blockedByMe || roomBlocked
                  const col = blocked ? '#2563eb' : '#dc2626'
                  return (
                    <button onClick={() => setCfwConfirm(blocked ? 'unblock' : 'block')}
                      style={{ width:'100%', padding:'9px 14px', border:'none', background:'none', cursor:'pointer',
                        display:'flex', alignItems:'center', gap:10, fontSize:12.5, fontWeight:500, color:col, fontFamily:'inherit', textAlign:'left' }}
                      onMouseEnter={e=>e.currentTarget.style.background='rgba(99,102,241,0.06)'}
                      onMouseLeave={e=>e.currentTarget.style.background='none'}>
                      <span style={{ width:32, height:32, borderRadius:9, display:'flex', alignItems:'center', justifyContent:'center', color:col }}>
                        {blocked ? (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><path d="M9 12l2 2 4-4"/></svg>
                        ) : (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
                        )}
                      </span>
                      {blocked ? '차단 해제' : '차단하기'}
                    </button>
                  )
                })()}

                {/* 채팅방 나가기 — [FIX 2026-06-05] closePanel() 제거: 나가기 확인 팝업이 떠도 패널 유지 */}
                {/* [NEW 2026-09-16] 시스템 계정과의 1:1 은 나갈 수 없다 */}
                {_isSelfRoom ? null : isSystemPeer ? (   /* 나와의 채팅은 나가기 행 자체를 숨김 */
                  <div title="시스템 계정과의 대화는 나갈 수 없습니다"
                    style={{ width:'100%', padding:'9px 14px', display:'flex', alignItems:'center',
                      gap:10, fontSize:12.5, fontWeight:500, color:'#9CA3AF', cursor:'not-allowed' }}>
                    <span style={{ width:32, height:32, borderRadius:9, display:'flex', alignItems:'center', justifyContent:'center', color:'#9CA3AF' }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
                    </span>
                    채팅방 나가기
                  </div>
                ) : (
                <button onClick={() => { leaveRoom() }}
                  style={{ width:'100%', padding:'9px 14px', border:'none', background:'none', cursor:'pointer',
                    display:'flex', alignItems:'center', gap:10, fontSize:12.5, fontWeight:500, color:'#dc2626', fontFamily:'inherit', textAlign:'left' }}
                  onMouseEnter={e=>e.currentTarget.style.background='rgba(239,68,68,0.06)'}
                  onMouseLeave={e=>e.currentTarget.style.background='none'}>
                  <span style={{ width:32, height:32, borderRadius:9, display:'flex', alignItems:'center', justifyContent:'center', color:'#dc2626' }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
                  </span>
                  채팅방 나가기
                </button>
                )}

                {fmtStartDate(roomCreated) && (
                  <div style={{ padding:'14px 14px 18px', textAlign:'center', fontSize:10.5, color:'var(--text-3)', marginTop:4 }}>
                    {fmtStartDate(roomCreated)}
                  </div>
                )}
              </div>
            </div>
            )
          })()}

          {/* ── 첨부파일 서랍 — flex row 안 인라인 ── */}
          {singleMode && drawerTab && (
            <div style={{ width:280, flexShrink:0, borderLeft:'1px solid var(--border-s)',
              background:'var(--bg-surface)', display:'flex', flexDirection:'column',
              overflow:'hidden', height:'100%' }}>
              <RoomDrawer
                roomId={roomId}
                roomName={liveRoom?.name || room?.name}
                initialTab={drawerTab}
                onClose={() => setActivePanel('manage')}
                inline
              />
            </div>
          )}
          {singleMode && showSettings && (
            <div style={{ width:280, flexShrink:0, borderLeft:'1px solid var(--border-s)',
              display:'flex', flexDirection:'column', overflow:'hidden', height:'100%' }}>
              <RoomSettingsModal
                room={liveRoom || room}
                users={users}
                user={user}
                onlineUsers={onlineUsers}
                inline
                onClose={() => setActivePanel('manage')}
                onSaved={(newName) => {
                  useStore.setState(s => ({
                    rooms: (s.rooms||[]).map(r => r.id===roomId ? {...r, name:newName} : r),
                    openWindows: (s.openWindows||[]).map(w => w.id===roomId ? {...w, room:{...w.room,name:newName}} : w),
                  }))
                  setActivePanel('manage')
                }}
              />
            </div>
          )}
          </div>
        )}

      {/* ── 멤버관리 상세 패널 ── */}
      {showMembersPanel && (() => {
        const allMembers = (liveRoom?.members || []).map(id => String(id))
        const onlineM  = allMembers.filter(id => onlineUsers?.has?.(String(id)))
        const offlineM = allMembers.filter(id => !onlineUsers?.has?.(String(id)))
        // [FIX] pending 상태 — status 없는 경우도 포함
        const DONE_M = ['used','joined','accepted','signup_approved','approved','rejected','expired','withdrawn','cancelled']
        const pendingM = panelInvites.filter(i => !DONE_M.includes(i.status))
        const ownerId_ = liveRoom?.ownerId || liveRoom?.created_by
        const isOwnerM = String(ownerId_) === String(user?.id)
        const canInvite = isOwnerM  // 방장만 초대 가능 (1:1/그룹 동일)

        const MemberRow = ({ uid }) => {
          const u2 = users?.find(u=>String(u.id)===uid) || (uid===String(user?.id)?user:null)
          const name2 = u2?.username || u2?.displayName || '?'
          const isMe2 = uid === String(user?.id)
          const isOwn2 = uid === String(ownerId_)
          const isOn2 = onlineUsers?.has?.(uid)
          return (
            <div style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 16px',
              borderBottom:'.5px solid var(--border-s)' }}
              onMouseEnter={e=>e.currentTarget.style.background='var(--list-hover-bg)'}
              onMouseLeave={e=>e.currentTarget.style.background='none'}>
              <div style={{ position:'relative', flexShrink:0 }}>
                <Avatar user={u2||{id:uid,username:name2}} size={8.5} rounded="circle" forceOnline={isOn2} />
                <span style={{ position:'absolute', bottom:-1, right:-1,
                  width:8, height:8, borderRadius:'50%',
                  background: isOn2 ? '#22c55e' : '#9ca3af',
                  border:'1.5px solid var(--bg-surface,#fff)' }}/>
              </div>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontSize:13, color:'rgba(255,255,255,0.88)', display:'flex', alignItems:'center', gap:4,
                  overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{name2}</span>
                  {isOwn2 && <span style={{ fontSize:9, padding:'1px 5px', borderRadius:3,
                    background:'var(--accent-light)', color:'var(--accent)', fontWeight:600, flexShrink:0 }}>방장</span>}
                  {isMe2 && <span style={{ fontSize:9, padding:'1px 5px', borderRadius:3,
                    background:'rgba(38,93,166,0.1)', color:'rgba(160,184,255,0.90)', fontWeight:600, flexShrink:0 }}>나</span>}
                </div>
                <div style={{ fontSize:10.5, color:'rgba(255,255,255,0.35)', marginTop:1 }}>{u2?.tenantName||''}</div>
              </div>
              {isOwnerM && !isMe2 && !isOwn2 && (
                <button title="내보내기"
                  onClick={e=>{ e.stopPropagation(); setCfwConfirm({ kind:'panel-kick', uid:String(uid), name:name2, roomId:String(roomId) }) }}
                  style={{ width:22, height:22, borderRadius:5, border:'none',
                    background:'rgba(220,38,38,0.08)', color:'#dc2626',
                    cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}
                  onMouseEnter={e=>e.currentTarget.style.background='rgba(220,38,38,0.18)'}
                  onMouseLeave={e=>e.currentTarget.style.background='rgba(220,38,38,0.08)'}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>
                    <polyline points="10 17 15 12 10 7"/>
                    <line x1="3" y1="12" x2="15" y2="12"/>
                  </svg>
                </button>
              )}
            </div>
          )
        }

        return (
          <div style={{ width:300, flexShrink:0, borderLeft:'1px solid var(--border-s)',
            background:'var(--bg-page,#f4f6f9)', display:'flex', flexDirection:'column',
            overflow:'hidden', height:'100%' }}>
            {/* 헤더 */}
            <div style={{ height:44, display:'flex', alignItems:'center', justifyContent:'space-between',
              padding:'0 14px', borderBottom:'.5px solid var(--border-s)', flexShrink:0,
              background:'var(--bg-page,#f4f6f9)' }}>
              <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                <button onClick={() => setActivePanel('manage')}
                  style={{ width:26, height:26, border:'none', background:'none', cursor:'pointer',
                    display:'flex', alignItems:'center', justifyContent:'center',
                    color:'rgba(255,255,255,0.35)', borderRadius:6 }}
                  onMouseEnter={e=>e.currentTarget.style.background='var(--list-hover-bg)'}
                  onMouseLeave={e=>e.currentTarget.style.background='none'}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <polyline points="15 18 9 12 15 6"/>
                  </svg>
                </button>
                <span style={{ fontSize:13, fontWeight:700, color:'rgba(255,255,255,0.88)' }}>멤버관리</span>
                <span style={{ fontSize:11, color:'rgba(255,255,255,0.35)' }}>{allMembers.length}명</span>
              </div>
              {canInvite && (
                <button onClick={() => { onAddMember?.() }}
                  style={{ display:'flex', alignItems:'center', gap:4,
                    fontSize:10, color:'var(--accent)',
                    border:'.5px solid var(--accent-border, rgba(36,85,164,0.3))',
                    borderRadius:6, padding:'3px 9px',
                    background:'var(--accent-light)', cursor:'pointer',
                    fontFamily:'inherit', fontWeight:600 }}
                  onMouseEnter={e=>{e.currentTarget.style.background='var(--accent)';e.currentTarget.style.color='#fff'}}
                  onMouseLeave={e=>{e.currentTarget.style.background='var(--accent-light)';e.currentTarget.style.color='var(--accent)'}}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
                  </svg>
                  초대
                </button>
              )}
            </div>

            {/* 멤버 목록 스크롤 */}
            <div style={{ flex:1, overflowY:'auto', scrollbarWidth:'thin', scrollbarColor:'var(--border) transparent' }}>
              {/* 온라인 우선 */}
              {onlineM.map(id => <MemberRow key={id} uid={id}/>)}
              {offlineM.map(id => <MemberRow key={id} uid={id}/>)}

              {/* 초대 대기 — 방장만 */}
              {isOwnerM && pendingM.length > 0 && (
                <>
                  <div style={{ padding:'10px 16px 4px', fontSize:10, fontWeight:600,
                    color:'#c2700a', letterSpacing:'.3px', textTransform:'uppercase',
                    borderTop:'.5px solid var(--border-s)' }}>
                    초대중 · {pendingM.length}
                  </div>
                  {pendingM.map(inv => {
                    const u3 = users?.find(u=>u.id===inv.inviteeId)
                    const nm3 = u3?.username || inv.inviteeName || '?'
                    return (
                      <div key={inv.id} style={{ display:'flex', alignItems:'center', gap:10,
                        padding:'8px 16px', borderBottom:'.5px solid var(--border-s)',
                        opacity:0.75 }}>
                        <Avatar user={u3||{id:inv.inviteeId,username:nm3}} size={8.5} rounded="circle" keepColor />
                        <div style={{ flex:1, minWidth:0 }}>
                          <div style={{ fontSize:13, color:'rgba(255,255,255,0.88)',
                            overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{nm3}</div>
                          <div style={{ fontSize:10, color:'rgba(255,255,255,0.40)', marginTop:1,
                            display:'flex', alignItems:'center', gap:4 }}>
                            {u3?.tenantName && <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{u3.tenantName}</span>}
                            {u3?.memberType != null && (
                              <span style={{ fontSize:8.5, padding:'0 3px', borderRadius:3, flexShrink:0,
                                background: u3.memberType===1||u3.memberType===0 ? 'rgba(79,120,255,0.20)' : 'rgba(192,112,48,0.25)',
                                color: u3.memberType===1||u3.memberType===0 ? 'rgba(160,184,255,0.85)' : 'rgba(255,192,128,0.85)' }}>
                                {u3.memberType===1||u3.memberType===0 ? '사내' : '협업'}
                              </span>
                            )}
                          </div>
                        </div>
                        <button title="초대 취소"
                          onClick={() => {
                            setCfwConfirm({ kind: 'panel-cancelInvite', invId: inv.id, name: nm3 })
                          }}
                          style={{ width:22, height:22, borderRadius:5, border:'none',
                            background:'rgba(245,158,11,0.1)', color:'#c2700a',
                            cursor:'pointer', display:'flex', alignItems:'center',
                            justifyContent:'center', flexShrink:0 }}
                          onMouseEnter={e=>e.currentTarget.style.background='rgba(245,158,11,0.2)'}
                          onMouseLeave={e=>e.currentTarget.style.background='rgba(245,158,11,0.1)'}>
                          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                            <path d="M2 2l8 8M10 2l-8 8"/>
                          </svg>
                        </button>
                      </div>
                    )
                  })}
                </>
              )}
            </div>
          </div>
        )
      })()}

      {/* ── 비 singleMode 첨부파일 fixed 팝업 ── */}
      {!singleMode && drawerTab && (
        <RoomDrawer
          roomId={roomId}
          roomName={liveRoom?.name || room?.name}
          initialTab={drawerTab}
          onClose={() => setActivePanel(null)}
        />
      )}


      {/* 방 설정 — 인라인 패널로 이동 */}

      {showRoomUrl && (
        <RoomUrlPanel roomId={roomId} onClose={() => setActivePanel('manage')} />
      )}



      {/* [v3.2 PATCH 2026-04-28] 모바일 길게누름 팝업 — 카톡식 풀 메뉴 */}
      {longPressMenu && createPortal(
        <>
          {/* 백드롭 — onClick 만 (모바일에서 onTouchStart 가 메뉴 클릭 막음) */}
          <div
            onClick={() => setLongPressMenu(null)}
            style={{
              position:'fixed', inset:0, background:'rgba(0,0,0,0.22)',
              zIndex:99998,
            }}/>
          <div
            data-lp-menu
            onClick={e => e.stopPropagation()}
            onMouseDown={e => e.stopPropagation()}
            onTouchStart={e => e.stopPropagation()}
            style={{
              position:'fixed', top: longPressMenu.top, left: longPressMenu.left,
              width: 240,
              background:'#fff',
              border:'0.5px solid rgba(0,0,0,.08)',
              borderRadius: 14,
              boxShadow:'0 12px 32px rgba(0,0,0,.22)',
              padding: 6,
              zIndex: 99999,
              fontFamily: 'inherit',
              animation: 'lpMenuIn .12s ease-out',
            }}>

            {/* [v3.2 NEW] 이모지 반응 행 — 카톡식 6개 빠른 반응 */}
            <div style={{
              display:'flex', justifyContent:'space-around',
              padding: '6px 4px',
              borderBottom: '0.5px solid rgba(0,0,0,0.06)',
              marginBottom: 4,
            }}>
              {['👍','❤️','😂','😮','😢','🙏'].map(emoji => (
                <button
                  key={emoji}
                  onClick={async () => {
                    try {
                      const http2 = (await import('./../../api')).default
                      await http2.post('/messages/' + longPressMenu.msg.id + '/reactions',
                        { emoji })
                      window.dispatchEvent(new CustomEvent('at:toast',
                        {detail:{msg: emoji + ' 반응', type:'success'}}))
                    } catch (e) {
                      window.dispatchEvent(new CustomEvent('at:toast',
                        {detail:{msg:'반응 실패: ' + (e.message||''), type:'error'}}))
                    }
                    setLongPressMenu(null)
                  }}
                  style={{
                    width: 36, height: 36, borderRadius: 18,
                    border: 'none', background: 'transparent',
                    fontSize: 22, cursor: 'pointer',
                    display:'flex', alignItems:'center', justifyContent:'center',
                    WebkitTapHighlightColor:'transparent',
                    transition: 'transform .08s, background .12s',
                  }}
                  onTouchStart={e => {
                    e.currentTarget.style.background = 'rgba(0,0,0,0.06)'
                    e.currentTarget.style.transform = 'scale(1.15)'
                  }}
                  onTouchEnd={e => {
                    e.currentTarget.style.background = 'transparent'
                    e.currentTarget.style.transform = 'scale(1)'
                  }}>
                  {emoji}
                </button>
              ))}
            </div>

            {/* 복사 (텍스트만) */}
            {longPressMenu.isText && (
              <button
                onClick={() => {
                  // [FIX 2026-11-24] 공통 헬퍼 — http(내부 IP) 접속에서도 복사되도록 폴백 포함
                  copyPlainText(longPressMenu.msg?.content || longPressMenu.msg?.body || '')
                  setLongPressMenu(null)
                }}
                style={{ display:'flex', alignItems:'center', gap:11, width:'100%',
                  height:46, padding:'0 14px', border:'none', background:'none',
                  cursor:'pointer', fontSize:14, color:'#111', textAlign:'left',
                  borderRadius:9, fontFamily:'inherit',
                  WebkitTapHighlightColor:'transparent',
                }}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                </svg>
                <span>복사</span>
              </button>
            )}

            {/* 전달 (모든 메시지) */}
            <button
              onClick={() => {
                window.dispatchEvent(new CustomEvent('at:forwardMsg',
                  {detail:{msg: longPressMenu.msg, targetRoomId: longPressMenu.roomId}}))
                setLongPressMenu(null)
              }}
              style={{ display:'flex', alignItems:'center', gap:11, width:'100%',
                height:46, padding:'0 14px', border:'none', background:'none',
                cursor:'pointer', fontSize:14, color:'#111', textAlign:'left',
                borderRadius:9, fontFamily:'inherit',
                WebkitTapHighlightColor:'transparent',
              }}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 17 20 12 15 7"/>
                <path d="M4 18v-2a4 4 0 0 1 4-4h12"/>
              </svg>
              <span>전달</span>
            </button>

            {/* [v3.2 NEW] 채팅방 내 검색 */}
            <button
              onClick={() => {
                setSearching(true)
                setSearchQ((longPressMenu.msg?.content || '').slice(0, 30))
                setLongPressMenu(null)
                setTimeout(() => searchRef.current?.focus(), 100)
              }}
              style={{ display:'flex', alignItems:'center', gap:11, width:'100%',
                height:46, padding:'0 14px', border:'none', background:'none',
                cursor:'pointer', fontSize:14, color:'#111', textAlign:'left',
                borderRadius:9, fontFamily:'inherit',
                WebkitTapHighlightColor:'transparent',
              }}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"/>
                <line x1="21" y1="21" x2="16.65" y2="16.65"/>
              </svg>
              <span>채팅방 내 검색</span>
            </button>

            {/* [v3.2 NEW] 상세 정보 */}
            <button
              onClick={() => {
                setMessageInfo(longPressMenu.msg)
                setLongPressMenu(null)
              }}
              style={{ display:'flex', alignItems:'center', gap:11, width:'100%',
                height:46, padding:'0 14px', border:'none', background:'none',
                cursor:'pointer', fontSize:14, color:'#111', textAlign:'left',
                borderRadius:9, fontFamily:'inherit',
                WebkitTapHighlightColor:'transparent',
              }}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="16" x2="12" y2="12"/>
                <line x1="12" y1="8" x2="12.01" y2="8"/>
              </svg>
              <span>상세 정보</span>
            </button>

            {/* [NEW 2026-09-15] 편집 (내 텍스트 메시지만) */}
            {longPressMenu.isMine && !longPressMenu.msg?.isDeleted
              && (longPressMenu.msg?.type || longPressMenu.msg?.msg_type) === 'text' && (
              <button
                onClick={() => {
                  const m = longPressMenu.msg
                  setLongPressMenu(null)
                  setEditingMsg({ id: m.id, draft: m.content || '' })
                }}
                style={{ display:'flex', alignItems:'center', gap:11, width:'100%',
                  height:46, padding:'0 14px', border:'none', background:'none',
                  cursor:'pointer', fontSize:14, color:'#111', textAlign:'left',
                  borderRadius:9, fontFamily:'inherit',
                  WebkitTapHighlightColor:'transparent',
                }}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 20h9"/>
                  <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>
                </svg>
                <span>편집</span>
              </button>
            )}

            {/* 삭제 (내 메시지만) */}
            {longPressMenu.isMine && (
              <button
                onClick={() => {
                  const m = longPressMenu.msg, rid = longPressMenu.roomId
                  setLongPressMenu(null)
                  setCfwConfirm({
                    kind: 'delete-msg',
                    onConfirm: async () => {
                      try {
                        const http2 = (await import('./../../api')).default
                        await http2.delete('/messages/'+m.id)
                        setMessages(prev=>prev.map(x=>x.id===m.id ? {...x,isDeleted:true} : x))
                        window.dispatchEvent(new CustomEvent('at:msgDeleted',
                          {detail:{msgId:m.id, roomId: rid, sourceWinId: winIdRef.current}}))
                      } catch {
                        window.dispatchEvent(new CustomEvent('at:toast',{detail:{msg:'삭제 실패',type:'error'}}))
                      }
                    }
                  })
                }}
                style={{ display:'flex', alignItems:'center', gap:11, width:'100%',
                  height:46, padding:'0 14px', border:'none', background:'none',
                  cursor:'pointer', fontSize:14, color:'#dc2626', textAlign:'left',
                  borderRadius:9, fontFamily:'inherit',
                  WebkitTapHighlightColor:'transparent',
                }}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="3 6 5 6 21 6"/>
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                  <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                </svg>
                <span>삭제</span>
              </button>
            )}

            <style>{`
              @keyframes lpMenuIn {
                from { opacity: 0; transform: scale(0.9); }
                to   { opacity: 1; transform: scale(1); }
              }
            `}</style>
          </div>
        </>,
        document.body
      )}

      {/* [v3.2 NEW] 메시지 상세 정보 모달 */}
      {messageInfo && createPortal(
        <div
          onClick={() => setMessageInfo(null)}
          onTouchStart={() => setMessageInfo(null)}
          style={{
            position:'fixed', inset:0, background:'rgba(0,0,0,0.45)',
            display:'flex', alignItems:'flex-end', justifyContent:'center',
            zIndex: 99999,
          }}>
          <div
            onClick={e => e.stopPropagation()}
            onTouchStart={e => e.stopPropagation()}
            style={{
              width:'100%', maxWidth:480, background:'#fff',
              borderRadius:'16px 16px 0 0',
              padding:'18px 20px',
              paddingBottom:'calc(18px + env(safe-area-inset-bottom, 0px))',
              fontFamily:'inherit',
              animation:'sheetUp .22s ease-out',
            }}>
            {/* 핸들 */}
            <div style={{
              width:36, height:4, background:'#d1d5db', borderRadius:2,
              margin:'0 auto 14px',
            }}/>
            <div style={{
              fontSize:15, fontWeight:600, color:'#111',
              marginBottom:14, display:'flex', alignItems:'center', gap:8,
            }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="2" strokeLinecap="round">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="16" x2="12" y2="12"/>
                <line x1="12" y1="8" x2="12.01" y2="8"/>
              </svg>
              <span>메시지 정보</span>
            </div>

            <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
              <InfoRow label="보낸 사람" value={messageInfo.sender_name || messageInfo.senderName || '-'}/>
              <InfoRow label="보낸 시각"
                value={messageInfo.created_at || messageInfo.createdAt
                  ? new Date(messageInfo.created_at || messageInfo.createdAt).toLocaleString('ko-KR', {
                      year:'numeric', month:'2-digit', day:'2-digit',
                      hour:'2-digit', minute:'2-digit', second:'2-digit',
                    })
                  : '-'}/>
              <InfoRow label="유형"
                value={messageInfo.msg_type === 'image' ? '이미지'
                     : messageInfo.msg_type === 'file' ? '파일'
                     : messageInfo.file_name ? '첨부' : '텍스트'}/>
              {messageInfo.file_name && (
                <InfoRow label="파일명" value={messageInfo.file_name}/>
              )}
              {messageInfo.file_size != null && (
                <InfoRow label="크기" value={
                  messageInfo.file_size > 1024*1024
                    ? `${(messageInfo.file_size/(1024*1024)).toFixed(2)} MB`
                    : `${(messageInfo.file_size/1024).toFixed(1)} KB`
                }/>
              )}
              <InfoRow label="읽음"
                value={
                  messageInfo.read_count != null && messageInfo.total_recipients != null
                    ? `${messageInfo.read_count} / ${messageInfo.total_recipients}명`
                    : (messageInfo.is_read ? '읽음' : '안 읽음')
                }/>
              <InfoRow label="ID"
                value={
                  <span style={{ fontFamily:'monospace', fontSize:11, color:'#6b7280',
                    wordBreak:'break-all' }}>
                    {messageInfo.id}
                  </span>
                }/>
            </div>

            <button
              onClick={() => setMessageInfo(null)}
              style={{
                marginTop: 18, width:'100%', height:44,
                background:'#f3f4f6', border:'none', borderRadius:10,
                fontSize:14, fontWeight:500, color:'#374151',
                cursor:'pointer', fontFamily:'inherit',
              }}>
              닫기
            </button>

            <style>{`@keyframes sheetUp{from{transform:translateY(100%)}to{transform:translateY(0)}}`}</style>
          </div>
        </div>,
        document.body
      )}

      {/* [v3 PATCH 2026-04-28] 이미지 상세보기 라이트박스 */}
      {imagePreview && createPortal(
        <div
          onClick={() => setImagePreview(null)}
          style={{
            position:'fixed', inset:0,
            background:'rgba(0,0,0,0.92)',
            zIndex: 99999,
            display:'flex', flexDirection:'column',
            animation:'lbFadeIn .15s ease-out',
          }}>
          {/* 헤더 */}
          <div
            onClick={e => e.stopPropagation()}
            style={{
              flexShrink:0, padding:'14px 18px',
              paddingTop:'max(14px, env(safe-area-inset-top, 14px))',
              display:'flex', alignItems:'center', gap:12,
              background:'rgba(0,0,0,0.4)',
              color:'#fff',
            }}>
            {/* [NEW 2026-09-13] 파일 유형 아이콘 — 파일 버블의 확장자 아이콘과 같은 역할.
                닫기 버튼이 우측으로 빠지면서 비어 버린 좌측을 채우고, 무엇을 보고 있는지
                한눈에 알 수 있게 한다. */}
            <div style={{
              width:34, height:34, borderRadius:8, flexShrink:0,
              background:'rgba(255,255,255,0.14)',
              display:'flex', alignItems:'center', justifyContent:'center',
              color:'rgba(255,255,255,0.9)',
            }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4.5" width="18" height="15" rx="2.5"/>
                <circle cx="8.5" cy="9.5" r="1.6"/>
                <path d="M21 15.5l-4.5-4.5L7 19.5"/>
              </svg>
            </div>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{
                fontSize:14, fontWeight:500,
                whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis',
              }}>
                {imagePreview.msg?.fileName || '이미지'}
              </div>
              <div style={{ fontSize:11, color:'rgba(255,255,255,0.7)', marginTop:2 }}>
                {imagePreview.msg?.senderName || imagePreview.msg?.sender_name || '-'}
                {imagePreview.msg?.createdAt && (
                  <> · {new Date(imagePreview.msg.createdAt).toLocaleString('ko-KR', {
                    month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit',
                  })}</>
                )}
              </div>
            </div>
            {/* [NEW 2026-09-13] 미리보기에서도 이미지 복사 */}
            {CAN_COPY_IMAGE && (
              <button
                onClick={e => { e.stopPropagation(); copyImageToClipboard(imagePreview.url) }}
                title="이미지 복사"
                style={{
                  width:36, height:36, borderRadius:18, border:'none',
                  background:'rgba(255,255,255,0.15)',
                  color:'#fff', cursor:'pointer', marginRight:8,
                  display:'flex', alignItems:'center', justifyContent:'center',
                }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="8.5" y="8.5" width="11" height="11" rx="2"/>
                  <path d="M15.5 5.5H6a1.5 1.5 0 0 0-1.5 1.5v9.5"/>
                </svg>
              </button>
            )}
            <a
              href={imagePreview.url}
              download={imagePreview.msg?.fileName}
              target="_blank"
              rel="noreferrer"
              onClick={e => e.stopPropagation()}
              title="다운로드"
              style={{
                width:36, height:36, borderRadius:18,
                background:'rgba(255,255,255,0.15)',
                color:'#fff', textDecoration:'none',
                display:'flex', alignItems:'center', justifyContent:'center',
              }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
            </a>
            {/* [CHANGE 2026-09-13] 닫기 버튼을 헤더 우측 끝으로 이동.
                복사·다운로드와 한 묶음으로 두어 조작 지점을 한쪽에 모은다. */}
            <button
              onClick={() => setImagePreview(null)}
              style={{
                width:36, height:36, borderRadius:18,
                background:'rgba(255,255,255,0.15)', border:'none',
                color:'#fff', cursor:'pointer',
                display:'flex', alignItems:'center', justifyContent:'center',
              }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18"/>
                <line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </div>

          {/* 이미지 영역 */}
          <div
            onClick={() => setImagePreview(null)}
            style={{
              flex:1, display:'flex', alignItems:'center', justifyContent:'center',
              padding:20, overflow:'auto',
            }}>
            <img
              src={imagePreview.url}
              alt={imagePreview.msg?.fileName || ''}
              onClick={e => e.stopPropagation()}
              style={{
                maxWidth:'100%', maxHeight:'100%',
                width:'auto', height:'auto',
                objectFit:'contain',
                cursor:'zoom-out',
                animation:'lbZoomIn .2s ease-out',
              }}
            />
          </div>

          <style>{`
            @keyframes lbFadeIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes lbZoomIn {
              from { opacity: 0; transform: scale(0.94); }
              to   { opacity: 1; transform: scale(1); }
            }
          `}</style>
        </div>,
        document.body
      )}

      {/* 영상통화 — 인라인 전용 UI (VideoCallInline */}
      {videoCallOpen && room && videoCallInline && rootRef.current && createPortal(
        <VideoCallInline
          room={room}
          user={user}
          ws={ws}
          onClose={() => { ringtone.stop(); setVideoCallOpen(false); setVideoCallEnded(true); setActiveCallRoomId(null) }}
          onSwitchVoice={() => {
            // 영상→음성 모드 전환 — 새 초대 메시지 없이 그냥 VoiceCallOverlay 오픈
            ringtone.stop()
            setVideoCallOpen(false); setVideoCallEnded(false); setActiveCallRoomId(null)
            setVoiceCallOpen(true); setVoiceExpanded(true); setActiveCallRoomId(roomId)
          }}
          onRetry={() => {
            // 종료/거절 후 다시 영상통화 시작
            setVideoCallOpen(false); setVideoCallEnded(true); setActiveCallRoomId(null)
            const senderName = user?.username || user?.displayName || '참가자'
            ws?.send(JSON.stringify({ type:'video_signal', roomId,
              event:'call_invite', callType:'lecture',
              from: user?.id, fromName: senderName }))
            callerIdRef.current = user?.id
            void 0 /* [REMOVED 2026-06-21] 발신 연결음 제거 */
            setVideoCallInline(true); setVideoCallOpen(true); setActiveCallRoomId(roomId)
          }}
          onCallRecord={(type, duration, status='ended') => {
            ringtone.stop()
            // [call_channels] 서버가 video_signal(leave/call_reject/no_answer)에서
            // call_channels 업데이트 + call_record 메시지 자동 처리
            // 클라이언트는 ws.send 없음 — call_channel_update WS로 버블 수신
          }}
          elapsed={callElapsed}
          fmtElapsed={fmtElapsed}
        />,
        rootRef.current
      )}

      {/* 강의모드 — 별도 독립창 (VideoCallModal */}
      {videoCallOpen && room && !videoCallInline && createPortal(
        <VideoCallModal
          room={room}
          user={user}
          ws={ws}
          users={users}
          onlineUsers={onlineUsers}
          callMode="lecture"
          initiatorId={lectureInitiatorId}
          onClose={() => {
            // [신규] 강의 대기 중(참가자 없음) 취소 시 → 수신자 팝업 닫기 신호
            const waitingPeers = (videoParticipants[roomId] || 0) === 0
            if (waitingPeers && ws?.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type:'video_signal', roomId, event:'invite_cancelled' }))
            }
            setVideoCallOpen(false)
            setVideoCallEnded(true)
            setActiveCallRoomId(null)
            setLectureInitiatorId(null)
          }}
          onLeaveOnly={(leftRoomId) => {
            setLastLeftRoomId(leftRoomId || room?.id)
            setCallRejoinBanner(true)
          }}
          onOpenChat={() => onFocus?.()}
        />,
        document.body
      )}

      {/* ── CFWConfirm 팝업들 ── */}
      {cfwConfirm?.kind === 'delete-msg' && (
        <CFWConfirm
          title="메시지를 삭제하시겠습니까?"
          message="삭제된 메시지는 복구할 수 없습니다."
          confirmLabel="삭제"
          confirmColor="#dc2626"
          iconType="warn" iconColor="#dc2626" iconBg="#fee2e2"
          onCancel={() => setCfwConfirm(null)}
          onConfirm={() => {
            const fn = cfwConfirm.onConfirm
            setCfwConfirm(null)
            fn?.()
          }}
        />
      )}
      {cfwConfirm?.kind === 'delete-image' && (
        <CFWConfirm
          title="이미지를 삭제하시겠습니까?"
          message="삭제된 이미지는 복구할 수 없습니다."
          confirmLabel="삭제"
          confirmColor="#dc2626"
          iconType="warn" iconColor="#dc2626" iconBg="#fee2e2"
          onCancel={() => setCfwConfirm(null)}
          onConfirm={() => {
            const fn = cfwConfirm.onConfirm
            setCfwConfirm(null)
            fn?.()
          }}
        />
      )}
      {cfwConfirm === 'close-call' && (
        <CFWConfirm
          title="창을 닫으시겠습니까?"
          message={`현재 <b style="color:#dc2626">${voiceCallOpen?'음성통화':'화상통화'}</b> 가 진행 중입니다.<br/>창을 닫으면 통화가 종료됩니다.`}
          confirmLabel="무시하고 닫기"
          confirmColor="#fecaca"
          iconType={voiceCallOpen ? 'phone' : 'video'}
          iconColor="#dc2626" iconBg="#fee2e2"
          onCancel={() => setCfwConfirm(null)}
          onConfirm={() => {
            setCfwConfirm(null)
            if (voiceCallOpen) { setVoiceCallOpen(false); setVoiceExpanded(false); setActiveCallRoomId(null) }
            if (videoCallOpen) { setVideoCallOpen(false); setVideoCallEnded(true); setActiveCallRoomId(null) }
            onClose()
          }}
        />
      )}
      {cfwConfirm === 'leave' && (
        <CFWConfirm
          title="채팅방을 나가시겠습니까?"
          message={`<b style="color:#dc2626">"${roomName}"</b> 에서 나가면<br/>대화 내용이 모두 삭제됩니다.`}
          confirmLabel="나가기"
          confirmColor="#1d4ed8"
          iconType="leave" iconColor="#1d4ed8" iconBg="#eff6ff"
          onCancel={() => setCfwConfirm(null)}
          onConfirm={doLeaveRoom}
        />
      )}
      {cfwConfirm === 'leave-call' && (
        <CFWConfirm
          title="채팅방을 나가시겠습니까?"
          message={`현재 <b style="color:#dc2626">${voiceCallOpen?'음성통화':'화상통화'}</b> 가 진행 중입니다.<br/>나가면 통화가 종료되고<br/>대화 내용이 모두 삭제됩니다.`}
          confirmLabel="통화 종료 후 나가기"
          confirmColor="#fecaca"
          iconType="warn" iconColor="#dc2626" iconBg="#fee2e2"
          cancelLabel="취소"
          onCancel={() => setCfwConfirm(null)}
          onConfirm={doLeaveRoom}
        />
      )}
      {/* [UPDATED 2026-04-24] 통화↔원격강의 동시 접속 완전 금지 (전환 불가) */}
      {cfwConfirm === 'voice-from-video' && (
        <CFWConfirm
          title="원격강의 진행 중"
          message=""
          confirmLabel="확인"
          confirmColor="#265DA6"
          iconType="warn" iconColor="#dc2626" iconBg="#fee2e2"
          hideCancel
          onCancel={() => setCfwConfirm(null)}
          onConfirm={() => setCfwConfirm(null)}
        />
      )}
      {cfwConfirm === 'video-from-voice' && (
        <CFWConfirm
          title="통화 진행 중"
          message=""
          confirmLabel="확인"
          confirmColor="#265DA6"
          iconType="warn" iconColor="#dc2626" iconBg="#fee2e2"
          hideCancel
          onCancel={() => setCfwConfirm(null)}
          onConfirm={() => setCfwConfirm(null)}
        />
      )}
      {/* [NEW 2026-07-03] 방장 override 경고 — 다른 타입 진행 중인 방에 방장이 입장 시 */}
      {cfwConfirm === 'voice-override-lecture' && (
        <CFWConfirm
          title="강의 진행 중"
          message="강의가 진행 중입니다. 통화를 시작하면 강의가 종료됩니다. 계속하시겠습니까?"
          confirmLabel="통화 시작"
          confirmColor="#265DA6"
          iconType="warn" iconColor="#dc2626" iconBg="#fee2e2"
          onCancel={() => setCfwConfirm(null)}
          onConfirm={() => { setCfwConfirm(null); handleVoiceCall(true) }}
        />
      )}
      {cfwConfirm === 'video-override-call' && (
        <CFWConfirm
          title="통화 진행 중"
          message="통화가 진행 중입니다. 강의를 시작하면 통화가 종료됩니다. 계속하시겠습니까?"
          confirmLabel="강의 시작"
          confirmColor="#265DA6"
          iconType="warn" iconColor="#dc2626" iconBg="#fee2e2"
          onCancel={() => setCfwConfirm(null)}
          onConfirm={() => { setCfwConfirm(null); handleVideoCall(true) }}
        />
      )}
      {/* [NEW 2026-04-24] 상대방 상태별 안내 팝업 — 온라인이 아닐 때 통화 차단 */}
      {cfwConfirm === 'peer-in_call' && (
        <CFWConfirm
          title="상대방이 통화 중입니다"
          message={`<b style="color:#f59e0b">${otherUser?.username || '상대방'}</b>님은 현재 다른 통화에 참여 중이어서<br/>연결할 수 없습니다.`}
          confirmLabel="확인"
          confirmColor="#265DA6"
          iconType="phone" iconColor="#f59e0b" iconBg="rgba(245,158,11,0.15)"
          hideCancel
          onCancel={() => setCfwConfirm(null)}
          onConfirm={() => setCfwConfirm(null)}
        />
      )}
      {cfwConfirm === 'peer-in_lecture' && (
        <CFWConfirm
          title="상대방이 강의 중입니다"
          message={`<b style="color:#7c3aed">${otherUser?.username || '상대방'}</b>님은 현재 원격강의에 참여 중이어서<br/>연결할 수 없습니다.`}
          confirmLabel="확인"
          confirmColor="#265DA6"
          iconType="video" iconColor="#7c3aed" iconBg="rgba(124,58,237,0.15)"
          hideCancel
          onCancel={() => setCfwConfirm(null)}
          onConfirm={() => setCfwConfirm(null)}
        />
      )}
      {cfwConfirm === 'peer-offline' && (
        <CFWConfirm
          title="상대방이 오프라인입니다"
          message={`<b style="color:#6b7280">${otherUser?.username || '상대방'}</b>님은 현재 접속하지 않아<br/>통화를 연결할 수 없습니다.<br/>메시지를 남겨보세요.`}
          confirmLabel="확인"
          confirmColor="#265DA6"
          iconType="warn" iconColor="#6b7280" iconBg="rgba(156,163,175,0.18)"
          hideCancel
          onCancel={() => setCfwConfirm(null)}
          onConfirm={() => setCfwConfirm(null)}
        />
      )}
      {/* ── 우측 패널 내보내기 / 초대취소 확인 팝업 ── */}
      {cfwConfirm?.kind === 'panel-kick' && (
        <CFWConfirm
          title={`${cfwConfirm.name}님 내보내기`}
          message="채팅방에서 내보내시겠습니까?"
          confirmLabel="내보내기"
          cancelLabel="닫기"
          confirmColor="#dc2626"
          iconType="warn" iconColor="#dc2626" iconBg="#fee2e2"
          horizontal
          onCancel={() => setCfwConfirm(null)}
          onConfirm={async () => {
            const snapshot = { ...cfwConfirm }
            setCfwConfirm(null)
            console.log('[panel-kick] snapshot:', JSON.stringify(snapshot))
            if (!snapshot.roomId || !snapshot.uid) {
              console.error('[panel-kick] roomId or uid missing!', snapshot)
              return
            }
            try {
              const url = `/rooms/${snapshot.roomId}/members/${snapshot.uid}`
              console.log('[panel-kick] DELETE', url)
              await http.delete(url)
              useStore.setState(s => ({
                rooms: (s.rooms||[]).map(r => r.id === snapshot.roomId || r.id === Number(snapshot.roomId)
                  ? { ...r, members: (r.members||[]).filter(id => String(id) !== String(snapshot.uid)) }
                  : r
                )
              }))
              console.log('[panel-kick] ✅ 성공')
            } catch(e) {
              console.error('[panel-kick] ❌ 실패:', e?.status, e?.message)
              alert(e?.message || '내보내기 실패')
            }
          }}
        />
      )}
      {cfwConfirm?.kind === 'panel-cancelInvite' && (
        <CFWConfirm
          title={`${cfwConfirm.name}님 초대 취소`}
          message="초대를 취소하시겠습니까?"
          confirmLabel="초대 취소"
          cancelLabel="닫기"
          confirmColor="#c2700a"
          iconType="warn" iconColor="#c2700a" iconBg="#fff7ed"
          horizontal
          onCancel={() => setCfwConfirm(null)}
          onConfirm={async () => {
            const snapshot = cfwConfirm
            setCfwConfirm(null)
            try {
              await http.delete(`/invitations/${snapshot.invId}/cancel`)
              useStore.setState(s => ({ pendingInvitations: (s.pendingInvitations||[]).filter(i => i.id !== snapshot.invId) }))
              setPanelInvites(prev => prev.filter(i => i.id !== snapshot.invId))
            } catch(e) { window.dispatchEvent(new CustomEvent('at:toast', { detail:{ msg: e?.message||'취소 실패', type:'error' } })) }
          }}
        />
      )}
      {/* 채팅창 차단하기 확인 팝업 */}
      {cfwConfirm === 'block' && (
        <CFWConfirm
          title="차단하기"
          message={`${otherUser?.username || '이 사용자'}님을 차단하시겠습니까?<br/>차단하면 1:1 메시지 수신이 차단됩니다.`}
          confirmLabel="차단하기"
          confirmColor="#dc2626"
          iconType="warn" iconColor="#dc2626" iconBg="#fee2e2"
          onCancel={() => setCfwConfirm(null)}
          onConfirm={async () => {
            if (!otherId) { setCfwConfirm(null); return }
            try {
              await http.post('/blocks', { targetUserId: otherId })
              // [NEW 2026-06-24] 주소록/채팅목록 실시간 동기화 — store.users contactStatus 즉시 반영 + 재조회
              useStore.getState().patchUser?.(otherId, { contactStatus: 'blocked_by_me' })
              window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
              const fresh = await roomAPI.list()
              if (fresh) useStore.getState().setRooms(fresh)
            } catch(e) { console.error(e) }
            setCfwConfirm(null)
          }}
        />
      )}
      {/* 채팅창 차단 해제 확인 팝업 */}
      {cfwConfirm === 'unblock' && (
        <CFWConfirm
          title="차단 해제"
          message={`${otherUser?.username || '이 사용자'}님의 차단을 해제하시겠습니까?`}
          confirmLabel="차단 해제"
          confirmColor="#2563eb"
          iconType="warn" iconColor="#2563eb" iconBg="#eff6ff"
          onCancel={() => setCfwConfirm(null)}
          onConfirm={async () => {
            if (!otherId) { setCfwConfirm(null); return }
            try {
              await http.delete(`/blocks/${otherId}`)
              // [NEW 2026-06-24] 주소록/채팅목록 실시간 동기화 — 차단 해제 즉시 반영 + 재조회
              useStore.getState().patchUser?.(otherId, { contactStatus: 'accepted' })
              window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
              const fresh = await roomAPI.list()
              if (fresh) useStore.getState().setRooms(fresh)
            } catch(e) { console.error(e) }
            setCfwConfirm(null)
          }}
        />
      )}

      {/* 음성통화 — document.body 포털 (항상 최상단, 플로팅 팝업) */}
      {(voiceCallOpen || voiceEnding) && room && createPortal(
        <div style={{ position:'fixed', inset:0, zIndex:99999, pointerEvents:'none' }}>
          <div style={{ pointerEvents:'auto' }}>
        <VoiceCallOverlay
          room={room}
          user={user}
          ws={ws}
          open={voiceExpanded}
          globalMode={true}
          onOpenChat={() => { onFocus?.(); setVoiceExpanded(false) }}
          onMinimize={() => setVoiceExpanded(!voiceExpanded)}
          onClose={() => {
            ringtone.stop()
            callEndedAtRef.current = Date.now()  // [FIX] 종료 시각 기록
            setVoiceCallOpen(false); setVoiceExpanded(false)
            setVoiceEnding(false); setActiveCallRoomId(null)
            useStore.getState().clearVoiceCallRoom()  // [FIX] remount 시 voiceCallOpen 오복원 방지
          }}
          onCallEnding={() => {
            // 종료 오버레이 표시 시작 — voiceCallOpen은 false지만 컴포넌트 유지
            setVoiceEnding(true)
            setVoiceCallOpen(false)
            useStore.getState().clearVoiceCallRoom()  // [FIX] store 정리
          }}
          onSwitchVideo={(wasWaiting) => {
            ringtone.stop()
            setVoiceCallOpen(false); setVoiceExpanded(false); setActiveCallRoomId(null)
            if (wasWaiting) {
              // 수락 전 전환 — 실시간 신호 재발송 + 발신음
              const senderName = user?.username || user?.displayName || '참가자'
              ws?.send(JSON.stringify({ type:'video_signal', roomId,
                event:'call_invite', callType:'lecture',
                from: user?.id, fromName: senderName }))
              // [call_channels] 서버 자동 처리
              callerIdRef.current = user?.id
              void 0 /* [REMOVED 2026-06-21] 발신 연결음 제거 */
            }
            setVideoCallInline(true)
            setVideoCallOpen(true); setActiveCallRoomId(roomId)
          }}
          onRetry={() => {
            // 종료/거절 후 다시 음성통화 시작
            setVoiceCallOpen(false); setVoiceExpanded(false); setActiveCallRoomId(null)
            const senderName2 = user?.username || user?.displayName || '참가자'
            ws?.send(JSON.stringify({ type:'video_signal', roomId,
              event:'call_invite', callType:'voice',
              from: user?.id, fromName: senderName2, ...(otherId ? { to: otherId } : {}) }))
            callerIdRef.current = user?.id
            void 0 /* [REMOVED 2026-06-21] 발신 연결음 제거 */
            setVoiceCallOpen(true); setVoiceExpanded(true); setActiveCallRoomId(roomId)
          }}
          onCallRecord={(type, duration, status='ended') => {
            ringtone.stop()
            // [call_channels] 서버 자동 처리 — 클라이언트 별도 저장 불필요
          }}
          elapsed={callElapsed}
          fmtElapsed={fmtElapsed}
        />
          </div>
        </div>,
        document.body
      )}
    </div>
  </>
  )
}

/* ── 플로팅창 전용 입력바 — WS 전송 ── */
/* ── 입력바 전용 아이콘 버튼 ── */
function IBtn({ onClick, title, active, children, disabled, iconActive }) {
  const [hov, setHov] = useState(false)
  return (
  <button
    onMouseDown={e=>e.stopPropagation()}
    onClick={e=>{ e.stopPropagation(); if (!disabled) onClick?.() }}
    title={title} disabled={disabled}
    onMouseEnter={()=>setHov(true)} onMouseLeave={()=>setHov(false)}
    style={{ width:28, height:28, border:'none', cursor: disabled ? 'not-allowed' : 'pointer',
      background:'transparent',
      color: active ? 'var(--accent)' : hov ? '#374151' : (iconActive ? '#374151' : '#b0b5bc'),
      display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
      opacity: disabled ? 0.35 : 1, transition:'color .1s' }}>
    {children}
  </button>
  )
}

function fmtFileSize(b) {
  if (b > 1048576) return (b / 1048576).toFixed(1) + ' MB'
  return (b / 1024).toFixed(1) + ' KB'
}

// [CHANGE 2026-09-15] 확장자별 아이콘 색 — 말풍선(파일 버블)과 첨부 파일함이 같은 표를 쓴다.
//   [경고] 한쪽만 고치면 같은 파일이 두 화면에서 다른 색으로 보인다. 반드시 여기서만 수정할 것.
function getFileIconColor(ext) {
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv')  return '#217346'
  if (ext === 'docx' || ext === 'doc')                   return '#2b579a'
  if (ext === 'pptx' || ext === 'ppt')                   return '#d24726'
  if (ext === 'pdf')                                     return '#e03c31'
  if (ext === 'hwp'  || ext === 'hwpx')                  return '#0f7bc4'
  if (ext === 'zip'  || ext === 'rar' || ext === '7z')   return '#f59e0b'
  if (ext === 'txt'  || ext === 'log' || ext === 'md')   return '#6b7280'
  if (/^(png|jpe?g|gif|webp|svg|bmp|heic)$/.test(ext))   return '#7c4dff'
  if (/^(mp4|mov|avi|webm|mkv|m4v)$/.test(ext))          return '#0f766e'
  if (/^(mp3|wav|m4a|aac|ogg)$/.test(ext))               return '#be185d'
  return 'var(--accent)'
}

// ══════════════════════════════════════════════════════════════
// RoomDrawer — 채팅방 서랍 (카카오톡 스타일)
// 사진/동영상 | 파일 | 알림설정
// ══════════════════════════════════════════════════════════════
function RoomDrawer({ roomId, roomName, initialTab = 'media', onClose, inline = false, embed = false, only = null }) {
  const [tab, setTab]         = useState(initialTab)
  const [files, setFiles]     = useState([])
  const [loading, setLoading] = useState(true)
  const [preview, setPreview] = useState(null)

  const notiKey = `at_noti_${roomId}`
  // [FIX 2026-06-30] 사용자가 토글을 만진 뒤엔 마운트 GET 응답이 이를 덮어쓰지 않도록 가드.
  const notiTouched = useRef(false)
  const [notiOn,      setNotiOn]      = useState(() => { try { return localStorage.getItem(notiKey) !== 'off' } catch { return true } })
  const [notiSound,   setNotiSound]   = useState(() => { try { return localStorage.getItem(`${notiKey}_sound`) !== 'off' } catch { return true } })
  const [notiPreview, setNotiPreview] = useState(() => { try { return localStorage.getItem(`${notiKey}_preview`) !== 'off' } catch { return true } })
  const toggleNoti = (key, val, setter) => {
    if (key === notiKey) notiTouched.current = true
    setter(val)
    try { localStorage.setItem(key, val ? 'on' : 'off') } catch {}
    // [NEW 2026-06-16] 알림 토글을 서버에도 반영 — 방 알림 OFF면 서버 푸시에서 제외 (muted = !알림)
    if (key === notiKey) http.patch(`/rooms/${roomId}/notify`, { muted: !val }).catch(() => {})
  }

  // [NEW 2026-07-12] 채팅목록 '채팅방 관리'에서 알림을 일괄 변경하면 즉시 반영.
  //   (관리 모드가 localStorage 도 갱신하지만, 이미 열려 있는 이 창은 상태를 다시 읽지 않으므로
  //    이벤트로 직접 동기화한다. notiTouched 가드와 무관하게 '명시적 변경'이므로 덮어쓴다.)
  useEffect(() => {
    const h = (e) => {
      const { roomIds, muted } = e.detail || {}
      if (!Array.isArray(roomIds) || !roomIds.map(String).includes(String(roomId))) return
      setNotiOn(!muted)
      notiTouched.current = false   // 서버 값과 일치 → 이후 GET 동기화 허용
      try { localStorage.setItem(notiKey, muted ? 'off' : 'on') } catch {}
    }
    window.addEventListener('at:roomNotifyChanged', h)
    return () => window.removeEventListener('at:roomNotifyChanged', h)
  }, [roomId, notiKey])

  // [NEW 2026-06-16] 서버의 방 알림 상태로 초기 동기화 (muted=true → notiOn=false)
  //   [FIX 2026-06-30] 사용자가 이미 토글했으면 서버 응답으로 덮어쓰지 않음(late-GET revert 방지).
  useEffect(() => {
    if (!roomId) return
    http.get(`/rooms/${roomId}/notify`)
      .then(d => {
        if (notiTouched.current) return
        if (d && typeof d.muted === 'boolean') { setNotiOn(!d.muted); try { localStorage.setItem(notiKey, d.muted ? 'off' : 'on') } catch {} }
      })
      .catch(() => {})
  }, [roomId])

  useEffect(() => {
    if (!roomId) return
    let cancelled = false
    const load = () => {
      http.get(`/rooms/${roomId}/files`)
        .then(data => { if (!cancelled) { setFiles(Array.isArray(data) ? data : []); setLoading(false) } })
        .catch(() => { if (!cancelled) setLoading(false) })
    }
    setLoading(true)
    load()
    // [실시간 동기화] 이 방에 파일/이미지 메시지가 도착하면 첨부함 재조회 → count 즉시 갱신
    const onBus = (e) => {
      const m = e.detail
      if (!m || String(m.roomId) !== String(roomId)) return
      // [FIX 2026-06-30] at:filesChanged 는 명시적 첨부함 변경(삭제 포함) → 무조건 재조회
      if (e.type === 'at:filesChanged') { load(); return }
      const t = m.msg_type || m.type
      if (t === 'file' || t === 'image' || t === 'video' || m.fileUrl || m.fileName) load()
    }
    window.addEventListener('_msgBus', onBus)
    window.addEventListener('at:filesChanged', onBus)
    return () => { cancelled = true; window.removeEventListener('_msgBus', onBus); window.removeEventListener('at:filesChanged', onBus) }
  }, [roomId])

  useEffect(() => {
    if (!preview) return
    const h = e => { if (e.key === 'Escape') setPreview(null) }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [preview])

  const isImage = n => n && /\.(png|jpe?g|gif|webp|svg|bmp|heic)$/i.test(n)
  const isVideo = n => n && /\.(mp4|mov|avi|webm|mkv|m4v)$/i.test(n)
  const nameOf  = f => f.fileName || f.fileUrl || f.url || ''
  const isMedia = f => { const n = typeof f === 'string' ? f : nameOf(f); return isImage(n) || isVideo(n) }
  // [CHANGE 2026-09-13] 최소 단위 KB
  const fmtSize = b => { if (!b) return ''; if (b < 1048576) return `${Math.max(0.1, b/1024).toFixed(1)}KB`; return `${(b/1048576).toFixed(1)}MB` }
  const fmtDate = iso => { if (!iso) return ''; const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}` }
  const fmtDateFull = iso => { if (!iso) return ''; const d = new Date(iso); return `${d.getFullYear()}년 ${d.getMonth()+1}월 ${d.getDate()}일` }
  const mediaFiles = files.filter(f => isMedia(f))
  const docFiles   = files.filter(f => !isMedia(f))
  // [CHANGE 2026-09-15 v2] 첨부함 미리보기를 대화창 이미지 미리보기와 같은 뷰어로 통일.
  //   · 헤더(파일명 · 보낸사람 · 시각) + 다운로드 + 닫기(X) — 대화창 라이트박스와 동일 구성.
  //   · 이미지/동영상/PDF/텍스트는 창 안에서 바로 본다.
  //   · 오피스·한글 문서는 브라우저가 렌더하지 못하므로 '새 창으로 열기 / 다운로드' 안내를 띄운다.
  //   [경고] 닫기 버튼을 제거하지 말 것. Electron 에서 오버레이가 화면을 덮으면
  //          이 버튼이 유일한 탈출구다(이전 버전에서 앱을 못 닫는 장애가 있었다).
  const extOf     = f => (nameOf(f).split('.').pop() || '').toLowerCase()
  const isPdf     = f => extOf(f) === 'pdf'
  const isText    = f => /^(txt|log|md|csv|json|xml)$/.test(extOf(f))
  const canInline = f => isMedia(f) || isPdf(f) || isText(f)

  const openPreview = (f, list, idx) => {
    const url = f.fileUrl || f.url || ''
    if (!url) return
    setPreview({
      url, name: f.fileName, file: f,
      isVideo: isVideo(nameOf(f)), isImage: isImage(nameOf(f)),
      isPdf: isPdf(f), isText: isText(f), inline: canInline(f),
      list, idx,
    })
  }
  const prevItem = () => { if (preview?.idx > 0) openPreview(preview.list[preview.idx-1], preview.list, preview.idx-1) }
  const nextItem = () => { if (preview && preview.idx < preview.list.length-1) openPreview(preview.list[preview.idx+1], preview.list, preview.idx+1) }
  const openExternalUrl = (u) => {
    const abs = (() => { try { return new URL(u, window.location.origin).href } catch { return u } })()
    try { if (window.talkDesktop?.openExternal) { window.talkDesktop.openExternal(abs); return } } catch {}
    let w = null
    try { w = window.open(abs, '_blank', 'noopener,noreferrer') } catch {}
    if (w) return
    // [경고 2026-09-15] 새 창을 못 열어도 절대 window.location.href 로 이동하지 말 것.
    //   Electron 은 앱 창 자체가 그 파일로 이동해 버려 대화창으로 돌아올 방법이 없어진다
    //   (실제로 '미리보기를 닫지 못함' 장애가 여기서 났다). 미리보기는 그대로 두고 알리기만 한다.
    window.dispatchEvent(new CustomEvent('at:toast',
      { detail: { msg: '새 창을 열 수 없습니다. 다운로드를 이용해 주세요.', type: 'error' } }))
  }

  const ovBtn = {
    width:36, height:36, borderRadius:18, border:'none', flexShrink:0,
    background:'rgba(255,255,255,0.15)', color:'#fff', cursor:'pointer',
    textDecoration:'none', display:'flex', alignItems:'center', justifyContent:'center',
  }
  const navBtn = side => ({
    position:'absolute', [side]:12, top:'50%', transform:'translateY(-50%)',
    width:40, height:40, borderRadius:20, border:'none',
    background:'rgba(255,255,255,0.12)', color:'#fff', fontSize:24, lineHeight:1,
    display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer',
  })

  // [CHANGE 2026-09-15] embed/inline/drawer 3벌로 복붙돼 있던 오버레이를 하나로 통합.
  const PreviewLayer = preview ? createPortal(
    <div onClick={() => setPreview(null)}
      style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.92)', zIndex:99999,
        display:'flex', flexDirection:'column' }}>
      {/* 헤더 — 대화창 미리보기와 동일 */}
      <div onClick={e => e.stopPropagation()}
        style={{ flexShrink:0, padding:'14px 18px',
          paddingTop:'max(14px, env(safe-area-inset-top, 14px))',
          display:'flex', alignItems:'center', gap:12,
          background:'rgba(0,0,0,0.4)', color:'#fff' }}>
        <div style={{ width:34, height:34, borderRadius:8, flexShrink:0,
          background: preview.isImage || preview.isVideo ? 'rgba(255,255,255,0.14)' : getFileIconColor(extOf(preview.file || {})),
          display:'flex', alignItems:'center', justifyContent:'center', color:'rgba(255,255,255,0.92)' }}>
          {preview.isImage || preview.isVideo ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4.5" width="18" height="15" rx="2.5"/>
              <circle cx="8.5" cy="9.5" r="1.6"/>
              <path d="M21 15.5l-4.5-4.5L7 19.5"/>
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
            </svg>
          )}
        </div>
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ fontSize:14, fontWeight:500, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
            {preview.name || '첨부파일'}
          </div>
          <div style={{ fontSize:11, color:'rgba(255,255,255,0.7)', marginTop:2 }}>
            {preview.file?.senderName || '-'}
            {preview.file?.createdAt && (
              <> · {new Date(preview.file.createdAt).toLocaleString('ko-KR', {
                month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' })}</>
            )}
            {preview.file?.fileSize ? ` · ${fmtSize(preview.file.fileSize)}` : ''}
          </div>
        </div>
        {/* [CHANGE 2026-12-02] Office 문서는 '새 창'(= 내려받기 → 보안 경고) 대신 'Office 에서 열기'(편집용, PC 만) */}
        {officeOpenHref(preview.url, preview.name) ? (
          <button onClick={e => { e.stopPropagation(); openOfficeHref(officeOpenHref(preview.url, preview.name)) }}
            title="PC 의 Office 에서 엽니다(편집할 때 — Office 보안 경고가 뜰 수 있습니다)"
            style={{ ...ovBtn, width:'auto', padding:'0 12px', fontSize:12.5, fontFamily:'inherit', whiteSpace:'nowrap', marginRight:8 }}>
            Office 에서 열기
          </button>
        ) : (
        <button onClick={e => { e.stopPropagation(); openExternalUrl(preview.url) }}
          title="새 창으로 열기" aria-label="새 창으로 열기" style={{ ...ovBtn, marginRight:8 }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 3h6v6"/><path d="M10 14 21 3"/>
            <path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>
          </svg>
        </button>
        )}
        <a href={preview.url} download={preview.name} target="_blank" rel="noreferrer"
          onClick={e => e.stopPropagation()} title="다운로드" aria-label="다운로드"
          style={{ ...ovBtn, marginRight:8 }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="7 10 12 15 17 10"/>
            <line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
        </a>
        <button onClick={e => { e.stopPropagation(); setPreview(null) }}
          title="닫기" aria-label="닫기" style={ovBtn}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>

      {/* 본문 */}
      <div onClick={() => setPreview(null)}
        style={{ flex:1, position:'relative', display:'flex', alignItems:'center',
          justifyContent:'center', padding:20, overflow:'auto', minHeight:0 }}>
        {preview.isVideo ? (
          <video src={preview.url} controls autoPlay onClick={e => e.stopPropagation()}
            style={{ maxWidth:'100%', maxHeight:'100%', borderRadius:8 }}/>
        ) : preview.isImage ? (
          <img src={preview.url} alt={preview.name} onClick={e => e.stopPropagation()}
            style={{ maxWidth:'100%', maxHeight:'100%', objectFit:'contain', cursor:'zoom-out' }}/>
        ) : previewKind(preview.name) ? (
          /* [CHANGE 2026-12-02] PDF · 글 · 엑셀 · 워드 · 파워포인트 · 한글(hwpx) — 대화창 '열기' 와 같은 미리보기.
             내려받지 않으므로 Office '제한된 보기 · 콘텐츠 사용' 경고가 없다(FilePreviewModal 머리 참고) */
          <PreviewBody key={preview.url} url={preview.url} name={preview.name} size={preview.file?.fileSize} />
        ) : preview.inline ? (
          <iframe src={preview.url} title={preview.name} onClick={e => e.stopPropagation()}
            style={{ width:'100%', height:'100%', minHeight:'60vh', border:'none',
              borderRadius:8, background:'#fff' }}/>
        ) : (
          /* 브라우저가 렌더할 수 없는 형식 — 새 창/다운로드로 안내 */
          <div onClick={e => e.stopPropagation()}
            style={{ background:'rgba(255,255,255,0.08)', borderRadius:14, padding:'28px 26px',
              textAlign:'center', color:'#fff', maxWidth:340 }}>
            <div style={{ width:56, height:66, borderRadius:8, margin:'0 auto 14px',
              background:getFileIconColor(extOf(preview.file || {})),
              display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:2 }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
                stroke="rgba(255,255,255,0.9)" strokeWidth="1.8" strokeLinecap="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                <polyline points="14 2 14 8 20 8"/>
              </svg>
              <span style={{ fontSize:9, letterSpacing:.4 }}>{extOf(preview.file || {}).slice(0,4).toUpperCase()}</span>
            </div>
            <div style={{ fontSize:13, fontWeight:500, wordBreak:'break-all' }}>{preview.name}</div>
            <div style={{ fontSize:11.5, color:'rgba(255,255,255,0.65)', marginTop:8, lineHeight:1.6 }}>
              이 형식은 창 안에서 바로 볼 수 없습니다.<br/>새 창으로 열거나 내려받아 확인하세요.
            </div>
            <div style={{ display:'flex', gap:8, justifyContent:'center', marginTop:16 }}>
              <button onClick={() => openExternalUrl(preview.url)}
                style={{ fontFamily:'inherit', fontSize:12.5, padding:'7px 14px', borderRadius:8,
                  border:'none', background:'var(--accent)', color:'#fff', cursor:'pointer' }}>
                새 창으로 열기
              </button>
              <a href={preview.url} download={preview.name}
                style={{ fontFamily:'inherit', fontSize:12.5, padding:'7px 14px', borderRadius:8,
                  border:'1px solid rgba(255,255,255,0.3)', color:'#fff', textDecoration:'none' }}>
                다운로드
              </a>
            </div>
          </div>
        )}

        {preview.list?.length > 1 && (
          <>
            <button onClick={e => { e.stopPropagation(); prevItem() }} aria-label="이전"
              style={{ ...navBtn('left'), opacity: preview.idx > 0 ? 1 : 0.25 }}>‹</button>
            <button onClick={e => { e.stopPropagation(); nextItem() }} aria-label="다음"
              style={{ ...navBtn('right'), opacity: preview.idx < preview.list.length-1 ? 1 : 0.25 }}>›</button>
            <div style={{ position:'absolute', bottom:10, left:0, right:0, textAlign:'center',
              fontSize:12, color:'rgba(255,255,255,0.5)' }}>
              {preview.idx+1} / {preview.list.length} · 닫기 Esc
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  ) : null

  const TS = active => ({
    padding:'8px 12px', border:'none', background:'none', cursor:'pointer', fontSize:13,
    fontWeight: active ? 700 : 500, fontFamily:'inherit',
    color: active ? 'var(--accent)' : 'var(--text-3)',
    borderBottom: active ? '2px solid var(--accent)' : '2px solid transparent', transition:'all .15s',
  })

  const NotiRow = ({ label, sub, checked, onToggle }) => (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'12px 20px', borderBottom:'.5px solid var(--border-s)' }}>
      <div>
        <div style={{ fontSize:13, color:'var(--text-1)', fontWeight:500 }}>{label}</div>
        {sub && <div style={{ fontSize:11, color:'var(--text-3)', marginTop:2 }}>{sub}</div>}
      </div>
      <div onClick={onToggle} style={{ width:40, height:22, borderRadius:11, cursor:'pointer',
        background: checked ? 'var(--accent)' : 'var(--border)',
        display:'flex', alignItems:'center', padding:'0 2px', transition:'background .2s', flexShrink:0 }}>
        <div style={{ width:18, height:18, borderRadius:'50%', background:'#fff',
          transform: checked ? 'translateX(18px)' : 'translateX(0)', transition:'transform .2s', boxShadow:'0 1px 4px rgba(0,0,0,.2)' }}/>
      </div>
    </div>
  )

  const Inner = (
    <>
      {/* 헤더 — embed(아코디언) 모드에서는 숨김 (아코디언 행이 헤더 역할) */}
      {!embed && (
      <div style={{ height:44, display:'flex', alignItems:'center', justifyContent:'space-between',
        padding:'0 14px', borderBottom:'.5px solid var(--border-s)', flexShrink:0 }}>
        <span style={{ fontSize:15, fontWeight:700, color:'var(--text-1)' }}>{tab==='noti'?'알림 설정':'첨부파일'}</span>
        <button onClick={onClose} style={{ width:32, height:32, border:'none', background:'none', cursor:'pointer',
          display:'flex', alignItems:'center', justifyContent:'center', color:'var(--text-3)', borderRadius:8 }}>
          <svg width="16" height="16" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M2 2l8 8M10 2l-8 8"/></svg>
        </button>
      </div>
      )}
      {/* 탭 — only 로 노출 탭 제한, 단일 탭이면 탭바 숨김 */}
      {(() => {
        const TABS = [
          { key:'media', label:'사진/동영상' },
          { key:'file',  label:'파일' },
          { key:'noti',  label:'알림' },
        ].filter(t => !only || only.includes(t.key))
        if (TABS.length <= 1) return null
        return (
          <div style={{ display:'flex', borderBottom:'.5px solid var(--border-s)', flexShrink:0 }}>
            {TABS.map(t => (
              <button key={t.key} style={TS(tab===t.key)} onClick={()=>setTab(t.key)}>{t.label}</button>
            ))}
            <span style={{ marginLeft:'auto', display:'flex', alignItems:'center', padding:'0 16px', fontSize:11, color:'var(--text-3)' }}>
              {tab==='media' ? `${mediaFiles.length}개` : tab==='file' ? `${docFiles.length}개` : ''}
            </span>
          </div>
        )
      })()}
      {/* 본문 */}
      <div style={{ flex:1, overflowY:'auto' }}>
        {tab==='media' && (loading
          ? <div style={{ textAlign:'center', padding:40, color:'var(--text-3)', fontSize:13 }}>불러오는 중...</div>
          : mediaFiles.length === 0
            ? <div style={{ textAlign:'center', padding:40, color:'var(--text-3)', fontSize:13 }}>
                <div style={{ fontSize:32, marginBottom:8 }}>🖼</div>
                공유된 사진/동영상이 없습니다
              </div>
            : <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:3, padding:3 }}>
                {mediaFiles.map((f,i) => {
                  const url = f.fileUrl || f.url || ''
                  return (
                    <div key={f.id||i} onClick={()=>openPreview(f,mediaFiles,i)}
                      style={{ aspectRatio:'1', overflow:'hidden', cursor:'pointer', background:'var(--bg-page)', position:'relative' }}>
                      {isVideo(f.fileName)
                        ? <div style={{ width:'100%', height:'100%', display:'flex', alignItems:'center', justifyContent:'center', background:'#111', color:'#fff', fontSize:24 }}>▶</div>
                        : <img src={url} alt={f.fileName} style={{ width:'100%', height:'100%', objectFit:'cover' }}/>
                      }
                    </div>
                  )
                })}
              </div>
        )}
        {tab==='file' && (loading
          ? <div style={{ textAlign:'center', padding:40, color:'var(--text-3)', fontSize:13 }}>불러오는 중...</div>
          : docFiles.length === 0
            ? <div style={{ textAlign:'center', padding:40, color:'var(--text-3)', fontSize:13 }}>
                <div style={{ fontSize:32, marginBottom:8 }}>📄</div>
                공유된 파일이 없습니다
              </div>
            : <div>
                {docFiles.map((f,i) => {
                  // [CHANGE 2026-09-15] 대화창 파일 말풍선과 동일한 확장자 아이콘 사용
                  const ext = (f.fileName || '').split('.').pop().toLowerCase()
                  return (
                  <a key={f.id||i} href={f.fileUrl||f.url||'#'} target="_blank" rel="noopener noreferrer"
                    onClick={e => { e.preventDefault(); openPreview(f, docFiles, i) }}
                    style={{ display:'flex', alignItems:'center', gap:12, padding:'12px 20px',
                      borderBottom:'.5px solid var(--border-s)', textDecoration:'none', color:'var(--text-1)' }}>
                    <div style={{ width:32, height:38, borderRadius:6, flexShrink:0,
                      background: getFileIconColor(ext),
                      display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:1 }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
                        stroke="rgba(255,255,255,0.9)" strokeWidth="1.8" strokeLinecap="round">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                        <polyline points="14 2 14 8 20 8"/>
                      </svg>
                      <span style={{ fontSize:7.5, color:'#fff', fontWeight:400, letterSpacing:.4,
                        maxWidth:28, overflow:'hidden', textOverflow:'clip', whiteSpace:'nowrap' }}>
                        {ext.slice(0,4).toUpperCase()}
                      </span>
                    </div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:500, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{f.fileName}</div>
                      <div style={{ fontSize:11, color:'var(--text-3)', marginTop:2 }}>{fmtSize(f.fileSize)} · {fmtDateFull(f.createdAt)}</div>
                    </div>
                  </a>
                  )
                })}
              </div>
        )}
        {tab==='noti' && (
          <div>
            {NotiRow({ label: '알림', sub: '이 채팅방의 알림을 받습니다', checked: notiOn, onToggle: () => toggleNoti(notiKey, !notiOn, setNotiOn) })}
          </div>
        )}
      </div>
    </>
  )

  return embed ? (
    <div style={{ display:'flex', flexDirection:'column', maxHeight:340, overflow:'hidden',
      background:'transparent' }}>
      {Inner}
      {PreviewLayer}
    </div>
  ) : inline ? (
    <div style={{ display:'flex', flexDirection:'column', height:'100%', overflow:'hidden',
      background:'var(--bg-surface)' }}>
      {Inner}
      {PreviewLayer}
    </div>
  ) : (
    <>
    <div style={{ position:'fixed', inset:0, zIndex:2000, display:'flex', alignItems:'stretch', justifyContent:'flex-end' }}
      onClick={onClose}>
      <div style={{ width:Math.min(680, window.innerWidth-40), height:'100%', background:'var(--bg-surface)',
        display:'flex', flexDirection:'column', boxShadow:'-4px 0 32px rgba(0,0,0,.15)', overflow:'hidden' }}
        onClick={e=>e.stopPropagation()}>
        {Inner}
      </div>
    </div>
    {PreviewLayer}
    </>
  )
}

function FloatInputBar({ room, isBotRoom = false }) {
  const rooms = useStore(s => s.rooms)
  const ws    = useStore(s => s.ws)
  const { isMobile } = useBreakpoint()
  const openWins = useStore(s => s.openWindows)
  const selfId   = useStore(s => s.user?.id)   // [v13] pending sender/receiver 판별용
  const liveRoom = (rooms||[]).find(r => r.id === room?.id)
    || (openWins||[]).find(w => w.id === room?.id)?.room
    || room
  const roomId   = liveRoom?.id
  const [text,        setText]        = useState('')
  const [uploading,   setUploading]   = useState(false)
  const [showEmoji,   setShowEmoji]   = useState(false)
  const [attachments, setAttachments] = useState([])   // { id, file, dataUrl, type }
  const [isDragOver,  setIsDragOver]  = useState(false)
  const [replyMsg,    setReplyMsg]     = useState(null)  // 답장 대상 메시지
  const fileRef      = useRef(null)
  const textareaRef  = useRef(null)
  const wrapRef      = useRef(null)
  const dragCounter  = useRef(0)
  const attachIdRef  = useRef(0)

  // [FIX 2026-04-30 v13] 1:1 대화 요청 대기 상태에서 입력 차단
  //   문제: 이전 "카카오 방식 즉시 대화 허용" 정책으로 pending 입력을 풀어놨더니,
  //         pending_sent 상태에서 텍스트 전송 → 서버가 매 메시지마다
  //         "1:1 대화를 요청했습니다" 시스템 메시지를 중복 생성 (시안 화살표 위치).
  //   해결: 수신자가 수락하기 전까지는 입력란 비활성화. 수락 후 자동 활성화.
  //   - 발신자(A) pending_sent: 수락 대기 → 입력 차단
  //   - 수신자(B) pending:      수락 전        → 입력 차단 (수락 카드로 유도)
  //   - 양쪽 다 수락 후 status='open' 으로 전환되면 자동으로 입력 가능
  // [카카오톡 방식] pending_sent 상태에서도 즉시 대화 가능 — 수락 대기 없음
  const isPendingDirect = false
  const blockedByOtherStatus = liveRoom?.status === 'blocked' && liveRoom?.type === 'direct'
  const isDisabled =
    isBotRoom ||    // 알림봇 방 — 대화 불가
    !roomId ||
    String(roomId).startsWith('pending_') ||
    liveRoom?._isPending ||
    liveRoom?._kicked ||                                // [FIX 2026-06-03] 강퇴당함 → 입력 불가
    !!liveRoom?.restriction ||                          // [NEW 2026-11-24] 협력 관계 해제로 사용 제한('room' 방 전체 / 'self' 나만)
    ['pre_request','blocked','kicked'].includes(liveRoom?.status)

  // [v13] 비활성화 사유별 placeholder/title — 사용자 안내
  const _disabledReason = (() => {
    if (!isDisabled) return null
    if (isBotRoom) return '알림봇 방에는 답장할 수 없습니다'
    if (liveRoom?.restriction === 'room') return '협력 관계가 해제되어 사용이 제한된 대화방입니다'
    if (liveRoom?.restriction === 'self') return '협력 관계가 해제되어 이 대화방에서 메시지를 보낼 수 없습니다'
    if (liveRoom?._kicked || liveRoom?.status === 'kicked') return '내보내져 메시지를 보낼 수 없습니다'
    if (liveRoom?.status === 'blocked') return '차단된 사용자입니다'
    // isPendingDirect 제거됨 (카카오톡 방식)
    if (liveRoom?.status === 'pre_request') return '먼저 대화 요청을 보내주세요'
    return null
  })()

  // textarea 높이 자동 조절 (최소 32px, 최대 96px=약 4줄)
  const autoResize = (el) => {
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 150) + 'px'
  }

  // [FIX] at:focusInput 이벤트 처리를 FloatInputBar 내부로 이동 —
  //   textareaRef가 이 컴포넌트 스코프에 있으므로 여기서 처리해야 함
  useEffect(() => {
    if (!roomId) return
    const handler = (e) => {
      if (e.detail?.roomId !== roomId) return
      setTimeout(() => textareaRef.current?.focus(), 30)
    }
    window.addEventListener('at:focusInput', handler)
    return () => window.removeEventListener('at:focusInput', handler)
  }, [roomId])

  // 답장 이벤트 수신
  useEffect(() => {
    if (!roomId) return
    const handler = (e) => {
      if (e.detail?.roomId !== roomId) return
      setReplyMsg(e.detail.msg)
      setTimeout(() => textareaRef.current?.focus(), 30)
    }
    window.addEventListener('at:replyMsg', handler)
    return () => window.removeEventListener('at:replyMsg', handler)
  }, [roomId])

  // 플로팅 바 종료 버튼 → 통화 종료
  useEffect(() => {
    if (!roomId) return
    const handler = (e) => {
      if (e.detail?.roomId !== roomId) return
      ringtone.stop()
      setVoiceCallOpen(false); setVoiceExpanded(false); setActiveCallRoomId(null)
    }
    window.addEventListener('at:endCall', handler)
    return () => window.removeEventListener('at:endCall', handler)
  }, [roomId])

  // 소켓 가져오기 헬퍼 (store ws → window.__atWS 순으로 readyState 1인 것)
  const getReadySock = () =>
    (ws?.readyState === 1 ? ws : null) ||
    (window.__atWS?.readyState === 1 ? window.__atWS : null)

  // [NEW 2026-06-05] 입력 중(typing) 전송
  const typingTimerRef    = useRef(null)
  const lastTypingSentRef = useRef(0)
  const sendTyping = (isTyping) => {
    if (isDisabled || !roomId) return
    const sock = getReadySock()
    if (sock) sock.send(JSON.stringify({ type: 'typing', roomId, isTyping }))
  }
  const onTypingInput = () => {
    const now = Date.now()
    if (now - lastTypingSentRef.current > 2000) { lastTypingSentRef.current = now; sendTyping(true) }
    clearTimeout(typingTimerRef.current)
    typingTimerRef.current = setTimeout(() => { lastTypingSentRef.current = 0; sendTyping(false) }, 3000)
  }
  const stopTyping = () => {
    clearTimeout(typingTimerRef.current)
    lastTypingSentRef.current = 0
    sendTyping(false)
  }
  useEffect(() => () => { clearTimeout(typingTimerRef.current); sendTyping(false) }, [roomId])

  const send = async (content = text, msgType = 'text') => {
    const t = content.trim()
    if (!t || isDisabled) return

    let sock = getReadySock()

    // ws가 재연결 중(3초)일 수 있으므로 최대 2.5초 폴링 대기
    if (!sock) {
      for (let i = 0; i < 5; i++) {
        await new Promise(res => setTimeout(res, 500))
        sock = getReadySock()
        if (sock) break
      }
    }

    if (!sock) {
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: '서버 연결이 끊겼습니다. 잠시 후 다시 시도해주세요.', type: 'error' }
      }))
      return
    }

    try {
      // 답장: 기존 대화말(인용) 위, 답변은 '↳' 프리픽스로 아래 — [CHANGE 2026-07-06]
      const finalContent = replyMsg
        ? `${replyMsg.senderName || ''}: ${(replyMsg.content || replyMsg.fileName || '').slice(0, 60)}\n↳ ${t}`
        : t
      sock.send(JSON.stringify({ type: 'message', roomId, msgType, content: finalContent }))
      setText('')
      setReplyMsg(null)
      if (textareaRef.current) textareaRef.current.style.height = 'auto'
    } catch (err) {
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: '메시지 전송 실패. 연결 상태를 확인해주세요.', type: 'error' }
      }))
    }
  }

  // ── 첨부 카드 추가 ────────────────────────────────────────
  const addAttachment = (file) => {
    if (!file) return
    // [NEW 2026-06-24] 업로드 전 파일 크기 제한 검사 (서버 50MB 와 동일)
    const MAX_BYTES = 50 * 1024 * 1024
    if (file.size > MAX_BYTES) {
      const mb = (file.size / 1024 / 1024).toFixed(1)
      window.dispatchEvent(new CustomEvent('at:toast', { detail: {
        msg: `파일 크기는 50MB 이하만 가능합니다. (${file.name} · ${mb}MB)`, type: 'error' } }))
      return
    }
    const id   = ++attachIdRef.current
    const type = file.type.startsWith('image/') ? 'image' : 'file'
    if (type === 'image') {
      const reader = new FileReader()
      reader.onload = ev => setAttachments(prev => [...prev, { id, file, dataUrl: ev.target.result, type }])
      reader.readAsDataURL(file)
    } else {
      setAttachments(prev => [...prev, { id, file, dataUrl: null, type }])
    }
  }
  const removeAttachment = (id) => setAttachments(prev => prev.filter(a => a.id !== id))

  const handleFile = (e) => {
    Array.from(e.target.files || []).forEach(addAttachment)
    e.target.value = ''
  }

  // ── 드래그 앤 드롭 (dragenter 카운터) ──────────────────────
  const handleDragEnter = (e) => {
    e.preventDefault(); e.stopPropagation()
    dragCounter.current++
    // 전체 창 오버레이(CFW)로 통합 — 입력창 자체 오버레이는 표시 안 함
  }
  const handleDragOver2 = (e) => { e.preventDefault(); e.stopPropagation() }
  const handleDragLeave2 = (e) => {
    e.preventDefault(); e.stopPropagation()
    dragCounter.current--
    if (dragCounter.current <= 0) { dragCounter.current = 0; setIsDragOver(false) }
  }
  const handleDrop2 = (e) => {
    // document 캡처 레벨에서 처리하므로 여기서는 버블링만 차단
    e.preventDefault(); e.stopPropagation()
    dragCounter.current = 0; setIsDragOver(false)
  }

  // ── 클립보드 붙여넣기 (document capture — textarea가 먼저 소비하는 문제 해결) ──
  const handlePaste2 = (e) => {
    const items = Array.from(e.clipboardData?.items || [])
    const imgItem = items.find(i => i.type.startsWith('image/'))
    if (imgItem) {
      e.preventDefault()
      e.stopPropagation()
      const blob = imgItem.getAsFile()
      if (!blob) return
      const ext  = (blob.type.split('/')[1] || 'png').replace('jpeg','jpg')
      const file = new File([blob], `clipboard_${Date.now()}.${ext}`, { type: blob.type })
      addAttachment(file)
    }
  }

  // at:dropFiles 이벤트 수신 — CFW 확인창 전송 버튼 → 직접 업로드+전송
  useEffect(() => {
    let lastHandledTs = 0  // [FIX] 같은 이벤트 중복 처리 방지 (동일 roomId FloatInputBar 2개 마운트 시)
    const handler = async (e) => {
      const { files, roomId: evRoomId, _ts } = e.detail || {}
      if (evRoomId !== room?.id) return
      if (!files?.length) return
      // 동일 이벤트 중복 실행 방지 (timestamp 기준 50ms 이내 무시)
      if (_ts && _ts === lastHandledTs) return
      lastHandledTs = _ts || Date.now()
      sendAllWithFilesRef.current?.(files)
    }
    window.addEventListener('at:dropFiles', handler)
    return () => window.removeEventListener('at:dropFiles', handler)
  }, [room?.id])

  // document capture phase — textarea 보다 먼저 이미지 붙여넣기 가로채기
  useEffect(() => {
    const onPaste = (e) => {
      if (isDisabled) return
      if (!wrapRef.current?.contains(document.activeElement)) return
      const items = Array.from(e.clipboardData?.items || [])
      const imgItem = items.find(i => i.type.startsWith('image/'))
      if (!imgItem) return
      e.preventDefault()
      e.stopPropagation()
      const blob = imgItem.getAsFile()
      if (!blob) return
      const ext  = (blob.type.split('/')[1] || 'png').replace('jpeg','jpg')
      const file = new File([blob], `clipboard_${Date.now()}.${ext}`, { type: blob.type })
      addAttachment(file)
    }
    document.addEventListener('paste', onPaste, true)
    return () => document.removeEventListener('paste', onPaste, true)
  }, [isDisabled])

  // ── 전송 (텍스트 + 첨부) ──────────────────────────────────
  const sendAllRef = useRef(null)
  const sendAllWithFilesRef = useRef(null)
  const sendAll = async () => {
    sendAllRef.current = sendAll  // ref 최신화
    const t = text.trim()
    if (!t && !attachments.length) return
    if (isDisabled) return

    // ── 텍스트만 있는 경우 ──────────────────────────────────
    if (!attachments.length) { await send(t); return }

    // ── 파일 첨부가 있는 경우 ───────────────────────────────
    // [CHANGE 2026-06-24] Flutter 동일: 전송 클릭 즉시 입력창 비우고 대화창에 업로드 말풍선 표시.
    //   입력창 버튼엔 어떤 로딩도 표시하지 않음. 진행 표시는 오직 대화창 말풍선.
    let uploaded = []
    const pending = attachments.slice()  // 전송할 첨부 캡처
    // 각 첨부마다 임시 메시지 추가
    const tempIds = pending.map((att) => {
      const tid = `upl_${Date.now()}_${Math.random().toString(36).slice(2,7)}`
      const isImg = att.type === 'image' || (att.file.type||'').startsWith('image/')
      window.dispatchEvent(new CustomEvent('at:upload:add', { detail: { roomId, msg: {
        id: tid,
        type: 'file', msg_type: 'file',
        roomId,
        senderId: selfId,
        content: att.file.name,
        fileName: att.file.name,
        fileSize: att.file.size,
        fileUrl: isImg ? (att.dataUrl || '') : '',
        createdAt: new Date().toISOString(),
        _uploadStatus: 'uploading',
        _uploadProgress: 0,
        _isImage: isImg,
      } } }))
      return tid
    })
    // 입력창 즉시 초기화 (전송 클릭 직후)
    setAttachments([])
    setText('')
    stopTyping()
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
    try {
      for (let i = 0; i < pending.length; i++) {
        const att = pending[i]
        const tid = tempIds[i]
        const up = await uploadFile(att.file, (p) => {
          window.dispatchEvent(new CustomEvent('at:upload:progress', { detail: { roomId, tempId: tid, progress: p } }))
        })
        uploaded.push({ att, up, tid })
      }
    } catch(err) {
      // 실패한 임시 메시지를 failed 상태로 표시
      tempIds.forEach(tid => window.dispatchEvent(new CustomEvent('at:upload:progress', { detail: { roomId, tempId: tid, status: 'failed' } })))
      window.dispatchEvent(new CustomEvent('at:toast',{detail:{msg:`업로드 실패: ${err.message||'오류'}`,type:'error'}}))
      return
    }
    // 업로드 완료 → 임시 메시지 제거 (실제 메시지는 WS echo 로 추가됨)
    window.dispatchEvent(new CustomEvent('at:upload:remove', { detail: { roomId, tempIds } }))

    // Step 2: 소켓 연결 확인
    let sock = getReadySock()
    if (!sock) for (let i=0;i<5;i++) { await new Promise(r=>setTimeout(r,500)); sock=getReadySock(); if(sock) break }
    if (!sock) { window.dispatchEvent(new CustomEvent('at:toast',{detail:{msg:'연결 끊김',type:'error'}})); return }

    // Step 3: 텍스트 → 파일 순서로 즉시 일괄 전송 (타임스탬프 동일 그룹)
    if (t) {
      sock.send(JSON.stringify({ type:'message', roomId, msgType:'text', content: t }))
    }
    for (const { up } of uploaded) {
      sock.send(JSON.stringify({
        type:'message', roomId, msgType:'file',
        content: up.fileName, fileName: up.fileName,
        fileSize: up.fileSize, fileUrl: up.url,
      }))
    }

    // 입력창은 위에서 이미 초기화됨
  }

  // 드롭 확인창 전송 — 파일 배열 직접 업로드+전송 (입력창 state 경유 없음)
  const sendAllWithFiles = async (files) => {
    if (!files?.length || isDisabled) return
    const sock = ws
    if (!sock || sock.readyState !== 1) return
    // [NEW 2026-06-24] 드롭 파일 크기 제한 검사 — 초과분 제외 + 안내
    const MAX_BYTES = 50 * 1024 * 1024
    const oversized = files.filter(f => f.size > MAX_BYTES)
    files = files.filter(f => f.size <= MAX_BYTES)
    if (oversized.length) {
      const names = oversized.map(f => `${f.name} (${(f.size/1024/1024).toFixed(1)}MB)`).join(', ')
      window.dispatchEvent(new CustomEvent('at:toast', { detail: {
        msg: `파일 크기는 50MB 이하만 가능합니다: ${names}`, type: 'error' } }))
    }
    if (!files.length) return
    // [CHANGE 2026-06-24] 드롭 파일도 낙관적 업로드 말풍선 (이벤트 위임)
    const tempIds = files.map((file) => {
      const tid = `upl_${Date.now()}_${Math.random().toString(36).slice(2,7)}`
      const isImg = (file.type||'').startsWith('image/')
      window.dispatchEvent(new CustomEvent('at:upload:add', { detail: { roomId, msg: {
        id: tid, type:'file', msg_type:'file', roomId, senderId: selfId,
        content: file.name, fileName: file.name, fileSize: file.size, fileUrl: '',
        createdAt: new Date().toISOString(),
        _uploadStatus: 'uploading', _uploadProgress: 0, _isImage: isImg,
      } } }))
      return tid
    })
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i]; const tid = tempIds[i]
        const up = await uploadFile(file, (p) => {
          window.dispatchEvent(new CustomEvent('at:upload:progress', { detail: { roomId, tempId: tid, progress: p } }))
        })
        window.dispatchEvent(new CustomEvent('at:upload:remove', { detail: { roomId, tempIds: [tid] } }))
        sock.send(JSON.stringify({
          type:'message', roomId, msgType:'file',
          content: up.fileName, fileName: up.fileName,
          fileSize: up.fileSize, fileUrl: up.url,
        }))
      }
    } catch(err) {
      tempIds.forEach(tid => window.dispatchEvent(new CustomEvent('at:upload:progress', { detail: { roomId, tempId: tid, status: 'failed' } })))
      console.error('[DROP] sendAllWithFiles 오류:', err)
    }
  }

  // sendAllWithFilesRef 항상 최신 함수로 유지
  useEffect(() => { sendAllWithFilesRef.current = sendAllWithFiles })

  // 굵게 버튼 핸들러 (return 밖으로 분리 — esbuild regex 오파싱 방지)


  const sendBtnOpacity = (!text.trim() && attachments.length === 0) || isDisabled ? 0.35 : 1

  const handleBold = () => {
    const el = textareaRef.current
    if (!el) return
    const s = el.selectionStart
    const e = el.selectionEnd
    const star = '**'
    if (s === e) {
      const b = text.slice(0, s)
      const a = text.slice(s)
      setText(b + star + star + a)
      setTimeout(() => { el.setSelectionRange(s + 2, s + 2); el.focus() }, 0)
    } else {
      const sel = text.slice(s, e)
      const isBold = sel.startsWith(star) && sel.endsWith(star)
      setText(isBold
        ? text.slice(0, s) + sel.slice(2, -2) + text.slice(e)
        : text.slice(0, s) + star + sel + star + text.slice(e))
      setTimeout(() => el.focus(), 0)
    }
  }

  // 자주 쓰는 이모티콘 세트
  const EMOJIS = ['😊','😂','👍','❤️','🙏','😅','🔥','✅','💯','🎉','😭','😍','👏','🤔','😎','💪','🥹','😤','🫡','🤗']



  return (
    <div ref={wrapRef}
      style={{ borderTop:'.5px solid var(--border)', flexShrink:0, background:'var(--bg-surface)',
        position:'relative', padding:'6px 8px 8px' }}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver2}
      onDragLeave={handleDragLeave2}
      onDrop={handleDrop2}
      onPaste={handlePaste2}>

      <input ref={fileRef} type="file" style={{ display:'none' }}
        onChange={handleFile}
        accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip"/>

      {/* 드래그 오버 오버레이 */}
      {isDragOver && (
        <div style={{ position:'absolute', inset:0, zIndex:20,
          background:'rgba(38,93,166,0.06)', border:'2px solid var(--accent)',
          borderRadius:10, display:'flex', alignItems:'center', justifyContent:'center',
          flexDirection:'column', gap:6, pointerEvents:'none' }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
          <span style={{ fontSize:12, color:'var(--accent)', fontWeight:400 }}>파일을 입력창에 추가합니다</span>
        </div>
      )}

      {/* ── 통합 입력창 ── */}
      <div style={{ background:'#fff', display:'flex', flexDirection:'column' }}>
          {/* 답장 미리보기 */}
          {replyMsg && (
            <div style={{ display:'flex', alignItems:'center', gap:8, padding:'6px 12px 4px',
              borderTop:'.5px solid var(--border-s)', background:'var(--bg-page)' }}>
              <div style={{ width:3, height:36, borderRadius:2, background:'var(--accent)', flexShrink:0 }}/>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontSize:10, color:'var(--text-3)', marginBottom:1 }}>
                  <span style={{ fontWeight:600, color:'var(--accent)' }}>{replyMsg.senderName || ''}</span>
                  <span>에게 답장하기</span>
                </div>
                <div style={{ fontSize:12, color:'var(--text-2)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {replyMsg.content || (replyMsg.fileName ? `📎 ${replyMsg.fileName}` : '')}
                </div>
              </div>
              <button onClick={() => setReplyMsg(null)}
                style={{ width:20, height:20, border:'none', background:'none', cursor:'pointer',
                  display:'flex', alignItems:'center', justifyContent:'center', color:'var(--text-3)', borderRadius:4, flexShrink:0 }}>
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M2 2l8 8M10 2l-8 8"/>
                </svg>
              </button>
            </div>
          )}

          {/* ① 텍스트 입력 (최상단 */}
          <textarea
            ref={textareaRef}
            value={text}
            onChange={e => { setText(e.target.value); autoResize(e.target); onTypingInput() }}
            onKeyDown={e => {
              if (e.key==='Enter' && !e.shiftKey) { e.preventDefault(); sendAll() }
            }}
            placeholder={isBotRoom ? '에셋톡 알림은 공지 전용입니다' : blockedByOtherStatus ? '차단되어 메시지를 보낼 수 없습니다' : _disabledReason ? _disabledReason : !ws && !window.__atWS ? '🔄 서버 재연결 중...' : (isMobile ? '메시지 입력...' : '메시지 입력... (Shift+Enter 줄바꿈)')}
            title={_disabledReason || undefined}
            disabled={isDisabled}
            rows={1}
            style={{ border:'none', background:'transparent',
              padding:'8px 10px 6px', fontSize: isMobile ? 16 : 13, color:'var(--text-1)',
              outline:'none', fontFamily:'inherit', resize:'none', lineHeight:1.5,
              opacity:isDisabled ? 0.5 : 1, overflowY:'hidden' }}
          />

          {/* ② 이모티콘 패널 */}
          {showEmoji && (
            <div style={{ padding:'6px 8px 4px', display:'flex', flexWrap:'wrap', gap:3,
              borderTop:'.5px solid var(--border)' }}>
              {EMOJIS.map(e => (
                <button key={e} onClick={()=>{ setText(t=>t+e) }}
                  style={{ width:24,height:24,border:'none',background:'none',cursor:'pointer',
                    fontSize:14,borderRadius:5,display:'flex',alignItems:'center',justifyContent:'center' }}
                  onMouseEnter={ev=>ev.currentTarget.style.background='var(--accent-light)'}
                  onMouseLeave={ev=>ev.currentTarget.style.background='none'}>
                  {e}
                </button>
              ))}
            </div>
          )}

          {/* ③ 첨부 미리보기 (파일 중간 */}
          {attachments.length > 0 && (
            <div style={{ padding:'4px 8px 6px', display:'flex', flexDirection:'column', gap:5,
              maxHeight:220, overflowY:'auto',
              scrollbarWidth:'thin', scrollbarColor:'var(--border) transparent' }}>
              {attachments.filter(a => a.type === 'image' && a.dataUrl).map(att => (
                <div key={att.id} style={{ position:'relative', display:'inline-block', maxWidth:'100%' }}>
                  <img src={att.dataUrl} alt=""
                    style={{ maxWidth:'100%', maxHeight:200, borderRadius:7,
                      border:'.5px solid var(--border)', display:'block', objectFit:'contain' }}/>
                  <button onClick={()=>removeAttachment(att.id)}
                    style={{ position:'absolute',top:5,right:5,width:20,height:20,borderRadius:'50%',
                      border:'none',background:'rgba(0,0,0,0.45)',color:'#fff',cursor:'pointer',
                      display:'flex',alignItems:'center',justifyContent:'center',padding:0 }}>
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                  </button>
                </div>
              ))}
              {attachments.filter(a => a.type !== 'image').map(att => {
                const ext = att.file.name.split('.').pop().toLowerCase()
                const iconColor = getFileIconColor(ext)
                const extLabel = ext.toUpperCase()
                const sizeStr = fmtFileSize(att.file.size)
                return (
                  <div key={att.id} style={{ display:'flex',alignItems:'center',gap:8,
                    padding:'7px 9px 7px 7px',background:'#fff',
                    border:'.5px solid var(--border)',borderRadius:9 }}>
                    <div style={{ width:36,height:40,borderRadius:5,background:iconColor,
                      display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',flexShrink:0,gap:1 }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.9)" strokeWidth="2" strokeLinecap="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                      <span style={{ fontSize:7,color:'#fff',fontWeight:400,letterSpacing:.5 }}>{extLabel}</span>
                    </div>
                    <div style={{ flex:1,minWidth:0 }}>
                      <div style={{ fontSize:12,fontWeight:400,color:'var(--text-1)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap' }}>{att.file.name}</div>
                      <div style={{ fontSize:10,color:'var(--text-3)',marginTop:1 }}>{sizeStr} · 전송 대기 중</div>
                    </div>
                    <button onClick={()=>removeAttachment(att.id)}
                      style={{ width:20,height:20,borderRadius:'50%',border:'none',background:'#d1d5db',
                        color:'#fff',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,padding:0 }}>
                      <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                    </button>
                  </div>
                )
              })}
            </div>
          )}

          {/* ④ 툴바 (최하단 — 아이콘 좌측 정렬, 전송 버튼 우측 */}
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
            padding:'4px 8px 5px', background:'var(--bg-surface, #ffffff)' }}>
            {/* 좌측: 기능 아이콘 */}
            <div style={{ display:'flex', alignItems:'center', gap:2 }}>
              <IBtn onClick={()=>fileRef.current?.click()} title="파일 첨부" disabled={isDisabled} iconActive={!!text.trim() || attachments.length > 0}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
              </IBtn>
              <IBtn onClick={()=>setShowEmoji(v=>!v)} title="이모티콘" active={showEmoji} disabled={isDisabled} iconActive={!!text.trim() || attachments.length > 0}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>
              </IBtn>
              {/* [NEW 2026-06-07] 쪽지 — 방 참가자 전원을 받는사람으로 새 쪽지 작성 */}
              <IBtn onClick={()=>{
                const memberIds = (liveRoom?.members || []).map(id => String(id))
                const me  = useStore.getState().user
                const us  = useStore.getState().users || []
                const byId = new Map(us.map(u => [String(u.id), u]))
                const receivers = memberIds
                  .filter(id => id !== String(me?.id))
                  .map(id => byId.get(id))
                  .filter(Boolean)
                  .map(u => ({ id: u.id, username: u.username, avatarUrl: u.avatarUrl, tenantName: u.tenantName }))
                window.dispatchEvent(new CustomEvent('at:openNoteCompose', { detail: { receivers } }))
              }} title="쪽지 보내기" disabled={isDisabled} iconActive={!!text.trim() || attachments.length > 0}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
              </IBtn>

            </div>
            {/* 우측: 전송 텍스트 버튼 */}
            <button onClick={sendAll} disabled={isDisabled || (!text.trim() && !attachments.length)}
              style={{ height:32, padding:'0 16px', background:'var(--accent)', border:'none',
                borderRadius:8, display:'flex', alignItems:'center', justifyContent:'center',
                gap:5, flexShrink:0, cursor: (isDisabled || (!text.trim() && !attachments.length)) ? 'not-allowed' : 'pointer',
                opacity:sendBtnOpacity, fontFamily:'inherit', fontSize:13, fontWeight:400, color:'#fff' }}>
              전송
            </button>
          </div>
      </div>
    </div>
  )
}