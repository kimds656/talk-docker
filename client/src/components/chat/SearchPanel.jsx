// 경로: client/src/components/chat/SearchPanel.jsx
// 기능: 통합검색 모달
//       - 메신저(채팅방 메시지) / 메모 / 쪽지를 키워드 하나로 동시 검색
//       - 헤더 검색 아이콘 클릭 → ChatPage에서 showSearch=true로 오픈
//       - MemoModal과 동일한 fixed backdrop + 단일 패널 구조
//       - 검색 API: GET /api/search?q={keyword} (server.js)
//       - 결과 클릭: 메신저 → 해당 채팅방 이동 / 메모·쪽지 → 해당 모달 오픈
// 수정: 2026-03-18
//       - HTML 태그 노출 버그 수정 (stripHtml 전체 적용)
//       - 발신자 아이콘 → 채팅방 썸네일 아바타로 교체
//       - 우측 패널 제거, 단일 패널 full-width 구조로 변경

import { useState, useEffect, useRef, useCallback } from 'react'
import { X, Search, FileText, Mail, MessageCircle, MessageSquare, Users } from 'lucide-react'
import { searchAPI } from '../../api'          // GET /api/search
import useStore from '../../store/useStore'     // rooms, users, user, onlineUsers
import Avatar from '../ui/Avatar'              // 아바타 (avatarUrl 또는 이니셜 그라디언트)

// ─────────────────────────────────────────────────────────────
//  유틸 함수
// ─────────────────────────────────────────────────────────────

// WYSIWYG 에디터가 생성하는 HTML 태그를 제거하여 순수 텍스트로 반환
// 메모·메신저 content는 HTML 포함 가능 → 검색 미리보기에 반드시 적용
function stripHtml(html = '') {
  return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
}

// ISO 날짜 문자열을 "오늘 HH:MM / 어제 / M/D" 형식으로 변환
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

// ─────────────────────────────────────────────────────────────
//  서브 컴포넌트
// ─────────────────────────────────────────────────────────────

// 검색어와 일치하는 부분을 민트색 mark로 하이라이트 (대소문자 무시)
function Highlight({ text = '', query = '' }) {
  if (!query || !text) return <span>{text}</span>
  const idx = text.toLowerCase().indexOf(query.toLowerCase())
  if (idx === -1) return <span>{text}</span>
  return (
    <span>
      {text.slice(0, idx)}
      <mark style={{ background: 'rgba(109,213,194,0.40)', color: '#0f6e56',
        borderRadius: 2, padding: '0 1px', fontWeight: 600 }}>
        {text.slice(idx, idx + query.length)}
      </mark>
      {text.slice(idx + query.length)}
    </span>
  )
}

