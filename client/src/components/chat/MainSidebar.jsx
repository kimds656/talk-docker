// 경로: client/src/components/chat/MainSidebar.jsx
// 기능: 아이콘 사이드바(52px) + 콘텐츠 패널(258px) 통합 컴포넌트
// 수정: 2026-03-21 [FIX] 8가지 개선사항 일괄 적용
//  1. 연락처  : 이름+회사명 표시, 이메일 제거
//  2. 채팅목록 : 1:1에 회사명 추가, 시간 년월일시 포맷, 단체방 4색 그리드 아이콘
//  3. 쪽지    : + 아이콘만, 클릭 시 바로 작성 페이지 (NoteModal compose)
//  4. 메모    : + 아이콘만, 클릭 시 바로 작성 페이지 (MemoModal compose)
//  5. 파일→검색: 채팅/쪽지/메모/파일 통합검색 패널로 변경
//  6. 로그아웃 : 전용 아이콘 추가 (프로필 클릭 → 환경설정)
//  7. 환경설정 : 기어 아이콘 → 기존 SettingsModal (팝업 방식 적정)
//  [이전] 패널 전환 방식 유지 (채팅창 컨텍스트 보존)

import { useState, useMemo, useRef, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'   // [FIX 2026-06-29] 수신 알림카드를 app-root 전역 배너로 포탈
import {
  MessageCircle, MessageSquare, Users, Bell, Mail, FileText,
  Search, Plus, Star, Download, Image as ImageIcon,
  Settings, LogOut, FileSearch, Pencil, Trash2, FolderPlus, X,
  Inbox, Send, MailCheck, PenLine, Layers, Copy, Clock, Check, Paperclip,
  UserPlus2, UserCheck, HelpCircle, Megaphone,
} from 'lucide-react'
import Avatar, { avatarBaseColor } from '../ui/Avatar'
import UserStatus from '../ui/UserStatus'
import useStore from '../../store/useStore'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { useRingtone } from '../../hooks/useRingtone'
import { displayName as getDisplayName } from '../../utils/user'
import http, { roomAPI } from '../../api'
import { PreviewOpenButton } from './FileOpenLinks'   // [NEW 2026-12-05] 통합검색 파일 '열기' — 화면 안 미리보기
// [빌드 자립] 주소록 숨김/확인(협업 N) 로컬 유틸을 아래 모듈 스코프에 인라인 — 별도 util 파일 불필요
import BlockListTab from '../modals/BlockListTab'
import { fetchFolders, addFolder, updateFolder, deleteFolder, colorMeta, FOLDER_COLORS } from '../../utils/memoFolders'
import { useFavorites, isRoomFavorited } from '../../utils/favorites'
import NoticeModal from '../modals/NoticeModal'
import ProfileMenuPopup from '../ui/ProfileMenuPopup'
import BlockedModal from '../modals/BlockedModal'
import MobileTabBar from './MobileTabBar'

/* ════════════════════════════════════════════
   주소록 로컬 상태 유틸 (인라인 — 외부 파일 의존 제거)
   - 숨김(hidden): 소프트 삭제된 연락처를 주소록 목록에서만 제외
   - 확인(seen):   협업 N 뱃지를 대화 열기/프로필 클릭 시 제거
   계정별 localStorage 키로 보관, 변경 시 이벤트 발행
════════════════════════════════════════════ */
const HIDDEN_CONTACTS_EVENT = 'at:hiddenContacts:changed'
const SEEN_CONTACTS_EVENT   = 'at:seenContacts:changed'
const _lcUid = () => { try { return useStore.getState().user?.id } catch { return null } }
const _lcKey = (prefix, uid) => `at:${prefix}:${uid || 'anon'}`
const _lcReadSet = (prefix) => {
  try {
    const raw = localStorage.getItem(_lcKey(prefix, _lcUid()))
    if (!raw) return new Set()
    const arr = JSON.parse(raw)
    return new Set(Array.isArray(arr) ? arr.map(String) : [])
  } catch { return new Set() }
}
const _lcAddId = (prefix, id, evt) => {
  if (id == null) return
  try {
    const uid = _lcUid()
    const set = _lcReadSet(prefix)
    const sid = String(id)
    if (set.has(sid)) return
    set.add(sid)
    localStorage.setItem(_lcKey(prefix, uid), JSON.stringify([...set]))
    window.dispatchEvent(new CustomEvent(evt, { detail: { id: sid } }))
  } catch { /* 시크릿 모드 등 저장 실패는 무시 */ }
}
const getHiddenContactIds = () => _lcReadSet('hiddenContacts')
const hideContact         = (id) => _lcAddId('hiddenContacts', id, HIDDEN_CONTACTS_EVENT)
const getSeenContactIds   = () => _lcReadSet('seenContacts')
const markContactSeen     = (id) => {
  if (id == null) return
  const before = getSeenContactIds().has(String(id))
  _lcAddId('seenContacts', id, SEEN_CONTACTS_EVENT)
  // 좌측 레일 '주소록' 빨간 뱃지(newPartnerCount)도 함께 감소 — 프로필 클릭/대화 열기 시 1건 확인 처리
  if (!before) window.dispatchEvent(new CustomEvent('_clearContactBadge', { detail: { userId: String(id) } }))
}

/* [FIX 2026-06-10] 친구추가 시 좌측 레일 '주소록' + 협업 탭 알림뱃지 미발생 수정
   - 협업 연락처 행의 N 뱃지(isNewFriend)와 동일한 기준으로 "신규 미확인" 수를 집계.
   - 전역 users 스토어 + rooms + localStorage seen/hidden 기반 → 패널 마운트 여부와 무관하게 항상 산출 가능,
     대화 열기/프로필 클릭(markContactSeen) 시 자동 감소. (이전의 collabNewCount/newPartnerCount 카운터는
     렌더에 연결되지 않아 미표시였음 → 영구 소스로 교체) */
const computeNewCollabIds = (users, rooms, currentUser) => {
  if (!currentUser) return new Set()
  const seen   = getSeenContactIds()
  const hidden = getHiddenContactIds()
  const directRoomMap = {}
  ;(rooms || []).forEach(r => {
    if (r.type !== 'direct') return
    const otherId = (r.members || []).find(id => id !== currentUser.id)
    if (otherId != null && directRoomMap[otherId] === undefined) directRoomMap[otherId] = r
  })
  const out = new Set()
  ;(users || []).forEach(u => {
    if (!u || u.id === currentUser.id) return
    if (hidden.has(String(u.id))) return
    if (seen.has(String(u.id))) return
    // 협업(타사 ERP·파트너·비회원) 판정 — 연락처 행 isCollab 과 동일
    const isCollab = String(u.tenantId) !== String(currentUser.tenantId) ||
      Number(u.memberType) === 2 || Number(u.memberType) === 9
    if (!isCollab) return
    const existRoom = directRoomMap[u.id]
    const hasActiveRoom = existRoom && !['closed', 'rejected', 'request_cancelled'].includes(existRoom.status)
    const hasDirectMsg = !!(hasActiveRoom && existRoom &&
      (existRoom._last?.content || (existRoom.lastMessage && existRoom.lastMessage !== '')))
    if (hasDirectMsg) return
    out.add(String(u.id))
  })
  return out
}


/* ════════════════════════════════════════════
   공통 유틸
════════════════════════════════════════════ */

/* [CHANGE 2026-07-22] 1:1 방 채널이 '유지관계'인지 판정 — 최종 확정 규칙.
   결정: 방이 존재하면(수락 전 pending, 메시지 0건 active 포함) 유지관계로 인정 → 외부비공개 뱃지 없음.
        근거: 그 방은 '상대가 공개였던 시점에 생성된 방'이고, 채팅목록에도 이미 노출/입장 가능하므로
        주소록에서만 막으면 앞뒤가 안 맞는다. 새 대화를 시작할 방이 아예 없을 때만 제한한다.
   제외(유지관계 아님): closed / rejected / request_cancelled (관계가 끝났거나 취소된 방). */
function isRealConvoRoom(r) {
  if (!r) return false
  if (['closed', 'rejected', 'request_cancelled'].includes(r.status)) return false
  return true
}

/* [FIX 2] 시간 포맷: 오늘=HH:mm / 올해=M월D일 HH:mm / 그외=YY년M월D일 HH:mm */
// [FIX 시간포맷] 모든 시간 표시: 방금/분전/시간전 형식 사용하지 않음
// 항상 yyyy.MM.dd HH:mm 전체 형식으로 표시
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
    const h12 = String(h % 12 || 12).padStart(2,'0')  // [CHANGE 2026-06-24] 두 자리 고정
    return `${ampm} ${h12}:${m}`
  }
  const yy = String(d.getFullYear()).slice(2)
  const mm = String(d.getMonth()+1).padStart(2,'0')
  const dd = String(d.getDate()).padStart(2,'0')
  return `${yy}.${mm}.${dd}`
}
function fmtDateTime(dt) { return fmtSmart(dt) }

// 채팅방 목록용
function fmtRoomTime(dt) { return fmtSmart(dt) }

// 일반 시간 표시 — 전체 날짜+시간
function fmtTime(dt) { return fmtSmart(dt) }
// 쪽지 목록용
function fmtNoteDay(dt) { return fmtSmart(dt) }
// 이니셜 아바타 (색상 고정)
const AV_NOTE_COLORS = ['#378ADD','#1D9E75','#D85A30','#7F77DD','#BA7517','#A32D2D','#0F6E56','#534AB7']
function NoteAvatar({ name, avatarUrl, size=32 }) {
  const [err, setErr] = useState(false)
  const init  = (name||'?').charAt(0).toUpperCase()
  const bg    = avatarBaseColor(name)  // [UNIFY 2026-07-05]
  const style = { width:size, height:size, borderRadius:'50%', flexShrink:0 }
  if (avatarUrl && !err) {
    const src = avatarUrl.startsWith('data:') || avatarUrl.startsWith('http') ? avatarUrl : `/${avatarUrl}`
    return <img src={src} alt={name} style={{ ...style, objectFit:'cover' }} onError={() => setErr(true)}/>
  }
  return (
    <div style={{ ...style, background:bg, display:'flex', alignItems:'center', justifyContent:'center', fontSize:size*0.38, fontWeight:500, color:'#fff' }}>
      {init}
    </div>
  )
}

function fmtSize(b) {
  if (!b) return ''
  if (b < 1024) return `${b}B`
  if (b < 1048576) return `${(b / 1024).toFixed(1)}KB`
  return `${(b / 1048576).toFixed(1)}MB`
}

function isImageFile(n) { return /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(n || '') }

function PanelSearch({ placeholder, value, onChange, autoFocus }) {
  return (
    <div className="at-srch">
      <Search size={11} color="var(--text-4)" />
      <input
        placeholder={placeholder || '검색...'}
        value={value}
        onChange={e => onChange(e.target.value)}
        autoFocus={autoFocus}
      />
    </div>
  )
}

// 돋보기 클릭 시 검색창 슬라이드인 + X 닫기
// 돋보기 버튼 — 헤더 행 오른쪽에 위치, 클릭 시 아래 검색행 열림
function SearchToggleBtn({ open, onToggle }) {
  return (
    <button
      onClick={onToggle}
      title={open ? '닫기' : '검색'}
      style={{
        /* [FIX 2026-07-12] 헤더 아이콘 규격 통일 — 컨테이너 30x30 / radius 8 / 아이콘 16 / stroke 2.5.
           기존: 검색 28x28+15px, 새대화 30x30+16px, 톱니 padding4+16px → 세 종류가 제각각이었다. */
        width:30, height:30, borderRadius:8, border:'none',
        background: open ? 'var(--hover-bg,rgba(0,0,0,0.06))' : 'transparent',
        display:'flex', alignItems:'center', justifyContent:'center',
        cursor:'pointer', flexShrink:0,
      }}
      onMouseEnter={e => e.currentTarget.style.background='var(--hover-bg,rgba(0,0,0,0.06))'}
      onMouseLeave={e => e.currentTarget.style.background = open ? 'var(--hover-bg,rgba(0,0,0,0.06))' : 'transparent'}>
      <Search size={16} strokeWidth={2.5} color="rgba(255,255,255,0.65)" />
    </button>
  )
}