// Sidebar의 GroupIcon과 동일한 SVG — 그룹/협업 채팅방 썸네일에 사용
function GroupIcon({ size = 16 }) {
  return (
    <svg width={size} height={Math.round(size * 0.83)} viewBox="0 0 28 22" fill="none">
      <circle cx="9"  cy="7"  r="5"   fill="rgba(255,255,255,0.55)" />
      <path d="M1 21c0-4.4 3.6-7.2 8-7.2" stroke="rgba(255,255,255,0.55)" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="19" cy="7"  r="5.5" fill="rgba(255,255,255,0.95)" />
      <path d="M10 21c0-4.8 4-8 9-8s9 3.2 9 8" stroke="rgba(255,255,255,0.95)" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

// 채팅방 타입에 따른 36×36 썸네일
//   direct → 상대방 Avatar + 온라인 상태 점 (Sidebar RoomAvatar와 동일 로직)
//   group  → 파란 배경 GroupIcon
//   global → 주황 배경 GroupIcon (협업 채팅방)
function RoomThumb({ item, users, currentUserId, onlineUsers }) {
  const isDirect = item.roomType === 'direct'
  const isGlobal = item.roomScope === 'global'

  if (isDirect) {
    const otherId   = item.members?.find(id => id !== currentUserId)
    const otherUser = users?.find(u => u.id === otherId) || { id: otherId, username: item.roomName || '' }
    const isOnline  = otherId && onlineUsers?.has(otherId)
    return (
      <div style={{ position: 'relative', flexShrink: 0 }}>
        <div style={{ width: 36, height: 36, borderRadius: '50%', border: '1.5px solid #dce1e8', overflow: 'hidden' }}>
          <Avatar user={otherUser} size={9} />
        </div>
        {/* 온라인 상태 점 */}
        <span style={{
          position: 'absolute', bottom: 0, right: 0,
          width: 10, height: 10, borderRadius: '50%',
          background: isOnline ? '#22c55e' : '#9ca3af', border: '1.5px solid #fff',
        }} />
      </div>
    )
  }
  // 그룹 / 협업 채팅방
  return (
    <div style={{
      width: 36, height: 36, borderRadius: 10,
      background: isGlobal ? '#b45309' : '#1e40af',
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
    }}>
      <GroupIcon size={18} />
    </div>
  )
}

// 메신저 탭 결과 아이템
// 표시: 채팅방 썸네일 / 채팅방명 / 협업 뱃지 / 발신자명 / 본문 미리보기(2줄) / 시간
// 클릭: handleMessageClick → onSelectRoom(room) → 채팅방 이동 후 패널 닫힘
function MessageResultItem({ item, query, users, currentUserId, onlineUsers, active, onClick }) {
  const plain = stripHtml(item.content) // HTML 태그 제거
  return (
    <button onClick={() => onClick(item)}
      style={{ ...ITEM_STYLE, background: active ? '#d5e3f5' : 'transparent',
        borderLeft: active ? '3px solid #2455a4' : '3px solid transparent' }}
      onMouseEnter={e => { if (!active) e.currentTarget.style.background = '#edf0f4' }}
      onMouseLeave={e => { if (!active) e.currentTarget.style.background = 'transparent' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <RoomThumb item={item} users={users} currentUserId={currentUserId} onlineUsers={onlineUsers} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: '#152d4a',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 110 }}>
                {item.roomName}
              </span>
              {item.roomScope === 'global' && (
                <span style={{ fontSize: 9, padding: '1px 5px', borderRadius: 5,
                  background: '#fef3c7', color: '#92400e', fontWeight: 600, flexShrink: 0 }}>ERP</span>
              )}
            </div>
            <span style={{ fontSize: 10, color: '#a0aab4', flexShrink: 0, marginLeft: 4 }}>
              {fmtDate(item.createdAt)}
            </span>
          </div>
          <div style={{ fontSize: 11, color: '#8d9baa', marginBottom: 2 }}>{item.senderName}</div>
          <div style={{ fontSize: 12, color: '#5a6a7a', lineHeight: 1.4,
            overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
            <Highlight text={plain} query={query} />
          </div>
        </div>
      </div>
    </button>
  )
}

// 메모 탭 결과 아이템
// 표시: 메모 아이콘 / 제목 / 본문 미리보기(2줄) / 수정일
// 클릭: handleMemoClick → onOpenMemo(id) → MemoModal 오픈 + 해당 메모 자동 선택
function MemoResultItem({ item, query, active, onClick }) {
  const plain = stripHtml(item.content) // 메모 본문 HTML 제거
  return (
    <button onClick={() => onClick(item)}
      style={{ ...ITEM_STYLE, background: active ? '#d5e3f5' : 'transparent',
        borderLeft: active ? '3px solid #2455a4' : '3px solid transparent' }}
      onMouseEnter={e => { if (!active) e.currentTarget.style.background = '#edf0f4' }}
      onMouseLeave={e => { if (!active) e.currentTarget.style.background = 'transparent' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <div style={{ width: 36, height: 36, borderRadius: 10, background: '#eef3fb',
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <FileText size={15} style={{ color: '#2455a4' }} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 1 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#152d4a',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 140 }}>
              <Highlight text={item.title || '(제목 없음)'} query={query} />
            </span>
            <span style={{ fontSize: 10, color: '#a0aab4', flexShrink: 0, marginLeft: 4 }}>
              {fmtDate(item.updatedAt)}
            </span>
          </div>
          <div style={{ fontSize: 12, color: '#5a6a7a', lineHeight: 1.4,
            overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
            <Highlight text={plain} query={query} />
          </div>
        </div>
      </div>
    </button>
  )
}

// 쪽지 탭 결과 아이템
// 표시: 쪽지 아이콘 / 발신자명 / 제목(있을 때만) / 본문 미리보기(2줄) / 수신일
// 클릭: handleNoteClick → onOpenNote(id) → NoteModal 오픈 + 해당 쪽지 자동 열람
function NoteResultItem({ item, query, active, onClick }) {
  const plain = stripHtml(item.content) // 쪽지 본문 (일관성을 위해 stripHtml 적용)
  return (
    <button onClick={() => onClick(item)}
      style={{ ...ITEM_STYLE, background: active ? '#d5e3f5' : 'transparent',
        borderLeft: active ? '3px solid #2455a4' : '3px solid transparent' }}
      onMouseEnter={e => { if (!active) e.currentTarget.style.background = '#edf0f4' }}
      onMouseLeave={e => { if (!active) e.currentTarget.style.background = 'transparent' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <div style={{ width: 36, height: 36, borderRadius: 10, background: '#f0eeff',
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Mail size={15} style={{ color: '#5a3abf' }} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 1 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#152d4a' }}>{item.senderName}</span>
            <span style={{ fontSize: 10, color: '#a0aab4', flexShrink: 0, marginLeft: 4 }}>
              {fmtDate(item.createdAt)}
            </span>
          </div>
          {/* 제목이 있을 때만 렌더링 */}
          {item.subject && (
            <div style={{ fontSize: 12, color: '#3a4a5a', fontWeight: 500, marginBottom: 1,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              <Highlight text={item.subject} query={query} />
            </div>
          )}
          <div style={{ fontSize: 12, color: '#5a6a7a', lineHeight: 1.4,
            overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
            <Highlight text={plain} query={query} />
          </div>
        </div>
      </div>
    </button>
  )
}

// ─────────────────────────────────────────────────────────────
//  공통 스타일 상수
// ─────────────────────────────────────────────────────────────

// 결과 아이템 공통 버튼 스타일 (active/hover는 각 컴포넌트에서 인라인 오버라이드)
const ITEM_STYLE = {
  width: '100%', textAlign: 'left', padding: '10px 12px',
  border: 'none', cursor: 'pointer', display: 'block',
  borderBottom: '1px solid #f0f2f5', transition: 'background .1s',
}

// MemoModal / NoteModal 헤더와 통일된 스타일 객체
const S = {
  hdr: {
    height: 57, background: 'linear-gradient(90deg,#152d4a,#1b3557)',
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '0 14px', flexShrink: 0,
  },
  hdrBtn: {
    width: 28, height: 28, borderRadius: 7,
    background: 'rgba(255,255,255,0.12)', border: 'none', cursor: 'pointer',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    color: 'rgba(255,255,255,0.75)',
  },
  // 섹션 레이블 (현재 미사용 — 향후 날짜 그룹핑 등 확장 시 활용)
  sectionLbl: {
    fontSize: 9, fontWeight: 600, color: '#8d9baa',
    padding: '5px 12px 3px', textTransform: 'uppercase',
    letterSpacing: '0.05em', background: '#f4f5f7',
  },
}

// 검색어 미입력 또는 결과 없을 때 표시하는 빈 상태 안내
function EmptyState({ query }) {
  return (
    <div style={{ textAlign: 'center', padding: '48px 20px', color: '#8d9baa' }}>
      <Search size={32} style={{ margin: '0 auto 10px', display: 'block', opacity: 0.25 }} />
      <div style={{ fontSize: 12 }}>
        {query ? `"${query}" 검색 결과 없음` : '검색어를 입력하세요'}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
//  메인 컴포넌트
//
//  Props:
//    onClose      - 모달 닫기            (ChatPage: setShowSearch(false))
//    onSelectRoom - 채팅방 선택          (ChatPage: selectRoom)
//    onOpenMemo   - 메모 모달 오픈       (ChatPage: setInitialMemoId + setModal('memo'))
//    onOpenNote   - 쪽지 모달 오픈       (ChatPage: setInitialNoteId + setModal('note'))
// ─────────────────────────────────────────────────────────────
export default function SearchPanel({ onClose, onSelectRoom, onOpenMemo, onOpenNote }) {
  const { rooms, users, user, onlineUsers } = useStore()

  const [query,   setQuery]   = useState('')                                     // 검색어
  const [tab,     setTab]     = useState('messages')                             // 활성 탭: messages | memos | notes
  const [results, setResults] = useState({ messages: [], memos: [], notes: [] }) // 검색 결과
  const [loading, setLoading] = useState(false)                                  // 검색 중 여부
  const [active,  setActive]  = useState(null)                                   // 클릭된 결과 id (active 스타일용)

  const inputRef = useRef(null)  // 검색창 자동 포커스
  const timerRef = useRef(null)  // 디바운스 타이머

  // 모달 오픈 시 검색창 자동 포커스
  useEffect(() => { inputRef.current?.focus() }, [])

  // ESC 키로 모달 닫기
  useEffect(() => {
    const handler = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  // 검색어 변경 시 300ms 디바운스 후 GET /api/search?q= 호출
  // 검색어 초기화 시 결과도 초기화
  useEffect(() => {
    clearTimeout(timerRef.current)
    setActive(null)
    if (!query.trim()) {
      setResults({ messages: [], memos: [], notes: [] })
      setLoading(false)
      return
    }
    setLoading(true)
    timerRef.current = setTimeout(async () => {
      try {
        const data = await searchAPI.search(query.trim())
        setResults(data)
      } catch {
        setResults({ messages: [], memos: [], notes: [] })
      } finally {
        setLoading(false)
      }
    }, 300)
    return () => clearTimeout(timerRef.current)
  }, [query])

  // 메신저 결과 클릭 → rooms 스토어에서 roomId로 방 객체를 찾아 선택 후 패널 닫기
  const handleMessageClick = useCallback((item) => {
    setActive(item.id)
    const room = (rooms || []).find(r => r.id === item.roomId)
    if (room) { onSelectRoom(room); onClose() }
  }, [rooms, onSelectRoom, onClose])

  // 메모 결과 클릭 → ChatPage에서 initialMemoId 세팅 후 MemoModal 오픈
  const handleMemoClick = useCallback((item) => {
    setActive(item.id)
    onOpenMemo(item.id); onClose()
  }, [onOpenMemo, onClose])

  // 쪽지 결과 클릭 → ChatPage에서 initialNoteId 세팅 후 NoteModal 오픈
  const handleNoteClick = useCallback((item) => {
    setActive(item.id)
    onOpenNote(item.id); onClose()
  }, [onOpenNote, onClose])

  // 탭별 결과 건수
  const counts = {
    messages: results.messages.length,
    memos:    results.memos.length,
    notes:    results.notes.length,
  }
  const total = counts.messages + counts.memos + counts.notes

  const tabs = [
    { key: 'messages', label: '메신저', icon: <MessageCircle size={11} /> },
    { key: 'memos',    label: '메모',   icon: <FileText size={11} /> },
    { key: 'notes',    label: '쪽지',   icon: <Mail size={11} /> },
  ]

  // 현재 탭에 해당하는 결과 배열 (렌더링 분기용)
  const currentList =
    tab === 'messages' ? results.messages :
    tab === 'memos'    ? results.memos    : results.notes

  return (
    // backdrop: 바깥 클릭 시 닫기, MemoModal과 동일한 fixed + zIndex 9999
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 9999,
        background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      onClick={e => e.target === e.currentTarget && onClose()}>

      {/* 모달 본체: 단일 패널 (maxWidth 520, 80vh) */}
      <div style={{ width: '90vw', maxWidth: 520, height: '80vh',
        background: '#fff', borderRadius: 16, display: 'flex', overflow: 'hidden',
        boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }}>

        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', background: '#fafbfc' }}>

          {/* 헤더: MemoModal 동일 스타일 */}
          <div style={S.hdr}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Search size={14} color="rgba(255,255,255,0.85)" />
              <span style={{ fontSize: 13, fontWeight: 700, color: '#fff' }}>통합검색</span>
              {/* 검색 결과 총 건수 뱃지 */}
              {query && total > 0 && (
                <span style={{ fontSize: 9, background: 'rgba(255,255,255,0.2)', color: '#fff',
                  padding: '1px 5px', borderRadius: 10, fontWeight: 700 }}>
                  {total}
                </span>
              )}
            </div>
            <button style={S.hdrBtn} onClick={onClose} title="닫기"><X size={14} /></button>
          </div>

          {/* 검색 입력: 민트 테두리, 실시간 입력 → 300ms 디바운스 검색 */}
          <div style={{ padding: '8px 10px', background: '#f4f5f7',
            borderBottom: '1px solid #dce1e8', flexShrink: 0 }}>
            <div style={{ background: '#fff', border: '1.5px solid #6dd5c2',
              borderRadius: 8, padding: '5px 8px', display: 'flex', alignItems: 'center', gap: 5 }}>
              <Search size={11} color="#2455a4" />
              <input
                ref={inputRef}
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="메신저, 메모, 쪽지 검색..."
                style={{ flex: 1, border: 'none', outline: 'none',
                  fontSize: 12, color: '#1a2433', background: 'transparent' }}
              />
              {/* 검색어 초기화 버튼 */}
              {query && (
                <button onClick={() => setQuery('')}
                  style={{ border: 'none', background: 'transparent', cursor: 'pointer',
                    color: '#a0aab4', padding: 0, display: 'flex', alignItems: 'center' }}>
                  <X size={11} />
                </button>
              )}
            </div>
          </div>

          {/* 탭: 메신저 / 메모 / 쪽지, 헤더에 결과 건수 뱃지 표시 */}
          <div style={{ display: 'flex', borderBottom: '1px solid #dce1e8',
            background: '#f4f5f7', flexShrink: 0 }}>
            {tabs.map(t => {
              const isOn = tab === t.key
              const cnt  = counts[t.key]
              return (
                <button key={t.key} onClick={() => setTab(t.key)}
                  style={{
                    flex: 1, padding: '7px 4px 8px', fontSize: 11, fontWeight: 600,
                    border: 'none', cursor: 'pointer', transition: 'all .12s',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3,
                    background: isOn ? '#fff' : 'transparent',
                    color: isOn ? '#2455a4' : '#8d9baa',
                    borderBottom: isOn ? '2px solid #2455a4' : '2px solid transparent',
                    marginBottom: -1,
                  }}>
                  {t.label}
                  {cnt > 0 && (
                    <span style={{ fontSize: 9, fontWeight: 700, padding: '1px 4px', borderRadius: 8,
                      background: isOn ? 'rgba(36,85,164,0.12)' : '#e8eaee',
                      color: isOn ? '#2455a4' : '#8d9baa' }}>
                      {cnt > 99 ? '99+' : cnt}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {/* 결과 목록: 탭에 따라 MessageResultItem / MemoResultItem / NoteResultItem 렌더 */}
          <div style={{ flex: 1, overflowY: 'auto' }}>
            {loading ? (
              <div style={{ textAlign: 'center', color: '#8d9baa', fontSize: 11, padding: '24px 0' }}>
                검색 중...
              </div>
            ) : currentList.length === 0 ? (
              <EmptyState query={query} />
            ) : tab === 'messages' ? (
              results.messages.map(item => (
                <MessageResultItem key={item.id} item={item} query={query}
                  users={users} currentUserId={user?.id} onlineUsers={onlineUsers}
                  active={active === item.id} onClick={handleMessageClick} />
              ))
            ) : tab === 'memos' ? (
              results.memos.map(item => (
                <MemoResultItem key={item.id} item={item} query={query}
                  active={active === item.id} onClick={handleMemoClick} />
              ))
            ) : (
              results.notes.map(item => (
                <NoteResultItem key={item.id} item={item} query={query}
                  active={active === item.id} onClick={handleNoteClick} />
              ))
            )}

            {/* 총 건수 푸터: 결과 있을 때만 표시 */}
            {!loading && query && total > 0 && (
              <div style={{ padding: '6px 12px 12px', fontSize: 10, color: '#b0b8c4' }}>
                전체 {total}건 (메신저 {counts.messages} · 메모 {counts.memos} · 쪽지 {counts.notes})
              </div>
            )}
          </div>
        </div>

      </div>
    </div>
  )
}