// [NEW 2026-07-12] 채팅방 관리 / 정렬 — 톱니 메뉴 (카카오톡 동일 UX)
//   · 채팅방 관리 → 다중선택 모드
//   · 정렬       → 최신/안읽음/즐겨찾기/이름
function ChatManageMenu({ sort, onManage, onOpenSort }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])

  const SORT_LABEL = {
    recent: '최신 순', unread: '안 읽은 순', favorite: '즐겨찾기 순', name: '이름 순',
  }

  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button onClick={() => setOpen(v => !v)} title="채팅방 관리"
        style={{
          /* [FIX 2026-07-12] 검색·새대화와 동일 규격(30x30 / radius 8) */
          width:30, height:30, borderRadius:8, border:'none', background:'transparent',
          display:'flex', alignItems:'center', justifyContent:'center',
          cursor:'pointer', flexShrink:0,
        }}
        onMouseEnter={e => e.currentTarget.style.background='var(--hover-bg,rgba(0,0,0,0.06))'}
        onMouseLeave={e => e.currentTarget.style.background='transparent'}>
        {/* [FIX 2026-07-12] 사이드바(남색 배경) 상단 아이콘 색 통일 —
            검색(Search) / 새 대화(Plus) / 주소록 정렬 아이콘과 동일한 rgba(255,255,255,0.65). */}
        <Settings size={16} strokeWidth={2.5} color="rgba(255,255,255,0.65)" />
      </button>
      {open && (
        <div style={{
          position:'absolute', top:'100%', right:0, marginTop:6, zIndex:60,
          background:'var(--bg-surface, #fff)', border:'1px solid var(--border-s)',
          borderRadius:10, boxShadow:'0 8px 24px rgba(0,0,0,.14)', minWidth:158, padding:'6px 0',
        }}>
          {/* [NEW 2026-07-12] 기능 아이콘 — 새 대화 드롭다운(1:1 대화/그룹방 만들기)과 동일 규격:
              28x28 뱃지(radius 7) + 13px 아이콘, 라벨 12px/500. 색상만 기능별로 구분. */}
          <button
            onClick={() => { setOpen(false); onManage() }}
            style={{ display:'flex', alignItems:'center', gap:10, width:'100%', textAlign:'left',
                     padding:'7px 12px', background:'none', border:'none', cursor:'pointer',
                     fontSize:12, fontWeight:500, color:'var(--text-1)', fontFamily:'inherit' }}
            onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg,#f5f5f5)'}
            onMouseLeave={e => e.currentTarget.style.background = 'none'}>
            <div style={{ width:28, height:28, borderRadius:7, background:'var(--accent-light)',
                          display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--accent)"
                strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 6l2 2 3-3"/><path d="M11 7h10"/>
                <path d="M3 13l2 2 3-3"/><path d="M11 14h10"/>
                <path d="M3 20l2 2 3-3"/><path d="M11 21h10"/>
              </svg>
            </div>
            <div style={{ fontSize:12, fontWeight:500 }}>채팅방 관리</div>
          </button>

          {/* [CHANGE 2026-07-12] 정렬 → 우측 패널(친구 추가와 동일 위치)로 오픈 */}
          <button
            onClick={() => { setOpen(false); onOpenSort() }}
            style={{ display:'flex', alignItems:'center', gap:10, width:'100%', textAlign:'left',
                     padding:'7px 12px', background:'none', border:'none', cursor:'pointer',
                     fontSize:12, fontWeight:500, color:'var(--text-1)', fontFamily:'inherit' }}
            onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg,#f5f5f5)'}
            onMouseLeave={e => e.currentTarget.style.background = 'none'}>
            <div style={{ width:28, height:28, borderRadius:7, background:'#eaf5ec',
                          display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#3a8a4a"
                strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M7 3v18"/><path d="M3 7l4-4 4 4"/>
                <path d="M17 21V3"/><path d="M13 17l4 4 4-4"/>
              </svg>
            </div>
            <div style={{ flex:1, minWidth:0, display:'flex', alignItems:'center', justifyContent:'space-between', gap:8 }}>
              <span style={{ fontSize:12, fontWeight:500 }}>정렬</span>
              <span style={{ fontSize:10, color:'var(--text-4)' }}>{SORT_LABEL[sort] || '최신 순'}</span>
            </div>
          </button>
        </div>
      )}
    </div>
  )
}

// [2026-06-12] 정렬 기준 토글 — 작은 아이콘(시간순/이름순)
function SortIconMenu({ value, onChange }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const h = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [open])
  const opts = [
    { key: 'time', label: '시간순' },
    { key: 'name', label: '이름순' },
  ]
  return (
    <div ref={ref} style={{ position:'relative' }}>
      <button onClick={() => setOpen(v => !v)} title="정렬 기준"
        style={{ /* [FIX 2026-07-12] 헤더 아이콘 규격 통일 (30x30 / radius 8) */
          width:30, height:30, borderRadius:8, border:'none',
          background: open ? 'var(--hover-bg,rgba(0,0,0,0.06))' : 'transparent',
          display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', flexShrink:0 }}
        onMouseEnter={e => e.currentTarget.style.background='var(--hover-bg,rgba(0,0,0,0.06))'}
        onMouseLeave={e => e.currentTarget.style.background = open ? 'var(--hover-bg,rgba(0,0,0,0.06))' : 'transparent'}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.65)"
          strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 6h11M3 12h7M3 18h4"/><path d="M18 8v9M15.5 14.5L18 17l2.5-2.5"/>
        </svg>
      </button>
      {open && (
        <div style={{ position:'absolute', top:34, right:0, background:'var(--bg-surface)',
          border:'1px solid var(--border-s)', borderRadius:10, zIndex:60, width:120,
          boxShadow:'0 4px 20px rgba(0,0,0,0.13)', overflow:'hidden' }}>
          {opts.map(o => (
            <button key={o.key} onClick={() => { onChange(o.key); setOpen(false) }}
              style={{ display:'flex', alignItems:'center', gap:6, padding:'9px 12px', fontSize:12.5,
                fontWeight: value===o.key ? 600 : 500,
                color: value===o.key ? 'var(--accent)' : 'var(--text-1)',
                background: value===o.key ? 'var(--accent-light)' : 'none',
                border:'none', width:'100%', textAlign:'left', cursor:'pointer', fontFamily:'inherit' }}
              onMouseEnter={e => { if (value!==o.key) e.currentTarget.style.background='var(--hover-bg,#f5f5f5)' }}
              onMouseLeave={e => { if (value!==o.key) e.currentTarget.style.background='none' }}>
              <span style={{ width:11, display:'inline-block' }}>{value===o.key ? '✓' : ''}</span>{o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// 검색 행 — 헤더 아래 별도 행에 표시
function SearchInputRow({ open, placeholder, value, onChange, onClose }) {
  const inputRef = useRef(null)
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50)
    else onChange('')
  }, [open])
  if (!open) return null
  return (
    <div style={{
      display:'flex', alignItems:'center', gap:6,
      padding:'0 10px 8px',
    }}>
      <div style={{
        display:'flex', alignItems:'center', gap:6, flex:1,
        background:'#ffffff',
        border: focused ? '1px solid var(--accent, #2563eb)' : '1px solid var(--border-s)',
        borderRadius:8, padding:'0 8px', height:30,
        boxShadow: focused ? '0 0 0 3px rgba(37,99,235,0.08)' : 'none',
        transition:'border-color .15s, box-shadow .15s',
      }}>
        <Search size={11} color="var(--text-4)" style={{ flexShrink:0 }} />
        <input
          ref={inputRef}
          placeholder={placeholder || '검색...'}
          value={value}
          onChange={e => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{
            border:'none', background:'transparent', outline:'none',
            fontSize:12, color:'var(--text-1)', width:'100%', fontFamily:'inherit',
          }}
        />
        {value && (
          <button onClick={() => onChange('')} style={{ background:'none', border:'none', cursor:'pointer', padding:0, display:'flex', alignItems:'center' }}>
            <X size={11} color="var(--text-4)" />
          </button>
        )}
      </div>
      <button
        onClick={onClose}
        style={{
          width:26, height:26, borderRadius:6, border:'none',
          background:'var(--hover-bg,#f0f0f0)', display:'flex',
          alignItems:'center', justifyContent:'center', cursor:'pointer', flexShrink:0,
        }}>
        <X size={12} color="var(--text-3)" />
      </button>
    </div>
  )
}

function PanelTabs({ tabs, active, onSelect }) {
  return (
    <div style={{ display:'flex', gap:4, padding:'7px 10px 8px', flexWrap:'nowrap',
      overflowX:'auto', WebkitOverflowScrolling:'touch', scrollbarWidth:'none',
      background:'var(--sidebar-bg, var(--bg-panel))',
      borderBottom:'0.5px solid rgba(255,255,255,0.06)' }}>
      {/* [FIX] 알림 뱃지(99+)로 폭이 늘어도 줄바꿈(개행) 없이 한 줄 유지 — nowrap + 칩 여백 축소 */}
      {tabs.map(t => {
        const isOn     = active === t.key
        const hasAlert = t.alertBadge && t.count > 0
        // [FIX 2026-06-03] 활성 탭은 안읽음 포함 모두 흰 배경으로 통일 (빨간 배경 제거)
        const bg = isOn ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.14)'
        const fg = isOn ? '#0f172a'                : 'rgba(255,255,255,0.85)'
        const bd = isOn ? '0.5px solid rgba(255,255,255,0.40)' : '0.5px solid transparent'
        return (
          <button key={t.key} onClick={() => onSelect(t.key)}
            style={{ display:'inline-flex', alignItems:'center', gap:4,
              padding:'8px 11px', borderRadius:22, cursor:'pointer',
              fontFamily:'inherit', flexShrink:0, position:'relative', whiteSpace:'nowrap',
              border: bd, background: bg, transition:'all .15s' }}>
            <span style={{ fontSize:13, lineHeight:1, fontWeight: isOn ? 700 : 500, color: fg, whiteSpace:'nowrap' }}>
              {t.label}
            </span>
            {t.alertBadge && t.count > 0 && (
              <span style={{
                fontSize:10, fontWeight:700, lineHeight:1, boxSizing:'border-box',
                minWidth:15, height:15, borderRadius:8, whiteSpace:'nowrap',
                display:'inline-flex', alignItems:'center', justifyContent:'center', padding:'0 3px',
                background:'#ef4444', color:'#fff', transition:'all .15s',
              }}>{t.count > 99 ? '99+' : t.count}</span>
            )}
            {!t.alertBadge && t.count > 0 && (
              <span style={{
                fontSize:10, fontWeight:700, lineHeight:1, boxSizing:'border-box',
                minWidth:15, height:15, borderRadius:8, whiteSpace:'nowrap',
                display:'inline-flex', alignItems:'center', justifyContent:'center', padding:'0 3px',
                background: isOn ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.25)',
                color:'#fff', transition:'all .15s',
              }}>{t.count > 99 ? '99+' : t.count}</span>
            )}
            {t.newBadge > 0 && (
              <span style={{
                minWidth:17, height:17, borderRadius:9,
                background:'#dc2626', color:'#fff',
                fontSize:10, fontWeight:700,
                display:'inline-flex', alignItems:'center', justifyContent:'center',
                padding:'0 3px', lineHeight:1,
              }}>{t.newBadge > 99 ? '99+' : t.newBadge}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
function EmptyState({ icon: Icon, text }) {
  return (
    <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--text-4)', fontSize: 12 }}>
      {Icon && <Icon size={24} strokeWidth={1} style={{ margin: '0 auto 8px', display: 'block', color: 'var(--text-4)' }} />}
      {text}
    </div>
  )
}

/* ── [FIX 3] + 아이콘 버튼 (쪽지/메모 공통) ── */
function PlusIconBtn({ onClick, title }) {
  return (
    <button
      className="at-ibtn ac"
      onClick={onClick}
      title={title}
      style={{ cursor: 'pointer' }}>
      <Plus size={12} />
    </button>
  )
}

/* ════════════════════════════════════════════
   패널 1: 채팅 목록
════════════════════════════════════════════ */

/* [FIX NEW] 단체방 아이콘: 사내=파랑, 외부포함=황색 그룹 아이콘 */
export function RoomAvatar({ room, users, currentUserId, onlineUsers }) {   // [CHANGE 2026-07-12] ChatManagePanel 에서 재사용 → export
  if (room.isSelf) {   // 나와의 채팅 — 내 프로필, 온라인 점 없음
    const me = users?.find(u => u.id === currentUserId) || { id: currentUserId, username: '나' }
    return (
      <div className="at-avw" style={{ position:'relative' }}>
        <Avatar user={me} size={9.5} rounded="circle" keepColor />
      </div>
    )
  }
  if (room.type === 'direct') {
    const otherId   = room.members?.find(id => id !== currentUserId)
    const otherUser = users?.find(u => u.id === otherId) || { id: otherId, username: room._displayName || '' }
    // [FIX] 온라인 점 아바타 우하단에 표시
    const isOnline = otherId ? !!onlineUsers?.has?.(otherId) : false
    return (
      <div className="at-avw" style={{ position:'relative' }}>
        <Avatar user={otherUser} size={9.5} rounded="circle" keepColor />
        <span style={{ position:'absolute', bottom:0, right:0,
          width:9, height:9, borderRadius:'50%',
          background: isOnline ? '#22c55e' : '#9ca3af',
          border:'1.5px solid var(--sidebar-act,#19274a)' }}/>
      </div>
    )
  }

  /* 단체방: 방 프로필 이미지가 있으면 우선 표시 */
  const roomAvatarSrc = room.avatarUrl || room.avatar_base64 || null
  if (roomAvatarSrc) {
    return (
      <div className="at-avw">
        <img src={roomAvatarSrc.startsWith('/')||roomAvatarSrc.startsWith('http')||roomAvatarSrc.startsWith('data:')
          ? roomAvatarSrc : `/${roomAvatarSrc}`}
          alt={room.name || ''}
          style={{ width:38, height:38, borderRadius:10, objectFit:'cover', display:'block' }}
          onError={e => { e.target.style.display='none' }}
        />
      </div>
    )
  }

  /* 단체방: 멤버 이니셜 그리드 — ChatFloatingWindow GroupAvatar와 동일 규칙 */
  const isGlobal = room._scope === 'global'
  const bgBase   = isGlobal ? '#3a2e1a' : '#2a3a5a'  // [FIX] 다크 테마 조화
  const PALETTE_SB = ['#3d6ecc','#3a8a4a','#7a4aaa','#c06030','#1a6a9a','#c07030']
  const memberIds = (room.members || []).slice(0, 4)
  const selfId = currentUserId
  const memberObjs = memberIds.map((id, i) => {
    const u = users?.find(u => u.id === id)
    // [UPDATE] 한글명 기반 — username 없으면 '?' (기존 id.charAt 폴백 제거: "F" 등 의미없는 글자 방지)
    const nm = u?.username || u?.name || '?'
    const isExtra = i===3 && (room.members||[]).length>4
        // [UPDATE] 멤버 개별 온라인 상태 — 본인은 항상 온라인
    const isOnline = (id && selfId && id === selfId) || (id ? !!onlineUsers?.has?.(id) : true)
    return { u, id, nm, isExtra, extraCount: (room.members||[]).length-3, color: avatarBaseColor(u || { id, username: nm }), isOnline }
  })
  const n = memberObjs.length
  const S = 38, gap = 2, pad = 3, br = 10, bdr = 5, fs = 11

  // 셀 렌더: 실제 프로필 이미지 있으면 이미지, 없으면 한글 이니셜(최대 2글자)
  const ACell = ({ m, style: st = {} }) => {
    if (m.isExtra) {
      return <div style={{ borderRadius:bdr, background:'#9ab0c8', display:'flex', alignItems:'center', justifyContent:'center', fontSize:fs-2, fontWeight:700, color:'#fff', ...st }}>+{m.extraCount}</div>
    }
    // [CHANGE 2026-06-22] 오프라인 흑백 제거 — 항상 컬러(대화창·1:1과 통일). 온/오프는 상태 점으로 구분.
    const offlineStyle = {}
    const cellStyle = { transition:'filter .3s, opacity .3s', ...offlineStyle, ...st }
    if (m.u?.avatarUrl) {
      return <img src={m.u.avatarUrl.startsWith('/')||m.u.avatarUrl.startsWith('http')||m.u.avatarUrl.startsWith('data:')?m.u.avatarUrl:`/${m.u.avatarUrl}`} alt={m.nm}
        style={{ borderRadius:bdr, objectFit:'cover', display:'block', ...cellStyle }} onError={e=>{e.target.style.display='none'}}/>
    }
    // [UPDATE] 한글명 첫 글자 1자 표시
    const label = (m.nm || '?').charAt(0)
    return <div style={{ borderRadius:bdr, background:m.color, display:'flex', alignItems:'center', justifyContent:'center', fontSize:fs, fontWeight:700, color:'#fff', ...cellStyle }}>{label}</div>
  }

  // 항상 2×2 그리드 — 멤버 없는 칸은 회색 placeholder
  const EMPTY_COLOR = '#2a3248'  // [FIX] 다크 테마 빈 슬롯
  const slots = [0, 1, 2, 3].map(i => memberObjs[i] || null)
  const icon = (
    <div style={{ width:S, height:S, borderRadius:br, display:'grid',
      gridTemplateColumns:'1fr 1fr', gridTemplateRows:'1fr 1fr',
      gap, background:bgBase, padding:pad, flexShrink:0, overflow:'hidden' }}>
      {slots.map((m, i) =>
        m
          ? <ACell key={i} m={m} style={{ width:'100%', height:'100%' }}/>
          : <div key={i} style={{ borderRadius:bdr, background:EMPTY_COLOR, width:'100%', height:'100%' }}/>
      )}
    </div>
  )
  return <div className="at-avw">{icon}</div>
}

// [NEW 2026-09-17] 시스템/관리자 계정 판정 — 한 곳에서만 정의한다.
//   서버 버전에 따라 내려오는 값이 달라서 네 가지를 모두 본다.
//   · memberType 0 — 회원구분. server 1.0.1+231 이상이어야 0 이 그대로 내려온다
//   · accountType 'system' — memberType 파생값
//   · isAdmin — users.is_admin 플래그
//   [경고] 회원사 이름(tenantName)으로 판정하지 말 것. 이름은 관리 화면에서 언제든
//          바뀌고, 바뀌는 순간 시스템 계정 예외가 전부 조용히 풀린다.
function isSystemUser(x) {
  if (!x) return false
  return Number(x.memberType) === 0
    || x.accountType === 'system'
    || x.isAdmin === true
}

function ScopeTag({ scope, memberType }) {
  const mt = Number(memberType)
  if (mt === 2 || mt === 9) return <span className="at-tag g">파트너</span>
  if (scope === 'global')   return <span className="at-tag e">협업</span>
  return <span className="at-tag d">사내</span>
}

function ChatPanel({ onSelectRoom, onNewDirect, onNewGroup, onExternalInvite, isGuest, videoParticipants, videoCallTypes = {}, sharedQ, onSharedQChange, onRespondDirect, onAcceptInvite, onCallAccept }) {
  const lectureActiveRooms = useStore(s => s.lectureActiveRooms || {})
  // [PERF] unread/activeCallRoomId는 변경 빈도 높음 — selector 분리로 리렌더 최소화
  const user           = useStore(s => s.user)
  const rooms          = useStore(s => s.rooms)
  const users          = useStore(s => s.users)
  const currentRoom    = useStore(s => s.currentRoom)
  const focusedWindowId = useStore(s => s.focusedWindowId)  // [FIX] 하이라이트용
  const onlineUsers    = useStore(s => s.onlineUsers)
  const unread         = useStore(s => s.unread)
  const ws             = useStore(s => s.ws)
  const pendingDirectRequests = useStore(s => s.pendingDirectRequests)
  const activeCallRoomId = useStore(s => s.activeCallRoomId)
  const [filter,       setFilter]       = useState('all')
  const [readFilter,   setReadFilter]   = useState('all')  // 'all' | 'unread'
  // [동기화] sharedQ prop이 있으면 외부 state 사용, 없으면 내부 fallback
  const [_q, _setQ] = useState('')
  const q    = sharedQ    !== undefined ? sharedQ    : _q
  const setQ = onSharedQChange !== undefined ? onSharedQChange : _setQ
  const [showDropdown, setShowDropdown] = useState(false)
  const [searchOpen,   setSearchOpen]   = useState(false)   // 검색창 토글
  // [CHANGE 2026-07-12] 채팅 목록 정렬 — 카카오톡식: 최신/안읽음/즐겨찾기 + 이름
  //   (구버전 'time' 값은 'recent' 로 호환 매핑)
  const [chatSort, setChatSort] = useState(() => {
    try {
      const v = localStorage.getItem('at_chat_sort_v2') || localStorage.getItem('at_chat_sort')
      return v === 'time' ? 'recent' : (v || 'recent')
    } catch { return 'recent' }
  })
  const changeChatSort = (v) => {
    setChatSort(v); try { localStorage.setItem('at_chat_sort_v2', v) } catch {}
  }
  // [NEW 2026-07-12] 우측 정렬 패널(ChatSortPanel)에서 변경 → 목록 즉시 재정렬
  useEffect(() => {
    const h = (e) => { const v = e.detail?.sort; if (v) setChatSort(v) }
    window.addEventListener('at:chatSortChanged', h)
    return () => window.removeEventListener('at:chatSortChanged', h)
  }, [])

  const dropRef = useRef(null)

  // [BUG C FIX] at:callCleanup 수신 → 해당 roomId의 _callPending null 처리
  // 토스트 수락/거절 시 useWebSocket은 ws 메시지를 받지 못할 수 있으므로 DOM 이벤트로 직접 처리
  useEffect(() => {
    const handler = (e) => {
      const { roomId } = e.detail || {}
      if (!roomId) return
      console.log('[📞 Sidebar at:callCleanup → _callPending null]', { roomId })
      useStore.setState(s => ({
        rooms: (s.rooms || []).map(r =>
          r.id === roomId && r._callPending !== undefined
            ? { ...r, _callPending: null }
            : r
        )
      }))
    }
    window.addEventListener('at:callCleanup', handler)
    return () => window.removeEventListener('at:callCleanup', handler)
  }, [])

  function getRoomName(room) {
    if (room.isSelf) return `${getDisplayName(user)} (나)`   // 주소록 '이름 (나)' 와 동일
    if (room.type === 'direct') {
      const otherId   = room.members?.find(id => id !== user?.id)
      const otherUser = users.find(u => u.id === otherId)
      if (otherUser) return getDisplayName(otherUser)
      if (room.requesterName) return room.requesterName
      return room.name || ''
    }
    return room.name
  }

  function getRoomScope(room) {
    if (room.isSelf) return 'tenant'
    if (room.type === 'group') return room.scope || 'tenant'
    if (room.type === 'direct') {
      const otherId   = room.members?.find(id => id !== user?.id)
      const otherUser = users.find(u => u.id === otherId)
      // [FIX] 파트너(memberType=9)는 tenantId 같아도 '협업'으로 분류
      if (otherUser && Number(otherUser.memberType) === 9) return 'global'
      return (otherUser && otherUser.tenantId !== user?.tenantId) ? 'global' : 'tenant'
    }
    return room.scope || 'tenant'
  }

  function getOtherUser(room) {
    if (room.type !== 'direct') return null
    const otherId = room.members?.find(id => id !== user?.id)
    // [FIX 2026-06-02] 전역 users 에 없으면(게스트/외부/미로드) room 이 들고 있는
    //   멤버 객체(memberUsers/membersInfo/participants 등)에서 폴백 조회
    const fromUsers = users.find(u => u.id === otherId)
    if (fromUsers) return fromUsers
    const pools = [room.memberUsers, room.membersInfo, room.participants, room.users]
    for (const pool of pools) {
      if (Array.isArray(pool)) {
        const hit = pool.find(u => u && (u.id === otherId || String(u.id) === String(otherId)))
        if (hit) return hit
      }
    }
    return null
  }

  const allMapped = useMemo(
    () => (rooms || []).map(r => ({ ...r, _scope: getRoomScope(r) })),
    [rooms, users]
  )
  const tabCounts = useMemo(() => ({
    all:     allMapped.length,
    tenant:  allMapped.filter(r => r._scope !== 'global').length,
    global:  allMapped.filter(r => r._scope === 'global').length,
  }), [allMapped])

  // 안읽음 방 수
  const unreadCount = useMemo(() => {
    // 미읽음 메시지 총 합계 (방 개수 아닌 메시지 수)
    const result = (rooms || []).reduce((total, r) => {
      const msgUnread = (unread instanceof Map ? unread.get(r.id) : 0) || 0
      const isPendingGroup = r._invitePending === true
      const isPendingReq   = r.type === 'direct' && r.status === 'pending' && r.requesterName
      const isPendingSent  = r.type === 'direct' && r.status === 'pending_sent'
      if (isPendingGroup || isPendingReq) return total + Math.max(1, msgUnread)
      return total + msgUnread
    }, 0)
    return result
  }, [rooms, unread])

  // 안읽음 버튼 배지용: 방 개수 기준 (메시지 수 합산 X)
  // 총 안읽은 메시지 수 (방 개수 아님) — ChatPanel 내부용
  const unreadMsgTotal = useMemo(() => {
    if (!unread || !(unread instanceof Map)) return 0
    return Array.from(unread.values()).reduce((a, b) => a + b, 0)
  }, [unread])

  const unreadRoomCount = useMemo(() => {
    return (rooms || []).filter(r => {
      const msgUnread = (unread instanceof Map ? unread.get(r.id) : 0) || 0
      const isPendingGroup = r._invitePending === true
      const isPendingReq   = r.type === 'direct' && r.status === 'pending' && r.requesterName
      return msgUnread > 0 || isPendingGroup || isPendingReq
    }).length
  }, [rooms, unread])

  // [FIX] 전체 채팅방 건수 (전체 탭 배지용)
  const totalCount = (rooms || []).length

  const filteredRooms = useMemo(() => {
    const allRooms = rooms || []
    const closedDuplicateIds = new Set(
      allRooms
        .filter(r => r.type === 'direct' && r.status === 'closed')
        .filter(closed =>
          allRooms.some(other =>
            other.id !== closed.id &&
            other.type === 'direct' &&
            other.status !== 'closed' &&
            closed.members?.length === 2 &&
            closed.members.every(m => other.members?.includes(m))
          )
        )
        .map(r => r.id)
    )
    // [FIX] 배너에 표시 중인 대화요청의 요청자 ID 집합 — 해당 1:1 방은 목록에서 제외 (중복 방지)
    const pendingRequesterIds = new Set(
      (pendingDirectRequests || []).map(r => String(r.requesterId))
    )
    const _out = allRooms
      // [FIX 2026-07-03] 현재 통화 중인 방(activeCallRoomId)은 어떤 필터로도 숨기지 않는다.
      //   (통화창 오픈 시 방이 closed/pending 등으로 필터돼 목록에서 사라지던 문제 방지)
      // [FIX 2026-07-03 v2] 초대 수신 대기(_callPending) 방도 동일하게 예외 처리.
      //   통화/강의 초대 배너가 뜨는 동안 해당 방이 closed-duplicate 필터로 목록에서
      //   사라지고, 거절(=_callPending 해제) 시 다시 보이던 문제 방지. 초대 카드를 봐야
      //   수락/거절할 수 있으므로 초대 대기 방은 절대 숨기지 않는다.
      .filter(r => {
        const pass = r.id === activeCallRoomId || !!r._callPending || !closedDuplicateIds.has(r.id)
        // [DEBUG 2026-07-03] 통화방이 closedDuplicate 로 숨는 순간 추적
        if (!pass && r.type === 'direct') {
          console.log('%c[🟠필터 숨김 - closedDuplicate]', 'color:#f59e0b;font-weight:bold', {
            roomId: r.id, status: r.status, hasCallPending: !!r._callPending, isActiveCall: r.id===activeCallRoomId,
          })
        }
        return pass
      })
      // [FIX] 대화 요청 배너에 이미 표시된 1:1 방은 목록에서 제외
      .filter(r => {
        if (r.id === activeCallRoomId || !!r._callPending) return true
        if (r.type !== 'direct') return true
        const otherId = r.members?.find(id => id !== user?.id)
        const pass = !pendingRequesterIds.has(String(otherId))
        // [DEBUG 2026-07-03] 통화방이 pendingRequester 로 숨는 순간 추적
        if (!pass) {
          console.log('%c[🟠필터 숨김 - pendingRequester]', 'color:#f59e0b;font-weight:bold', {
            roomId: r.id, otherId, hasCallPending: !!r._callPending,
          })
        }
        return pass
      })
      .map(r => ({ ...r, _displayName: getRoomName(r), _scope: getRoomScope(r) }))
      .filter(r => {
        if (readFilter === 'unread') return true  // 안읽음 탭에서는 filter 무시
        if (filter === 'tenant') {
          const pass = r._scope !== 'global'
          if (!pass && r._callPending) console.log('%c[🟠필터 숨김 - 스코프(사내탭, 협업방)]', 'color:#f59e0b;font-weight:bold', { roomId: r.id, scope: r._scope })
          return pass
        }
        if (filter === 'global') {
          const pass = r._scope === 'global'
          if (!pass && r._callPending) console.log('%c[🟠필터 숨김 - 스코프(협업탭, 사내방)]', 'color:#f59e0b;font-weight:bold', { roomId: r.id, scope: r._scope })
          return pass
        }
        return true
      })
      .filter(r => {
        if (readFilter === 'unread') {
          const msgUnread      = (unread instanceof Map ? unread.get(r.id) : 0) || 0
          const isPendingGroup = r._invitePending === true
          const isPendingReq   = r.type === 'direct' && r.status === 'pending' && r.requesterName
          const isPendingSent  = r.type === 'direct' && r.status === 'pending_sent'
          const isCallPendingFilter = !!r._callPending
          const isInvitedNewFilter = r._invitedNew === true
          const pass = msgUnread > 0 || isPendingGroup || isPendingReq || isCallPendingFilter || isInvitedNewFilter
          return pass
        }
        return true
      })
      .filter(r => {
        if (!q) return true
        return (r._displayName || '').toLowerCase().includes(q.toLowerCase())
      })
      .sort((a, b) => {
        // [NEW 2026-07-12] 최신 / 안 읽은 / 즐겨찾기 / 이름 순
        const recentCmp = (x, y) => {
          const tx = x._last?.createdAt || x.createdAt || x.created_at || 0
          const ty = y._last?.createdAt || y.createdAt || y.created_at || 0
          return new Date(ty) - new Date(tx)
        }
        // [NEW 2026-09-15] 정렬 기준과 무관한 고정 우선순위
        //   1순위 회원구분 0 (시스템 — 관리자·ERP 알림 계정)
        //   2순위 즐겨찾기
        //   [경고] 아래 chatSort 분기보다 반드시 먼저 평가할 것. 이름순/안읽음순에서도 유지된다.
        const isSystem = r => {
          const ou = getOtherUser(r)
          return isSystemUser(ou)
        }
        if (!!a.isSelf !== !!b.isSelf) return a.isSelf ? -1 : 1   // 나와의 채팅 항상 최상단
        const sa = isSystem(a), sb = isSystem(b)
        if (sa !== sb) return sa ? -1 : 1
        const fva = a.favorite === true, fvb = b.favorite === true
        if (fva !== fvb) return fva ? -1 : 1
        if (chatSort === 'name') {
          return (a._displayName || a.name || '').localeCompare(b._displayName || b.name || '', 'ko')
        }
        if (chatSort === 'favorite') {
          const fa = a.favorite === true, fb = b.favorite === true
          if (fa !== fb) return fa ? -1 : 1
          return recentCmp(a, b)
        }
        if (chatSort === 'unread') {
          // unread 는 Map — get() 사용 (아이템 렌더의 unread.get(room.id) 와 동일)
          const ua = (unread?.get?.(a.id) || 0), ub = (unread?.get?.(b.id) || 0)
          if ((ua > 0) !== (ub > 0)) return ua > 0 ? -1 : 1
          if (ua !== ub) return ub - ua
          return recentCmp(a, b)
        }
        return recentCmp(a, b)   // recent (기본)
      })
    // [DEBUG 2026-07-03] 최종 목록에서 _callPending 방이 빠졌는지 확정 확인 — 사라짐 원인 계측.
    try {
      const _pend = (allRooms || []).filter(r => r._callPending)
      _pend.forEach(pr => {
        if (!_out.some(r => String(r.id) === String(pr.id))) {
          console.log('%c[🔴🔴 _callPending 방이 최종 목록에서 사라짐!]', 'color:#dc2626;font-weight:bold;font-size:13px', {
            roomId: pr.id, tab_filter: filter, readFilter, scope: pr._scope, status: pr.status,
            channelId: pr._callPending?.channelId, q,
          })
        }
      })
    } catch (_) {}
    return _out
  }, [rooms, users, filter, readFilter, unread, q, pendingDirectRequests, user?.id, chatSort, activeCallRoomId])

  // [FIX 2026-06-05] 즐겨찾기 기능 제거 — 카카오톡식 평면 목록(최근 메시지순).
  //   filteredRooms 가 이미 _last.createdAt 내림차순 정렬이므로 그대로 단일 그룹으로 렌더.
  const groupedRooms = useMemo(() => (
    filteredRooms.length ? [{ key: 'all', label: '', rooms: filteredRooms }] : []
  ), [filteredRooms])
  const hasFavorites = false

  useEffect(() => {
    if (!showDropdown) return
    const handler = e => { if (dropRef.current && !dropRef.current.contains(e.target)) setShowDropdown(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showDropdown])

  return (
    <>
      <div className="at-lhead">
        <div className="at-lhrow">
          <span className="at-ltitle">채팅</span>
          {/* [CHANGE 2026-07-12] 아이콘 순서 — 검색 · 새 대화 · 관리(톱니).
              설정/관리는 맨 오른쪽이 관례이고(카톡 동일), 자주 쓰는 검색·새 대화를 앞에 둔다. */}
          <div className="at-lact" style={{ display:'flex', alignItems:'center', gap:4 }}>
            <SearchToggleBtn open={searchOpen} onToggle={() => setSearchOpen(v => !v)} />
            <div style={{ position: 'relative' }} ref={dropRef}>
              <button
                title={isGuest ? '비회원은 채팅을 시작할 수 없습니다' : '새 대화'}
                disabled={isGuest}
                onClick={() => !isGuest && setShowDropdown(v => !v)}
                style={{
                  width:30, height:30, borderRadius:8,
                  border:'none', background:'transparent',
                  display:'flex', alignItems:'center', justifyContent:'center',
                  cursor: isGuest ? 'not-allowed' : 'pointer',
                  opacity: isGuest ? 0.4 : 1, flexShrink:0,
                }}
                onMouseEnter={e => { if(!isGuest) e.currentTarget.style.background='var(--hover-bg,rgba(0,0,0,0.05))' }}
                onMouseLeave={e => e.currentTarget.style.background='transparent'}>
                <Plus size={16} strokeWidth={2.5} color="rgba(255,255,255,0.65)" />
              </button>
              {showDropdown && (
                <div style={{
                  position: 'absolute', top: 34, right: 0,
                  background: 'var(--bg-surface)', border: '1px solid var(--border-s)',
                  borderRadius: 10, zIndex: 50, width: 190,
                  boxShadow: '0 4px 20px rgba(0,0,0,0.13)', overflow: 'hidden',
                }}>

                  {[
                    { label: '1:1 대화',   sub:'', icon: MessageCircle, color: 'var(--accent)', bg: 'var(--accent-light)', action: onNewDirect },
                    { label: '그룹방 만들기', sub:'',   icon: Users,         color: '#3a8a4a',      bg: '#eaf5ec',            action: onNewGroup  },   // [CHANGE 2026-07-12] '그룹방' → '그룹방 만들기'
                  ].map(item => (
                    <button key={item.label}
                      style={{ display:'flex', alignItems:'center', gap:10, padding:'7px 12px', fontSize:12, fontWeight:500, color:'var(--text-1)', cursor:'pointer', background:'none', border:'none', width:'100%', textAlign:'left', fontFamily:'inherit' }}
                      onClick={() => { item.action?.(); setShowDropdown(false) }}
                      onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg,#f5f5f5)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'none'}>
                      <div style={{ width:28, height:28, borderRadius:7, background:item.bg, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                        <item.icon size={13} color={item.color} />
                      </div>
                      <div>
                        <div style={{ fontSize:12, fontWeight:500 }}>{item.label}</div>
                        {item.sub && <div style={{ fontSize:9.5, color:'var(--text-4)', marginTop:1 }}>{item.sub}</div>}
                      </div>
                    </button>
                  ))}
                  <div style={{ height:4 }}/>
                </div>
              )}
            </div>
            <ChatManageMenu
              sort={chatSort}
              onManage={() => window.dispatchEvent(new CustomEvent('at:openChatManagePanel'))}
              onOpenSort={() => window.dispatchEvent(new CustomEvent('at:openChatSortPanel'))}
            />
          </div>
        </div>

        {/* 검색창 — 다음 행에 표시 */}
        <SearchInputRow open={searchOpen} placeholder="채팅방 검색..." value={q} onChange={setQ} onClose={() => setSearchOpen(false)} />

      </div>

      <PanelTabs
        tabs={[
          { key:'all',    label:'전체',                                           },
          { key:'unread', label:'안읽음', alertBadge:true,  count: unreadMsgTotal },
          { key:'tenant', label:'사내',                                           },
          { key:'global', label:'협업',                                           },
        ]}
        active={readFilter === 'unread' ? 'unread' : filter !== 'all' ? filter : 'all'}
        onSelect={(key) => {
          if (key === 'all')    { setReadFilter('all');    setFilter('all')    }
          if (key === 'unread') { setReadFilter('unread'); setFilter('all')    }
          if (key === 'tenant') { setReadFilter('all');    setFilter('tenant') }
          if (key === 'global') { setReadFilter('all');    setFilter('global') }
        }}
      />
      {/* ── 수락 대기 요청 인라인 배너 ── */}
      {(pendingDirectRequests||[]).length > 0 && (
        <div style={{ margin:'4px 8px 2px', borderRadius:9, background:'#fffbeb',
          border:'1px solid #fde68a', padding:'8px 10px', flexShrink:0 }}>
          <div style={{ fontSize:9.5, fontWeight:700, color:'#92400e', marginBottom:5,
            display:'flex', alignItems:'center', gap:4 }}>
            <svg width="10" height="10" viewBox="0 0 20 20" fill="none" stroke="#c2410c" strokeWidth="2" strokeLinecap="round">
              <circle cx="10" cy="10" r="8"/><line x1="10" y1="6" x2="10" y2="10"/>
            </svg>
            대화 요청 {(pendingDirectRequests||[]).length}건 대기 중
          </div>
          {(pendingDirectRequests||[]).slice(0,3).map(req => {
            const reqUser = (users||[]).find(u => String(u.id) === String(req.requesterId))
            const name    = reqUser?.username || req.requesterName || '알 수 없음'
            const company = reqUser?.tenantName || ''
            const isPartner = reqUser?.memberType === 9
            return (
              <div key={req.id || req.requesterId}
                style={{ display:'flex', alignItems:'center', gap:7, marginBottom:4 }}>
                <div style={{ width:26, height:26, borderRadius:'50%', flexShrink:0,
                  background: isPartner ? '#f59e0b' : 'var(--accent)',
                  display:'flex', alignItems:'center', justifyContent:'center',
                  fontSize:10, fontWeight:700, color:'#fff' }}>
                  {(name[0]||'?').toUpperCase()}
                </div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:10.5, color:'var(--text-1)', fontWeight:500,
                    overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                    {name}
                    {isPartner && <span style={{ marginLeft:4, fontSize:8.5, padding:'1px 5px', borderRadius:4,
                      background:'#fef3c7', color:'#92400e' }}>파트너</span>}
                  </div>
                  {company && <div style={{ fontSize:9, color:'var(--text-4)' }}>{company}</div>}
                </div>
                <div style={{ display:'flex', gap:3, flexShrink:0 }}>
                  <button
                    onClick={() => onRespondDirect?.(req.requesterId || req.id, 'accept')}
                    style={{ padding:'3px 8px', background:'var(--accent)', color:'#fff',
                      border:'none', borderRadius:5, fontSize:9, cursor:'pointer',
                      fontWeight:600, fontFamily:'inherit' }}>수락</button>
                  <button
                    onClick={() => onRespondDirect?.(req.requesterId || req.id, 'reject')}
                    style={{ padding:'3px 8px', background:'var(--search-bg,#f1f5f9)',
                      color:'var(--text-3)', border:'none', borderRadius:5, fontSize:9,
                      cursor:'pointer', fontFamily:'inherit' }}>거절</button>
                </div>
              </div>
            )
          })}
          {(pendingDirectRequests||[]).length > 3 && (
            <div style={{ fontSize:9.5, color:'#b45309', textAlign:'center', marginTop:2 }}>
              외 {(pendingDirectRequests||[]).length - 3}건 더 있음
            </div>
          )}
        </div>
      )}

      <div className="at-clist">
        {filteredRooms.length === 0
          ? <EmptyState icon={MessageCircle} text="채팅방 없음" />
          : groupedRooms.map(group => (
            <div key={group.key}>
              {hasFavorites && group.label && (
                <div style={{ padding:'8px 14px 3px', fontSize:9, fontWeight:700, color:'var(--text-4)', letterSpacing:'.7px', textTransform:'uppercase', display:'flex', alignItems:'center', gap:4 }}>
                  {group.key === 'fav' && (
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" stroke="none" style={{ flexShrink:0 }}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                  )}
                  {group.label}
                </div>
              )}
              {group.rooms.map(room => {
              const badge      = (unread.get(room.id) || 0)
              // [수정] pending 1:1 요청이면 배지 1 표시 (시스템 메시지라 unread=0이므로 수동 추가)
              const isPendingReq   = room.type === 'direct' && room.status === 'pending' && room.requesterName
              // [버그수정] 그룹 초대 대기방(_invitePending)도 배지 1 표시
              const isPendingGroup = room._invitePending === true
              const isCallPending  = !!room._callPending   // 통화 수신 대기
              if (isCallPending) console.log('[📞 Sidebar 카드 렌더]', { roomId: room.id, callType: room._callPending?.callType })
              const isPendingSent = room.type === 'direct' && room.status === 'pending_sent'
              const isInvitedNew = room._invitedNew === true  // 자동수락 초대 — 입장 전까지 배지 유지
              // [FIX 2026-06-18] 통화 대기(isCallPending)는 빨강 카운트 뱃지에서 제외 — 초록 깜박임으로 대체
              // [CHANGE 2026-07-22] '수락 대기 중인 1:1 대화 요청' 강제 뱃지(주황 1) 제거.
              //   1:1 요청 대기(isPendingReq)는 더 이상 뱃지로 표시하지 않는다.
              //   (그룹 초대 대기/자동수락 초대 뱃지는 유지)
              const effectiveBadge = (isPendingGroup || isInvitedNew) && badge === 0 ? 1 : badge
              const last       = room._last
              const isActive   = focusedWindowId === room.id || currentRoom?.id === room.id
              const videoCount    = videoParticipants[room.id] || 0
              const isLectureActive = !!lectureActiveRooms[room.id]
              const roomCallTypes = (videoCallTypes || {})[room.id] || {}
              // 통화 유형 분류: audio/video 참가자 수
              const audioCount = Object.values(roomCallTypes).filter(t => t === 'audio').length
              const videoOnlyCount = videoCount - audioCount  // 영상통화 참가자
              const isInCall   = activeCallRoomId === room.id  // [UX] 내가 이 방에서 영상채팅 중
              /* [FIX 2] 1:1 상대방 회사명 */
              const otherUser  = getOtherUser(room)
              // [FIX 2026-06-02] 회사명 폴백 — otherUser.tenantName 없으면 room.tenantName 등
              const tenantName = room.type === 'direct'
                ? (otherUser?.tenantName || otherUser?.companyName || room.tenantName || otherUser?.department || '')
                : ''

              let preview = '대화를 시작하세요'
              let previewCallType = null   // 'voice' | 'video' | null — 아이콘을 currentColor SVG 로 렌더
              if (last) {
                if (last.isDeleted || last.is_deleted) preview = '메시지가 삭제되었습니다'
                else if (last.type === 'image') preview = '📷 사진'
                else if (last.type === 'file') preview = `📎 ${last.fileName || '파일'}`
                else if (last.type === 'call' || (typeof last.content === 'string' && last.content.includes('"callType"'))) {
                  // [FIX 2026-06-02] 통화/강의 미리보기 — 아이콘(일반 메시지와 동일 색/폰트) + 상태 문구
                  try {
                    const parsed = typeof last.content === 'string' && last.content.startsWith('{')
                      ? JSON.parse(last.content) : last.content
                    const ct  = parsed?.callType || parsed?.call_type || parsed?.type
                    const st  = parsed?.status || parsed?.callStatus || parsed?.result || ''
                    const dur = parsed?.duration
                    const durStr = dur ? ` ${Math.floor(dur/60)}:${String(dur%60).padStart(2,'0')}` : ''
                    const isLec = ct === 'lecture' || ct === 'video'
                    let label = ''
                    if (isLec) {
                      if (/(start|active|ongoing|진행|강의중)/i.test(st)) label = '강의중'
                      else label = '강의종료'
                    } else {
                      if (/(reject|declin|거부)/i.test(st)) label = '거부'
                      else if (/(cancel|취소)/i.test(st)) label = '취소'
                      else if (/(miss|no_?answer|부재|미응답|놓침)/i.test(st)) label = '부재중'
                      else if (/(start|active|ongoing|진행|통화중)/i.test(st)) label = '통화중'
                      else label = '완료'
                    }
                    previewCallType = isLec ? 'video' : 'voice'
                    preview = `${label}${durStr}`
                  } catch { previewCallType = 'voice'; preview = '완료' }
                }
                // [FIX 2026-06-02] 서버 평문 통화/강의 메시지 → 아이콘 + 상태 문구로 정규화
                else if (typeof last.content === 'string'
                         && /(통화|화상강의|원격강의|강의)/.test(last.content)) {
                  const c = last.content
                  const isLec = /(화상강의|원격강의|강의)/.test(c)
                  let label = ''
                  if (isLec) {
                    label = /(시작|진행|중)/.test(c) && !/종료/.test(c) ? '강의중' : '강의종료'
                  } else {
                    if (/거부/.test(c)) label = '거부'
                    else if (/취소/.test(c)) label = '취소'
                    else if (/(부재|미응답|놓침)/.test(c)) label = '부재중'
                    else if (/(시작|진행|중)/.test(c) && !/종료/.test(c)) label = '통화중'
                    else if (/종료/.test(c)) label = '완료'
                    else label = ''
                  }
                  previewCallType = isLec ? 'video' : 'voice'
                  preview = label
                }
                else if (room.type === 'group' && last.senderName) preview = `${last.senderName}: ${last.content}`
                else preview = last.content
              }

              return (
              <div key={room.id} style={{ position:'relative' }}>
                {/* [FIX 2026-07-04] 통화/강의 초대 대기(_callPending)여도 방 행은 정상 표시.
                    기존: isCallPending ? null → 배너가 뜨면 방이 목록에서 사라져 '삭제된 것처럼'
                    보이던 버그. 초대 수락/거절은 별도 플로팅 배너(pendingInvite 카드)로 처리하므로
                    방 행은 그대로 두고 통화 표시(초록 깜박임 등)만 반영한다(카톡식). */}
                {isPendingGroup ? (
                  /* ── 카카오톡 방식 그룹 초대 카드 ── */
                  <div style={{ margin:'6px 10px', background:'var(--bg-surface)', border:'0.5px solid var(--accent)', borderRadius:10, overflow:'hidden' }}>
                    <div style={{ background:'rgba(37,99,235,0.06)', padding:'8px 12px', borderBottom:'0.5px solid rgba(37,99,235,0.15)', display:'flex', alignItems:'center', gap:7 }}>
                      <RoomAvatar room={room} users={users} currentUserId={user?.id} onlineUsers={onlineUsers} />
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ fontSize:12.5, fontWeight:600, color:'var(--text-1)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{room._displayName}</div>
                        <div style={{ fontSize:10.5, color:'var(--text-3)', display:'flex', alignItems:'center', gap:3 }}>
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="var(--text-3)" style={{flexShrink:0}}><path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/></svg>
                          {room.members?.length || 0}
                        </div>
                      </div>
                      <span style={{ fontSize:10, background:'rgba(37,99,235,0.12)', color:'var(--accent)', padding:'2px 7px', borderRadius:20, border:'0.5px solid rgba(37,99,235,0.25)', flexShrink:0, fontWeight:500 }}>초대</span>
                    </div>
                    <div style={{ padding:'8px 12px 10px', display:'flex', flexDirection:'column', gap:7 }}>
                      <div style={{ fontSize:11.5, color:'var(--text-2)', lineHeight:1.5 }}>
                        채팅방에 초대되었습니다.<br/>참여하시겠습니까?
                      </div>
                      {(() => {
                        const inv = (useStore.getState().pendingInvitations||[]).find(i => i.roomId === room.id)
                        return (
                          <div style={{ display:'flex', gap:6 }}>
                            <button
                              onClick={async () => { if (inv) await onAcceptInvite?.(inv.id, 'accept', 'invite'); else await onAcceptInvite?.(room.id, 'accept', 'room') }}
                              style={{ flex:2, padding:'6px 0', borderRadius:7, border:'none', background:'var(--accent)', color:'#fff', fontSize:11.5, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
                              참여하기
                            </button>
                            <button
                              onClick={async () => { if (inv) await onAcceptInvite?.(inv.id, 'reject', 'invite'); else await onAcceptInvite?.(room.id, 'reject', 'room') }}
                              style={{ flex:1, padding:'6px 0', borderRadius:7, border:'0.5px solid var(--border)', background:'none', color:'var(--text-3)', fontSize:11.5, cursor:'pointer', fontFamily:'inherit' }}>
                              거절
                            </button>
                          </div>
                        )
                      })()}
                    </div>
                  </div>
                ) : (
                <button
                  onClick={() => {
                    // [카카오톡] pending_sent 방 클릭 시 즉시 active 전환 → 뱃지 제거
                    if (room.status === 'pending_sent') {
                      useStore.setState(s => ({
                        rooms: (s.rooms||[]).map(r => r.id === room.id ? { ...r, status: 'active' } : r),
                        openWindows: (s.openWindows||[]).map(w => w.id === room.id ? { ...w, room: { ...w.room, status: 'active' } } : w),
                      }))
                    }
                    onSelectRoom({ ...room, status: room.status === 'pending_sent' ? 'active' : room.status })
                  }}
                  className={`at-ci${isActive ? ' on' : ''}`}
                  style={{ width:'100%', border:'none', background: isActive ? undefined : 'none', textAlign:'left' }}>
                  <RoomAvatar room={room} users={users} currentUserId={user?.id} onlineUsers={onlineUsers} />
                  <div className="at-cinfo">
                    {/* 1줄: 이름 + 사내/협업 뱃지 (이름 우선 말줄임, 뱃지는 항상 노출) */}
                    <div className="at-ctop">
                      <span className="at-cn">{room._displayName}</span>
                      {/* [CHANGE 2026-07-22] 즐겨찾기 ★ 를 조회그룹(사내/협업/파트너) 태그 바로 앞에 배치 */}
                      {room.favorite === true && (
                        <span title="즐겨찾기" style={{ color:'#f5b300', fontSize:12, lineHeight:1, flexShrink:0, marginRight:2 }}>★</span>
                      )}
                      <ScopeTag scope={room._scope} memberType={getOtherUser(room)?.memberType} />
                      {room.type === 'direct' && otherUser?.contactStatus === 'blocked_by_me' && (
                        <span style={{ fontSize:9, padding:'1px 5px', borderRadius:4,
                          background:'#FEE2E2', color:'#DC2626', fontWeight:600,
                          flexShrink:0, marginLeft:4 }}>차단</span>
                      )}
                      {room.type === 'direct' && otherUser?.contactStatus === 'blocked_by_them' && (
                        <span style={{ fontSize:9, padding:'1px 5px', borderRadius:4,
                          background:'#F3F4F6', color:'#6B7280', fontWeight:500,
                          flexShrink:0, marginLeft:4 }}>차단됨</span>
                      )}
                    </div>
                    {/* 2줄: 회사명 (사내/협업 뱃지는 이름 옆으로 이동) */}
                    <div style={{ display:'flex', alignItems:'center', gap:4, marginBottom:1 }}>
                      {(tenantName || room.type === 'group') && (
                        <span className="at-rcompany" style={{ fontSize:10.5,
                          flex:1, minWidth:0, overflow:'hidden',
                          textOverflow:'ellipsis', whiteSpace:'nowrap',
                          display:'flex', alignItems:'center', gap:3 }}>
                          {room.type === 'group'
                            ? <><svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" style={{flexShrink:0}}><path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/></svg>{room.members?.length || 0}</>
                            : tenantName}
                        </span>
                      )}
                    </div>
                    {/* 3줄: 영상채팅중(내가 참여) / LIVE(상대방 참여) / 마지막 메시지 미리보기 */}
                    {/* [fix 2026-06-17] 통화중/강의중 알약 — 참여자 2명 이상일 때만 표시(1명=혼자는 disable), 명수 카운트 제거 */}
                    {(videoCount >= 2)
                      ? <div style={{ display:'flex', alignItems:'center', gap:5, marginTop:1 }}>
                          {isLectureActive
                            ? <span style={{ display:'inline-flex', alignItems:'center', gap:4, background:'rgba(124,58,237,0.12)', border:'.5px solid rgba(124,58,237,0.45)', borderRadius:20, padding:'1px 7px' }}>
                                <span style={{ display:'inline-block', width:5, height:5, borderRadius:'50%', background:'#a78bfa', animation:'atpulse 1.4s ease-in-out infinite', flexShrink:0 }}/>
                                <span style={{ fontSize:10, color:'#c4b5fd', fontWeight:700, letterSpacing:'0.02em' }}>강의중</span>
                              </span>
                            : <span style={{ display:'inline-flex', alignItems:'center', gap:4, background:'#fff7ed', border:'.5px solid #f97316', borderRadius:20, padding:'1px 7px' }}>
                                <span style={{ display:'inline-block', width:5, height:5, borderRadius:'50%', background:'#f97316', animation:'atpulse 1.4s ease-in-out infinite', flexShrink:0 }}/>
                                <span style={{ fontSize:10, color:'#c2410c', fontWeight:700, letterSpacing:'0.02em' }}>통화중</span>
                              </span>
                          }
                        </div>
                      : <div className="at-cp" style={previewCallType ? { display:'flex', alignItems:'center', gap:4 } : undefined}>
                          {previewCallType === 'voice' && (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink:0 }}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
                          )}
                          {previewCallType === 'video' && (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink:0 }}><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>
                          )}
                          <span style={previewCallType ? { overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' } : undefined}>{preview}</span>
                        </div>
                    }
                  </div>
                  {/* 우측 고정 메타 컬럼: 시간(위) + 알림뱃지(아래) */}
                  <div className="at-cmeta">
                    {/* [CHANGE 2026-07-12] 즐겨찾기 ★ / 알림꺼짐 🔕 — 이름 옆(길이에 따라 흔들림) →
                        우측 메타 열로 이동. 시간·안읽음 뱃지와 같은 열이라 모든 행이 세로로 정렬된다. */}
                    {/* at-cmeta 는 세로(column) 배치 → 아이콘을 시간과 '같은 줄'에 묶어
                        모든 행에서 시간·아이콘·뱃지의 세로 위치가 일치하게 한다. */}
                    <span style={{ display:'flex', alignItems:'center', gap:3, minHeight:14 }}>
                      {room.muted === true && (
                        <span title="알림 꺼짐" style={{ display:'inline-flex', color:'rgba(255,255,255,0.45)' }}>
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M8.7 3A6 6 0 0118 8c0 2.3.3 4 .8 5.2"/><path d="M6 8c0 7-3 9-3 9h13"/>
                            <path d="M13.73 21a2 2 0 01-3.46 0"/><path d="M2 2l20 20"/>
                          </svg>
                        </span>
                      )}
                      {last && <span className="at-ct">{fmtRoomTime(last.createdAt)}</span>}
                    </span>
                    {/* [NEW 2026-06-18] 통화중이면 초록 깜박임 점(안읽음 카운트 대신) */}
                    {(isCallPending || isInCall || (previewCallType === 'voice' && typeof preview === 'string' && preview.includes('통화중'))) ? (
                      <span style={{ display:'inline-block', width:11, height:11, borderRadius:'50%', background:'#22c55e', animation:'atpulse 1.2s ease-in-out infinite' }}/>
                    ) : effectiveBadge > 0 && (
                      <div className="at-ub" style={
                        isInvitedNew ? { background:'#2455a4' }
                        : {}
                      }>
                        {effectiveBadge > 99 ? '99+' : effectiveBadge}
                      </div>
                    )}
                  </div>
                  {/* 영상/음성 참가자 배지 → LIVE pill로 통합 (위 3번째 줄에 표시됨) */}
                </button>
                )}
                {/* 구분선 — 초대 카드엔 숨김 */}
                {!isPendingGroup && !isCallPending && null}
              </div>
              )
            })}
            </div>
          ))
        }
      </div>

    </>
  )
}

/* ════════════════════════════════════════════
   패널 2: 연락처 [FIX 1] 이름+회사명, 이메일 제거
   [FIX NEW] 아이콘 클릭 → 드롭다운 (1:1채팅 / 쪽지보내기)
════════════════════════════════════════════ */

/* ── 연락처 프로필 카드 (카카오톡 방식 슬라이드업) ── */
function ContactProfileCard({ user: u, onStartDirect, onSendNote, onClose, isOnline, anchorRect, hasActiveRoom, hasClosedRoom, hasHostGroup }) {
  const me = useStore(s => s.user)
  const overlayRef = useRef(null)
  const isMobileView = typeof window !== 'undefined' && window.innerWidth < 768
  const [confirmDialog, setConfirmDialog] = useState(null) // { title, body, onOk, okLabel, danger }

  // [NEW 2026-06-24] 연락처 개인 별칭 (카톡식 rename)
  const contactAliases  = useStore(s => s.contactAliases)
  const setContactAlias = useStore(s => s.setContactAlias)
  const aliasVal        = contactAliases?.[String(u.id)] || ''
  const [editingAlias, setEditingAlias] = useState(false)
  const [aliasInput,   setAliasInput]   = useState('')
  const [aliasSaving,  setAliasSaving]  = useState(false)
  const baseName = u.username || u.displayName || '사용자'
  const beginEditAlias = () => { setAliasInput(aliasVal); setEditingAlias(true) }
  const saveAlias = async () => {
    const v = aliasInput.trim().slice(0, 30)
    setAliasSaving(true)
    try { await http.put(`/contacts/${u.id}/alias`, { alias: v }) } catch (_) {}
    setContactAlias(u.id, v)          // 빈 값이면 해제
    setAliasSaving(false)
    setEditingAlias(false)
  }

  // 사내(같은 테넌트 ERP) 여부 — 차단/삭제 숨김
  const isSameTenant = u.tenantId && me?.tenantId &&
    String(u.tenantId) === String(me?.tenantId) &&
    Number(u.memberType) !== 2 && Number(u.memberType) !== 9

  // 차단 상태
  const isBlockedByMe   = u.contactStatus === 'blocked_by_me'
  const isBlockedByThem = u.contactStatus === 'blocked_by_them'

  // [NEW 2026-07-22] 재정리 #2/#3 — 외부비공개(협업 상대가 비공개로 전환) 판정.
  //   · 같은 테넌트(사내)는 제약 대상 아님 → 항상 공개로 취급.
  //   · '그대로 유지' 관계 = 기존 1:1 방(진행/종료) OR 내가 방장으로 초대한 그룹방 멤버.
  //     이 관계가 있으면 비공개여도 뱃지·제한 없이 정상 동작.
  //   · 관계가 없고 비공개면 '외부비공개' 뱃지 + 대화/쪽지 비활성.
  //   서버가 isExternalVisible 미제공(구버전) 시 공개로 간주.
  const _isPrivate = !isSameTenant &&
    ((u.isExternalVisible ?? u.is_external_visible) === false)
  const hasKeepRelation = hasActiveRoom === true || hasClosedRoom === true || hasHostGroup === true
  // [NEW 2026-09-17] 관리자·시스템 계정은 외부공개 제약을 받지 않는다.
  //   버튼만 열어두면 '외부비공개 — 대화 불가' 뱃지와 문구가 남아 서로 어긋난다.
  //   판정 자체에서 제외해 뱃지·문구·버튼이 함께 풀리게 한다.
  const meIsSystem = isSystemUser(me)
  const isExtPrivate = _isPrivate && !hasKeepRelation && !meIsSystem

  const handleBlock = () => {
    setConfirmDialog({
      title: '차단하기',
      body: `${u.username || u.displayName}님을 차단하시겠습니까?`,
      okLabel: '차단', danger: true,
      onOk: async () => {
        try {
          const res = await http.post('/blocks', { targetUserId: u.id })
          // [FIX 2026-06-24] 낙관적 갱신 — store.users 에 차단 상태 즉시 반영(없으면 추가)해 뱃지 깜빡임 방지.
          useStore.getState().mergeUsers([{ ...u, contactStatus: 'blocked_by_me' }])
          onClose()
          window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
        } catch(e) {
          console.error('[차단] 실패:', e)
          setConfirmDialog(null)
        }
      }
    })
  }
  const handleDelete = () => {
    setConfirmDialog({
      title: '주소록에서 삭제',
      body: `${u.username || u.displayName}님을 내 주소록에서 삭제합니다.\n상대방 주소록에는 영향이 없으며, 대화방도 유지됩니다.`,
      okLabel: '삭제', danger: false,
      onOk: async () => {
        try {
          console.log('[삭제] DELETE /contacts/' + u.id)
          const res = await http.delete(`/contacts/${u.id}`)
          console.log('[삭제] 결과:', res)
          // 서버 GET /users 는 숨긴 연락처를 계속 반환하므로(소프트 숨김),
          // 클라이언트에서 숨김 ID를 기록해 주소록에서 즉시 제외한다. (차단과 동일 UX)
          hideContact(u.id)
          onClose()
          window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
        } catch(e) {
          console.error('[삭제] 실패:', e?.response?.status, e?.response?.data || e?.message)
          setConfirmDialog(null)
        }
      }
    })
  }
  const handleDirectClick = () => { onStartDirect?.(u); onClose() }

  useEffect(() => {
    const h = e => { if (overlayRef.current && e.target === overlayRef.current) onClose() }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [onClose])

  const name = aliasVal || baseName
  const GRAD_COLORS = [
    ['#4F78FF','#7B5CF6'], ['#1D9E75','#0F6E56'], ['#D85A30','#BA3A1A'],
    ['#7F77DD','#534AB7'], ['#BA7517','#854F0B'], ['#A32D2D','#791F1F'],
  ]
  const gc1 = avatarBaseColor(name), gc2 = avatarBaseColor(name)  // [UNIFY 2026-07-05] 전역 아바타 색 통일

  // 팝업 위치 — 앵커 오른쪽 or 화면 중앙
  const CARD_W = 260
  const popupStyle = (() => {
    if (!anchorRect) return null
    const PAD = 8, vh = window.innerHeight, vw = window.innerWidth
    let left = anchorRect.right + PAD
    let top  = anchorRect.top
    if (left + CARD_W > vw - PAD) left = anchorRect.left - CARD_W - PAD
    if (top + 420 > vh - PAD) top = Math.max(PAD, vh - 420 - PAD)
    top = Math.max(PAD, top)
    return { position:'fixed', left, top, zIndex:1600, width:CARD_W }
  })()

  const isDesktop = !isMobileView && anchorRect

  // Flutter 스타일 공통 카드 콘텐츠
  const CardContent = ({ compact = false }) => (
    <div onClick={e => e.stopPropagation()} style={{
      background:'#fff', borderRadius: compact ? 14 : 20,
      overflow:'hidden', width: compact ? CARD_W : 'min(300px,90vw)',
      boxShadow:'0 8px 32px rgba(0,0,0,0.18)',
      animation:'fadeInPop .18s ease-out',
      position:'relative',
    }}>
      <style>{`@keyframes fadeInPop{from{opacity:0;transform:scale(.95)}to{opacity:1;transform:scale(1)}}`}</style>
      {/* 내부 확인 다이얼로그 */}
      {confirmDialog && (
        <div style={{
          position:'absolute', inset:0, zIndex:10,
          background:'rgba(0,0,0,0.45)',
          display:'flex', alignItems:'center', justifyContent:'center',
          borderRadius: compact ? 14 : 20,
        }}>
          <div style={{
            background:'#fff', borderRadius:14, width:'85%',
            overflow:'hidden', boxShadow:'0 4px 24px rgba(0,0,0,0.18)',
          }}>
            <div style={{ padding:'20px 18px 14px', textAlign:'center' }}>
              <div style={{ fontSize:15, fontWeight:600, color:'#1a2433', marginBottom:8 }}>
                {confirmDialog.title}
              </div>
              <div style={{ fontSize:12.5, color:'#6b7a8d', lineHeight:1.6, whiteSpace:'pre-line' }}>
                {confirmDialog.body}
              </div>
            </div>
            <div style={{ height:'0.5px', background:'#f0f4f8' }}/>
            <div style={{ display:'flex' }}>
              <button onClick={() => setConfirmDialog(null)}
                style={{ flex:1, padding:'13px 0', background:'none', border:'none',
                  borderRight:'0.5px solid #f0f4f8', cursor:'pointer',
                  fontSize:13, color:'#8892a0', fontFamily:'inherit' }}>
                취소
              </button>
              <button onClick={confirmDialog.onOk}
                style={{ flex:1, padding:'13px 0', background:'none', border:'none',
                  cursor:'pointer', fontFamily:'inherit',
                  fontSize:13, fontWeight:600,
                  color: confirmDialog.danger ? '#DC2626' : '#2563EB' }}>
                {confirmDialog.okLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 그라디언트 헤더 */}
      <div style={{ height: compact ? 70 : 90,
        background:`linear-gradient(135deg,${gc1},${gc2})`,
        position:'relative' }}>
        <button onClick={onClose} style={{
          position:'absolute', top:8, right:8,
          width:28, height:28, borderRadius:'50%',
          background:'rgba(255,255,255,0.20)', border:'none',
          color:'white', fontSize:14, cursor:'pointer',
          display:'flex', alignItems:'center', justifyContent:'center',
        }}>✕</button>
        {/* 아바타 — 헤더 하단 중앙에 걸침 */}
        <div style={{ position:'absolute', left:'50%', transform:'translateX(-50%)',
          bottom: compact ? -22 : -28 }}>
          <div style={{ position:'relative', width: compact ? 48 : 64,
            height: compact ? 48 : 64 }}>
            <Avatar user={u} size={compact ? 12 : 16} keepColor />
          </div>
        </div>
      </div>

      {/* 이름/회사 */}
      <div style={{ paddingTop: compact ? 30 : 38, paddingBottom:12,
        textAlign:'center', padding:`${compact?30:38}px 16px 12px` }}>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:6, marginBottom:3 }}>
          <span style={{ fontSize: compact ? 14 : 16, fontWeight:500, color:'#1a2433' }}>{name}</span>
          {(u.tenantId !== me?.tenantId || Number(u.memberType)===2 || Number(u.memberType)===9) && (
            <span style={{ fontSize:10, padding:'2px 6px', borderRadius:4,
              background:'#FEF3C7', color:'#92400E', fontWeight:500 }}>협업</span>
          )}
          {isBlockedByMe && (
            <span style={{ fontSize:10, padding:'2px 6px', borderRadius:4,
              background:'#FEE2E2', color:'#DC2626', fontWeight:600 }}>차단</span>
          )}
          {isBlockedByThem && (
            <span style={{ fontSize:10, padding:'2px 6px', borderRadius:4,
              background:'#F3F4F6', color:'#6B7280', fontWeight:500 }}>차단됨</span>
          )}
          {/* [NEW 2026-07-22] 개선안 #3 — 협업 상대가 비공개로 전환한 경우 */}
          {isExtPrivate && (
            <span style={{ fontSize:10, padding:'2px 6px', borderRadius:4,
              background:'#F3F4F6', color:'#6B7280', fontWeight:600 }}>외부비공개</span>
          )}
        </div>
        <div style={{ fontSize: compact ? 11 : 12, color:'var(--text-2)' }}>
          {u.tenantName}{u.department ? ` · ${u.department}` : ''}
        </div>

        {/* [NEW 2026-06-24] 개인 별칭(카톡식 rename) — 나에게만 보이는 이름 */}
        {String(u.id) !== String(me?.id) && (
          editingAlias ? (
            <div style={{ marginTop:10, display:'flex', flexDirection:'column', gap:6, alignItems:'center' }}>
              <input
                value={aliasInput}
                onChange={e => setAliasInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') saveAlias(); if (e.key === 'Escape') setEditingAlias(false) }}
                placeholder={baseName}
                maxLength={30}
                autoFocus
                style={{ width:'88%', padding:'7px 10px', borderRadius:8,
                  border:'1px solid #d0d5dd', fontSize:13, color:'#1a2433',
                  outline:'none', textAlign:'center', fontFamily:'inherit' }}
              />
              <div style={{ display:'flex', gap:6, fontSize:11.5, color:'#9ca3af' }}>
                나에게만 보이는 이름입니다
              </div>
              <div style={{ display:'flex', gap:8 }}>
                <button onClick={() => setEditingAlias(false)}
                  style={{ padding:'5px 14px', borderRadius:7, border:'0.5px solid #d0d5dd',
                    background:'#fff', color:'#6b7a8d', fontSize:12, cursor:'pointer', fontFamily:'inherit' }}>
                  취소
                </button>
                <button onClick={saveAlias} disabled={aliasSaving}
                  style={{ padding:'5px 14px', borderRadius:7, border:'none',
                    background:'#5856d6', color:'#fff', fontSize:12, fontWeight:600,
                    cursor: aliasSaving ? 'wait' : 'pointer', fontFamily:'inherit' }}>
                  저장
                </button>
              </div>
            </div>
          ) : (
            <div style={{ marginTop:8, display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}>
              {aliasVal && (
                <span style={{ fontSize:10.5, color:'#9ca3af' }}>원래 이름: {baseName}</span>
              )}
              <button onClick={beginEditAlias}
                style={{ display:'inline-flex', alignItems:'center', gap:3,
                  border:'none', background:'none', cursor:'pointer', padding:0,
                  fontSize:11.5, color:'#5856d6', fontFamily:'inherit' }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                {aliasVal ? '이름 편집' : '이름 편집(별칭)'}
              </button>
            </div>
          )
        )}
      </div>

      {/* 구분선 */}
      <div style={{ height:'0.5px', background:'#f0f4f8' }}/>

      {/* [CHANGE 2026-06-24] 원형 아이콘 버튼 — 대화/쪽지/차단 한 줄 (Flutter 와 통일) */}
      <div style={{ display:'flex', justifyContent:'center', gap: compact ? 22 : 28,
        padding: compact ? '12px 20px 14px' : '16px 24px 18px' }}>
        {/* [FIX 2026-06-24] 양방향 차단 — 내가 차단/차단당함 모두 대화·쪽지 비활성화 */}
        {(() => {
          // [NEW 2026-07-14] 알림 발신 전용 계정(users.is_notify_sender) → 대화·쪽지·차단 모두 비활성
          //   시스템 알림을 보내기만 하는 계정 — 1:1 대화·쪽지·차단 대상이 아니다. (Flutter profile_sheet 와 동일 규칙)
          const isNotifySender = (u.isNotifySender ?? u.is_notify_sender) === true
          // [NEW 2026-09-16] 시스템 계정(관리자 등) — 대화·쪽지는 열어 두고 차단만 막는다.
          //   시스템 테넌트가 외부비공개여도 대화는 가능해야 하므로 isExtPrivate 에서 제외한다.
          //   양방향 규칙 — 내가 시스템 계정일 때도 일반 사용자를 차단하지 않는다.
          const isSystemAcct = isSystemUser(u) || meIsSystem
          // [NEW 2026-07-22] 재정리 #2/#3 — 외부비공개(관계 없음) → 대화/쪽지 비활성.
          const isDisabled = isBlockedByMe || isBlockedByThem || isNotifySender
            || (isExtPrivate && !isSystemAcct)
          // 관리자는 협업 정책 대상이 아니다 — 서버가 구버전이어도 화면에서 막지 않는다
          const disabledTip = isNotifySender ? '알림 발신 전용 계정입니다'
            : isBlockedByMe ? '차단한 사용자입니다' : isBlockedByThem ? '상대방이 차단 중입니다'
            : isExtPrivate ? '상대방이 외부 비공개로 전환하여 새 대화를 시작할 수 없습니다' : ''
          // [NEW 2026-09-16] 협업 정책으로 막힌 경우 — 대화/쪽지를 각각 판정하고 사유를 툴팁에 쓴다.
          //   서버가 allowDirect/allowNote 를 안 내려주는 구버전이면 허용으로 간주한다.
          //   주소록에 보이더라도 기능은 권한에 따르므로, 여기서만 막고 버튼은 남겨 둔다.
          const noDirect = !meIsSystem && u.allowDirect === false
          const noNote   = !meIsSystem && u.allowNote   === false
          const directOff = isDisabled || noDirect
          const noteOff   = isDisabled || noNote
          const directTip = isDisabled ? disabledTip
            : noDirect ? '협업 정책상 이 회원과 대화할 수 없습니다' : undefined
          const noteTip   = isDisabled ? disabledTip
            : noNote ? '협업 정책상 이 회원에게 쪽지를 보낼 수 없습니다' : undefined
          const items = [
            { label:'대화', color:'#fff', iconColor: directOff ? '#90A4AE' : '#1A1A1A', border:'#D0D5DD', icon:(
              <svg width={compact?20:22} height={compact?20:22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg>
            ), onClick: directOff ? null : handleDirectClick, tip: directTip, dim: directOff },
            { label:'쪽지', color:'#fff', iconColor: noteOff ? '#90A4AE' : '#1A1A1A', border:'#D0D5DD', icon:(
              <svg width={compact?20:22} height={compact?20:22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><rect x="2" y="4" width="20" height="16" rx="2"/><polyline points="22,4 12,13 2,4"/></svg>
            ), onClick: noteOff ? null : () => { onSendNote?.(u); onClose() }, tip: noteTip, dim: noteOff },
          ]
          // [NEW 2026-06-24] 차단/해제 — 사내 제외. 같은 줄 세 번째 버튼.
          if (!isSameTenant) {
            if (isBlockedByMe) {
              items.push({ label:'차단해제', color:'#DBEAFE', iconColor:'#2563EB', icon:(
                <svg width={compact?20:22} height={compact?20:22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><polyline points="12 8 8 12 12 16"/></svg>
              ), onClick: () => setConfirmDialog({
                title: '차단 해제',
                body: `${u.username || u.displayName}님의 차단을 해제하시겠습니까?`,
                okLabel: '해제', danger: false,
                onOk: async () => {
                  try {
                    await http.delete(`/blocks/${u.id}`)
                    // [FIX 2026-06-24] 낙관적 갱신 — 해제 직후 contactStatus 초기화
                    useStore.getState().mergeUsers([{ ...u, contactStatus: 'accepted' }])
                    onClose()
                    window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
                  } catch(e) { setConfirmDialog(null) }
                }
              }), tip: undefined, dim: false })
            } else {
              items.push({ label:'차단',
                color: (isNotifySender || isSystemAcct) ? '#ECEFF1' : '#FEE2E2',
                iconColor: (isNotifySender || isSystemAcct) ? '#90A4AE' : '#DC2626', icon:(
                <svg width={compact?20:22} height={compact?20:22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
              // [NEW 2026-07-14] 알림 발신자는 차단 대상 아님 → 비활성(버튼 자체는 유지)
              // [NEW 2026-09-16] 시스템 계정도 동일 — 차단 불가
              ), onClick: (isNotifySender || isSystemAcct) ? null : handleBlock,
                 tip: isSystemAcct ? '시스템 계정은 차단할 수 없습니다'
                    : isNotifySender ? disabledTip : undefined,
                 dim: isNotifySender || isSystemAcct })
            }
          }
          return items.map(btn => (
            <div key={btn.label}
              onClick={btn.onClick || undefined}
              title={btn.tip}
              style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:5,
                cursor: btn.onClick ? 'pointer' : 'not-allowed',
                opacity: btn.dim ? 0.45 : 1 }}>
              <div style={{ width: compact ? 46 : 56, height: compact ? 46 : 56,
                borderRadius:'50%', background:btn.color,
                color: btn.iconColor || '#fff',
                border: btn.border ? `1.2px solid ${btn.border}` : 'none',
                display:'flex', alignItems:'center', justifyContent:'center' }}>
                {btn.icon}
              </div>
              <span style={{ fontSize:11, color:'#57534E', fontWeight:500 }}>{btn.label}</span>
            </div>
          ))
        })()}
      </div>

    </div>
  )

  return (
    <div ref={overlayRef} style={{
      position:'fixed', inset:0, zIndex:1600,
      background: isDesktop ? 'transparent' : 'rgba(0,0,0,0.45)',
      display:'flex',
      alignItems: isDesktop ? 'flex-start' : 'center',
      justifyContent: isDesktop ? 'flex-start' : 'center',
    }}>
      {isDesktop ? (
        <div style={{ ...popupStyle }}>
          {CardContent({ compact: true })}
        </div>
      ) : (
        CardContent({ compact: false })
      )}
    </div>
  )
}

function ContactsPanel({ onStartDirect, onSendNote, sharedQ, onSharedQChange, onExternalInvite, onErpInvite, newCollabBadge = 0 }) {
  const [showAddMenu,   setShowAddMenu]   = useState(false)
  // [NEW 2026-07-12] 주소록 '+' 메뉴(친구추가/파트너 초대) — 다른 영역 클릭 시 닫기
  const addMenuRef = useRef(null)
  useEffect(() => {
    if (!showAddMenu) return
    const h = (e) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target)) setShowAddMenu(false)
    }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [showAddMenu])
  const [newFriendIds,  setNewFriendIds]  = useState(() => new Set())
  const [collabNewCount, setCollabNewCount] = useState(0)
  // [PERF] 자주 변경되는 onlineUsers selector 분리
  const user                  = useStore(s => s.user)
  const users                 = useStore(s => s.users)
  const onlineUsers           = useStore(s => s.onlineUsers)
  const rooms                 = useStore(s => s.rooms)
  const pendingDirectRequests = useStore(s => s.pendingDirectRequests)
  // [2026-06-12] 주소록 정렬 기준 (시간순/이름순) — 기본 시간순 통일, localStorage 유지
  const [contactSort, setContactSort] = useState(() => {
    try { return localStorage.getItem('at_contact_sort') || 'time' } catch { return 'time' }
  })
  const changeContactSort = (v) => {
    setContactSort(v); try { localStorage.setItem('at_contact_sort', v) } catch {}
  }
  // [숨기기] 로컬에 보관된 "숨긴 연락처" ID — 주소록에서만 제외 (전역 users 는 유지)
  const [hiddenTick, setHiddenTick] = useState(0)
  useEffect(() => {
    const h = () => setHiddenTick(t => t + 1)
    window.addEventListener(HIDDEN_CONTACTS_EVENT, h)
    return () => window.removeEventListener(HIDDEN_CONTACTS_EVENT, h)
  }, [])
  const hiddenIds = useMemo(() => getHiddenContactIds(), [hiddenTick, user?.id])
  // [FIX 2026-06-23] 차단 사용자는 목록에 표시하되 프로필 팝업에서 차단해제 가능
  //   hiddenIds(수동 숨김)만 제외; blocked_by_me 는 목록에 남김
  const isHidden = (id) => hiddenIds.has(String(id))
  // [협업 N] "확인함" 처리된 연락처 — 대화창 열기/프로필 클릭 시 N 제거
  const [seenTick, setSeenTick] = useState(0)
  useEffect(() => {
    const h = () => setSeenTick(t => t + 1)
    window.addEventListener(SEEN_CONTACTS_EVENT, h)
    return () => window.removeEventListener(SEEN_CONTACTS_EVENT, h)
  }, [])
  const seenIds = useMemo(() => getSeenContactIds(), [seenTick, user?.id])
  const isSeen = (id) => seenIds.has(String(id))
  // [변경] 협업 탭의 N 집계 뱃지는 제거 — N 표시는 각 연락처 행에서만 (isNewFriend)
  // [동기화] sharedQ prop이 있으면 외부 state 사용, 없으면 내부 fallback
  const [_q, _setQ] = useState('')
  const q    = sharedQ    !== undefined ? sharedQ    : _q
  const setQ = onSharedQChange !== undefined ? onSharedQChange : _setQ
  const [tab,          setTab]       = useState('all')        // all | internal | collab
  const [profileUser,  setProfileUser] = useState(null)  // 프로필 카드 표시 대상
  const [selectedUserId, setSelectedUserId] = useState(null)  // 클릭 하이라이트
  const [partnerUsers, setPartnerUsers] = useState([])
  const [loadingPartner, setLoadingPartner] = useState(false)
  const [searchOpen,   setSearchOpen] = useState(false)   // 검색창 토글

  // 외부(ExternalInviteModal)에서 파트너 탭으로 이동 이벤트 수신
  useEffect(() => {
    const handler = (e) => {
      if (e.detail?.tab) setTab(e.detail.tab)
    }
    window.addEventListener('at:contactsTab', handler)
    return () => window.removeEventListener('at:contactsTab', handler)
  }, [])

  // 대화창관리 멤버 클릭 → 프로필 팝업
  useEffect(() => {
    const handler = (e) => {
      const u = e.detail?.user
      if (!u) return
      setProfileUser({ ...u, _anchorRect: null, _hasActiveRoom: false })
    }
    window.addEventListener('at:showProfile', handler)
    return () => window.removeEventListener('at:showProfile', handler)
  }, [])

  // 파트너 목록 로드
  // [FIX] 마운트 시 초기 로드 → 탭 배지 카운트 표시
  // 탭 전환 시에도 갱신 (최신 목록 반영)
  // [FIX 2026-04-26] 깜박임 방지 — 기존 데이터 있을 때는 loading 표시 안 함 (stale-while-revalidate)
  const fetchPartners = useCallback(() => {
    setPartnerUsers(prev => {
      // 첫 로드만 loading 표시. 이미 데이터 있으면 그대로 두고 백그라운드 갱신
      if (!prev || prev.length === 0) setLoadingPartner(true)
      return prev
    })
    fetch('/talk/api/users?scope=partner', {
      headers: { Authorization: `Bearer ${localStorage.getItem('at_token') || ''}` }
    })
      .then(r => r.ok ? r.json() : [])
      .then(data => setPartnerUsers(Array.isArray(data) ? data.filter(u => u.id !== user?.id) : []))
      .catch(() => {})
      .finally(() => setLoadingPartner(false))
  }, [user?.id]) // eslint-disable-line

  // [NEW 2026-06-24] store.users 의 contactStatus(차단 등) 를 scope=global 로 갱신.
  //   주소록 차단 뱃지가 초기 로드 시 안 보이던 버그 — partnerUsers/방멤버 mergeUsers 에는
  //   contactStatus 가 없어서 store.users 가 stale 이었음.
  const refreshContactStatus = useCallback(() => {
    try {
      const tok = localStorage.getItem('at_token') || ''
      fetch('/talk/api/users?scope=global', { headers: { Authorization: `Bearer ${tok}` } })
        .then(r => r.ok ? r.json() : [])
        .then(d => { const arr = Array.isArray(d) ? d : []; if (arr.length) useStore.getState().mergeUsers(arr) })
        .catch(() => {})
    } catch {}
  }, [])

  // 마운트 시 1회 로드 — 배지 카운트 표시용 + contactStatus 동기화
  useEffect(() => { fetchPartners(); refreshContactStatus() }, [user?.id]) // eslint-disable-line

  // 파트너 탭 선택 시 갱신
  useEffect(() => {
    if (tab === 'collab') fetchPartners()
  }, [tab]) // eslint-disable-line

  // 친구 추가 완료 → 카드 NEW 점
  useEffect(() => {
    const onAccepted = e => {
      const uid = e?.detail?.userId
      if (!uid) return
      setNewFriendIds(prev => new Set([...prev, String(uid)]))
      setCollabNewCount(c => c + 1)
    }
    const onInvite = e => {
      // 초대 성공 시 N뱃지 처리
      if (e?.detail?.inviteSuccess && e?.detail?.newUserIds) {
        const ids = Array.isArray(e.detail.newUserIds) ? e.detail.newUserIds : []
        if (ids.length > 0) {
          setNewFriendIds(prev => new Set([...prev, ...ids.map(String)]))
          setCollabNewCount(c => c + ids.length)
        }
      }
      // 차단/숨김/해제 등 모든 갱신 이벤트 → 파트너 목록 + contactStatus 즉시 재조회
      fetchPartners()
      refreshContactStatus()
    }
    // 프로필 클릭 or 채팅방 열기 시 해당 사용자 NEW 점 + 협업 탭 뱃지 제거
    const onClear = e => {
      const uid = e?.detail?.userId
      if (!uid) return
      setNewFriendIds(prev => {
        if (!prev.has(String(uid))) return prev
        const next = new Set(prev)
        next.delete(String(uid))
        return next
      })
      setCollabNewCount(c => Math.max(0, c - 1))
    }
    window.addEventListener('_contactAccepted', onAccepted)
    window.addEventListener('at:contacts:refresh', onInvite)
    window.addEventListener('_clearContactBadge', onClear)
    return () => {
      window.removeEventListener('_contactAccepted', onAccepted)
      window.removeEventListener('at:contacts:refresh', onInvite)
      window.removeEventListener('_clearContactBadge', onClear)
    }
  }, [])

  // [이슈1] WS member_joined / partner_joined 이벤트 → 파트너 목록 자동 갱신
  // fetchPartners 선언 이후에 위치 (TDZ 방지)
  useEffect(() => {
    let debounceTimer = null
    const handler = (e) => {
      const { type } = e.detail || {}
      if (type === 'member_joined' || type === 'room_created' || type === 'partner_joined') {
        clearTimeout(debounceTimer)
        debounceTimer = setTimeout(() => fetchPartners(), 400)
      }
    }
    window.addEventListener('_wsBus', handler)
    return () => {
      clearTimeout(debounceTimer)
      window.removeEventListener('_wsBus', handler)
    }
  }, [fetchPartners])

  // 유저 ID → 기존 direct 방 매핑
  const directRoomMap = useMemo(() => {
    const map = {}
    ;(rooms || []).forEach(r => {
      if (r.type !== 'direct') return
      const otherId = (r.members || []).find(id => id !== user?.id)
      if (otherId && !map[otherId]) map[otherId] = r
    })
    return map
  }, [rooms, user?.id])

  const filtered = useMemo(() => {
    // [FIX 2026-06-24] partnerUsers 에는 contactStatus 가 없어, 차단 직후 fetchPartners 갱신 시
    //   해당 사용자의 차단 뱃지가 일시적으로 사라짐. store.users 의 contactStatus 로 보강.
    const statusMap = {}
    ;(users || []).forEach(u => { if (u.contactStatus) statusMap[u.id] = u.contactStatus })
    const withStatus = (u) => (u.contactStatus || !statusMap[u.id]) ? u : { ...u, contactStatus: statusMap[u.id] }

    // 전체 탭
    if (tab === 'all') {
      const allUsers = [
        ...(users || []).filter(u => u.id !== user?.id && !isHidden(u.id)),
        ...partnerUsers.filter(u => !isHidden(u.id) && !(users||[]).some(eu => eu.id === u.id)).map(withStatus),
      ]
      const seen = new Set()
      const uniq = allUsers.filter(u => { if (seen.has(u.id)) return false; seen.add(u.id); return true })
      if (!q) return uniq
      const lq = q.toLowerCase()
      return uniq.filter(u =>
        (u.username||u.displayName||'').toLowerCase().includes(lq) ||
        (u.alias||'').toLowerCase().includes(lq) ||
        (u.tenantName||'').toLowerCase().includes(lq) ||
        (u.department||'').toLowerCase().includes(lq)
      )
    }
    // 협업 탭
    if (tab === 'collab') {
      const erpUsers = (users || []).filter(u =>
        u.id !== user?.id &&
        !isHidden(u.id) &&
        u.tenantId !== user?.tenantId &&
        Number(u.memberType) !== 9
      )
      const partnerOnly = partnerUsers.filter(u =>
        !isHidden(u.id) &&
        u.tenantId !== user?.tenantId &&
        !erpUsers.some(e => e.id === u.id)
      ).map(withStatus)
      // ID 중복 제거
      const seenCollab = new Set()
      const collabAll = [...erpUsers, ...partnerOnly].filter(u => {
        if (seenCollab.has(u.id)) return false
        seenCollab.add(u.id)
        return true
      })
      if (!q) return collabAll
      const lq = q.toLowerCase()
      return collabAll.filter(u =>
        (u.username || '').toLowerCase().includes(lq) ||
        (u.alias || '').toLowerCase().includes(lq) ||
        (u.tenantName || '').toLowerCase().includes(lq) ||
        (u.email || '').toLowerCase().includes(lq)
      )
    }
    const seen = new Set()
    return (users || []).filter(u => {
      if (u.id === user?.id) return false
      if (isHidden(u.id)) return false
      if (seen.has(u.id)) return false
      seen.add(u.id)
      // [FIX] 비회원(memberType=9, accountType='guest') — 전체/내부 탭 모두 제외
      //   1회성 링크로 접속한 게스트는 주소록에 표시하지 않음
      if (Number(u.memberType) === 9 || u.accountType === 'guest') return false
      if (tab === 'internal') {
        if (u.tenantId !== user?.tenantId) return false
      }
      if (!q) return true
      const name    = (u.username || u.displayName || '').toLowerCase()
      const company = (u.tenantName || '').toLowerCase()
      const dept    = (u.department || '').toLowerCase()
      return name.includes(q.toLowerCase()) || company.includes(q.toLowerCase()) || dept.includes(q.toLowerCase())
    })
  }, [users, user, q, tab, partnerUsers, hiddenIds])

  // 탭별 전체 카운트 (검색어 무관)
  const contactTabCounts = useMemo(() => {
    const all = (users || []).filter(u => u.id !== user?.id && !isHidden(u.id))
    const seen = new Set()
    const uniq = all.filter(u => { if (seen.has(u.id)) return false; seen.add(u.id); return true })
    const internalCnt = uniq.filter(u => u.tenantId === user?.tenantId && Number(u.memberType) !== 9 && u.accountType !== 'guest').length
    const erpCnt      = uniq.filter(u => u.tenantId !== user?.tenantId && Number(u.memberType) !== 9 && u.accountType !== 'guest').length
    const partnerCnt  = partnerUsers.filter(u =>
      !isHidden(u.id) &&
      u.tenantId !== user?.tenantId &&
      !uniq.some(e => e.id === u.id)
    ).length
    const collabCnt   = erpCnt + partnerCnt
    return {
      all:      internalCnt + collabCnt,
      internal: internalCnt,
      collab:   collabCnt,
    }
  }, [users, user, partnerUsers, hiddenIds])

  /* 회사별 그룹핑 */
  const grouped = useMemo(() => {
    // [FIX 2026-06-15] 테넌트명(회사) 그룹 제거 — 단일 평면 리스트(이름/시간 정렬)
    const seen = new Set()
    const flat = []
    filtered.forEach(u => {
      if (seen.has(u.id)) return  // ID 중복 제거
      seen.add(u.id)
      flat.push(u)
    })
    const nameOf = (u) => (u.username || u.displayName || '')
    const recOf  = (u) => (u.contactAddedAt || u.contact_added_at)
      ? new Date(u.contactAddedAt || u.contact_added_at).getTime() : 0
    // [SYNC 2026-06-15] Flutter(friends_screen) 와 정렬 결과 동일하게 — 협업(외부) 먼저(최신순) → 사내 후순위(이름순)
    //   isExt = partner(mt=2) | guest(mt=9) | 다른 테넌트 (사내/협업 배지 기준과 동일)
    const isExt = (u) =>
      Number(u.memberType) === 2 || Number(u.memberType) === 9 ||
      (u.tenantId != null && user?.tenantId != null && String(u.tenantId) !== String(user.tenantId))
    flat.sort((a, b) => {
      if (contactSort === 'time') {
        const ae = isExt(a), be = isExt(b)
        if (ae !== be) return ae ? -1 : 1                // 협업이 위
        if (ae) return recOf(b) - recOf(a)                // 협업끼리: 최신 추가 먼저
        return nameOf(a).localeCompare(nameOf(b), 'ko')   // 사내끼리: 이름순
      }
      return nameOf(a).localeCompare(nameOf(b), 'ko')     // 이름순 토글 — 전체 가나다
    })
    // 빈 키 단일 그룹 → 회사 헤더 미표시
    return { '': flat }
  }, [filtered, contactSort, user])

  return (
    <>
      <div className="at-lhead" style={{ borderBottom:'none' }}>
        <div className="at-lhrow">
          <span className="at-ltitle">주소록</span>
          <div style={{ display:'flex', alignItems:'center', gap:2, marginLeft:'auto' }}>
            {/* 정렬 기준 (시간순/이름순) */}
            <SortIconMenu value={contactSort} onChange={changeContactSort} />
            {/* 돋보기 — 우측 정렬 */}
            <SearchToggleBtn open={searchOpen} onToggle={() => setSearchOpen(v => !v)} />
            {/* 멤버 추가 + 버튼 → 드롭다운 팝업 */}
            <div style={{ position:'relative' }} ref={addMenuRef}>
              <button
                title="멤버 추가"
                onClick={() => setShowAddMenu(v => !v)}
                style={{
                  /* [FIX 2026-07-12] 헤더 아이콘 규격 통일 (30x30 / radius 8) */
                  width:30, height:30, borderRadius:8, border:'none', background:'transparent',
                  display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', flexShrink:0,
                }}
                onMouseEnter={e => e.currentTarget.style.background='var(--hover-bg,rgba(0,0,0,0.05))'}
                onMouseLeave={e => e.currentTarget.style.background='transparent'}>
                <Plus size={16} strokeWidth={2.5} color="rgba(255,255,255,0.65)" />
              </button>
              {showAddMenu && (
                <div style={{
                  position:'absolute', top:34, right:0,
                  background:'var(--bg-surface)', border:'1px solid var(--border-s)',
                  borderRadius:10, zIndex:50, width:200,
                  boxShadow:'0 4px 20px rgba(0,0,0,0.13)', overflow:'hidden',
                }}>
                  {(() => {
                    // [FIX 2026-06-07] 협업 비공개 테넌트(tenantExternalVisible===false)는 타사 ERP 회원 초대 비활성화
                    const collabPrivate = user?.tenantExternalVisible === false
                    // [FIX 2026-06-09] 비회원(파트너=2 / 게스트=9) 계정은 '파트너 초대' 불가 — 회원사 직원만 가능
                    const isExternalAccount = Number(user?.memberType) === 2 || Number(user?.memberType) === 9
                      || user?.accountType === 'partner' || user?.accountType === 'guest'
                    return [
                    { label:'친구추가', sub: collabPrivate ? '협업 비공개 회사는 사용 불가' : null, color:'var(--accent)', bg:'var(--accent-light)', action: onErpInvite, disabled: collabPrivate,
                      icon: () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg> },
                    ...(isExternalAccount ? [] : [
                    { label:'파트너 초대',   sub: collabPrivate ? '협업 비공개 회사는 사용 불가' : null, color:'#27863a', bg:'#eaf5ec', action: onExternalInvite, disabled: collabPrivate,
                      icon: () => <UserPlus2 size={13} /> },
                    ]),
                    ]
                  })().map(item => (
                    <button key={item.label}
                      title={item.disabled ? '협업 비공개 회사는 타사 ERP 회원 초대를 사용할 수 없습니다' : undefined}
                      style={{ display:'flex', alignItems:'center', gap:10, padding:'7px 12px', fontSize:12, fontWeight:500, color: item.disabled ? 'var(--text-4)' : 'var(--text-1)', cursor: item.disabled ? 'not-allowed' : 'pointer', opacity: item.disabled ? 0.5 : 1, background:'none', border:'none', width:'100%', textAlign:'left', fontFamily:'inherit' }}
                      onClick={() => { if (item.disabled) return; item.action?.(); setShowAddMenu(false) }}
                      onMouseEnter={e => { if (!item.disabled) e.currentTarget.style.background='var(--hover-bg,#f5f5f5)' }}
                      onMouseLeave={e => { e.currentTarget.style.background='none' }}>
                      <div style={{ width:28, height:28, borderRadius:7, background:item.bg, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0, color:item.color }}>
                        <item.icon/>
                      </div>
                      <div>
                        <div style={{ fontSize:12, fontWeight:500 }}>{item.label}</div>
                        {item.sub && <div style={{ fontSize:9.5, color: item.disabled ? '#c0392b' : 'var(--text-4)', marginTop:1 }}>{item.sub}</div>}
                      </div>
                    </button>
                  ))}
                  <div style={{ height:4 }}/>
                </div>
              )}
            </div>
          </div>
        </div>
        {/* 검색창 — 다음 행에 표시 */}
        <SearchInputRow open={searchOpen} placeholder="이름·회사 검색..." value={q} onChange={setQ} onClose={() => { setSearchOpen(false) }} />
      </div>
      <PanelTabs
        tabs={[
          { key: 'all',      label: '전체',  count: contactTabCounts.all,      alertBadge: false },
          { key: 'internal', label: '내부',  count: contactTabCounts.internal, alertBadge: false },
          { key: 'collab',   label: '협업',  count: contactTabCounts.collab,   alertBadge: false, newBadge: newCollabBadge },
        ]}
        active={tab} onSelect={(key) => {
          setTab(key)
          // N뱃지는 메시지 없는 동안 유지 — 클릭으로 초기화 안 함
        }}
      />
      {/* 협업 탭 안내 제거 */}
      <div className="at-clist">
        {/* 나와의 채팅 — 주소록 맨 위 '이름 (나)'. 협업 탭 제외, 검색 중엔 이름이 맞을 때만 */}
        {tab !== 'collab' && user && (!q || getDisplayName(user).toLowerCase().includes(q.toLowerCase()) || '나'.includes(q)) && (
          <button
            onClick={() => onStartDirect?.(user)}
            className="at-ci"
            style={{ width:'100%', border:'none', background:'none', textAlign:'left' }}>
            <div style={{ flexShrink:0, position:'relative' }}>
              <Avatar user={user} size={10} keepColor />
            </div>
            <div className="at-cinfo">
              <div className="at-ctop">
                <span className="at-cn">{getDisplayName(user)} (나)</span>
              </div>
              <div className="at-cp">나와의 채팅</div>
            </div>
          </button>
        )}
        {/* [FIX 2026-04-26] 깜박임 방지 — 데이터 있으면 loading 무시하고 즉시 표시 */}
        {(tab === 'collab' || tab === 'all') && loadingPartner && filtered.length === 0
          ? <EmptyState icon={Users} text="불러오는 중..." />
          : filtered.length === 0
          ? <EmptyState icon={Users} text={tab === 'collab' ? '협업 멤버 없음' : tab === 'internal' ? '사내 멤버 없음' : '주소록 없음'} />
          : Object.entries(grouped).map(([company, members]) => (
              <div key={company}>
                {company && (
                  <div style={{ padding:'8px 14px 3px', fontSize:9, fontWeight:700, color:'var(--text-4)', letterSpacing:'.7px', textTransform:'uppercase' }}>
                    {company}
                  </div>
                )}
                {members.map(u => {
                  const isOnline  = onlineUsers?.has(u.id)
                  const existRoom = directRoomMap[u.id] || directRoomMap[String(u.id)]
                  const isGlobal  = u.tenantId !== user?.tenantId
                  const isPartner = Number(u.memberType) === 2 || Number(u.memberType) === 9 || u.accountType === 'partner' || u.accountType === 'guest' || partnerUsers.some(p => p.id === u.id && (Number(p.memberType) === 2 || Number(p.memberType) === 9 || p.accountType === 'partner'))
                  // [파트너 탭] 로그인 사용자가 파트너인 경우, 이 직원을 초대한 회사인지 확인
                  // partner_invites 데이터는 partnerUsers에 invitedByName으로 포함
                  // 현재 로그인 유저가 파트너(9)일 때 — 해당 직원의 tenant가 초대한 테넌트인지
                  // 주소록에서는 ERP 직원이 파트너를 보는 경우가 대부분이므로 별도 처리 최소화
                  // 마지막 메시지 미리보기
                  const lastMsg   = existRoom?.lastMessage
                  const preview   = lastMsg
                    ? (lastMsg.type === 'file' ? `📎 ${lastMsg.fileName}` : lastMsg.content)
                    : null
                  // ── 4가지 상태 분류 ──
                  // 상태1: 활성 채팅방  — hasActiveRoom=true
                  // 상태2: 요청중       — existRoom.status='pending_sent'
                  // 상태3: 요청 가능    — 방 없음 or closed
                  // 상태4: 요청 받음    — pendingDirectRequests에 있음
                  // [ERP 사내] 같은 테넌트 ERP 멤버끼리는 즉시 대화 — pending 상태 표시 없음
                  // [v2 수정 2026-04-27] 탭과 무관하게 같은 테넌트 ERP 멤버는 즉시 대화
                  const isSameTenantErp = Number(u.memberType) === 1
                    && u.tenantId === user?.tenantId
                    && u.id !== user?.id
                  const hasActiveRoom = existRoom
                    && !['closed','rejected','request_cancelled'].includes(existRoom.status)
                  // [NEW 2026-07-22] 재정리 — 목록 행에도 외부비공개 판정 적용.
                  //   '그대로 유지' 관계 = 기존 1:1 방(active/closed) OR 내가 방장으로 초대한 그룹방 멤버.
                  //   관계 없이 상대가 비공개면 '외부비공개' 뱃지 + 미리보기 문구 변경(대화 시작 유도 제거).
                  //   사내(같은 테넌트)는 제약 대상 아님.
                  const _rowSameTenant = String(u.tenantId) === String(user?.tenantId)
                  // [CHANGE 2026-07-22] '유지관계' 1:1 방 = '실제 대화가 오간 방'으로 한정.
                  //   바다온처럼 요청/생성 시스템 메시지만 있는 빈 방은 유지관계로 보지 않음
                  //   → 상대가 비공개면 외부비공개 뱃지 + 대화 제한. (isRealConvoRoom 헬퍼로 판정)
                  const _rowRealConvo = isRealConvoRoom(existRoom)
                  const _rowHostGroup = (rooms || []).some(r =>
                    r.type === 'group' &&
                    String(r.ownerId ?? r.created_by ?? '') === String(user?.id ?? '') &&
                    (r.members || []).map(String).includes(String(u.id)))
                  const _rowKeepRel = _rowRealConvo || _rowHostGroup
                  // [NEW 2026-09-17] 관리자·시스템 계정은 외부공개 제약 대상이 아니다(카드와 동일 규칙)
                  const _rowMeIsSystem = isSystemUser(user)
                  const isRowExtPrivate = !_rowSameTenant &&
                    ((u.isExternalVisible ?? u.is_external_visible) === false) &&
                    !_rowKeepRel && !_rowMeIsSystem
                  // N뱃지: 협업(타사ERP·파트너·비회원)
                  // 1:1 방 없음(그룹초대만) OR 1:1 방 있지만 메시지 없음
                  const isCollab = String(u.tenantId) !== String(user?.tenantId) ||
                    Number(u.memberType) === 2 ||
                    Number(u.memberType) === 9
                  // N뱃지: 협업 유저 중 1:1 메시지를 한 번도 보내지 않은 경우
                  const hasDirectMsg = !!(hasActiveRoom && existRoom &&
                    (existRoom._last?.content || (existRoom.lastMessage && existRoom.lastMessage !== '')))
                  const isNewFriend = isCollab && !hasDirectMsg && !isSeen(u.id)

                  const handleClick = (e) => {
                    const rect = e.currentTarget.getBoundingClientRect()
                    setProfileUser({ ...u, _anchorRect: rect, _hasActiveRoom: hasActiveRoom })
                    // [협업 N] 프로필 클릭 → 확인함 처리 (N 제거)
                    markContactSeen(u.id)
                  }
                  const handleAddClick = (e) => {
                    e.stopPropagation()
                    // [협업 N] 대화창 열기 → 확인함 처리 (N 제거)
                    markContactSeen(u.id)
                    onStartDirect?.(u)
                  }

                  return (
                    <div key={u.id} style={{ position:'relative' }}>
                      {/* at-ci 구조: 채팅 목록과 동일한 레이아웃 */}
                      <button
                        onClick={(e) => { setSelectedUserId(u.id); handleClick(e) }}
                        className={`at-ci${selectedUserId === u.id ? ' on' : ''}`}
                        style={{ width:'100%', border:'none', background: selectedUserId === u.id ? undefined : 'none', textAlign:'left' }}>
                        {/* 아바타 + NEW 뱃지 */}
                        <div style={{ flexShrink:0, position:'relative' }}>
                          <Avatar user={u} size={10} keepColor />
                          {isNewFriend && (
                            <div style={{
                              position:'absolute', top:-4, right:-4,
                              minWidth:16, height:16, borderRadius:8,
                              background:'#dc2626', color:'#fff',
                              fontSize:9, fontWeight:700,
                              display:'flex', alignItems:'center', justifyContent:'center',
                              padding:'0 3px', lineHeight:1,
                            }}>N</div>
                          )}
                        </div>
                        {/* 텍스트 정보 — at-cinfo 구조 */}
                        <div className="at-cinfo">
                          {/* 1줄: 이름 + [● 상태] — [UPDATED 2026-04-24] UserStatus 사용 */}
                          <div className="at-ctop">
                            <span className="at-cn">{getDisplayName(u)}</span>
                            {u.contactStatus === 'blocked_by_me' && (
                              <span style={{ fontSize:9, padding:'1px 5px', borderRadius:4,
                                background:'#FEE2E2', color:'#DC2626', fontWeight:600,
                                flexShrink:0, marginLeft:4 }}>차단</span>
                            )}
                            {u.contactStatus !== 'blocked_by_me' && (
                              <span style={{ marginLeft:6, flexShrink:0 }}>
                                <UserStatus userId={u.id} size="xs" hideOffline showLabel={false} />
                              </span>
                            )}
                          </div>
                          {/* 2줄: 회사 + 사내/협업 배지 */}
                          <div style={{ display:'flex', alignItems:'center', gap:4, marginBottom:1 }}>
                            <span className="at-rcompany" style={{ fontSize:10.5,
                              flex:1, minWidth:0, overflow:'hidden',
                              textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                              {u.tenantName || ''}{u.department ? ` · ${u.department}` : ''}
                            </span>
                            {isPartner
                              ? <span className="at-tag g">파트너</span>
                              : <ScopeTag scope={isGlobal ? 'global' : 'tenant'} />
                            }
                            {/* [NEW 2026-07-22] 재정리 — 기 추가 멤버가 비공개 전환 + 유지관계 없음 */}
                            {isRowExtPrivate && (
                              <span style={{ fontSize:9, padding:'1px 5px', borderRadius:4,
                                background:'var(--surface-3, #F1F3F5)', color:'var(--text-3, #6B7280)',
                                fontWeight:600, flexShrink:0 }}>외부비공개</span>
                            )}
                          </div>
                          {/* 3줄: 미리보기 or 상태 — 4가지 */}
                          <div className="at-cp" style={isPartner ? { color:'#b45309' } : {}}>
                            {isRowExtPrivate
                              ? '외부 비공개 — 대화 불가'
                              : isPartner && u.invitedByName
                              ? (hasActiveRoom
                                  ? (preview || '대화를 시작하세요')
                                  : `초대: ${u.invitedByName}`)
                              : isSameTenantErp && !hasActiveRoom
                              ? '대화하기'
                              : hasActiveRoom && preview
                              ? preview
                              : hasActiveRoom
                                ? '대화를 시작하세요'
                                : '1:1 대화 초대 가능'
                            }
                          </div>
                        </div>
                        {/* [2026-05-21] 대화/초대 버튼 제거 — 행 클릭으로 프로필 카드 진입 */}
                      </button>
                    </div>
                  )
                })}
              </div>
            ))
        }
      </div>

      {/* 프로필 카드 슬라이드업 */}
      {profileUser && (() => {
        const rooms = useStore.getState().rooms || []
        const me    = useStore.getState().user
        const cardHasRoom = rooms.some(r =>
          r.type === 'direct' &&
          (r.members || []).includes(profileUser.id) &&
          isRealConvoRoom(r)   // [CHANGE 2026-07-22] 빈 방(시스템 메시지만)은 유지관계 아님
        )
        // [CHANGE 2026-07-22] closed/rejected/cancelled 방은 유지관계 아님(관계 종료).
        //   cardHasRoom(isRealConvoRoom)이 이미 그 방들을 제외하므로, 별도 closed 키프는 넘기지 않는다.
        const cardHasClosedRoom = false
        // [NEW 2026-07-22] 재정리 #2 — 내가 '방장(owner)'으로서 초대한 그룹방에 이 사람이 멤버면
        //   비공개 전환돼도 '그대로'(제한/뱃지 없음) 유지한다.
        const cardHostGroup = rooms.some(r =>
          r.type === 'group' &&
          String(r.ownerId ?? r.created_by ?? '') === String(me?.id ?? '') &&
          (r.members || []).map(String).includes(String(profileUser.id))
        )
        return (
          <ContactProfileCard
            user={profileUser}
            isOnline={onlineUsers?.has(profileUser.id)}
            onStartDirect={onStartDirect}
            onSendNote={onSendNote}
            onClose={() => { setProfileUser(null); setSelectedUserId(null) }}
            anchorRect={profileUser._anchorRect}
            hasActiveRoom={cardHasRoom}
            hasClosedRoom={cardHasClosedRoom}
            hasHostGroup={cardHostGroup}
          />
        )
      })()}
    </>
  )
}

/* ════════════════════════════════════════════
   패널 3: 알림 (B안 — 4탭 + 삭제)
════════════════════════════════════════════ */


function fmtNotifTime(iso) { return fmtSmart(iso) }

function NotifAvatar({ name, avatarUrl }) {
  const COLORS = ['#378ADD','#1D9E75','#D85A30','#7F77DD','#BA7517','#A32D2D']
  const bg = avatarBaseColor(name)  // [UNIFY 2026-07-05]
  if (avatarUrl) {
    const src = avatarUrl.startsWith('/')||avatarUrl.startsWith('http')||avatarUrl.startsWith('data:')
      ? avatarUrl : `/${avatarUrl}`
    return <img src={src} alt={name} style={{ width:36, height:36, borderRadius:'50%', objectFit:'cover', flexShrink:0 }} />
  }
  return (
    <div style={{ width:36, height:36, borderRadius:'50%', background:bg, flexShrink:0,
      display:'flex', alignItems:'center', justifyContent:'center', fontSize:14, fontWeight:600, color:'#fff' }}>
      {(name||'?').charAt(0).toUpperCase()}
    </div>
  )
}

function StatusBadge({ status }) {
  const map = {
    accepted:{ label:'수락됨', bg:'#e8f5e9', color:'#2e7d32' },
    rejected:{ label:'거절됨', bg:'#fce4ec', color:'#c62828' },
    blocked: { label:'차단됨', bg:'#fce4ec', color:'#c62828' },
    pending: { label:'대기중', bg:'#fff8e1', color:'#f57f17' },
  }
  const s = map[status] || { label:status, bg:'#f5f5f5', color:'#666' }
  return <span style={{ fontSize:10, padding:'2px 7px', borderRadius:8, fontWeight:600, background:s.bg, color:s.color, flexShrink:0 }}>{s.label}</span>
}

function DelBtn({ onClick }) {
  const [hov, setHov] = useState(false)
  return (
    <button onClick={onClick}
      onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)}
      title="삭제"
      style={{ width:22, height:22, borderRadius:5, border:'0.5px solid var(--border-s)',
        background: hov ? '#ffeaea' : 'transparent', color: hov ? '#cc3030' : 'var(--text-4)',
        cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center',
        flexShrink:0, transition:'all .1s', padding:0 }}>
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
        <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
      </svg>
    </button>
  )
}

// 이벤트 타입 → 배지 색상/라벨
const NOTIF_TYPE_META = {
  signup_approved: { label:'가입 승인', bg:'#dcfce7', color:'#15803d' },
  group_invite:    { label:'그룹 초대', bg:'#fef9c3', color:'#854d0e' },
  new_message:     { label:'새 메시지', bg:'#eff6ff', color:'#1e40af' },
  system:          { label:'시스템',   bg:'#f3e8ff', color:'#6b21a8' },
}

function NotifPanel({ onRespondDirect, onAcceptInvite }) {
  // [PERF] 자주 변경되는 상태 selector 분리
  const pendingInvitations    = useStore(s => s.pendingInvitations)
  const pendingDirectRequests = useStore(s => s.pendingDirectRequests)
  const rooms                 = useStore(s => s.rooms)
  const users                 = useStore(s => s.users)
  const notifHistory          = useStore(s => s.notifHistory)
  const removeNotifHistory    = useStore(s => s.removeNotifHistory)
  const clearNotifHistoryByDir= useStore(s => s.clearNotifHistoryByDir)
  const userNotifications     = useStore(s => s.userNotifications)
  const notifUnreadCount      = useStore(s => s.notifUnread)
  const markNotifRead         = useStore(s => s.markNotifRead)
  const markAllNotifRead      = useStore(s => s.markAllNotifRead)
  const removeUserNotifications = useStore(s => s.removeUserNotifications)
  const [tab,  setTab]  = useState('unread')
  const [busy, setBusy] = useState({})
  const [atTab, setAtTab] = useState('all')  // 알림톡 탭: all | signup | invite | message | system

  const pendingRooms  = (rooms||[]).filter(r => r.status==='pending' && r.requesterName)
  const invites       = pendingInvitations || []
  const directs       = pendingDirectRequests || []
  const unreadItems   = [
    ...invites.map(i   => ({ ...i, _kind:'invite' })),
    ...directs.map(d   => ({ ...d, _kind:'direct' })),
    ...pendingRooms.map(r => ({ ...r, _kind:'pending_room' })),
  ]
  const histIn   = (notifHistory||[]).filter(h => h.direction==='in')
  const histOut  = (notifHistory||[]).filter(h => h.direction==='out')
  const sentPend = (rooms||[]).filter(r => r.status==='pending_sent')

  const handle = async (item, action) => {
    const key = `${item.id}_${action}`
    setBusy(b => ({ ...b, [key]:true }))
    try {
      if (item._kind==='direct') {
        await onRespondDirect?.(item.requesterId||item.id, action)
      } else if (item._kind==='pending_room') {
        item.requesterId
          ? await onRespondDirect?.(item.requesterId, action)
          : await onAcceptInvite?.(item.id, action, 'room')
      } else {
        await onAcceptInvite?.(item.id, action, 'invite')
      }
      // [FIX] 처리 완료 후 필터를 '전체'로 리셋 → 뱃지 즉시 반영
      setFilter('all')
    } catch(e) { console.error('알림 처리 오류:', e) }
    finally { setBusy(b => { const n={...b}; delete n[key]; return n }) }
  }

  const getAvatarUrl = (item) => {
    const uid = item.requesterId || item.inviterId
    if (!uid) return null
    return (users||[]).find(u => String(u.id)===String(uid))?.avatarUrl || null
  }
  const getUser = (item) => {
    const uid = item.requesterId || item.inviterId
    if (!uid) return null
    return (users||[]).find(u => String(u.id)===String(uid)) || null
  }

  // ── 새 레이아웃: dir(수신/전송) + filter(전체/확인/미확인) ──
  const [dir,    setDir]    = useState('recv')   // 'recv' | 'sent'
  const [filter, setFilter] = useState('all')    // 'all' | 'read' | 'unread'

  // 수신 목록: 미확인(unread) + 내역(histIn)
  const recvUnread = unreadItems
  const recvRead   = histIn
  const recvAll    = [
    ...recvUnread.map(i => ({ ...i, _status:'unread' })),
    ...recvRead.map(i   => ({ ...i, _status:'read'   })),
  ]
  const recvFiltered = filter==='all' ? recvAll : filter==='unread' ? recvUnread : recvRead

  // 전송 목록: 미확인(sentPend) + 내역(histOut)
  const sentUnread = sentPend.map(r => ({ ...r, _status:'unread', _kind:'sent_pend' }))
  const sentRead   = histOut.map(h  => ({ ...h, _status:'read',   _kind:'sent_hist' }))
  const sentAll    = [...sentUnread, ...sentRead]
  const sentFiltered = filter==='all' ? sentAll : filter==='unread' ? sentUnread : sentRead

  const currentList = dir==='recv' ? recvFiltered : sentFiltered

  const recvUnreadCnt = recvUnread.length
  const sentUnreadCnt = sentUnread.length
  const canClear = dir==='recv' ? recvRead.length>0 : sentRead.length>0

  return (
    <>
      <div className="at-lhead">
        <div className="at-lhrow">
          <span className="at-ltitle">알림</span>
          <div style={{ display:'flex', alignItems:'center', gap:6 }}>
            {/* [FIX] 내역 삭제 버튼 항상 표시, 삭제할 내역 없을 때 비활성화 */}
            <button
              disabled={!canClear}
              onClick={() => clearNotifHistoryByDir(dir==='recv' ? 'in' : 'out')}
              style={{ fontSize:10.5, color: canClear ? 'var(--text-3)' : 'var(--text-4)', background:'none', border:'none', cursor: canClear ? 'pointer' : 'default', padding:'2px 6px', borderRadius:4, fontFamily:'inherit', opacity: canClear ? 1 : 0.4, transition:'color .15s' }}
              onMouseEnter={e => { if(canClear) e.currentTarget.style.color='#cc3030' }}
              onMouseLeave={e => { if(canClear) e.currentTarget.style.color='var(--text-3)' }}>
              내역 삭제
            </button>
          </div>
        </div>

        {/* ── 수신/전송 탭 ── */}
        <div style={{ display:'flex', borderBottom:'0.5px solid var(--border-s)', marginBottom:6 }}>
          {[['recv','수신', recvUnreadCnt], ['sent','전송', sentUnreadCnt]].map(([key,lbl,cnt]) => (
            <button key={key} onClick={() => { setDir(key); setFilter('all') }}
              style={{ flex:1, padding:'7px 4px', fontSize:12, border:'none', background:'none',
                cursor:'pointer', fontFamily:'inherit', textAlign:'center',
                color: dir===key ? 'var(--accent)' : 'var(--text-3)',
                borderBottom: dir===key ? '2px solid var(--accent)' : '2px solid transparent',
                fontWeight: dir===key ? 600 : 400 }}>
              {lbl}
              {cnt > 0 && (
                <span style={{ marginLeft:3, fontSize:9, padding:'0 4px', borderRadius:6,
                  background:'#e05252', color:'#fff', fontWeight:700 }}>{cnt}</span>
              )}
            </button>
          ))}
        </div>

        {/* ── 전체/확인/미확인 라디오 필터 ── */}
        <div style={{ display:'flex', alignItems:'center', gap:12, padding:'2px 2px 6px', flexWrap:'wrap' }}>
          {[['all','전체'], ['unread','미확인'], ['read','확인']].map(([key,lbl]) => (
            <label key={key} style={{ display:'flex', alignItems:'center', gap:4, cursor:'pointer', fontSize:11.5, color: filter===key ? 'var(--accent)' : 'var(--text-3)', fontWeight: filter===key ? 600 : 400 }}>
              <input type="radio" name="notif_filter" value={key} checked={filter===key}
                onChange={() => setFilter(key)}
                style={{ accentColor:'var(--accent)', width:12, height:12, cursor:'pointer' }}/>
              {lbl}
            </label>
          ))}
        </div>
      </div>

      <div className="at-clist">

        {dir==='recv' && (filter==='unread' || filter==='all') && (
          unreadItems.length===0
            ? (filter==='unread' ? <EmptyState icon={Bell} text="새 알림이 없습니다" /> : null)
            : <>
                {filter==='all' && histIn.length > 0 && (
                  <div style={{ padding:'5px 14px 3px', fontSize:10.5, fontWeight:600, color:'var(--text-4)', letterSpacing:'.04em' }}>미확인</div>
                )}
                {unreadItems.map((item, i) => {
                const isDirect      = item._kind==='direct'
                const isPendingRoom = item._kind==='pending_room'
                const isSingleKind  = isDirect||isPendingRoom
                const name = isDirect||isPendingRoom
                  ? (item.requesterName||'알 수 없음')
                  : (item.inviterName||'알 수 없음')
                const company = item.requesterTenant||item.inviterTenant||''
                const roomName = item.roomName||item.name||''
                const u = getUser(item)
                const isGroupInvite = !isSingleKind
                return (
                  <div key={item.id||i} style={{ padding:'10px 14px', borderBottom:'0.5px solid var(--border-s)' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:9, marginBottom:8 }}>
                      <NotifAvatar name={u?.username||name} avatarUrl={u?.avatarUrl||null} />
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ fontSize:12.5, fontWeight:600, color:'var(--text-1)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                          {u?.username||name}
                        </div>
                        {(u?.tenantName||company) && (
                          <div style={{ fontSize:11, color:'var(--text-3)', marginTop:1 }}>{u?.tenantName||company}</div>
                        )}
                      </div>
                      {isGroupInvite && (
                        <span style={{ fontSize:10, padding:'2px 7px', borderRadius:20, background:'#fef9c3', color:'#854d0e', border:'0.5px solid #fde68a', flexShrink:0 }}>대기중</span>
                      )}
                    </div>
                    <div style={{ fontSize:12, color:'var(--text-2)', marginBottom: isSingleKind ? 8 : 0, lineHeight:1.4 }}>
                      {isSingleKind ? '대화를 요청했습니다' : <><b>{roomName}</b> 그룹채팅에 초대했습니다</>}
                    </div>
                    {isSingleKind && (
                      <div style={{ display:'flex', gap:5 }}>
                        <button disabled={busy[`${item.id}_accept`]} onClick={() => handle(item,'accept')}
                          style={{ padding:'5px 14px', borderRadius:6, border:'none', background:'var(--accent)', color:'#fff', fontSize:11, fontWeight:600, cursor:'pointer', fontFamily:'inherit', opacity:busy[`${item.id}_accept`]?0.5:1 }}>수락</button>
                        <button disabled={busy[`${item.id}_reject`]} onClick={() => handle(item,'reject')}
                          style={{ padding:'5px 10px', borderRadius:6, border:'0.5px solid var(--border)', background:'none', color:'var(--text-3)', fontSize:11, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>거절</button>
                        <button disabled={busy[`${item.id}_block`]} onClick={() => handle(item,'block')}
                          style={{ padding:'5px 10px', borderRadius:6, border:'0.5px solid #fdd', background:'#fff5f5', color:'#cc4040', fontSize:11, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>차단</button>
                      </div>
                    )}
                  </div>
                )
              })
              }</>
        )}

        {((dir==='recv' && (filter==='read' || filter==='all')) || (dir==='sent' && filter==='read')) && (() => {
          const list = dir==='recv' ? histIn : histOut
          if (!list.length) return filter==='all' ? null : <EmptyState icon={Bell} text="내역이 없습니다" />
          return <>
            {filter==='all' && dir==='recv' && unreadItems.length > 0 && (
              <div style={{ padding:'5px 14px 3px', fontSize:10.5, fontWeight:600, color:'var(--text-4)', letterSpacing:'.04em', borderTop:'0.5px solid var(--border-s)', marginTop:2 }}>확인됨</div>
            )}
            {list.map(h => {
            const u = (() => {
              const uid = h.requesterId||h.inviterId||h.senderId
              return uid ? (users||[]).find(u => String(u.id)===String(uid)) : null
            })()
            const name    = u?.username || h.senderName || '알 수 없음'
            const company = u?.tenantName || h.senderCompany || ''
            return (
              <div key={h.id} style={{ padding:'10px 14px', borderBottom:'0.5px solid var(--border-s)', display:'flex', flexDirection:'column', gap:6 }}>
                <div style={{ display:'flex', alignItems:'center', gap:9 }}>
                  <NotifAvatar name={name} avatarUrl={u?.avatarUrl||h.senderAvatar||null} />
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:12.5, fontWeight:600, color:'var(--text-1)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{name}</div>
                    {company && <div style={{ fontSize:11, color:'var(--text-3)' }}>{company}</div>}
                  </div>
                  <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:4, flexShrink:0 }}>
                    <StatusBadge status={h.status} />
                    <DelBtn onClick={() => removeNotifHistory(h.id)} />
                  </div>
                </div>
                <div style={{ fontSize:12, color:'var(--text-2)', lineHeight:1.4 }}>{h.body}</div>
                <div style={{ fontSize:10.5, color:'var(--text-4)' }}>{fmtNotifTime(h.createdAt)}</div>
              </div>
            )
          })}</>
        })()}

        {dir==='sent' && (filter==='unread' || filter==='all') && (
          sentPend.length===0
            ? (filter==='unread' ? <EmptyState icon={Bell} text="전송 대기 중인 요청이 없습니다" /> : null)
            : sentPend.map((room, i) => {
                const otherId = room.members?.find(id => id !== useStore.getState().user?.id)
                const u = (users||[]).find(u => String(u.id)===String(otherId))
                const name    = (u && getDisplayName(u)) || room._displayName || '상대방'
                const company = u?.tenantName||''
                return (
                  <div key={room.id||i} style={{ padding:'10px 14px', borderBottom:'0.5px solid var(--border-s)', display:'flex', flexDirection:'column', gap:6 }}>
                    <div style={{ display:'flex', alignItems:'center', gap:9 }}>
                      <NotifAvatar name={name} avatarUrl={u?.avatarUrl||null} />
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ fontSize:12.5, fontWeight:600, color:'var(--text-1)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{name}</div>
                        {company && <div style={{ fontSize:11, color:'var(--text-3)' }}>{company}</div>}
                      </div>
                      <StatusBadge status="pending" />
                    </div>
                    <div style={{ fontSize:12, color:'var(--text-2)' }}>대화 요청 대기 중</div>
                  </div>
                )
              })
        )}

        {/* 전체(all) 목록 완전 비면 EmptyState */}
        {filter==='all' && (
          (dir==='recv' && unreadItems.length===0 && histIn.length===0) ||
          (dir==='sent' && sentPend.length===0   && histOut.length===0)
        ) && <EmptyState icon={Bell} text="알림이 없습니다" />}

      </div>

      {/* ── 자체 알림톡 섹션 ── */}
      <div style={{ marginTop:8, borderTop:'.5px solid var(--border-s)', paddingTop:8 }}>
        {/* 알림톡 헤더 */}
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
          padding:'2px 14px 6px' }}>
          <div style={{ display:'flex', alignItems:'center', gap:6 }}>
            <span style={{ fontSize:12.5, fontWeight:700, color:'var(--text-1)' }}>알림톡</span>
            {notifUnreadCount > 0 && (
              <span style={{ fontSize:9, fontWeight:700, background:'#f97316', color:'#fff',
                padding:'1px 6px', borderRadius:8 }}>{notifUnreadCount}</span>
            )}
          </div>
          <div style={{ display:'flex', gap:6, alignItems:'center' }}>
            {notifUnreadCount > 0 && (
              <button onClick={async () => {
                markAllNotifRead?.()
                try {
                  const token = localStorage.getItem('at_token') || ''
                  await fetch('/talk/api/notifications/read', {
                    method:'PUT', headers:{'Content-Type':'application/json',
                      Authorization:`Bearer ${token}`},
                    body: JSON.stringify({ all:true })
                  })
                } catch {}
              }}
                style={{ fontSize:10.5, color:'var(--text-3)', background:'none', border:'none',
                  cursor:'pointer', padding:'2px 6px', borderRadius:4, fontFamily:'inherit' }}>
                모두 읽음
              </button>
            )}
          </div>
        </div>

        {/* 알림톡 필터 탭 */}
        <div style={{ display:'flex', gap:4, padding:'0 14px 8px', overflowX:'auto' }}>
          {[['all','전체'],['signup_approved','가입'],['group_invite','초대'],['new_message','메시지'],['system','시스템']].map(([k,lbl]) => {
            const cnt = k === 'all'
              ? (userNotifications||[]).filter(n => !n.is_read && !n.is_deleted).length
              : (userNotifications||[]).filter(n => n.event_type===k && !n.is_read && !n.is_deleted).length
            return (
              <button key={k} onClick={() => setAtTab(k)}
                style={{ padding:'3px 9px', borderRadius:12, border:'none', cursor:'pointer',
                  fontFamily:'inherit', fontSize:11, fontWeight: atTab===k ? 600 : 400,
                  background: atTab===k ? 'var(--accent)' : 'var(--search-bg)',
                  color: atTab===k ? '#fff' : 'var(--text-3)',
                  whiteSpace:'nowrap', flexShrink:0 }}>
                {lbl}{cnt > 0 ? ` ${cnt}` : ''}
              </button>
            )
          })}
        </div>

        {/* 알림톡 목록 */}
        <div style={{ maxHeight:320, overflowY:'auto', padding:'0 6px' }}>
          {(() => {
            const filtered = (userNotifications||[]).filter(n =>
              !n.is_deleted && (atTab === 'all' || n.event_type === atTab)
            )
            if (filtered.length === 0)
              return <EmptyState icon={Bell} text="알림이 없습니다" />
            return filtered.map(n => (
              <AlimtalkCard
                key={n.id} notif={n}
                onRead={async () => {
                  markNotifRead?.([n.id])
                  try {
                    const token = localStorage.getItem('at_token') || ''
                    await fetch('/talk/api/notifications/read', {
                      method:'PUT', headers:{'Content-Type':'application/json',
                        Authorization:`Bearer ${token}`},
                      body: JSON.stringify({ ids:[n.id] })
                    })
                  } catch {}
                }}
                onDelete={() => removeUserNotifications?.([n.id])}
              />
            ))
          })()}
        </div>
      </div>
    </>
  )
}

/* ════════════════════════════════════════════
   패널 4: 쪽지 v4
   - 받은함: 미읽음 파란 left border + 볼드 / 협업 배지 / 별표 아이콘
   - 보낸함: 3번째 줄에 수신 상태 인디케이터 (전원읽음/일부읽음/미읽음)
════════════════════════════════════════════ */
function NotePanel({ onNote }) {
  const setNoteUnread = useStore(s => s.setNoteUnread)
  const [notes,   setNotes]   = useState([])
  const [loading, setLoading] = useState(false)
  const [tab,     setTab]     = useState('inbox')
  const [q,       setQ]       = useState('')

  const load = useCallback(async (box) => {
    setLoading(true)
    try {
      const data = await http.get(`/notes/${box}`)
      setNotes(data)
      const uc = await http.get('/notes/unread-count').catch(() => ({ count: 0 }))
      setNoteUnread(uc.count)
    } catch {}
    finally { setLoading(false) }
  }, [setNoteUnread])

  useEffect(() => { load(tab) }, [tab, load])

  // Issue 4: WS note_received 이벤트 → 받은함 자동 갱신 + 배지 동기화
  useEffect(() => {
    const ws = window.__atWS
    if (!ws) return
    const handler = (e) => {
      try {
        const msg = JSON.parse(e.data)
        if (msg.type === 'note_received') {
          setNoteUnread(typeof msg.unreadCount === 'number' ? msg.unreadCount : (c => c + 1))
          if (tab === 'inbox') load('inbox')
        }
      } catch {}
    }
    ws.addEventListener('message', handler)
    return () => ws.removeEventListener('message', handler)
  }, [tab, load, setNoteUnread])

  const unreadCount = notes.filter(n => !n.isRead).length

  const filtered = notes.filter(n =>
    !q || (n.subject || '').toLowerCase().includes(q.toLowerCase()) ||
          (n.senderName || '').toLowerCase().includes(q.toLowerCase()) ||
          (n.receiverName || '').toLowerCase().includes(q.toLowerCase())
  )

  return (
    <>
      <div className="at-lhead">
        <div className="at-lhrow">
          <span className="at-ltitle">쪽지</span>
          <PlusIconBtn onClick={() => onNote?.({ compose: true })} title="새 쪽지 작성" />
        </div>
        <PanelSearch placeholder="검색..." value={q} onChange={setQ} />
      </div>
      <PanelTabs
        tabs={[
          { key: 'inbox',   label: '받은함', count: unreadCount },
          { key: 'sent',    label: '보낸함'  },
          { key: 'self',    label: '내게보낸함' },
          { key: 'starred', label: '중요함'  },
        ]}
        active={tab} onSelect={setTab}
      />
      <div className="at-clist">
        {loading
          ? <div style={{ textAlign:'center', padding:'24px 0', fontSize:11, color:'var(--text-4)' }}>불러오는 중...</div>
          : filtered.length === 0
            ? <EmptyState icon={Mail} text="쪽지가 없습니다" />
            : filtered.map(n => {
                const isMine     = tab === 'sent'
                const recipients = n.recipients || [{ id: n.receiverId, name: n.receiverName }]
                const peer       = isMine
                  ? (recipients.length > 1
                      ? `${recipients[0]?.name || recipients[0]?.username} 외 ${recipients.length - 1}명`
                      : (recipients[0]?.name || recipients[0]?.username))
                  : n.senderName
                const peerAvatar   = isMine ? null : n.senderAvatar
                const unread       = !isMine && !n.isRead
                const isStarred    = !!n.isStarred

                // 보낸함 수신 상태 계산
                const totalR    = recipients.length
                const readR     = recipients.filter(r => !!r.readAt).length
                const sentStatus = isMine
                  ? (readR === totalR
                      ? { dot:'#1D9E75', label: totalR > 1 ? `${totalR}명 전원 읽음` : '읽음', color:'#1D9E75' }
                      : readR > 0
                        ? { dot:'#FBBC04', label:`${readR}/${totalR}명 읽음`, color:'#BA7517' }
                        : { dot:'#9aa0a6', label:'전달됨 · 미읽음', color:'var(--text-4)' })
                  : null

                // 받은함 협업 여부 (발신자 tenantId 기준)
                const isGlobal = !isMine && n.senderTenantId && n.senderTenantId !== n._myTenantId

                return (
                  <div key={n.id}
                    onClick={() => {
                      onNote?.({ noteId: n.id, box: tab, recipients })
                      // 받은함 미읽음 클릭 시 즉시 배지 차감 (서버 응답 전 선제 반영)
                      if (tab === 'inbox' && !n.isRead) {
                        setNotes(prev => prev.map(m => m.id === n.id ? { ...m, isRead: true } : m))
                        const cur = notes.filter(m => !m.isRead).length
                        setNoteUnread(Math.max(0, cur - 1))
                      }
                    }}
                    style={{ display:'flex', alignItems:'flex-start', gap:9, padding:'9px 12px', borderBottom:'0.5px solid #f1f3f4', cursor:'pointer', borderLeft: unread ? '2px solid var(--accent)' : '2px solid transparent', background: unread ? 'rgba(26,115,232,0.03)' : 'transparent', transition:'background .1s' }}
                    onMouseEnter={e => e.currentTarget.style.background = '#f8f9fa'}
                    onMouseLeave={e => e.currentTarget.style.background = unread ? 'rgba(26,115,232,0.03)' : 'transparent'}>

                    {/* 아바타 */}
                    <NoteAvatar name={peer} avatarUrl={peerAvatar} size={32}/>

                    {/* 텍스트 영역 */}
                    <div style={{ flex:1, minWidth:0 }}>

                      {/* 1줄: 이름 + 배지들 + 시간 */}
                      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:2 }}>
                        <div style={{ display:'flex', alignItems:'center', gap:4, minWidth:0, overflow:'hidden' }}>
                          <span style={{ fontSize:12.5, fontWeight: unread ? 700 : 500, color: unread ? 'var(--text-1)' : 'var(--text-2)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', maxWidth:88 }}>{peer}</span>
                          {/* 다수 수신자 배지 (보낸함) */}
                          {isMine && recipients.length > 1 && (
                            <span style={{ fontSize:9, background:'#E6F1FB', color:'#0C447C', padding:'1px 5px', borderRadius:8, fontWeight:600, flexShrink:0 }}>{recipients.length}명</span>
                          )}
                          {/* 협업 배지 (받은함, 타사 발신자) */}
                          {isGlobal && (
                            <span style={{ fontSize:9, background:'#FAEEDA', color:'#633806', padding:'1px 5px', borderRadius:8, fontWeight:600, flexShrink:0 }}>협업</span>
                          )}
                          {/* 미읽음 점 */}
                          {unread && <span style={{ width:6, height:6, background:'var(--accent)', borderRadius:'50%', display:'inline-block', flexShrink:0 }}/>}
                          {/* 별표 아이콘 */}
                          {isStarred && (
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="#FBBC04" stroke="#FBBC04" strokeWidth="1" style={{ flexShrink:0 }}>
                              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
                            </svg>
                          )}
                        </div>
                        <span style={{ fontSize:10, color:'var(--text-4)', flexShrink:0, marginLeft:4 }}>{fmtTime(n.createdAt)}</span>
                      </div>

                      {/* 2줄: 제목 */}
                      <div style={{ fontSize:12, fontWeight: unread ? 600 : 400, color: unread ? 'var(--text-1)' : 'var(--text-2)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', marginBottom:2 }}>
                        {n.subject || '(제목 없음)'}
                      </div>

                      {/* 3줄: 보낸함→수신상태 / 받은함→날짜·내용미리보기 */}
                      {isMine && sentStatus ? (
                        <div style={{ display:'flex', alignItems:'center', gap:4 }}>
                          <span style={{ width:6, height:6, borderRadius:'50%', background: sentStatus.dot, display:'inline-block', flexShrink:0 }}/>
                          <span style={{ fontSize:11, color: sentStatus.color, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{sentStatus.label}</span>
                        </div>
                      ) : (
                        <div style={{ fontSize:11, color:'var(--text-4)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                          {fmtNoteDay(n.createdAt)}{n.content ? ` · ${n.content}` : ''}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })
        }
      </div>
    </>
  )
}

/* ════════════════════════════════════════════
   패널 5: 메모 [FIX 4] + 아이콘, 클릭→작성 페이지
════════════════════════════════════════════ */
function MemoPanel({ onOpenMemo }) {
  const [memos,   setMemos]   = useState([])
  const [loading, setLoading] = useState(false)
  const [tab,     setTab]     = useState('all')
  const [q,       setQ]       = useState('')

  useEffect(() => {
    setLoading(true)
    http.get('/memos').then(data => setMemos(Array.isArray(data) ? data : [])).catch(() => {}).finally(() => setLoading(false))
  }, [])

  const filtered = useMemo(() => {
    return memos.filter(m => {
      if (tab === 'pinned' && !m.isPinned) return false
      if (!q) return true
      return (m.content || '').replace(/<[^>]*>/g, '').toLowerCase().includes(q.toLowerCase())
    })
  }, [memos, tab, q])

  return (
    <>
      <div className="at-lhead">
        <div className="at-lhrow">
          <span className="at-ltitle">메모</span>
          {/* [FIX 4] + 아이콘만 (텍스트 제거), 클릭 → 작성 페이지 */}
          <PlusIconBtn onClick={() => onOpenMemo?.({ compose: true })} title="새 메모 작성" />
        </div>
        <PanelSearch placeholder="메모 검색..." value={q} onChange={setQ} />
      </div>
      <PanelTabs
        tabs={[
          { key: 'all',    label: '전체',   count: memos.length        },
          { key: 'pinned', label: '고정됨', count: memos.filter(m => m.isPinned).length },
        ]}
        active={tab} onSelect={setTab}
      />
      <div className="at-clist">
        {loading
          ? <div style={{ textAlign:'center', padding:'24px 0', fontSize:11, color:'var(--text-4)' }}>불러오는 중...</div>
          : filtered.length === 0
            ? <EmptyState icon={FileText} text="메모가 없습니다" />
            : filtered.map(m => {
                const plainText = (m.content || '').replace(/<[^>]*>/g, '').slice(0, 80)
                return (
                  <div key={m.id}
                    onClick={() => onOpenMemo?.({ memoId: m.id })}
                    style={{ padding:'9px 14px', borderBottom:'1px solid #f5f5f5', cursor:'pointer', transition:'background .1s' }}
                    onMouseEnter={e => e.currentTarget.style.background = '#f8f8f8'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                    {m.isPinned && (
                      <div style={{ display:'flex', alignItems:'center', gap:3, fontSize:9, color:'#e8a030', fontWeight:600, marginBottom:3 }}>
                        <Star size={9} fill="#e8a030" /> 고정됨
                      </div>
                    )}
                    <div style={{ fontSize:12, fontWeight:500, color:'var(--text-1)', marginBottom:2, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                      {plainText || '(내용 없음)'}
                    </div>
                    <div style={{ fontSize:10, color:'var(--text-4)', display:'flex', alignItems:'center', gap:5 }}>
                      <span>{fmtTime(m.updatedAt || m.createdAt)}</span>
                      {(m.tags || []).slice(0, 2).map(tag => (
                        <span key={tag.id || tag.name} style={{ fontSize:9, padding:'1px 5px', borderRadius:3, background:'var(--accent-light)', color:'var(--accent)', fontWeight:600 }}>{tag.name}</span>
                      ))}
                    </div>
                  </div>
                )
              })
        }
      </div>
    </>
  )
}

/* ════════════════════════════════════════════
   패널 6: 통합검색 — TO-BE 레이아웃
   탭+검색+필터+결과 (좌측 패널은 SearchSubNav가 담당)
════════════════════════════════════════════ */

/* ════════════════════════════════════════════
   통합검색 — 쪽지 레이아웃 참조 재설계
   NoteModal 패턴: 헤더(폴더명+검색) / 툴바 / 컬럼헤더 / 1줄 목록
════════════════════════════════════════════ */

/* ── 키워드 하이라이트 ── */
function Highlight({ text, keyword }) {
  if (!keyword || !text) return <span>{text}</span>
  const idx = text.toLowerCase().indexOf(keyword.toLowerCase())
  if (idx < 0) return <span>{text}</span>
  return (
    <span>
      {text.slice(0, idx)}
      <mark style={{ background:'#fff3cd', color:'#856404', padding:0, borderRadius:2 }}>
        {text.slice(idx, idx + keyword.length)}
      </mark>
      {text.slice(idx + keyword.length)}
    </span>
  )
}

/* ── 파일 확장자 아이콘 ── */
function FileExt({ name }) {
  const ext = (name || '').split('.').pop().toUpperCase().slice(0, 4)
  const map = {
    PDF:['#eef3ff','#4a7aff'], XLS:['#eaf5ec','#3a8a4a'], XLSX:['#eaf5ec','#3a8a4a'],
    PPT:['#faeeda','#854f0b'], PPTX:['#faeeda','#854f0b'],
    DOC:['#edf4ff','#2563eb'], DOCX:['#edf4ff','#2563eb'],
  }
  const [bg, color] = map[ext] || ['#f0f0f0','#888']
  if (isImageFile(name)) return (
    <div style={{ width:24, height:24, borderRadius:5, background:'#f5f0ff', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
      <ImageIcon size={11} color="#7a4aaa" />
    </div>
  )
  return (
    <div style={{ width:24, height:24, borderRadius:5, background:bg, display:'flex', alignItems:'center', justifyContent:'center', fontSize:7, fontWeight:700, color, flexShrink:0 }}>
      {ext}
    </div>
  )
}

/* ── 필터 칩 ── */
function SFilterChip({ label, active, onClick }) {
  return (
    <button onClick={onClick} style={{
      height:24, padding:'0 8px', borderRadius:6, fontSize:11, cursor:'pointer', fontFamily:'inherit',
      border: active ? '.5px solid var(--accent)' : '.5px solid var(--border-s)',
      background: active ? 'var(--accent-light)' : 'transparent',
      color: active ? 'var(--accent)' : 'var(--text-3)',
      fontWeight: active ? 600 : 400, transition:'all .1s', whiteSpace:'nowrap',
    }}>{label}</button>
  )
}

/* ── 타입 배지 ── */
function TypeBadge({ type }) {
  const MAP = {
    chat: { label:'채팅', bg:'var(--accent-light)', color:'var(--accent)' },
    note: { label:'쪽지', bg:'#fff4e5', color:'#854F0B' },
    memo: { label:'메모', bg:'#eaf5ec', color:'#3B6D11' },
    file: { label:'파일', bg:'#f5f0ff', color:'#6b21a8' },
  }
  const { label, bg, color } = MAP[type] || {}
  return (
    <span style={{ fontSize:9, padding:'1px 5px', borderRadius:4, fontWeight:700, background:bg, color, flexShrink:0 }}>
      {label}
    </span>
  )
}

/* ── 검색결과 1줄 행 (쪽지 NoteList 행과 동일 구조) ── */
function SearchRow({ item, type, keyword, isChecked, onCheck, onStar, onClick }) {
  const [hov, setHov] = useState(false)

  /* 공통 표시 필드 계산 */
  let senderCol = ''   // 발신자 / 채팅방 / 없음
  let titleCol  = ''   // 제목 / 내용 미리보기 / 파일명
  let subCol    = ''   // 부가 정보 (채팅방, 파일크기 등)
  const isUnread = !item.isRead && type === 'note'
  const isStarred = item.isStarred || item.isPinned || false

  if (type === 'chat') {
    senderCol = item.senderName || ''
    titleCol  = item.content || ''
    subCol    = item.roomName || ''
  } else if (type === 'note') {
    senderCol = item.senderName || ''
    titleCol  = item.subject || '(제목 없음)'
    subCol    = item.content || ''
  } else if (type === 'memo') {
    senderCol = ''
    titleCol  = (item.content || '').replace(/<[^>]*>/g, '').slice(0, 80) || '(내용 없음)'
    subCol    = ''
  } else if (type === 'file') {
    senderCol = item.senderName || ''
    titleCol  = item.fileName || ''
    subCol    = fmtSize(item.fileSize)
  }

  const rowBg = isChecked ? 'var(--accent-light)' : hov ? 'var(--list-hover-bg)' : isUnread ? 'var(--bg-surface)' : 'transparent'

  return (
    <div
      onClick={() => onClick?.(item, type)}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        display:'flex', alignItems:'center', height:44,
        padding:'0 16px', gap:8, cursor:'pointer',
        borderBottom:'.5px solid var(--border-s)',
        background: rowBg, transition:'background .1s',
      }}>
      {/* 체크박스 */}
      <input type="checkbox" checked={isChecked}
        onClick={e => e.stopPropagation()}
        onChange={e => { e.stopPropagation(); onCheck?.(item.id, type, e.target.checked) }}
        style={{ width:14, height:14, cursor:'pointer', accentColor:'var(--accent)', flexShrink:0 }}
      />
      {/* 별 */}
      <button onClick={e => { e.stopPropagation(); onStar?.(item, type) }}
        style={{ background:'none', border:'none', cursor:'pointer', padding:0, flexShrink:0, display:'flex', alignItems:'center',
          color: isStarred ? '#f59e0b' : 'var(--border-m,#d1d5db)', transition:'color .1s' }}>
        <Star size={13} fill={isStarred ? '#f59e0b' : 'none'} />
      </button>
      {/* 미읽음 dot */}
      <div style={{ width:6, height:6, borderRadius:'50%', background: isUnread ? 'var(--accent)' : 'transparent', flexShrink:0 }} />
      {/* 타입 배지 */}
      <TypeBadge type={type} />
      {/* 발신자/채팅방 (88px) */}
      {senderCol ? (
        <div style={{ display:'flex', flexDirection:'column', width:88, flexShrink:0, minWidth:0 }}>
          <span style={{ fontSize:12.5, fontWeight: isUnread ? 700 : 400, color:'var(--text-1)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
            {senderCol}
          </span>
          {subCol && type === 'chat' && (
            <span style={{ fontSize:10, color:'var(--accent)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{subCol}</span>
          )}
        </div>
      ) : (
        <div style={{ width:88, flexShrink:0 }} />
      )}
      {/* 제목 / 내용 */}
      <div style={{ flex:1, minWidth:0, display:'flex', flexDirection:'column', justifyContent:'center' }}>
        <span style={{ fontSize:12.5, fontWeight: isUnread ? 700 : 400, color: isUnread ? 'var(--text-1)' : 'var(--text-2)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
          <Highlight text={titleCol} keyword={keyword} />
        </span>
        {type === 'note' && subCol && (
          <span style={{ fontSize:11, color:'var(--text-3)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
            <Highlight text={subCol} keyword={keyword} />
          </span>
        )}
        {type === 'file' && subCol && (
          <span style={{ fontSize:10, color:'var(--text-4)' }}>{subCol}</span>
        )}
      </div>
      {/* 날짜 */}
      <span style={{ fontSize:11, color: isUnread ? 'var(--accent)' : 'var(--text-3)', fontWeight: isUnread ? 600 : 400, flexShrink:0, minWidth:90, textAlign:'right', whiteSpace:'nowrap' }}>
        {fmtTime(type === 'memo' ? (item.updatedAt || item.createdAt) : item.createdAt)}
      </span>
      {/* [NEW 2026-12-05] 파일 열기 — 대화방 첨부 '열기' 와 같은 화면 안 미리보기(브라우저) */}
      {type === 'file' && (
        <PreviewOpenButton name={item.fileName} url={item.fileUrl} size={item.fileSize}
          style={{ height:24, padding:'0 8px', background:'var(--search-bg,#f0f0f0)', border:'none', borderRadius:5,
            fontSize:11, color:'var(--text-2)', cursor:'pointer', flexShrink:0, fontFamily:'inherit' }} />
      )}
      {/* 파일 다운로드 버튼 */}
      {type === 'file' && (
        <a href={item.fileUrl} target="_blank" rel="noreferrer"
          onClick={e => e.stopPropagation()}
          style={{ width:24, height:24, background:'var(--search-bg,#f0f0f0)', borderRadius:5, display:'flex', alignItems:'center', justifyContent:'center', textDecoration:'none', flexShrink:0 }}>
          <Download size={11} color="var(--text-3)" />
        </a>
      )}
    </div>
  )
}

export function SearchAllPanel({ onSelectRoom, onOpenNote, onOpenMemo }) {
  const rooms = useStore(s => s.rooms)

  /* ── 검색어 ── */
  const [q,          setQ]        = useState('')
  /* ── 탭: 사이드바 선택과 연동 ── */
  const [tab,        setTab]      = useState('all')
  /* ── 기간 필터 ── */
  const [period,     setPeriod]   = useState('all')
  /* ── 정렬 ── */
  const [sort,       setSort]     = useState('desc')
  /* ── API 결과 ── */
  const [results,    setResults]  = useState({ messages:[], notes:[], memos:[], files:[] })
  const [loading,    setLoading]  = useState(false)

  /* ── 최근 검색어 (localStorage) ── */
  const RECENT_KEY = 'at_search_recent'
  const [recentList, setRecentList] = useState(() => {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]') } catch { return [] }
  })
  const [inputFocused, setInputFocused] = useState(false)
  const addRecent = useCallback((kw) => {
    if (!kw.trim()) return
    setRecentList(prev => {
      const next = [kw, ...prev.filter(k => k !== kw)].slice(0, 8)
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)) } catch {}
      return next
    })
  }, [])
  const removeRecent = useCallback((kw, e) => {
    e.stopPropagation()
    setRecentList(prev => {
      const next = prev.filter(k => k !== kw)
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)) } catch {}
      return next
    })
  }, [])
  const clearAllRecent = () => {
    setRecentList([])
    try { localStorage.removeItem(RECENT_KEY) } catch {}
  }

  const timerRef = useRef(null)
  const inputRef = useRef(null)
  const qRef     = useRef('')

  /* ── API 검색 ──
     검색어 있음 → GET /api/search?q=... (messages + notes + memos)
     검색어 없음 → 개별 목록 API로 최근 항목 로드
                   /notes/inbox (최근 쪽지)
                   /memos       (최근 메모)
                   messages는 키워드 없이 전체 조회 불가 → 빈 배열
  ── */
  const search = useCallback(async (keyword) => {
    const kw = (keyword || '').trim()
    setLoading(true)
    try {
      if (kw) {
        // 검색어 있음: 통합검색 API
        const data = await http.get(`/search?q=${encodeURIComponent(kw)}`)
        setResults({
          messages: Array.isArray(data?.messages) ? data.messages : [],
          notes:    Array.isArray(data?.notes)    ? data.notes    : [],
          memos:    Array.isArray(data?.memos)    ? data.memos    : [],
          files:    [],
        })
      } else {
        // 검색어 없음: 개별 목록 API로 최근 항목 로드
        const [notesRes, memosRes] = await Promise.allSettled([
          http.get('/notes/inbox'),
          http.get('/memos'),
        ])
        setResults({
          messages: [],
          notes:    notesRes.status === 'fulfilled' && Array.isArray(notesRes.value)
                      ? notesRes.value.slice(0, 30) : [],
          memos:    memosRes.status === 'fulfilled' && Array.isArray(memosRes.value)
                      ? memosRes.value.slice(0, 20) : [],
          files:    [],
        })
      }
    } catch {
      setResults({ messages:[], notes:[], memos:[], files:[] })
    }
    finally { setLoading(false) }
  }, [])

  /* 마운트 시 전체(빈 키워드) 조회 → 최근 쪽지·메모 로드 */
  useEffect(() => { search('') }, [])

  /* q -> qRef 동기화 */
  useEffect(() => { qRef.current = q }, [q])

  /* 디바운스 300ms */
  useEffect(() => {
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      if (q.trim()) addRecent(q.trim())
      search(q)
    }, 300)
    return () => clearTimeout(timerRef.current)
  }, [q, search, addRecent])



  /* ── 기간 필터 ── */
  const applyPeriod = useCallback((items, dateField) => {
    if (period === 'all') return items
    const cutoff = new Date()
    if (period === 'today') cutoff.setHours(0, 0, 0, 0)
    else if (period === 'week')  cutoff.setDate(cutoff.getDate() - 7)
    else if (period === 'month') cutoff.setMonth(cutoff.getMonth() - 1)
    return items.filter(it => new Date(it[dateField] || it.createdAt || 0) >= cutoff)
  }, [period])

  /* ── 정렬 ── */
  const applySort = useCallback((items, dateField) => {
    if (sort === 'relevance') return items
    return [...items].sort((a, b) => {
      const da = new Date(a[dateField] || a.createdAt || 0)
      const db = new Date(b[dateField] || b.createdAt || 0)
      return sort === 'desc' ? db - da : da - db
    })
  }, [sort])

  /* ── 필터+정렬 적용된 결과 ── */
  const filtered = useMemo(() => ({
    messages: applySort(applyPeriod(results.messages, 'createdAt'), 'createdAt'),
    notes:    applySort(applyPeriod(results.notes,    'createdAt'), 'createdAt'),
    memos:    applySort(applyPeriod(results.memos,    'updatedAt'), 'updatedAt'),
    files:    applySort(applyPeriod(results.files,    'createdAt'), 'createdAt'),
  }), [results, applyPeriod, applySort])

  /* ── 카테고리별 건수 ── */
  const counts = useMemo(() => ({
    all:      filtered.messages.length + filtered.notes.length + filtered.memos.length + filtered.files.length,
    messages: filtered.messages.length,
    notes:    filtered.notes.length,
    memos:    filtered.memos.length,
    files:    filtered.files.length,
  }), [filtered])

  /* ── 총건수 (필터 미적용 원본) — 사이드바 건수용 ── */
  const totalCounts = useMemo(() => ({
    all:      results.messages.length + results.notes.length + results.memos.length + results.files.length,
    messages: results.messages.length,
    notes:    results.notes.length,
    memos:    results.memos.length,
    files:    results.files.length,
  }), [results])

  /* ── 좌측 SearchSubNav 연동 ── */
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('at:search:counts', { detail: totalCounts }))
  }, [totalCounts])
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('at:search:tab', { detail: { tab } }))
  }, [tab])
  /* SearchSubNav 마운트 시 카운트 요청 이벤트 응답 */
  useEffect(() => {
    const totalCountsRef = { current: totalCounts }
    const tabRef = { current: tab }
    const onRequest = () => {
      window.dispatchEvent(new CustomEvent('at:search:counts', { detail: totalCountsRef.current }))
      window.dispatchEvent(new CustomEvent('at:search:tab',    { detail: { tab: tabRef.current } }))
    }
    window.addEventListener('at:search:request-counts', onRequest)
    return () => window.removeEventListener('at:search:request-counts', onRequest)
  }, [totalCounts, tab])
  useEffect(() => {
    const onSelect = (e) => {
      const key = e.detail?.tab || 'all'
      setTab(key)
      search(qRef.current)
    }
    window.addEventListener('at:search:select', onSelect)
    return () => window.removeEventListener('at:search:select', onSelect)
  }, [search])

  const allRows = useMemo(() => {
    const rows = []
    const push = (items, type) => items.forEach(item => rows.push({ item, type }))
    if (tab === 'all' || tab === 'messages') push(filtered.messages, 'chat')
    if (tab === 'all' || tab === 'notes')    push(filtered.notes,    'note')
    if (tab === 'all' || tab === 'memos')    push(filtered.memos,    'memo')
    if (tab === 'all' || tab === 'files')    push(filtered.files,    'file')
    return rows
  }, [filtered, tab])

  /* ── 행 클릭 — 채팅만 이동, 쪽지·메모는 상세 오픈 안 함 ── */
  const handleRowClick = (item, type) => {
    if (type === 'chat') {
      const room = (rooms || []).find(r => r.id === item.roomId)
      if (room) onSelectRoom?.(room)
    }
    // note / memo: 상세 화면 오픈하지 않음
  }

  /* ── 메타 ── */
  const HDR_LABEL  = { all:'전체 결과', messages:'채팅 메시지', notes:'쪽지', memos:'메모', files:'파일' }
  const COL_SENDER = { all:'발신자 / 채팅방', messages:'발신자 / 채팅방', notes:'보낸사람', memos:'', files:'올린사람' }
  const COL_TITLE  = { all:'제목 / 내용', messages:'메시지 내용', notes:'제목', memos:'내용', files:'파일명' }
  const GOTO_LABEL = { chat:'채팅방 이동', note:'쪽지 열기', memo:'메모 열기', file:'다운로드' }

  /* ── 최근 검색어 드롭다운 표시 조건 ── */
  const showRecent = inputFocused && !q && recentList.length > 0

  /* ── 빈 상태 ── */
  function renderEmpty() {
    if (loading) return (
      <div style={{ display:'flex', alignItems:'center', justifyContent:'center', padding:'40px 0', color:'var(--text-4)', fontSize:12 }}>
        검색 중...
      </div>
    )
    if (allRows.length === 0 && q) return (
      <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:10, color:'var(--text-4)', padding:'40px 0' }}>
        <FileSearch size={32} strokeWidth={1} />
        <span style={{ fontSize:13 }}>"{q}" 검색 결과 없음</span>
      </div>
    )
    return null
  }

  /* ── 결과 행 렌더 ── */
  function renderRow({ item, type }, i) {
    const isUnread  = type === 'note' && item.isRead === false
    const titleW    = isUnread ? 700 : 400
    const titleC    = isUnread ? 'var(--text-1)' : 'var(--text-2)'
    const dateC     = isUnread ? 'var(--accent)' : 'var(--text-4)'
    const dotBg     = isUnread ? 'var(--accent)' : 'transparent'

    /* 발신자/채팅방 열 */
    const senderCell = type === 'chat'
      ? (
        <div style={{ width:110, flexShrink:0, overflow:'hidden' }}>
          <div style={{ fontSize:12, fontWeight:500, color:'var(--text-1)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
            <Highlight text={item.senderName || ''} keyword={q} />
          </div>
          <div style={{ fontSize:10, color:'var(--accent)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
            {(rooms || []).find(r => r.id === item.roomId)?.name || ''}
          </div>
        </div>
      )
      : type === 'note'
      ? (
        <div style={{ width:110, flexShrink:0, overflow:'hidden' }}>
          <div style={{ fontSize:12, fontWeight: titleW, color: titleC, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
            <Highlight text={item.senderName || ''} keyword={q} />
          </div>
        </div>
      )
      : <div style={{ width:110, flexShrink:0 }} />

    /* 제목/내용 열 */
    const titleText = type === 'chat' ? item.content
      : type === 'note' ? (item.subject || '(제목 없음)')
      : type === 'memo' ? (item.content || '').replace(/<[^>]*>/g, '').slice(0, 80)
      : item.fileName || ''
    const subText   = type === 'note' ? item.content : ''

    const titleCell = (
      <div style={{ flex:1, minWidth:0, overflow:'hidden' }}>
        <div style={{ fontSize:12.5, fontWeight: titleW, color: titleC, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
          <Highlight text={titleText} keyword={q} />
        </div>
        {subText && (
          <div style={{ fontSize:11, color:'var(--text-3)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', marginTop:1 }}>
            <Highlight text={subText} keyword={q} />
          </div>
        )}
        {type === 'file' && item.fileSize && (
          <div style={{ fontSize:10, color:'var(--text-4)' }}>{fmtSize(item.fileSize)}</div>
        )}
      </div>
    )

    /* 타입 배지 */
    const BADGE_STYLE = {
      chat: { bg:'var(--accent-light)', color:'var(--accent)' },
      note: { bg:'#fff4e5', color:'#854F0B' },
      memo: { bg:'#eaf5ec', color:'#3B6D11' },
      file: { bg:'#f5f0ff', color:'#6b21a8' },
    }
    const BADGE_LABEL = { chat:'채팅', note:'쪽지', memo:'메모', file:'파일' }
    const bs = BADGE_STYLE[type] || {}

    const isClickable = type === 'chat'   // 채팅만 클릭 가능

    return (
      <div key={item.id || `${type}-${i}`}
        onClick={() => handleRowClick(item, type)}
        style={{
          display:'flex', alignItems:'center', height:44,
          padding:'0 16px', cursor: isClickable ? 'pointer' : 'default',
          borderBottom:'.5px solid var(--border-s)',
          background: isUnread ? 'var(--bg-surface)' : 'transparent',
          transition:'background .1s',
        }}
        onMouseEnter={e => {
          if (isClickable) {
            e.currentTarget.style.background = 'var(--list-hover-bg)'
            const btn = e.currentTarget.querySelector('.goto-btn')
            if (btn) btn.style.opacity = '1'
          }
        }}
        onMouseLeave={e => {
          if (isClickable) {
            e.currentTarget.style.background = isUnread ? 'var(--bg-surface)' : 'transparent'
            const btn = e.currentTarget.querySelector('.goto-btn')
            if (btn) btn.style.opacity = '0'
          }
        }}>

        {/* 미읽음 dot */}
        <div style={{ width:10, flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center' }}>
          <div style={{ width:6, height:6, borderRadius:'50%', background: dotBg }} />
        </div>

        {/* 타입 배지 */}
        <div style={{ width:40, flexShrink:0 }}>
          <span style={{ fontSize:9, padding:'1px 5px', borderRadius:4, fontWeight:700, background: bs.bg, color: bs.color }}>
            {BADGE_LABEL[type]}
          </span>
        </div>

        {/* 발신자/채팅방 */}
        {senderCell}

        {/* 제목/내용 */}
        {titleCell}

        {/* 날짜 + 채팅만 이동 버튼 */}
        <div style={{ width:140, flexShrink:0, display:'flex', alignItems:'center', justifyContent:'flex-end', gap:8 }}>
          <span style={{ fontSize:11, color: dateC, fontWeight: isUnread ? 600 : 400, whiteSpace:'nowrap' }}>
            {fmtTime(type === 'memo' ? (item.updatedAt || item.createdAt) : item.createdAt)}
          </span>
          {isClickable && (
            <button className="goto-btn" style={{
              opacity:0, fontSize:10, padding:'2px 8px', borderRadius:5,
              border:'.5px solid var(--border-s)', background:'var(--bg-surface)',
              color:'var(--accent)', cursor:'pointer', whiteSpace:'nowrap', fontFamily:'inherit',
              transition:'opacity .15s',
            }}>
              채팅방 이동
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', flex:1, overflow:'hidden', minWidth:0, background:'var(--bg-surface)' }}>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          ① 헤더 — NoteModal 동일 46px
          [조회타이틀]  [조회수/총건수]  ···  [검색창]
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <div style={{ height:46, borderBottom:'.5px solid var(--border-s)', display:'flex', alignItems:'center', padding:'0 16px', gap:10, background:'var(--bg-surface)', flexShrink:0 }}>

        {/* 조회 타이틀 */}
        <span style={{ fontSize:14, fontWeight:700, color:'var(--text-1)', whiteSpace:'nowrap', flexShrink:0 }}>
          {HDR_LABEL[tab] || '전체 결과'}
        </span>

        {/* 조회수 / 총건수 — 항상 표시 */}
        {totalCounts[tab] > 0 && (
          <span style={{ fontSize:11, color:'var(--text-4)', flexShrink:0, whiteSpace:'nowrap' }}>
            <span style={{ color:'var(--accent)', fontWeight:700 }}>{counts[tab]}</span>
            {' / '}
            {totalCounts[tab]}건
          </span>
        )}

        {/* 검색창 — NoteModal 동일 스타일, X버튼 없음 */}
        <div style={{ position:'relative', marginLeft:'auto', flexShrink:0 }}>
          <div style={{
            display:'flex', alignItems:'center', gap:6,
            padding:'5px 10px',
            border:'.5px solid var(--border-s)',
            borderRadius:7,
            background:'var(--bg-surface)',
            width:220,
          }}>
            <Search size={11} color="var(--text-3)" style={{ flexShrink:0 }} />
            <input
              ref={inputRef}
              type="text"
              placeholder={`${HDR_LABEL[tab] || '전체'} 내 검색...`}
              value={q}
              onChange={e => setQ(e.target.value)}
              onFocus={() => setInputFocused(true)}
              onBlur={() => setTimeout(() => setInputFocused(false), 150)}
              autoFocus
              style={{
                border:'none', outline:'none', fontSize:12,
                color:'var(--text-1)', background:'transparent',
                width:'100%', fontFamily:'inherit',
              }}
            />
          </div>

          {/* 최근 검색어 드롭다운 */}
          {showRecent && (
            <div style={{
              position:'absolute', top:'calc(100% + 4px)', right:0, width:240, zIndex:300,
              background:'var(--bg-surface)', borderRadius:10,
              border:'.5px solid var(--border-s)',
              boxShadow:'0 6px 20px rgba(0,0,0,.12)', overflow:'hidden',
            }}>
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'8px 12px 4px' }}>
                <span style={{ fontSize:10, fontWeight:700, color:'var(--text-4)', display:'flex', alignItems:'center', gap:4 }}>
                  <Clock size={10} /> 최근 검색어
                </span>
                <button onClick={clearAllRecent}
                  style={{ fontSize:10, color:'var(--text-4)', border:'none', background:'none', cursor:'pointer', fontFamily:'inherit' }}>
                  전체 삭제
                </button>
              </div>
              {recentList.map((kw, i) => (
                <div key={i}
                  onMouseDown={() => { setQ(kw); setInputFocused(false) }}
                  style={{ display:'flex', alignItems:'center', padding:'6px 12px', cursor:'pointer' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--list-hover-bg)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                  <Search size={10} color="var(--text-4)" style={{ flexShrink:0, marginRight:8 }} />
                  <span style={{ flex:1, fontSize:12, color:'var(--text-2)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{kw}</span>
                  <button onMouseDown={e => removeRecent(kw, e)}
                    style={{ border:'none', background:'none', cursor:'pointer', color:'var(--text-4)', padding:'2px', display:'flex', flexShrink:0 }}>
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          ② 툴바 — 기간 + 정렬만 (보낸사람 조건 없음)
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <div style={{ height:40, borderBottom:'.5px solid var(--border-s)', display:'flex', alignItems:'center', padding:'0 16px', gap:5, flexShrink:0, background:'var(--bg-surface)' }}>
        <span style={{ fontSize:10, color:'var(--text-4)', flexShrink:0 }}>기간</span>
        {[['all','전체'],['today','오늘'],['week','1주일'],['month','1개월']].map(([v,l]) => (
          <button key={v}
            onClick={() => setPeriod(v)}
            style={{
              height:24, padding:'0 9px', borderRadius:6, fontSize:11,
              cursor:'pointer', fontFamily:'inherit', whiteSpace:'nowrap',
              border: period===v ? '.5px solid var(--accent)' : '.5px solid var(--border-s)',
              background: period===v ? 'var(--accent-light)' : 'transparent',
              color: period===v ? 'var(--accent)' : 'var(--text-3)',
              fontWeight: period===v ? 600 : 400,
              transition:'all .1s',
            }}>
            {l}
          </button>
        ))}
        <select value={sort} onChange={e => setSort(e.target.value)}
          style={{ marginLeft:'auto', fontSize:11, border:'.5px solid var(--border-s)', borderRadius:6, padding:'3px 6px', background:'var(--bg-surface)', color:'var(--text-3)', cursor:'pointer', fontFamily:'inherit' }}>
          <option value="desc">최신순</option>
          <option value="asc">오래된순</option>
        </select>
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          ③ 컬럼 헤더 — NoteModal 동일 28px
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {allRows.length > 0 && (
        <div style={{ height:28, borderBottom:'.5px solid var(--border-s)', background:'var(--bg-page)', display:'flex', alignItems:'center', padding:'0 16px', flexShrink:0, fontSize:11, color:'var(--text-4)' }}>
          <span style={{ width:10, flexShrink:0 }} />
          <span style={{ width:40, flexShrink:0 }}>유형</span>
          <span style={{ width:110, flexShrink:0 }}>{COL_SENDER[tab] || ''}</span>
          <span style={{ flex:1 }}>{COL_TITLE[tab] || ''}</span>
          <span style={{ width:140, textAlign:'right', flexShrink:0 }}>날짜</span>
        </div>
      )}

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          ④ 결과 목록
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <div className="at-clist">
        {renderEmpty() || allRows.map((row, i) => renderRow(row, i))}
      </div>
    </div>
  )
}

/* ── 차단 아이콘 (lucide에 없어서 SVG 직접) ── */
function BlockIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10"/>
      <line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>
    </svg>
  )
}

/* ════════════════════════════════════════════
   패널 7: 차단 목록 (기존 BlockListTab 래핑)
════════════════════════════════════════════ */
function BlockedPanel() {
  return (
    <>
      <div className="at-lhead">
        <div className="at-lhrow"><span className="at-ltitle">차단 목록</span></div>
      </div>
      <div style={{ flex:1, overflowY:'auto', padding:'8px 4px' }}>
        <BlockListTab />
      </div>
    </>
  )
}


/* ════════════════════════════════════════════
   서브네비 — 쪽지 (메인영역 전환 패턴)
   아이콘 레일 클릭 시 좌측 패널에 간단한 박스 탐색만 표시
════════════════════════════════════════════ */
/* ════════════════════════════════════════════
   서브네비 — 쪽지 (채팅 사이드바와 동일 스타일)
   at-lhead / at-clist 클래스 + 기존 at-list 패널 너비 그대로 사용
════════════════════════════════════════════ */
function NoteSubNav({ noteBox, onNoteBox, noteUnread, onCompose, noteRefresh = 0, onBoxRefresh }) {
  /*
   * [재설계] 카운트 동기화 전략
   * - 받은함: 총 쪽지 수(inboxTotal) 항상 표시, 미읽음은 dot badge만 (숫자 없음)
   * - 보낸함/수신확인: Promise.all로 동시 로딩 → race condition 제거
   * - 전체: inbox + sent 합산
   * - noteRefresh(전송/삭제/읽음) or noteUnread(WS) 변경 시 즉시 갱신
   */
  const [counts, setCounts] = useState({ inboxTotal:0, sent:0, self:0, selfUnread:0, starred:0, receipt:0, all:0, unread:0, attach:0, inviteSent:0, inviteRecv:0, inviteRecvPending:0 })
  // [FIX 배지동기화] WS 로 파트너 요청이 도착하면 store 가 바뀐다. getState() 는 구독이
  //   아니라 재렌더를 유발하지 못하므로, 길이를 selector 로 구독해 deps 에 넣는다.
  const pendingDirectCount = useStore(st => (st.pendingDirectRequests || []).length)
  const fetchCounts = useCallback(async () => {
    try {
      // [FIX] 3개 API 동시 호출 → race condition 없이 한 번에 setCounts
      // [NEW] 초대 보낸함 카운트 — 파트너 초대 대기중
      const [sentData, starredData, inboxData, inviteSentData, inviteRecvData] = await Promise.all([
        http.get('/notes/sent').catch(() => []),
        http.get('/notes/starred').catch(() => []),
        http.get('/notes/inbox').catch(() => []),
        http.get('/external-invites/history').catch(() => []),
        http.get('/direct-requests/received').catch(() => []),
      ])
      const inviteRecvList = Array.isArray(inviteRecvData) ? inviteRecvData : []
      const sentList   = Array.isArray(sentData)    ? sentData    : []
      const starList   = Array.isArray(starredData) ? starredData : []
      const inboxList  = (Array.isArray(inboxData)  ? inboxData   : [])
                           .filter(n => n.senderId !== n.receiverId)

      const selfCount    = sentList.filter(n =>
        n.recipients?.length === 1 &&
        (n.recipients[0].id === n.senderId || n.recipients[0].username === n.senderName)
      ).length
      // [FIX 이슈②] 내게쓰기함 미읽음: recipients[0]이 자신이고 isRead=false인 것
      const selfUnread   = sentList.filter(n =>
        n.recipients?.length === 1 &&
        (n.recipients[0].id === n.senderId || n.recipients[0].username === n.senderName) &&
        !n.recipients[0].isRead
      ).length
      const pureOutCount = sentList.length - selfCount
      // 수신확인: 발신 쪽지 중 1명이라도 읽은 것 (내게쓰기 제외)
      const receiptCount = sentList
        .filter(n => !(n.recipients?.length === 1 &&
          (n.recipients[0].id === n.senderId || n.recipients[0].username === n.senderName)))
        .filter(n => n.recipients?.some(r => r.isRead))
        .length

      const unreadCount  = inboxList.filter(n => !n.isRead).length
      const attachCount  = [...inboxList, ...sentList].filter(n => n.attachments?.length > 0 || n.fileName).length
      setCounts({
        inboxTotal: inboxList.length,          // 받은함 총 수 (항상 표시)
        sent:       pureOutCount,
        self:       selfCount,
        selfUnread: selfUnread,               // [FIX 이슈②] 내게쓰기함 미읽음
        starred:    starList.length,
        receipt:    receiptCount,
        all:        inboxList.length + pureOutCount,
        unread:     unreadCount,
        attach:     attachCount,
        // [NEW] 초대함
        inviteSent: Array.isArray(inviteSentData) ? inviteSentData.length : 0,
        inviteRecv: inviteRecvList.length,
        // 배지는 미응답 건만 (서버 미반영분은 store 로 보정)
        inviteRecvPending: Math.max(
          inviteRecvList.filter(r => r.status === 'pending').length,
          (useStore.getState().pendingDirectRequests || []).length
        ),
      })
    } catch { }
  }, [])

  // noteUnread(WS 도착), noteBox 전환, noteRefresh(전송/삭제/읽음) 시 갱신
  useEffect(() => { fetchCounts() }, [noteUnread, noteBox, noteRefresh, pendingDirectCount, fetchCounts])

  // 30초 자동 폴링 (실시간 유지)
  useEffect(() => {
    const id = setInterval(fetchCounts, 30_000)
    return () => clearInterval(id)
  }, [fetchCounts])

  // [FIX] 쪽지 읽음 처리 이벤트 수신 → 안읽음 카운트 즉시 갱신
  useEffect(() => {
    const handler = () => fetchCounts()
    window.addEventListener('at:note:read', handler)
    return () => window.removeEventListener('at:note:read', handler)
  }, [fetchCounts])

  // [FIX 배지동기화] 초대 발송/수락/거절 → 초대함 카운트·배지 즉시 갱신
  useEffect(() => {
    const handler = () => fetchCounts()
    window.addEventListener('at:invite:refresh', handler)
    return () => window.removeEventListener('at:invite:refresh', handler)
  }, [fetchCounts])

  // [FIX 이슈①] 중요 체크/해제 이벤트 → 중요함 카운트 즉시 갱신
  useEffect(() => {
    const handler = () => fetchCounts()
    window.addEventListener('at:note:star', handler)
    return () => window.removeEventListener('at:note:star', handler)
  }, [fetchCounts])

  // [FIX] 같은 탭 재클릭 시에도 목록 refresh 트리거
  const handleClick = (key) => {
    onNoteBox?.(key)
    if (key === noteBox) onBoxRefresh?.()   // 같은 탭이면 부모에 refresh 요청
  }

  const ITEMS = [
    { key:'all',     label:'전체',       icon: Layers,     color:'var(--text-3)', count: counts.all,        badge: null },
    { key:'inbox',   label:'받은함',     icon: Inbox,     color:'var(--accent)', count: counts.inboxTotal, badge: noteUnread > 0 ? 'dot' : null },
    { key:'sent',    label:'보낸함',     icon: Send,      color:'var(--text-3)', count: counts.sent,       badge: null },
    { key:'receipt', label:'수신확인',   icon: MailCheck, color:'#10b981',       count: counts.receipt,    badge: null },
    { key:'self',    label:'내게쓰기함', icon: PenLine,   color:'#8b5cf6',       count: counts.self,       badge: counts.selfUnread > 0 ? counts.selfUnread : null },
    { key:'starred', label:'중요함',     icon: Star,       color:'#f59e0b',       count: counts.starred,    badge: null },
    { key:'attach',  label:'첨부파일',   icon: Paperclip,  color:'#2563eb',       count: counts.attach,     badge: null },
    // [NEW] ── 구분선 아래: 파트너 초대(이메일) 전용 ──
    { key:'__div__', divider: true },
    { key:'inviteSent', label:'초대 보낸함', icon: UserPlus2, color:'#0ea5e9', count: counts.inviteSent, badge: null },
    { key:'inviteRecv', label:'초대 받은함', icon: UserCheck, color:'#f97316', count: counts.inviteRecv,
      badge: counts.inviteRecvPending > 0 ? counts.inviteRecvPending : null },
  ]
  // 통계카드 클릭 처리 (unread/attach는 ITEMS에 없으므로 별도 처리)
  // → handleClick 은 onNoteBox 로 key 전달하며 NoteModal에서 필터링

  return (
    <>
      <div className="at-lhead">
        <div className="at-lhrow">
          <span className="at-ltitle">쪽지</span>
        </div>
        {/* 쪽지쓰기 + 내게쓰기 버튼 */}
        <div style={{ display:'flex', gap:6, marginBottom:8 }}>
          <button
            onClick={() => onCompose?.({ compose: true })}
            style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', gap:5,
              height:32, borderRadius:8, cursor:'pointer', fontFamily:'inherit',
              border:'0.5px solid rgba(255,255,255,0.20)',
              background:'rgba(255,255,255,0.10)', color:'rgba(255,255,255,0.85)',
              fontSize:11.5, fontWeight:600, transition:'all .12s' }}
            onMouseEnter={e => e.currentTarget.style.background='rgba(255,255,255,0.18)'}
            onMouseLeave={e => e.currentTarget.style.background='rgba(255,255,255,0.10)'}>
            <Plus size={13} strokeWidth={2.5} />
            쪽지 쓰기
          </button>
          <button
            onClick={() => onCompose?.({ compose: true, isSelf: true })}
            style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', gap:5,
              height:32, borderRadius:8, cursor:'pointer', fontFamily:'inherit',
              border:'0.5px solid rgba(255,255,255,0.20)',
              background:'rgba(255,255,255,0.10)', color:'rgba(255,255,255,0.85)',
              fontSize:11.5, fontWeight:600, transition:'all .12s' }}
            onMouseEnter={e => e.currentTarget.style.background='rgba(255,255,255,0.18)'}
            onMouseLeave={e => e.currentTarget.style.background='rgba(255,255,255,0.10)'}>
            <PenLine size={13} strokeWidth={2.5} />
            내게 쓰기
          </button>
        </div>
        {/* 통계: 안읽음 · 중요 · 첨부 — PanelTabs 채팅 동일 스타일 */}
        <div style={{ display:'flex', gap:4, padding:'4px 0 8px', flexWrap:'nowrap',
          overflowX:'auto', scrollbarWidth:'none' }}>
          {[
            { label:'안읽음', count: counts.unread,  key:'unread',  alertBadge: true  },
            { label:'중요',   count: counts.starred, key:'starred', alertBadge: false },
            { label:'첨부',   count: counts.attach,  key:'attach',  alertBadge: false },
          ].map(t => {
            const isOn     = noteBox === t.key
            const hasAlert = t.alertBadge && t.count > 0
            // [FIX 2026-06-03] 활성 탭 흰 배경 통일 (안읽음 빨간 배경 제거)
            const bg = isOn ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.14)'
            const fg = isOn ? '#0f172a'                : 'rgba(255,255,255,0.85)'
            const bd = isOn ? '0.5px solid rgba(255,255,255,0.40)' : '0.5px solid transparent'
            return (
              <button key={t.key} onClick={() => handleClick(t.key)}
                style={{ display:'inline-flex', alignItems:'center', gap:4,
                  padding:'8px 11px', borderRadius:22, cursor:'pointer',
                  fontFamily:'inherit', flexShrink:0,
                  border: bd, background: bg, transition:'all .15s' }}>
                <span style={{ fontSize:13, lineHeight:1, fontWeight: isOn ? 700 : 500, color: fg }}>
                  {t.label}
                </span>
                {t.alertBadge && t.count > 0 && (
                  <span style={{ fontSize:10, fontWeight:700, lineHeight:1,
                    minWidth:15, height:15, borderRadius:8, padding:'0 3px',
                    display:'inline-flex', alignItems:'center', justifyContent:'center',
                    background:'#ef4444', color:'#fff', transition:'all .15s' }}>
                    {t.count > 99 ? '99+' : t.count}
                  </span>
                )}
                {!t.alertBadge && t.count > 0 && (
                  <span style={{ fontSize:10, fontWeight:700, lineHeight:1,
                    minWidth:15, height:15, borderRadius:8, padding:'0 3px',
                    display:'inline-flex', alignItems:'center', justifyContent:'center',
                    background: isOn ? 'rgba(0,0,0,0.15)' : 'rgba(255,255,255,0.20)',
                    color: isOn ? '#0f172a' : 'rgba(255,255,255,0.85)', transition:'all .15s' }}>
                    {t.count > 99 ? '99+' : t.count}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>
      <div className="at-clist">
        {ITEMS.map(it => {
          // [NEW] 구분선
          if (it.divider) return (
            <div key={it.key} style={{ height:1, margin:'6px 14px', background:'rgba(255,255,255,0.12)' }} />
          )
          const isActive = noteBox === it.key
          const Icon = it.icon
          return (
            <div key={it.key}
              onClick={() => handleClick(it.key)}
              style={{
                display:'flex', alignItems:'center', gap:10, padding:'9px 14px',
                cursor:'pointer', transition:'all .12s',
                borderLeft:`3px solid ${isActive ? 'var(--accent)' : 'transparent'}`,
                background: isActive ? 'var(--list-active-bg)' : 'transparent',
              }}
              onMouseEnter={e => { if (!isActive) e.currentTarget.style.background = 'var(--list-hover-bg)' }}
              onMouseLeave={e => { if (!isActive) e.currentTarget.style.background = 'transparent' }}>
              <div style={{ position:'relative', flexShrink:0 }}>
                <Icon
                  size={15}
                  color={isActive ? 'var(--accent)' : it.color}
                  strokeWidth={isActive ? 2.2 : 1.8}
                />
                {/* badge='dot' → dot 표시 / badge=숫자 → 숫자 배지 */}
                {it.badge === 'dot' && (
                  <span style={{
                    position:'absolute', top:-3, right:-3,
                    width:7, height:7, borderRadius:'50%',
                    background:'var(--accent)', border:'1.5px solid var(--bg-page)',
                    display:'block', flexShrink:0,
                  }} />
                )}
                {typeof it.badge === 'number' && (
                  <span style={{
                    position:'absolute', top:-4, right:-6,
                    minWidth:14, height:14, borderRadius:7, padding:'0 3px',
                    background:'#8b5cf6', border:'1.5px solid var(--bg-page)',
                    color:'#fff', fontSize:9, fontWeight:700,
                    display:'flex', alignItems:'center', justifyContent:'center',
                    flexShrink:0, lineHeight:1,
                  }}>{it.badge}</span>
                )}
              </div>
              <span style={{
                flex:1, fontSize:13, lineHeight:1,
                color: isActive ? 'var(--accent)' : 'rgba(255,255,255,0.70)',
                fontWeight: isActive ? 600 : 400,
              }}>{it.label}</span>
              {/* [FIX] 받은함 포함 모든 탭: 총 수를 일반 숫자로 표시 (읽음 후에도 유지) */}
              {it.count > 0 && (
                <span style={{ fontSize:12, color: isActive ? 'var(--accent)' : 'rgba(255,255,255,0.38)', fontWeight:500 }}>
                  {it.count}
                </span>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}

/* ════════════════════════════════════════════
   서브네비 — 메모 (채팅 사이드바와 동일 스타일)
════════════════════════════════════════════ */
/* ── 폴더 추가/수정 인라인 다이얼로그 ── */
function FolderDialog({ folder, onConfirm, onCancel }) {
  const isEdit = !!folder
  const [name,    setName]    = useState(folder?.label || '')
  const [colorId, setColorId] = useState(folder?.colorId || FOLDER_COLORS[0].id)
  const inputRef = useRef(null)
  useEffect(() => {
    setTimeout(() => {
      if (inputRef.current) {
        inputRef.current.focus()
        inputRef.current.select() // 수정 시 기존 텍스트 전체 선택
      }
    }, 30)
  }, [])

  return (
    <div style={{ margin:'4px 10px 8px', background:'var(--bg-surface)', borderRadius:10,
      border:'0.5px solid var(--border-s)', padding:'14px 14px 12px',
      boxShadow:'0 4px 16px rgba(0,0,0,.12)' }}>
      <div style={{ fontSize:13, fontWeight:700, color:'var(--text-1)', marginBottom:10 }}>
        {isEdit ? '폴더 수정' : '폴더 추가'}
      </div>
      <div style={{ position:'relative', marginBottom:10 }}>
        <input
          ref={inputRef}
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="폴더 이름"
          maxLength={20}
          onKeyDown={e => {
            if (e.key === 'Enter' && name.trim()) onConfirm(name, colorId)
            if (e.key === 'Escape') onCancel()
          }}
          style={{ width:'100%', height:34, border:'0.5px solid var(--border-s)', borderRadius:7,
            padding:'0 30px 0 10px', fontSize:12.5, color:'var(--text-1)',
            background:'var(--bg-page)', outline:'none', fontFamily:'inherit', boxSizing:'border-box' }}/>
        {name && (
          <button onClick={() => setName('')}
            style={{ position:'absolute', right:6, top:'50%', transform:'translateY(-50%)',
              background:'none', border:'none', cursor:'pointer', color:'var(--text-3)',
              display:'flex', alignItems:'center', padding:2 }}>
            <X size={11}/>
          </button>
        )}
      </div>
      {/* 색상 선택 */}
      <div style={{ display:'flex', gap:6, flexWrap:'wrap', marginBottom:12 }}>
        {FOLDER_COLORS.map(c => (
          <button key={c.id} onClick={() => setColorId(c.id)} title={c.label}
            style={{ width:22, height:22, borderRadius:'50%',
              border: colorId===c.id ? '2.5px solid var(--text-1)' : '2.5px solid transparent',
              background:c.hex, cursor:'pointer', transition:'transform .1s',
              transform: colorId===c.id ? 'scale(1.2)' : 'scale(1)',
              outline: colorId===c.id ? `2px solid ${c.hex}55` : 'none', outlineOffset:1 }}/>
        ))}
      </div>
      <div style={{ display:'flex', gap:6 }}>
        <button onClick={onCancel}
          style={{ flex:1, height:30, border:'0.5px solid var(--border-s)', borderRadius:7,
            background:'var(--bg-page)', fontSize:12, color:'var(--text-2)',
            cursor:'pointer', fontFamily:'inherit' }}>취소</button>
        <button onClick={() => name.trim() && onConfirm(name, colorId)}
          disabled={!name.trim()}
          style={{ flex:1, height:30, border:'none', borderRadius:7,
            background: name.trim() ? 'var(--accent)' : 'var(--border-s)',
            fontSize:12, color: name.trim() ? '#fff' : 'var(--text-4)',
            cursor: name.trim() ? 'pointer' : 'not-allowed',
            fontFamily:'inherit', fontWeight:700, transition:'all .12s' }}>
          {isEdit ? '수정' : '추가'}
        </button>
      </div>
    </div>
  )
}

function MemoSubNav({ onCompose, activeFolderTag, onFolderClick }) {
  const [folders,      setFolders]      = useState([])
  const [counts,       setCounts]       = useState({ all:0, starred:0 })
  const [folderCounts, setFolderCounts] = useState({})
  const [loading,      setLoading]      = useState(true)
  const [tick,         setTick]         = useState(0)
  const [dialog,       setDialog]       = useState(null)  // null | 'add' | { edit: folder }
  const [hovered,      setHovered]      = useState(null)
  const [confirmDel,   setConfirmDel]   = useState(null)

  // [DB] 폴더 목록 + 메모 카운트 동시 로딩
  useEffect(() => {
    setLoading(true)
    Promise.all([
      fetchFolders(),
      http.get('/memos').catch(() => []),
    ]).then(([folderList, memoData]) => {
      const list = Array.isArray(memoData) ? memoData : []
      setFolders(folderList)
      const fc = {}
      folderList.forEach(f => {
        fc[f.id] = list.filter(m =>
          m.tags?.some(t => t.name === f.label || t.label === f.label || t.id === f.id)
        ).length
      })
      setCounts({ all: list.length, starred: list.filter(m => m.isStarred).length })
      setFolderCounts(fc)
    }).catch(() => {}).finally(() => setLoading(false))
  }, [tick])

  const activeMenu  = useStore(s => s.activeMenu)
  const memoVersion = useStore(s => s.memoVersion)
  const prevMenu = useRef(null)
  useEffect(() => {
    if (activeMenu === 'memo' && prevMenu.current !== 'memo') setTick(v=>v+1)
    prevMenu.current = activeMenu
  }, [activeMenu])
  useEffect(() => { if (activeMenu === 'memo') setTick(v=>v+1) }, [memoVersion])

  const refreshFolders = () => setTick(v => v + 1)

  const handleAddFolder = async (name, colorId) => {
    try {
      await addFolder(name, colorId)
      setDialog(null)
      refreshFolders()
    } catch(e) {
      alert(e?.message || '폴더 추가에 실패했습니다.')
    }
  }

  const handleEditFolder = async (name, colorId) => {
    try {
      await updateFolder(dialog.edit.id, name, colorId)
      setDialog(null)
      refreshFolders()
    } catch(e) {
      alert(e?.message || '폴더 수정에 실패했습니다.')
    }
  }

  const doDelete = async () => {
    try {
      await deleteFolder(confirmDel.id)
      // 현재 선택된 폴더가 삭제되면 전체로 이동
      const curId = activeFolderTag?.id || activeFolderTag
      if (curId === confirmDel.id) onFolderClick?.(null)
      setConfirmDel(null)
      refreshFolders()
    } catch(e) {
      alert(e?.message || '폴더 삭제에 실패했습니다.')
    }
  }

  const navRow = (dot, label, count, active, onClick, folderId) => (
    <div
      onClick={onClick}
      onMouseEnter={() => setHovered(folderId || label)}
      onMouseLeave={() => setHovered(null)}
      style={{
        display:'flex', alignItems:'center', gap:9, padding:'8px 14px',
        cursor:'pointer', transition:'all .12s',
        borderLeft:`3px solid ${active ? 'var(--accent)' : 'transparent'}`,
        background: active ? 'var(--list-active-bg)' : 'transparent',
        position:'relative',
      }}>
      <span style={{ width:8, height:8, borderRadius:'50%', background:dot, flexShrink:0 }}/>
      <span style={{ flex:1, fontSize:13, color: active ? 'var(--accent)' : 'var(--text-2)',
        fontWeight: active ? 700 : 400, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
        {label}
      </span>
      {folderId && hovered === folderId ? (
        <div style={{ display:'flex', gap:2 }} onClick={e => e.stopPropagation()}>
          <button
            onClick={() => setDialog({ edit: folders.find(f=>f.id===folderId) })}
            style={{ width:22, height:22, border:'none', borderRadius:5, background:'var(--bg-page)',
              color:'var(--text-3)', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}
            title="폴더 수정">
            <Pencil size={11}/>
          </button>
          <button
            onClick={() => setConfirmDel(folders.find(f=>f.id===folderId))}
            style={{ width:22, height:22, border:'none', borderRadius:5, background:'var(--bg-page)',
              color:'#b91c1c', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}
            title="폴더 삭제">
            <Trash2 size={11}/>
          </button>
        </div>
      ) : (
        <span style={{ fontSize:11, color: active ? 'var(--accent)' : 'var(--text-4)',
          fontWeight: active ? 700 : 400, minWidth:16, textAlign:'right' }}>
          {count}
        </span>
      )}
    </div>
  )

  return (
    <>
      <div className="at-lhead">
        <div className="at-lhrow">
          <span className="at-ltitle">메모</span>
        </div>
        {/* 메모추가 + 폴더추가 버튼 */}
        <div style={{ display:'flex', gap:5, marginBottom:8 }}>
          <button
            onClick={() => onCompose?.({ compose: true })}
            style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', gap:4,
              height:30, borderRadius:7, border:'none', background:'var(--accent)', color:'#fff',
              fontSize:11, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            메모 추가
          </button>
          <button
            onClick={() => setDialog('add')}
            style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', gap:4,
              height:30, borderRadius:7, border:'0.5px solid var(--border-s)', background:'var(--bg-surface)', color:'var(--text-1)',
              fontSize:11, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>
            폴더 추가
          </button>
        </div>
      </div>
      <div className="at-clist">
        {navRow('var(--accent)', '전체', counts.all, !activeFolderTag && activeFolderTag !== 'starred', () => onFolderClick?.(null), null)}
        {navRow('#f59e0b', '중요', counts.starred, activeFolderTag === 'starred', () => onFolderClick?.('starred'), null)}
        <div style={{ height:.5, background:'var(--border-s)', margin:'4px 0' }}/>

        {folders.map(f => {
          const cm = colorMeta(f.colorId)
          // [FIX] activeFolderTag가 객체({ id, label })일 수 있으므로 .id로 비교
          const isActiveFolder = activeFolderTag === f.id ||
            (activeFolderTag?.id === f.id) ||
            (activeFolderTag?.label === f.label)
          return navRow(cm.dot, f.label, folderCounts[f.id] || 0, isActiveFolder, () => onFolderClick?.({ id: f.id, label: f.label }), f.id)
        })}

        {/* 폴더 추가 다이얼로그 */}
        {dialog === 'add' && (
          <FolderDialog
            onConfirm={handleAddFolder}
            onCancel={() => setDialog(null)}
          />
        )}
        {/* [FIX 1] 폴더 수정 다이얼로그 — key로 강제 리마운트, 수정할 폴더명/색상 초기화 보장 */}
        {dialog?.edit && (
          <FolderDialog
            key={`edit-${dialog.edit.id}`}
            folder={dialog.edit}
            onConfirm={handleEditFolder}
            onCancel={() => setDialog(null)}
          />
        )}

        {/* 폴더 삭제 확인 */}
        {confirmDel && (
          <div style={{ margin:'4px 10px 8px', background:'var(--bg-surface)', borderRadius:10,
            border:'0.5px solid #fca5a5', padding:'12px 14px',
            boxShadow:'0 4px 16px rgba(0,0,0,.12)' }}>
            <div style={{ fontSize:12.5, color:'var(--text-1)', marginBottom:10, lineHeight:1.5 }}>
              <strong>"{confirmDel.label}"</strong> 폴더를 삭제할까요?<br/>
              <span style={{ fontSize:11.5, color:'var(--text-3)' }}>메모는 삭제되지 않고 미분류 상태가 됩니다.</span>
            </div>
            <div style={{ display:'flex', gap:6 }}>
              <button onClick={() => setConfirmDel(null)}
                style={{ flex:1, height:28, border:'0.5px solid var(--border-s)', borderRadius:7,
                  background:'var(--bg-page)', fontSize:12, color:'var(--text-2)', cursor:'pointer', fontFamily:'inherit' }}>
                취소
              </button>
              <button onClick={doDelete}
                style={{ flex:1, height:28, border:'none', borderRadius:7,
                  background:'#ef4444', fontSize:12, color:'#fff', cursor:'pointer',
                  fontFamily:'inherit', fontWeight:700 }}>
                삭제
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  )
}

/* ════════════════════════════════════════════
   서브네비 — 통합검색 (좌측 패널)
   SearchAllPanel 탭과 CustomEvent로 양방향 연동
════════════════════════════════════════════ */
/* ════════════════════════════════════════════
   공지 SubNav — 쪽지 레이아웃과 동일한 구성
   탭: 전체 / 안읽음  |  검색  |  목록→상세 뷰
════════════════════════════════════════════ */
function NoticeSubNav({ unreadCount: unreadProp = 0 }) {
  const { isMobile } = useBreakpoint()
  const user    = useStore(s => s.user)
  const isAdmin = user?.isAdmin
  const [tab,     setTab]     = useState('all')
  const [notices, setNotices] = useState([])
  const [loading, setLoading] = useState(true)
  const [selId,   setSelId]   = useState(null)   // 선택된 공지 id

  const load = useCallback(async () => {
    try {
      setLoading(true)
      const data = await http.get('/notices')
      setNotices(Array.isArray(data) ? data : [])
    } catch { setNotices([]) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  // 클릭 → 메인 영역(ChatPage noticeDetailId)에 상세 표시
  const handleClick = async (n) => {
    setSelId(n.id)
    // at:notice:open 이벤트 → ChatPage에서 NoticeModal에 selectedId 전달
    window.dispatchEvent(new CustomEvent('at:notice:open', { detail: { id: n.id } }))
    if (!n.isRead) {
      try {
        await http.post(`/notices/${n.id}/read`)
        setNotices(list => list.map(x => x.id === n.id ? { ...x, isRead: true } : x))
        const cur = useStore.getState().unreadNoticeCount || 0
        const next = Math.max(0, cur - 1)
        useStore.setState({ unreadNoticeCount: next })
        window.dispatchEvent(new CustomEvent('at:notice:read', { detail: { count: next } }))
      } catch {}
    }
  }

  // 공지사항 날짜: 채팅방 목록과 동일 패턴 (오늘→시간, 올해→MM.DD, 다른해→YY.MM.DD HH:MM)
  const fmtDate = (dt) => {
    if (!dt) return ''
    const d = new Date(dt)
    const now = new Date()
    const pad = v => String(v).padStart(2,'0')
    const isToday = d.getFullYear() === now.getFullYear()
      && d.getMonth() === now.getMonth()
      && d.getDate() === now.getDate()
    if (isToday) return `${pad(d.getHours())}:${pad(d.getMinutes())}`
    const isThisYear = d.getFullYear() === now.getFullYear()
    if (isThisYear) return `${pad(d.getMonth()+1)}.${pad(d.getDate())}`
    const yy = String(d.getFullYear()).slice(2)
    return `${yy}.${pad(d.getMonth()+1)}.${pad(d.getDate())}`
  }

  const allCount    = notices.length
  const unreadCount = notices.filter(n => !n.isRead).length
  const filtered    = notices.filter(n => tab === 'unread' ? !n.isRead : true)

  return (
    <>
      <div className="at-lhead" style={{ borderBottom:'none' }}>
        <div className="at-lhrow">
          <span className="at-ltitle">공지사항</span>
          {isAdmin && (
            <button
              onClick={() => window.dispatchEvent(new CustomEvent('at:notice:write'))}
              style={{ display:'flex', alignItems:'center', gap:4, border:'none',
                background:'var(--accent)', color:'#fff', borderRadius:7,
                padding:'4px 10px', fontSize:11, fontWeight:600,
                cursor:'pointer', fontFamily:'inherit' }}>
              <PenLine size={11} /> 작성
            </button>
          )}
        </div>
      </div>
      <PanelTabs
        tabs={[
          { key:'all',    label:'전체',                                       count: allCount    },
          { key:'unread', label:'안읽음', alertBadge:true, count: unreadCount                   },
        ]}
        active={tab}
        onSelect={setTab}
      />
      <div className="at-clist">
        {loading ? (
          <div style={{ padding:24, textAlign:'center', color:'rgba(255,255,255,0.30)', fontSize:12 }}>로딩 중...</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding:24, textAlign:'center', color:'rgba(255,255,255,0.30)', fontSize:12 }}>공지사항이 없습니다.</div>
        ) : filtered.map(n => (
          <div key={n.id} onClick={() => handleClick(n)}
            style={{ padding:'10px 14px', cursor:'pointer',
              borderBottom:'0.5px solid rgba(255,255,255,0.06)',
              background: selId === n.id ? 'var(--list-active-bg)' : 'transparent',
              borderLeft: selId === n.id ? '3px solid var(--accent)' : '3px solid transparent',
              transition:'background .1s' }}
            onMouseEnter={e => { if (selId !== n.id) e.currentTarget.style.background='var(--list-hover-bg)' }}
            onMouseLeave={e => { if (selId !== n.id) e.currentTarget.style.background='transparent' }}>
            {isMobile ? (
              <>
                {/* [모바일] Flutter 정렬: 공지배지 + 작성자 + 날짜 / 제목 */}
                <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:3 }}>
                  <span style={{ fontSize:9.5, fontWeight:600, padding:'1px 6px', borderRadius:4,
                    background:'rgba(255,255,255,0.12)', color:'rgba(255,255,255,0.7)', flexShrink:0 }}>공지</span>
                  <span style={{ fontSize:11.5, color:'rgba(255,255,255,0.6)', flex:1,
                    whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                    {n.authorName || '시스템관리자'}
                  </span>
                  <span style={{ fontSize:11, color:'rgba(255,255,255,0.38)', flexShrink:0 }}>
                    {fmtDate(n.createdAt)}
                  </span>
                </div>
                <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                  {!n.isRead && (
                    <span style={{ width:6, height:6, borderRadius:'50%',
                      background:'var(--accent)', flexShrink:0 }} />
                  )}
                  <span style={{ fontSize:13, fontWeight: n.isRead ? 400 : 600,
                    color:'rgba(255,255,255,0.85)', flex:1,
                    whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis',
                    paddingLeft: n.isRead ? 12 : 0 }}>
                    {n.title}
                  </span>
                </div>
              </>
            ) : (
              <>
                {/* [데스크탑] 기존 유지: 점 + 제목 / 날짜 */}
                <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:3 }}>
                  {!n.isRead && (
                    <span style={{ width:6, height:6, borderRadius:'50%',
                      background:'var(--accent)', flexShrink:0 }} />
                  )}
                  <span style={{ fontSize:13, fontWeight: n.isRead ? 400 : 600,
                    color:'rgba(255,255,255,0.85)', flex:1,
                    whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis',
                    paddingLeft: n.isRead ? 12 : 0 }}>
                    {n.title}
                  </span>
                </div>
                <div style={{ fontSize:11, color:'rgba(255,255,255,0.38)', paddingLeft:12 }}>
                  {fmtDate(n.createdAt)}
                </div>
              </>
            )}
          </div>
        ))}
      </div>
    </>
  )
}


function InviteSubNav({ inviteCount: inviteCountProp = 0, onFilterChange, onSelectPanel }) {
  const [items,        setItems]        = useState([])   // 전체 history
  const [loading,      setLoading]      = useState(true)
  const [activeFilter, setActiveFilter] = useState('all')  // 클릭 활성 상태

  const load = useCallback(async () => {
    try {
      setLoading(true)
      const data = await http.get('/external-invites/history').catch(() => [])
      setItems(Array.isArray(data) ? data : [])
    } catch { setItems([]) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  // 신규 초대 이벤트 → 재로드
  useEffect(() => {
    const h = () => load()
    window.addEventListener('at:invite:new',     h)
    window.addEventListener('at:invite:update',  h)
    window.addEventListener('at:invite:refresh', h)
    return () => {
      window.removeEventListener('at:invite:new',     h)
      window.removeEventListener('at:invite:update',  h)
      window.removeEventListener('at:invite:refresh', h)
    }
  }, [load])

  // [FIX] 뱃지 동기화 — 대기중 전체 건수 기준
  useEffect(() => {
    const pc = items.filter(r => {
      const s = r.status || 'pending'
      return !['used','joined','accepted','signup_approved','approved','rejected','expired','withdrawn'].includes(s)
    }).length
    window.dispatchEvent(new CustomEvent('at:inviteCount', { detail: { count: pc } }))
  }, [items])

  // 조회그룹 클릭 → InboxPage 전환
  const go = (filter) => {
    setActiveFilter(filter)
    if (filter === 'pending') {
      window.dispatchEvent(new CustomEvent('at:inviteCount', { detail: { count: 0 } }))
    }
    window.dispatchEvent(new CustomEvent('at:openInbox', { detail: { filter } }))
    onSelectPanel?.()
  }

  // 상태 분류 (normalizeRow와 동일)
  const classify = (r) => {
    const s = r.status || 'pending'
    if (['used','joined','accepted','signup_approved','approved'].includes(s)) return 'approved'
    if (s === 'rejected')  return 'rejected'
    if (s === 'expired' || r.isExpired) return 'expired'
    if (s === 'withdrawn') return 'expired'
    return 'pending'
  }

  const all      = items
  const recv     = items.filter(r => (r.dir||'send') === 'recv')
  const sent     = items.filter(r => (r.dir||'send') === 'send')
  const pending  = all.filter(r => classify(r) === 'pending')
  const approved = all.filter(r => classify(r) === 'approved')
  const rejected = all.filter(r => classify(r) === 'rejected')
  const expired  = all.filter(r => classify(r) === 'expired')
  const pendingBadge = recv.filter(r => classify(r) === 'pending').length

  // 섹션1: 발송구분 (InboxPage filter 직접 연결)
  const DIR_ITEMS = [
    { key:'all',      label:'전체', icon: Layers,      color:'rgba(255,255,255,0.65)', count: all.length,  filter:'all'      },
    { key:'sent',     label:'발신', icon: Send,        color:'rgba(255,255,255,0.55)', count: sent.length, filter:'sent'     },
    { key:'received', label:'수신', icon: Inbox,       color:'rgba(255,255,255,0.55)', count: recv.length, filter:'received', badge: pendingBadge },
  ]
  // 섹션2: 상태별 건수 (클릭 시 all로 이동 — InboxPage에 상태별 filter 없음)
  const STATUS_ITEMS = [
    { key:'pending',  label:'대기', icon: Clock,   color:'#fbbf24', count: pending.length,  filter:'pending'  },
    { key:'approved', label:'완료', icon: Check,   color:'#34d399', count: approved.length, filter:'approved' },
    { key:'rejected', label:'거절', icon: X,       color:'#f87171', count: rejected.length, filter:'rejected' },
    { key:'expired',  label:'만료', icon: Bell,    color:'rgba(255,255,255,0.35)', count: expired.length, filter:'expired' },
  ]

  const Row = ({ it }) => {
    const Icon = it.icon
    const isActive = activeFilter === it.filter
    return (
      <div onClick={() => go(it.filter)}
        style={{ display:'flex', alignItems:'center', gap:10, padding:'9px 14px',
          cursor:'pointer', transition:'all .12s',
          borderLeft: `3px solid ${isActive ? 'var(--accent)' : 'transparent'}`,
          background: isActive ? 'var(--list-active-bg)' : 'transparent' }}
        onMouseEnter={e => { if (!isActive) { e.currentTarget.style.background='var(--list-hover-bg)' } }}
        onMouseLeave={e => { if (!isActive) { e.currentTarget.style.background='transparent' } }}>
        <div style={{ position:'relative', flexShrink:0 }}>
          <Icon
            size={15}
            color={isActive ? 'var(--accent)' : it.color}
            strokeWidth={isActive ? 2.2 : 1.8}
          />
          {it.badge > 0 && (
            <span style={{ position:'absolute', top:-4, right:-5,
              minWidth:14, height:14, borderRadius:7, padding:'0 3px',
              background:'#2455a4', border:'1.5px solid var(--sidebar-act,#19172d)',
              color:'#fff', fontSize:9, fontWeight:700,
              display:'flex', alignItems:'center', justifyContent:'center', lineHeight:1 }}>
              {it.badge}
            </span>
          )}
        </div>
        <span style={{ flex:1, fontSize:13, fontWeight: isActive ? 600 : 400,
          color: isActive ? 'var(--accent)' : 'rgba(255,255,255,0.72)' }}>
          {it.label}
        </span>
        <span style={{ fontSize:12, fontWeight: isActive ? 700 : 600, minWidth:18, textAlign:'right',
          color: isActive ? 'var(--accent)' : (it.color.startsWith('rgba') ? 'rgba(255,255,255,0.40)' : it.color) }}>
          {it.count}
        </span>
      </div>
    )
  }

  return (
    <>
      <div className="at-lhead">
        <div className="at-lhrow">
          <span className="at-ltitle">초대</span>
        </div>
      </div>
      <div className="at-clist">
        {loading ? (
          <div style={{ padding:30, textAlign:'center', color:'rgba(255,255,255,0.30)', fontSize:12 }}>로딩 중...</div>
        ) : (
          <>
            {/* 발송구분 */}
            {DIR_ITEMS.map(it => <Row key={it.key} it={it} />)}
            {/* 섹션 구분선 */}
            <div style={{ height:'0.5px', background:'rgba(255,255,255,0.12)', margin:'6px 14px' }} />
            {/* 상태별 */}
            {STATUS_ITEMS.map(it => <Row key={it.key} it={it} />)}
          </>
        )}
      </div>
    </>
  )
}


function SearchSubNav({ onMobileSelectPanel = null }) {
  const [activeKey, setActiveKey] = useState('all')
  const [counts, setCounts]       = useState({ all:0, messages:0, notes:0, memos:0, files:0 })

  useEffect(() => {
    const onTabChange = (e) => setActiveKey(e.detail?.tab || 'all')
    const onCounts    = (e) => { if (e.detail) setCounts(e.detail) }
    window.addEventListener('at:search:tab',    onTabChange)
    window.addEventListener('at:search:counts', onCounts)

    // 마운트 시 SearchAllPanel에 현재 카운트 요청
    window.dispatchEvent(new CustomEvent('at:search:request-counts'))

    return () => {
      window.removeEventListener('at:search:tab',    onTabChange)
      window.removeEventListener('at:search:counts', onCounts)
    }
  }, [])

  const ITEMS = [
    {
      key:'all', label:'전체 결과', color:'var(--accent)',
      icon: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>,
    },
    {
      key:'messages', label:'채팅 메시지', color:'#378ADD',
      icon: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>,
    },
    {
      key:'notes', label:'쪽지', color:'#BA7517',
      icon: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>,
    },
    {
      key:'memos', label:'메모', color:'#639922',
      icon: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>,
    },
    {
      key:'files', label:'파일', color:'#7a4aaa',
      icon: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>,
    },
  ]

  const handleClick = (key) => {
    setActiveKey(key)
    window.dispatchEvent(new CustomEvent('at:search:select', { detail: { tab: key } }))
    onMobileSelectPanel?.()   // [MOBILE] 카테고리 선택 → 검색 결과 main 전환
  }

  return (
    <>
      <div className="at-lhead">
        <div className="at-lhrow"><span className="at-ltitle">통합검색</span></div>
      </div>
      <div className="at-clist">
        <div style={{ padding:'6px 14px 4px', fontSize:10, fontWeight:700, color:'var(--text-4)',
          letterSpacing:'.6px', textTransform:'uppercase' }}>검색 범위</div>
        {ITEMS.map(({ key, color, label, icon }) => {
          const isActive = activeKey === key
          const cnt = counts[key] || 0
          return (
            <div key={key}
              onClick={() => handleClick(key)}
              style={{
                display:'flex', alignItems:'center', gap:9, padding:'9px 14px',
                cursor:'pointer', transition:'background .12s',
                background: isActive ? 'var(--accent-light)' : 'transparent',
                borderRadius:6, margin:'1px 6px',
              }}
              onMouseEnter={e => { if (!isActive) e.currentTarget.style.background = 'var(--list-hover-bg)' }}
              onMouseLeave={e => { if (!isActive) e.currentTarget.style.background = 'transparent' }}>
              <span style={{ color: isActive ? 'var(--accent)' : color, flexShrink:0, display:'flex' }}>
                {icon}
              </span>
              <span style={{ fontSize:13, color: isActive ? 'var(--accent)' : 'var(--text-2)', fontWeight: isActive ? 700 : 400, flex:1 }}>
                {label}
              </span>
              <span style={{
                fontSize:11, fontWeight:600,
                color: isActive ? 'var(--accent)' : 'var(--text-2)',
                marginLeft:'auto', flexShrink:0,
              }}>
                {cnt}
              </span>
            </div>
          )
        })}
      </div>
    </>
  )
}


export default function Sidebar({
  onSelectRoom, onNewDirect, onNewGroup, onStartDirect, onExternalInvite, onErpInvite,
  onSettings, onMemo, onNote, noteUnread, noteRefresh = 0,
  isAdmin, onInvite, inviteCount: inviteCountProp = 0,
  onNotice, onHelp, onSearch, videoParticipants = {}, videoCallTypes = {},
  onRespondDirect, onAcceptInvite, onCallAccept,
  onMenuChange,
  activeMenuProp = null,
  onMobileSelectPanel = null,
  // [v2 모바일 패치] MobileTabBar 클릭 시 ChatPage 가 showSidebar 컨트롤
  onMobileTabClick = null,
  // [NEW 2026-04-24] 알림 일괄 토글 (설정 아래 단축 아이콘)
  settings = null,
  onSettingsUpdate = null,
}) {
  // [PERF] 자주 변경되는 unread selector 분리
  const user                  = useStore(s => s.user)
  const logout                = useStore(s => s.logout)
  const [wsStatus, setWsStatus] = useState('connected')
  useEffect(() => {
    const handler = (e) => setWsStatus(e.detail?.status || 'reconnecting')
    window.addEventListener('at:ws:status', handler)
    return () => window.removeEventListener('at:ws:status', handler)
  }, [])
  const wsDotColor = wsStatus === 'connected' ? '#16A34A' : wsStatus === 'reconnecting' ? '#D97706' : '#DC2626'
  const wsDotTitle = wsStatus === 'connected' ? '서버 연결됨' : wsStatus === 'reconnecting' ? '재연결 중...' : '서버 연결 끊김'
  const pendingInvitations    = useStore(s => s.pendingInvitations)
  const pendingDirectRequests = useStore(s => s.pendingDirectRequests)
  const navRooms              = useStore(s => s.rooms)
  const navUnread             = useStore(s => s.unread)
  const navUsers              = useStore(s => s.users)
  // [v2 PATCH] 안 읽은 공지 카운트
  const unreadNoticeCount     = useStore(s => s.unreadNoticeCount || 0)
  // ── 반응형 ──
  const { isMobile, isTablet } = useBreakpoint()
  // 배지: prop + store 실시간 합산
  // [FIX 2026-05-21] prop만 사용 — store 중복 합산 제거
  const inviteCount = inviteCountProp
  // 채팅 메뉴 뱃지: unread 메시지 + pending 1:1 요청 + 그룹 초대
  // [버그수정] pending 대화 요청(pendingDirectRequests)을 채팅 배지에 포함
  // [버그수정] 그룹 초대(pendingInvitations)도 채팅 배지에 포함 — 모바일 badges.chat과 동일하게
  const _unreadMsgCount = navUnread ? Array.from(navUnread.values()).reduce((a, b) => a + b, 0) : 0
  const _pendingReqCount = pendingDirectRequests?.length || 0
  const _pendingInviteCount = (navRooms||[]).filter(r => r._invitePending).length
  const _invitedNewCount  = (navRooms||[]).filter(r => r._invitedNew).length
  // [FIX] pending_sent 방 중 unread 있는 것도 채팅 뱃지에 포함
  const _pendingSentCount = (navRooms||[]).filter(r =>
    r.type === 'direct' && r.status === 'pending_sent' &&
    (navUnread instanceof Map ? (navUnread.get(r.id)||0) : 0) > 0
  ).length
  // [FIX] 채팅 메뉴 배지 + 안읽음 버튼: 총 안읽은 메시지 수 기준
  const chatUnreadTotal = _unreadMsgCount + _pendingReqCount
  // 안읽음 버튼용 총 카운트 (pending 포함)
  const unreadMsgTotal  = _unreadMsgCount + _pendingReqCount
  const isGuest    = Number(user?.memberType) === 9 || user?.accountType === 'guest'
  const [activeMenu,    setActiveMenu]    = useState('chat')
  const [sharedQ,       setSharedQ]       = useState('')   // 채팅·주소록 검색어 공유
  // [NEW 2026-04-24] 신규 파트너 가입 배지 — 주소록 탭 열람 시 리셋
  const [newPartnerCount, setNewPartnerCount] = useState(0)
  // [FIX 2026-06-10] 좌측 레일 '주소록' 알림뱃지 = 신규 미확인 협업 연락처 수
  //   연락처 행 N 뱃지(isNewFriend)와 동일 기준. seen/hidden 변경 시 재계산되도록 tick 구독.
  const [contactSeenTick,   setContactSeenTick]   = useState(0)
  const [contactHiddenTick, setContactHiddenTick] = useState(0)
  useEffect(() => {
    const onSeen   = () => setContactSeenTick(t => t + 1)
    const onHidden = () => setContactHiddenTick(t => t + 1)
    window.addEventListener(SEEN_CONTACTS_EVENT,   onSeen)
    window.addEventListener(HIDDEN_CONTACTS_EVENT, onHidden)
    return () => {
      window.removeEventListener(SEEN_CONTACTS_EVENT,   onSeen)
      window.removeEventListener(HIDDEN_CONTACTS_EVENT, onHidden)
    }
  }, [])
  const railContactBadge = useMemo(
    () => computeNewCollabIds(navUsers, navRooms, user).size,
    [navUsers, navRooms, user, contactSeenTick, contactHiddenTick]
  )


// [v2 PATCH 2026-04-27] 초기 안 읽은 공지 카운트 + OS 알림 권한 + 클릭 핸들러
  // [FIX 2026-05-21] 의존성 [] 고정 — onNotice 인라인 함수로 인한 무한루프 방지
  const onNoticeRef = useRef(onNotice)
  useEffect(() => { onNoticeRef.current = onNotice }, [onNotice])

  useEffect(() => {
    let cancelled = false
    // 1) 초기 카운트 (REST) — 한 번만 실행
    const token = useStore.getState().token
    if (token) {
      fetch('/talk/api/notices/unread-count', {
        headers: { Authorization: `Bearer ${token}` }
      })
        .then(r => r.ok ? r.json() : null)
        .then(d => {
          if (cancelled || !d) return
          useStore.setState({ unreadNoticeCount: d.count || 0 })
        })
        .catch(() => {})
    }
    // 2) OS 알림 권한 요청 (한 번만)
    if (typeof window !== 'undefined' && 'Notification' in window
        && Notification.permission === 'default') {
      try { Notification.requestPermission().catch(() => {}) } catch (_) {}
    }
    // 3) OS 알림 클릭 → ref를 통해 최신 onNotice 호출
    const onOpenNoticeModal = () => onNoticeRef.current?.()
    window.addEventListener('open-notice-modal', onOpenNoticeModal)

    // [FIX 2026-05-21] 공지 읽음 이벤트 → store 직접 업데이트 (무한루프 없이)
    const onNoticeRead = (e) => {
      if (e.detail?.count !== undefined) {
        useStore.setState({ unreadNoticeCount: e.detail.count })
      }
    }
    window.addEventListener('at:notice:read', onNoticeRead)
    return () => {
      cancelled = true
      window.removeEventListener('open-notice-modal', onOpenNoticeModal)
      window.removeEventListener('at:notice:read', onNoticeRead)
    }
  }, [])  // 의존성 빈 배열 — 마운트 시 1회만 실행

  // 신규 친구 추가 ID 세트 — 카드별 NEW 뱃지용
  const [newFriendIds, setNewFriendIds] = useState(() => new Set())

  // 친구 추가 → 탭 뱃지 +1
  useEffect(() => {
    const handlePartner = e => setNewPartnerCount(c => c + 1)
    const handleInvite  = e => { if (e?.detail?.inviteSuccess) setNewPartnerCount(c => c + 1) }
    const handleAccepted = e => {
      const uid = e?.detail?.userId
      if (!uid) return
      setNewFriendIds(prev => new Set([...prev, String(uid)]))
      setNewPartnerCount(c => c + 1)
    }
    // 프로필 클릭 or 채팅 열기 → 탭 뱃지 -1 (0 이하 방지)
    const handleClear = e => {
      const uid = e?.detail?.userId
      if (!uid) return
      setNewFriendIds(prev => {
        if (!prev.has(String(uid))) return prev
        const next = new Set(prev)
        next.delete(String(uid))
        return next
      })
      setNewPartnerCount(c => Math.max(0, c - 1))
    }
    window.addEventListener('_partnerJoined',    handlePartner)
    window.addEventListener('at:contacts:refresh', handleInvite)
    window.addEventListener('_contactAccepted',  handleAccepted)
    window.addEventListener('_clearContactBadge', handleClear)
    return () => {
      window.removeEventListener('_partnerJoined',    handlePartner)
      window.removeEventListener('at:contacts:refresh', handleInvite)
      window.removeEventListener('_contactAccepted',  handleAccepted)
      window.removeEventListener('_clearContactBadge', handleClear)
    }
  }, [])

  // 주소록 N 뱃지 카운트: useMemo로 실시간 계산 (useEffect 초기화 문제 해결)
  // [FIX] 외부 prop(모바일 하단 탭)이 바뀌면 내부 activeMenu 동기화
  useEffect(() => {
    if (activeMenuProp && activeMenuProp !== activeMenu) {
      setActiveMenu(activeMenuProp)
    }
  }, [activeMenuProp])
  const [noteBox,       setNoteBox]       = useState('inbox')
  const [memoFolderTag, setMemoFolderTag] = useState(null)
  const [profileDdOpen, setProfileDdOpen] = useState(false)
  const profileRef = useRef(null)
  // [v2 신규] 프로필 팝업 / 더보기 모달
  const [showProfilePopup, setShowProfilePopup] = useState(false)
  const [showBlockedModal, setShowBlockedModal] = useState(false)
  const [profileAnchor,    setProfileAnchor]    = useState(null)

  /* 프로필 드롭다운 외부 클릭 시 닫기 */
  useEffect(() => {
    if (!profileDdOpen) return
    const h = e => { if (profileRef.current && !profileRef.current.contains(e.target)) setProfileDdOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [profileDdOpen])

  /* [v2 시안 적용] 사이드바 단순화: 주소록/채팅/쪽지 + 더보기 */
  // [FIX 복구] 통화 진행 중 상태 — 채팅 아이콘 빨간 펄스 표시
  const activeCallRoomId = useStore(s => s.activeCallRoomId)
  const isInCall = !!activeCallRoomId

  // [NEW] 사이드바 하단 수신 알림카드
  const pendingInvite = useStore(s => s.pendingInvite)
  const ws            = useStore(s => s.ws)
  const myId          = useStore(s => s.user?.id)

  // [NEW 2026-06-27] 대화방을 통해 통화 입장(activeCallRoomId 세팅) 시, 같은 방의 기존 수신
  //   알림배너(pendingInvite)를 정리 — 카드 수락이 아닌 대화방 경유 입장에서도 카드 잔존 방지.
  useEffect(() => {
    if (activeCallRoomId && pendingInvite && pendingInvite.roomId === activeCallRoomId) {
      console.log('[🔔배너디버그] ❌ MainSidebar가 pendingInvite 제거 — activeCallRoomId===초대방 (그 방 통화중 간주)', { roomId: pendingInvite.roomId, activeCallRoomId })
      useStore.setState({ pendingInvite: null })
    }
  }, [activeCallRoomId, pendingInvite])
  const [micChoice,   setMicChoice]   = useState(false)
  const callTimerRef  = useRef(null)
  const ringtone      = useRingtone()

  // 수신 알림 타임아웃 (30초)
  useEffect(() => {
    if (callTimerRef.current) { clearTimeout(callTimerRef.current); callTimerRef.current = null }
    // [FIX] 수락 후 _autoAccept 세팅 시 ringtone 재시작 방지 — 가장 먼저 체크
    if (!pendingInvite || pendingInvite.senderId === myId || pendingInvite._autoAccept) {
      ringtone.stop()
      return
    }
    ringtone.startIncoming()
    callTimerRef.current = setTimeout(() => {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'video_signal', roomId: pendingInvite.roomId,
          event: 'no_answer', to: pendingInvite.senderId,
          callType: pendingInvite.callType,
          ...(pendingInvite.callType === 'lecture' ? { targetUserId: myId } : {}),
        }))
      }
      useStore.setState(s => ({
        pendingInvite: null,
        rooms: (s.rooms||[]).map(r => r.id === pendingInvite.roomId ? { ...r, _callPending: null } : r),
      }))
      ringtone.stop()
    }, 30000)
    return () => { if (callTimerRef.current) clearTimeout(callTimerRef.current) }
  }, [pendingInvite, ws, myId, ringtone])

  // [FIX 케이스2] pendingInvite 최신값 ref — 클로저 캡처 문제 방지
  const pendingInviteRef = useRef(null)
  pendingInviteRef.current = pendingInvite

  // 수락 핸들러
  const handleCallAccept = async () => {
    const inv = pendingInviteRef.current
    if (!inv) return
    const { callType, roomId, senderId, micPolicy } = inv
    // pendingInvite 로컬 변수를 inv로 통일
    const pendingInvite = inv
    if (callTimerRef.current) { clearTimeout(callTimerRef.current); callTimerRef.current = null }
    ringtone.stop()

    let acceptedRoom = null
    if (callType === 'lecture') {
      const micOnAccept = micPolicy === 'force_on' || (micPolicy === 'user_choice' && micChoice)
      window._lectureInitialMic = micOnAccept
      try {
        const res = await http.put(`/rooms/${roomId}/accept`)
        acceptedRoom = res?.data || null
        if (acceptedRoom?.id) {
          useStore.setState(s => {
            const existing = (s.rooms||[]).find(r => r.id === acceptedRoom.id)
            return { rooms: existing
              ? (s.rooms||[]).map(r => r.id === acceptedRoom.id ? { ...r, ...acceptedRoom } : r)
              : [...(s.rooms||[]), acceptedRoom] }
          })
        }
      } catch(e) {}
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type:'video_signal', roomId, event:'call_accept',
          from: myId, to: senderId, targetUserId: myId, callType:'lecture' }))
      }
    }

    // [FIX] 음성/영상 통화 수락 — call_accept 송신 (기존: lecture 만 보내 발신자(Flutter)에게
    //   수락이 전달되지 않아 그룹/협업방 통화 '수락 처리 안 됨' 버그). GlobalCallInviteBanner.onAccept 와 동일.
    if (callType !== 'lecture' && ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'video_signal', roomId, event: 'call_accept',
        from: myId, to: senderId, callType: callType || 'voice',
      }))
    }

    useStore.setState(s => {
      const exists = (s.openWindows||[]).some(w => w.id === roomId)
      const room   = (s.rooms||[]).find(r => r.id === roomId) || acceptedRoom
      const next   = { pendingInvite: { ...pendingInvite, _autoAccept: true } }
      if (!exists && room) {
        next.openWindows  = [...(s.openWindows||[]), { id: roomId, room }]
        next.focusedWindow = roomId
      }
      return next
    })

    // [FIX] 음성/영상 통화 UI 즉시 오픈 (기존: lecture 만 처리돼 통화창이 안 떴음)
    if (callType !== 'lecture') {
      // [FIX 2026-06-12] 그룹 음성 수락 → 그룹 통화창(VideoCallModal audio). 1:1 음성은 VoiceCallOverlay.
      const _accRoom = (useStore.getState().rooms || []).find(r => r.id === roomId) || acceptedRoom
      const _isGroupVoice = callType === 'voice' && _accRoom?.type === 'group'
      if (_isGroupVoice) {
        useStore.setState({ activeCallRoomId: roomId, pendingInvite: null })
        window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: 'voice' } }))
      } else {
        useStore.setState({
          voiceCallOpen:   callType !== 'video',
          voiceExpanded:   callType !== 'video',
          videoCallOpen:   callType === 'video',
          videoCallInline: callType === 'video',
          activeCallRoomId: roomId,
          pendingInvite:   null,
        })
        if (callType === 'video') {
          window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType } }))
        }
      }
    }
  }

  // 거절 핸들러
  const handleCallReject = () => {
    const inv = pendingInviteRef.current
    if (!inv) return
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'video_signal', roomId: inv.roomId,
        event: 'call_reject', from: myId,
        fromName: useStore.getState().user?.username || '상대방',
        to: inv.senderId, callType: inv.callType,
        ...(inv.callType === 'lecture' ? { targetUserId: myId } : {}),
      }))
    }
    if (callTimerRef.current) { clearTimeout(callTimerRef.current); callTimerRef.current = null }
    ringtone.stop()
    useStore.setState(s => ({
      pendingInvite: null,
      rooms: (s.rooms||[]).map(r => r.id === inv.roomId ? { ...r, _callPending: null } : r),
    }))
  }

  // [NEW] 레일 쪽지 뱃지 = 받은 미읽음 + 파트너 초대 미응답('초대 받은함')
  //   [경고] 파트너(2)/1회성 게스트(9) 요청만 센다. 사내·협업 직원의 1:1 요청은
  //   주소록 뱃지(railContactBadge) 소관이라 여기 더하면 이중 카운트가 된다.
  const partnerInvitePending = useStore(st =>
    (st.pendingDirectRequests || []).filter(r => {
      const u = (st.users || []).find(x => x.id === (r.requester_id ?? r.requesterId))
      const mt = Number(u?.memberType ?? r.memberType ?? 0)
      return mt === 2 || mt === 9
    }).length
  )
  const noteRailBadge = (noteUnread || 0) + partnerInvitePending

  // [FIX 2026-06-18] 비회원(1회성 게스트, member_type=9) — 채팅만. 주소록/쪽지/공지 레일 숨김
  const MENUS = isGuest ? [
    { key:'chat',     label:'채팅',  icon: MessageCircle, badge: chatUnreadTotal, badgeColor:'#dc2626' },
  ] : [
    { key:'contacts', label:'주소록', icon: Users,         badge: railContactBadge, badgeColor:'#dc2626' },
    { key:'chat',     label:'채팅',  icon: MessageCircle, badge: chatUnreadTotal, badgeColor:'#dc2626' },
    { key:'note',     label:'쪽지',  icon: Mail,          badge: noteRailBadge },
    null,
    { key:'notice',   label:'공지',   icon: Megaphone,      badge: unreadNoticeCount, badgeColor:'#dc2626' },
    // 기존 search/blocked/settings 는 더보기 메뉴 또는 환경설정 모달로 이동됨
  ]

  const handleNoteOpen = (opts = {}) => onNote?.(opts)
  const handleMemoOpen = (opts = {}) => onMemo?.(opts)

  /* 연락처 쪽지 보내기: 수신자 자동입력 후 NoteModal compose */
  const handleContactSendNote = (targetUser) => {
    onNote?.({ compose: true, receiverId: targetUser.id, receiverName: getDisplayName(targetUser) })
  }

  return (
    <>
      {/* ════ 아이콘 사이드바 ════ */}
      <aside className="at-sb" style={isMobile ? { display:'none' } : undefined}>
        <div className="at-logo" onClick={() => onHelp?.()}
          title="엣셋톡(assetTalk) 사용 안내"
          style={{ cursor:'pointer', transition:'opacity .15s', background:'transparent' }}
          onMouseEnter={e => e.currentTarget.style.opacity = '0.75'}
          onMouseLeave={e => e.currentTarget.style.opacity = '1'}>
          {/* [UPDATED 2026-04-24] assetTalk 브랜드 로고 이미지 — 클릭 시 도움말 열기
              BASE_URL 사용 — Vite base='/talk/' 반영 (웹: /talk/logo-64.png, 앱: /logo-64.png) */}
          <img src={`${import.meta.env.BASE_URL}menu_logo.png`} alt="assetTalk"
            style={{ width:44, height:44, borderRadius:10, display:'block', objectFit:'cover' }} />
        </div>
        <div className="at-navs">
          {MENUS.map((m, i) => {
            if (!m) return <div key={`d${i}`} className="at-divider" style={{ alignSelf:'center', marginLeft:'auto', marginRight:'auto' }} />
            const Icon = m.icon
            return (
              <div key={m.key}
                className={`at-nv${activeMenu === m.key ? ' active' : ''}`}
                onClick={() => {
                  if (m.key === 'settings') { onSettings?.(); return }
                  if (m.key === 'help')     { onHelp?.();     return }
                  if (m.key === 'notice')   { setActiveMenu('notice'); onNoticeRef.current?.(); onMenuChange?.('notice'); return }
                  setActiveMenu(m.key); onMenuChange?.(m.key)
                }}
                title={m.label}
                style={{
                  ...(m.key === 'blocked'  ? { color: activeMenu === 'blocked' ? '#cc5500' : '#8a6a5a' } : {}),
                  ...(m.key === 'settings' ? { color: 'var(--text-3)' } : {}),
                  ...(m.key === 'help'     ? { color: 'var(--text-3)' } : {}),
                  ...(isMobile ? { width:'38px', height:'38px', borderRadius:'8px', gap:'2px' } : {}),
                }}>
                <div style={{ position:'relative', display:'flex', alignItems:'center', justifyContent:'center' }}>
                  <Icon size={isMobile ? 20 : 20}
                    style={ isInCall && m.key === 'chat' ? { color:'#ef4444', animation:'callpulse 1.2s ease-in-out infinite' } : {} }
                  />
                  {isInCall && m.key === 'chat' && (
                    <span style={{
                      position:'absolute', top:-3, right:-3,
                      width:8, height:8, borderRadius:'50%',
                      background:'#ef4444',
                      animation:'callpulse 1.2s ease-in-out infinite',
                      boxShadow:'0 0 0 2px var(--sidebar-bg)',
                    }}/>
                  )}
                </div>
                <span className="at-nl" style={isMobile ? { fontSize:'9px' } : {}}>{m.label}</span>
                {m.badge > 0 && (
                  <span className="at-nv-badge" style={m.badgeColor ? { background: m.badgeColor, borderColor: m.badgeColor } : {}}>{m.badge > 99 ? '99+' : m.badge}</span>
                )}
              </div>
            )
          })}

        </div>

        {/* ════ 하단: 관리자 + 프로필 드롭다운 ════ */}
        {/* [FIX] position:relative를 at-nav-bot 전체에 적용 → 드롭다운이 사이드바 우측 정확히 표시 */}
        <div className="at-nav-bot" style={{ position:'relative' }} ref={profileRef}>
          {isAdmin && (
            <div className="at-nv" onClick={() => window.location.href = '/talk/sysadmin'} title="관리자 콘솔">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
              </svg>
              <span className="at-nl">관리</span>
            </div>
          )}

          {/* [v2 시안] 알림 on/off 토글 (프로필 위) — 환경설정 알림과 동기화 */}
          {settings && onSettingsUpdate && (() => {
            // 4개 핵심 알림이 모두 ON이면 활성, 하나라도 OFF면 무음
            const isNotifOn = (
              settings.soundOn !== false &&
              settings.pushOn !== false &&
              settings.messageNotify !== false &&
              settings.noteNotify !== false
            )
            const toggle = () => {
              if (isNotifOn) {
                // 방해 금지 모드 진입 — 4개 항목 일괄 OFF
                onSettingsUpdate({
                  soundOn: false,
                  pushOn: false,
                  messageNotify: false,
                  noteNotify: false,
                })
              } else {
                // 모든 항목 ON 복구
                onSettingsUpdate({
                  soundOn: true,
                  pushOn: true,
                  messageNotify: true,
                  noteNotify: true,
                })
              }
            }
            return (
              <>
                <div className="at-divider" />
                <div className="at-nv" onClick={toggle}
                  title={isNotifOn ? '알림 켜짐 — 클릭하여 무음 설정' : '알림 무음 — 클릭하여 복구'}
                  style={{
                    color: isNotifOn ? 'var(--text-3)' : '#9ca3af',
                    cursor: 'pointer',
                    ...(isMobile ? { width:'38px', height:'38px', borderRadius:'8px', gap:'2px' } : {}),
                  }}>
                  {isNotifOn ? (
                    <svg width={isMobile ? 20 : 20} height={isMobile ? 20 : 20}
                      viewBox="0 0 24 24" fill="none" stroke="currentColor"
                      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
                      <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                    </svg>
                  ) : (
                    // 무음: 회색 벨 + 대각선 빗금
                    <svg width={isMobile ? 20 : 20} height={isMobile ? 20 : 20}
                      viewBox="0 0 24 24" fill="none" stroke="currentColor"
                      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                      <path d="M18.63 13A17.89 17.89 0 0 1 18 8"/>
                      <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/>
                      <path d="M18 8a6 6 0 0 0-9.33-5"/>
                      <line x1="1" y1="1" x2="23" y2="23"/>
                    </svg>
                  )}
                  <span className="at-nl" style={isMobile ? { fontSize:'9px' } : {}}>
                    {isNotifOn ? '알림' : '무음'}
                  </span>
                </div>
              </>
            )
          })()}

          {/* [v2 시안] 프로필 아바타 클릭 → ProfileMenuPopup */}
          <div
            className="at-uav"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              setProfileAnchor({
                x: rect.right + 6,
                y: rect.top,
                bottom: rect.bottom,
              })
              setShowProfilePopup(true)
            }}
            title={getDisplayName(user)}
            style={{ cursor:'pointer', position: 'relative' }}>
            <Avatar user={user} size={8} rounded="full" />
            <span className="pip" />
          </div>

          {/* [v2 시안] 기존 프로필 드롭다운은 ProfileMenuPopup 으로 대체 */}

        </div>

        {/* 서버 상태 점 — 사이드바 하단 */}
        <div style={{ padding: '0 0 10px', display:'flex', justifyContent:'center' }}>
          <div
            title={wsDotTitle}
            style={{
              width: 7, height: 7, borderRadius: '50%',
              background: wsDotColor,
              boxShadow: `0 0 5px ${wsDotColor}99`,
              transition: 'background 0.4s',
              cursor: 'default',
            }}
          />
        </div>
      </aside>

      {/* ════ 콘텐츠 패널 — note/memo/search는 메인 영역 풀페이지로 렌더하므로 패널 숨김 ════ */}
      <div className="at-list" style={
        isMobile
          ? { position:"relative", width:"100%", maxWidth:"100%", flex:1, height:"100%", bottom:"auto", top:"auto", left:"auto", right:"auto", zIndex:"auto", paddingBottom:"calc(52px + env(safe-area-inset-bottom, 0px))" }
          : isTablet
          ? { width:200, maxWidth:200 }
          : undefined
      }>
        {/* ChatPanel — display:none 으로 숨김 처리 (unmount 방지 → 배지/state 유지) */}
        <div style={{ display: activeMenu === 'chat' ? 'contents' : 'none' }}>
          <ChatPanel
            onSelectRoom={onSelectRoom}
            onNewDirect={onNewDirect}
            onNewGroup={onNewGroup}
            onExternalInvite={onExternalInvite}
            isGuest={isGuest}
            videoParticipants={videoParticipants}
            videoCallTypes={videoCallTypes}
            sharedQ={sharedQ}
            onSharedQChange={setSharedQ}
            onRespondDirect={onRespondDirect}
            onAcceptInvite={onAcceptInvite}
            onCallAccept={onCallAccept}
          />
        </div>
        {activeMenu === 'contacts' && !isGuest && (
          <ContactsPanel
            onStartDirect={onStartDirect || onNewDirect}
            onSendNote={handleContactSendNote}
            sharedQ={sharedQ}
            onSharedQChange={setSharedQ}
            onExternalInvite={onExternalInvite}
            onErpInvite={onErpInvite}
            newCollabBadge={railContactBadge}
          />
        )}
        {activeMenu === 'notif' && (
          <NotifPanel
            onRespondDirect={onRespondDirect}
            onAcceptInvite={onAcceptInvite}
          />
        )}

        {activeMenu === 'note' && (
          <NoteSubNav
            noteBox={noteBox}
            onNoteBox={(box) => {
              setNoteBox(box)
              onNote?.({ box })
              onMobileSelectPanel?.()   // [MOBILE] 폴더 선택 → main 전환
            }}
            noteUnread={noteUnread}
            onCompose={(opts) => {
              handleNoteOpen(opts)
              onMobileSelectPanel?.()   // [MOBILE] 쪽지 쓰기 → main 전환
            }}
            noteRefresh={noteRefresh}
            onBoxRefresh={() => onNote?.({ box: noteBox, forceRefresh: true })}
          />
        )}
        {activeMenu === 'memo' && (
          <MemoSubNav
            onCompose={(opts) => {
              handleMemoOpen(opts)
              onMobileSelectPanel?.()   // [MOBILE] 메모 추가 → main 전환
            }}
            activeFolderTag={memoFolderTag}
            onFolderClick={(tag) => {
              setMemoFolderTag(tag)
              onMemo?.({ folderTag: tag })
              onMobileSelectPanel?.()   // [MOBILE] 폴더 선택 → main 전환
            }}
          />
        )}
        {activeMenu === 'search' && (
          <SearchSubNav onMobileSelectPanel={onMobileSelectPanel} />
        )}
        {/* [2026-05-21] 공지 — 사이드바 패널에 목록, 메인 영역에 상세 */}
        {activeMenu === 'notice' && (
          <NoticeSubNav unreadCount={unreadNoticeCount} />
        )}
        {/* [2026-05-21] 초대 패널 — InviteSubNav (쪽지 레이아웃 동일) */}
        {activeMenu === 'invites' && (
          <InviteSubNav inviteCount={inviteCount} onSelectPanel={onMobileSelectPanel} />
        )}

        {/* [NEW] 수신 알림카드 — 영상통화/원격강의/음성통화 */}
        {/* [FIX 2026-06-29] 기존엔 .at-list 하단 고정이라 강의/통화창(z-index 9999~99999) 뒤에 깔려
            '강의 초대 배너 안 뜸'. → document.body 로 포탈 + position:fixed + 최상위 z-index 로
            어떤 창 위에서도 우상단에 뜨도록 변경(플러터 전역 오버레이와 동일 효과). 링톤·타이머·
            수락/거절 로직은 그대로(단일 소스). */}
        {pendingInvite && pendingInvite.senderId !== myId && typeof document !== 'undefined' && (() => {
          const ct = pendingInvite.callType
          console.log('[🔔배너디버그] ✅ pendingInvite 카드 렌더됨', { roomId: pendingInvite.roomId, callType: ct, senderName: pendingInvite.senderName })
          const isLecture = ct === 'lecture'
          const isVoice   = ct === 'voice'
          const accentColor = isLecture ? '#0f766e' : isVoice ? '#2563eb' : '#7c3aed'
          // [CHANGE 2026-07-01] 배너 문구: 통화='통화방에 초대하였습니다', 강의='강의방에 초대하였습니다'
          const callLabel   = isLecture ? '강의방에 초대하였습니다' : '통화방에 초대하였습니다'
          const acceptLabel = isLecture ? '강의입장' : '통화'
          return createPortal((
            <div style={{
              // [CHANGE 2026-06-30] 좌측 네비 레일(≈64px) 오른쪽 '채팅 목록' 영역 안으로,
              //   좌/우 12px 여백. 모바일은 하단 전체폭(좌우 12px).
              position: 'fixed', bottom: 16, zIndex: 2147483000,
              left: isMobile ? 12 : 76,
              width: isMobile ? 'calc(100vw - 24px)' : 'calc(var(--list-width, 280px) - 24px)',
              maxWidth: 'calc(100vw - 88px)',
              boxShadow: '0 8px 28px rgba(0,0,0,0.28)',
              background: 'var(--bg-surface)',
              borderLeft: `3px solid ${accentColor}`,
              border: `0.5px solid ${accentColor}44`,
              borderRadius: 9, padding: '9px 11px',
              display: 'flex', flexDirection: 'column', gap: 7,
            }}>
              <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                <div style={{
                  width:36, height:36, borderRadius:'50%', flexShrink:0,
                  background:`${accentColor}22`,
                  display:'flex', alignItems:'center', justifyContent:'center',
                }}>
                  {isLecture ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={accentColor} strokeWidth="2" strokeLinecap="round">
                      <rect x="2" y="3" width="20" height="14" rx="2"/><line x1="2" y1="8" x2="22" y2="8"/>
                      <path d="M8 21h8M12 17v4"/>
                    </svg>
                  ) : isVoice ? (
                    <svg width="16" height="16" viewBox="0 0 20 20" fill={accentColor}>
                      <path d="M3 4a2 2 0 012-2h1.5l2 4.5-2 1.5a9 9 0 004.5 4.5L12.5 11l4.5 2V15a2 2 0 01-2 2C7 17 3 11.5 3 4z"/>
                    </svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 20 20" fill={accentColor}>
                      {/* [CHANGE 2026-07-01] 통화 초대 아이콘: 카메라 → 전화 (음성/영상 공통 '통화') */}
                      <path d="M3 4a2 2 0 012-2h1.5l2 4.5-2 1.5a9 9 0 004.5 4.5L12.5 11l4.5 2V15a2 2 0 01-2 2C7 17 3 11.5 3 4z"/>
                    </svg>
                  )}
                </div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:12, fontWeight:600, color:'var(--text-1)',
                    overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                    {/* [CHANGE 2026-06-30] 제목 = 채팅방명 우선(없으면 발신자명) */}
                    {pendingInvite.roomName || pendingInvite.senderName}
                  </div>
                  <div style={{ fontSize:10.5, color:accentColor, display:'flex', alignItems:'center', gap:4, marginTop:1 }}>
                    <span style={{ display:'inline-block', width:6, height:6, borderRadius:'50%',
                      background:accentColor, animation:'atpulse 1.2s ease-in-out infinite', flexShrink:0 }}/>
                    {callLabel}
                  </div>
                </div>
              </div>
              <div style={{ display:'flex', gap:6 }}>
                <button onClick={handleCallReject} style={{
                  flex:1, padding:'6px 0', borderRadius:7,
                  border:'0.5px solid rgba(239,68,68,0.4)',
                  background:'rgba(239,68,68,0.08)', color:'#ef4444',
                  fontSize:11.5, cursor:'pointer', fontFamily:'inherit',
                }}>{isLecture ? '닫기' : '거절'}</button>
                <button onClick={handleCallAccept} style={{
                  flex:2, padding:'6px 0', borderRadius:7,
                  border:'none', background:accentColor,
                  color:'#fff', fontSize:11.5, fontWeight:600,
                  cursor:'pointer', fontFamily:'inherit',
                }}>{acceptLabel}</button>
              </div>
            </div>
          ), document.body)
        })()}
      </div>

      {/* [v2 시안] 프로필 팝업 메뉴 */}
      <ProfileMenuPopup
        open={showProfilePopup}
        anchor={profileAnchor}
        onClose={() => setShowProfilePopup(false)}
        onOpenProfile={() => onSettings?.('profile')}
        onOpenSettings={() => onSettings?.()}
        onLogout={() => {
          try { logout?.() } catch (e) { console.error('logout error', e) }
          // 페이지 강제 이동 — 일부 환경에서 navigate 가 안 되는 경우 대비
          setTimeout(() => {
            const base = (typeof window !== 'undefined' && window.location.pathname.startsWith('/talk'))
              ? '/talk/login' : '/login'
            window.location.href = base
          }, 100)
        }}
        onExit={() => {
          if (window.Capacitor?.Plugins?.App?.exitApp) {
            window.Capacitor.Plugins.App.exitApp()
          }
        }}
      />

      {/* [v2 시안] 차단 목록 모달 */}
      <BlockedModal
        open={showBlockedModal}
        onClose={() => setShowBlockedModal(false)}
      />

      {/* [CHANGE 2026-06-16] 모바일 하단탭은 ChatPage의 MobileNav(5탭: 주소록/채팅/쪽지/공지/더보기)로 일원화 — 중복 MobileTabBar 비활성화 */}
      {false && isMobile && (
        <MobileTabBar
          active={activeMenu}
          onSelect={(key) => {
            setActiveMenu(key)
            onMenuChange?.(key)
            // [FIX] 탭 클릭 시 사이드바 영역 표시 (showSidebar=true)
            onMobileTabClick?.(key)
          }}
          contactBadge={railContactBadge}
          chatBadge={chatUnreadTotal}
          noteBadge={noteUnread}
          moreBadge={unreadNoticeCount}
        />
      )}
    </>
  )
}