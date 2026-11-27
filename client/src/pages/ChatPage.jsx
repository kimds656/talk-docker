// 경로: client/src/pages/ChatPage.jsx
// 기능: 채팅 메인 페이지 — Sidebar, MessageList, InputBar 조합
// 수정: 2026-03-21 [FIX] 헤더 개선
//  - 헤더 색상: 안B 라이트 블루그레이 (#f0f4fa) 유지
//  - 헤더 검색·클립 아이콘 제거 (좌측 통합검색 패널로 통합)
//  - 그룹방 우측 멤버 패널 제거 → ≡ 더보기 드롭다운으로 통합 (카카오톡 방식)
//  - DirectChatHeader: 화상 + ≡ 드롭다운 (1:1설정, 나가기)
//  - 프로필 아바타 클릭 → 환경설정 (로그아웃 아님)
//  [이전] Sidebar 패널 전환 방식, onNote/onMemo 객체화, onRespondDirect/onAcceptInvite 추가
import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams, useParams, useNavigate } from 'react-router-dom'
import { MessageSquareDashed, Users, ArrowLeft, X, UserPlus, LogOut as LeaveIcon, Settings, Paperclip, FileText, Image as ImageIcon, Download, MoreHorizontal, Mail, FileText as FileText2, Bell, Shield, Search as SearchIcon, BookUser, StickyNote, MoreVertical, HelpCircle, Megaphone, Plus, PenLine } from 'lucide-react'
import { authLog, roomLog, apiLog } from '../utils/debug'
import useStore from '../store/useStore'
import useWebSocket from '../hooks/useWebSocket'
import http, { roomAPI, directRequestAPI, directAPI, userAPI, blockAPI } from '../api'
import { displayName as getDisplayName, isGuest as isGuestFn, isPartner as isPartnerFn, getAccountType } from '../utils/user'
import { useBreakpoint } from '../hooks/useBreakpoint'
import { useSwipeDown } from '../hooks/useSwipeDown'
import Sidebar, { SearchAllPanel } from '../components/chat/MainSidebar'
import MessageList from '../components/chat/MessageList'
import InputBar from '../components/chat/InputBar'
import DirectModal from '../components/modals/DirectModal'
import GroupModal, { AddMemberModal } from '../components/modals/GroupModal'
import InviteModal from '../components/modals/InviteModal'
import ErpInviteModal from '../components/modals/ErpInviteModal'
import ChatSortPanel from '../components/modals/ChatSortPanel'   // [NEW 2026-07-12] 채팅방 순서 정렬 패널
import ChatManagePanel from '../components/modals/ChatManagePanel' // [NEW 2026-07-12] 채팅방 관리(다중선택) 패널
import Avatar, { avatarBaseColor } from '../components/ui/Avatar'
import SettingsModal from '../components/modals/SettingsModal'
import NoteModal from '../components/modals/NoteModal'
import HelpModal from '../components/modals/HelpModal'
import NoticeModal from '../components/modals/NoticeModal'
import MemoModal from '../components/modals/MemoModal'
import GroupSettingsModal from '../components/modals/GroupSettingsModal'
import DirectSettingsModal from '../components/modals/DirectSettingsModal'
import SearchPanel from '../components/chat/SearchPanel'
import VideoCallModal from '../components/modals/VideoCallModal'
import FloatingPanel from '../components/ui/FloatingPanel'
import ChatFloatingWindow from '../components/chat/ChatFloatingWindow'
// [FIX 2026-05-08 v6] 초대 통합 메뉴 (받은 초대함)
import InboxPage from '../components/chat/InboxPage'
import { useSettings } from '../hooks/useSettings'
import { ToastProvider, useToast } from '../components/ui/Toast'
import ConfirmDialog from '../components/ui/ConfirmDialog'
import { subscribePush, getPushSupport } from '../api/pushUtils'

function initials(n) { return n ? n.charAt(0).toUpperCase() : '?' }
const AVATAR_COLORS = [
  'from-blue-600 to-blue-800','from-teal-600 to-teal-800',
  'from-slate-500 to-slate-700','from-cyan-600 to-cyan-800',
  'from-indigo-500 to-indigo-700','from-sky-500 to-sky-700',
]
function avatarColor(id) {
  return avatarBaseColor({ id })  // [UNIFY 2026-07-05] 전역 아바타 색 통일(id 기반)
}

/* ── 헤더 공통 스타일 [FIX] 안 B 라이트 블루그레이 ── */
const HEADER_STYLE = {
  background: '#f0f4fa',
  borderBottom: '1px solid #d0daea',
}
const HDR_TEXT_COLOR  = '#1a2a3a'
const HDR_SUB_COLOR   = '#5a7a9a'
const _isMobileNow = () => window.innerWidth <= 767
const HDR_ICON_BTN = {
  width: _isMobileNow() ? 40 : 30,
  height: _isMobileNow() ? 40 : 30,
  minWidth: _isMobileNow() ? 44 : undefined,
  minHeight: _isMobileNow() ? 44 : undefined,
  borderRadius: 7, border: 'none', cursor: 'pointer',
  background: '#e4ecf8', color: '#4a6a8a',
  display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, transition: 'all .12s',
  WebkitTapHighlightColor: 'transparent',
}
const HDR_ICON_BTN_ACCENT = { ...HDR_ICON_BTN, background: '#dbeafe', color: '#1d4ed8' }
const HDR_ICON_BTN_DANGER = { ...HDR_ICON_BTN, background: '#feeaea', color: '#cc3030' }
const HDR_AV_COLORS = ['#3d6ecc','#3a8a4a','#7a4aaa','#c06030','#1a6a9a','#aa3030']

/* ── ≡ 더보기 드롭다운 (카카오 방식) ── */
function MoreMenu({ items }) {
  const [open, setOpen] = React.useState(false)
  const ref = React.useRef(null)
  React.useEffect(() => {
    if (!open) return
    const h = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [open])
  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button
        onClick={() => setOpen(v => !v)}
        title="더보기"
        style={{ ...HDR_ICON_BTN, background: open ? '#dbeafe' : '#e4ecf8', color: open ? '#1d4ed8' : '#4a6a8a' }}>
        <MoreHorizontal size={14} />
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: 36, right: 0, zIndex: 200,
          background: '#fff', borderRadius: 10, minWidth: 180,
          boxShadow: '0 4px 20px rgba(0,0,0,0.12)', border: '1px solid #e4ecf8',
          overflow: 'hidden', padding: '4px 0',
        }}>
          {items.map((item, i) => item === 'sep'
            ? <div key={i} style={{ height: 1, background: '#f0f4fa', margin: '4px 0' }} />
            : (
              <button key={i} onClick={() => { item.action(); setOpen(false) }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '9px 14px', width: '100%', border: 'none', background: 'none',
                  cursor: 'pointer', fontSize: 12.5, fontWeight: 500, textAlign: 'left',
                  color: item.danger ? '#cc3030' : (item.color || '#1a2a3a'), fontFamily: 'inherit',
                }}
                onMouseEnter={e => e.currentTarget.style.background = item.danger ? '#fff5f5' : (item.hoverBg || '#f5f8ff')}
                onMouseLeave={e => e.currentTarget.style.background = 'none'}>
                <div style={{ width: 26, height: 26, borderRadius: 6, background: item.danger ? '#feeaea' : (item.bg || '#eef3ff'), display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  {item.icon}
                </div>
                {item.label}
              </button>
            )
          )}
        </div>
      )}
    </div>
  )
}

/* ── 첨부파일 팝업 ── */
function FilePopup({ room, onClose }) {
  const [files, setFiles]     = useState([])
  const [messages, setMessages] = useState([])  // 메인 채팅창(currentRoom) 메시지 — store 분리
  const [loading, setLoading] = useState(true)
  const [q, setQ]             = useState('')

  useEffect(() => {
    if (!room) return
    let cancelled = false
    setLoading(true)
    http.get(`/rooms/${room.id}/files`)
      .then(data => { if (!cancelled) { setFiles(data); setLoading(false) } })
      .catch(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [room?.id])

  const filtered = files.filter(f => f.fileName?.toLowerCase().includes(q.toLowerCase()))
  const isImageFile = (n) => n && /\.(png|jpe?g|gif|webp|svg)$/i.test(n)
  const formatSize  = (bytes) => {
    if (!bytes) return ''
    if (bytes < 1024) return `${bytes}B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
    return `${(bytes / 1024 / 1024).toFixed(1)}MB`
  }

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div className="absolute top-12 right-0 z-50 w-80 rounded-2xl shadow-xl flex flex-col overflow-hidden animate-fade-in"
        style={{ maxHeight: '480px', background: '#fff', border: '1px solid #dce1e8' }}>
        <div className="flex items-center justify-between px-4 py-3 flex-shrink-0"
          style={{ borderBottom: '1px solid #dce1e8' }}>
          <div className="flex items-center gap-2">
            <Paperclip size={13} className="text-text-3" />
            <span className="text-sm font-bold text-text-1">첨부파일</span>
            {files.length > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 text-[10px] font-bold rounded-full flex items-center justify-center"
                style={{ background: '#edf0f4', color: '#8d9baa' }}>
                {files.length}
              </span>
            )}
          </div>
          <button onClick={onClose}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-text-3 hover:bg-bg-3 hover:text-text-1 transition-all">
            <X size={14} />
          </button>
        </div>
        <div className="px-3 py-2 flex-shrink-0" style={{ borderBottom: '1px solid #dce1e8' }}>
          <div className="flex items-center gap-2 rounded-xl px-3 py-2"
            style={{ background: '#edf0f4', border: '1px solid #dce1e8' }}>
            <Search size={12} className="text-text-3 flex-shrink-0" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="파일명 검색..."
              autoFocus
              className="flex-1 bg-transparent text-text-1 text-xs outline-none placeholder:text-text-3" />
            {q && <button onClick={() => setQ('')} className="text-text-3 hover:text-text-1"><X size={11} /></button>}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {loading ? (
            <div className="text-center text-text-3 text-xs py-8">불러오는 중...</div>
          ) : filtered.length === 0 ? (
            <div className="text-center text-text-3 text-xs py-8">
              {q ? `"${q}" 검색 결과 없음` : '첨부파일 없음'}
            </div>
          ) : filtered.map((f, i) => (
            <a key={i} href={f.fileUrl} target="_blank" rel="noreferrer"
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-bg-3 transition-all group">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                style={{ background: '#edf0f4', border: '1px solid #dce1e8' }}>
                {isImageFile(f.fileName)
                  ? <ImageIcon size={14} style={{ color: '#2455a4' }} />
                  : <FileText size={14} className="text-text-3" />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-xs font-medium text-text-1 truncate">{f.fileName}</div>
                <div className="text-[10px] text-text-3 mt-0.5 flex items-center gap-1.5">
                  <span>{formatSize(f.fileSize)}</span>
                  <span>·</span>
                  <span>{new Date(f.createdAt).toLocaleDateString('ko-KR')}</span>
                </div>
              </div>
              <Download size={12} className="text-text-3 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0" />
            </a>
          ))}
        </div>
      </div>
    </>
  )
}

/* ── 그룹 멤버 패널 ── */
/* ── 그룹 헤더 멤버 드롭다운 (카카오톡 스타일) ── */
function MemberDropdown({ room, users, user, onlineUsers, onAddMember, onKick, onClose }) {
  const members  = (room.members || []).map(id => users.find(u => u.id === id)).filter(Boolean)
  const isOwner  = room.created_by === user?.id
  const ref      = React.useRef(null)

  useEffect(() => {
    const handler = e => { if (ref.current && !ref.current.contains(e.target)) onClose() }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [onClose])

  return (
    <div ref={ref} style={{
      position: 'absolute', top: '100%', right: 0, zIndex: 100,
      background: '#fff', border: '1px solid #dde6f0',
      borderRadius: 10, boxShadow: '0 6px 24px rgba(0,0,0,0.12)',
      width: 220, maxHeight: 360, overflow: 'hidden',
      display: 'flex', flexDirection: 'column',
    }}>
      {/* 방 요약 */}
      <div style={{ padding:'10px 14px 8px', borderBottom:'1px solid #f0f0f0', flexShrink:0 }}>
        <div style={{ fontSize:12, fontWeight:700, color:'#1a2a3a', marginBottom:2 }}>{room.name}</div>
        <div style={{ fontSize:10, color:'#5a7a9a' }}>멤버 {members.length}명 · 온라인 {members.filter(u => onlineUsers.has(u.id)).length}명</div>
      </div>
      {/* 멤버 목록 */}
      <div style={{ flex:1, overflowY:'auto', maxHeight:240 }}>
        {members.map(u => {
          const isOnline = onlineUsers.has(u.id)
          const isMe     = u.id === user?.id
          return (
            <div key={u.id} style={{ display:'flex', alignItems:'center', gap:8, padding:'7px 14px', borderBottom:'1px solid #f8f8f8', transition:'background .1s' }}
              onMouseEnter={e => e.currentTarget.style.background = '#f5f8ff'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
              <div style={{ position:'relative', flexShrink:0 }}>
                <Avatar user={u} size={8.5} rounded="full" />
                <span style={{ position:'absolute', bottom:0, right:0, width:8, height:8, borderRadius:'50%', background: isOnline ? '#22c55e' : '#ddd', border:'1.5px solid #fff' }} />
              </div>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontSize:12, fontWeight:600, color:'#1a2a3a', display:'flex', alignItems:'center', gap:5 }}>
                  {getDisplayName(u)}{isMe ? ' (나)' : ''}
                  {u.id === room.created_by && (
                    <span style={{ fontSize:9, padding:'1px 5px', borderRadius:3, background:'#eef3ff', color:'#4a7aff', fontWeight:700 }}>방장</span>
                  )}
                </div>
                {u.tenantName && <div style={{ fontSize:10, color:'#9aa' }}>{u.tenantName}</div>}
              </div>
              {isOwner && !isMe && (
                <button onClick={() => { onKick?.(u); onClose() }}
                  style={{ width:22, height:22, background:'#fff5f5', border:'none', borderRadius:5, cursor:'pointer', color:'#cc4040', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}
                  title="방출">
                  <X size={11} />
                </button>
              )}
            </div>
          )
        })}
      </div>
      {/* 대화상대 초대하기 */}
      <button onClick={() => { onAddMember?.(); onClose() }}
        style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:6, padding:'10px 14px', border:'none', borderTop:'1px solid #eef2f8', background:'#f8faff', cursor:'pointer', fontFamily:'inherit', color:'#4a7aff', fontSize:12, fontWeight:600, flexShrink:0, transition:'background .1s' }}
        onMouseEnter={e => e.currentTarget.style.background = '#eef3ff'}
        onMouseLeave={e => e.currentTarget.style.background = '#f8faff'}>
        <UserPlus size={13} /> + 대화상대 초대하기
      </button>
    </div>
  )
}

/* ── 채팅 헤더 (그룹) ── */
// [FIX] 안 B 라이트 블루그레이, 검색·클립 제거
// [FIX] 멤버 우측 패널 제거 → 아바타 스택 클릭 → 카카오톡식 드롭다운
/* ── 그룹 채팅 헤더 ── */
/* [FIX] 멤버 별도 패널 제거 → ≡ 더보기 드롭다운(카카오 방식)으로 통합
         화상 + ≡ 아이콘만 노출, 검색·클립 제거 */
/* [v3 2026-04-28] 그룹 채팅 헤더용 미니 멤버 아바타 그리드
   Sidebar 의 RoomAvatar 와 같은 규칙 — 본인 currentUser 폴백 포함 */
function GroupHeaderAvatar({ room, users, currentUser, onlineUsers, isGlobal }) {
  const PALETTE = ['#3d6ecc','#3a8a4a','#7a4aaa','#c06030','#1a6a9a','#c07030']
  const memberIds = (room?.members || []).slice(0, 4)
  const selfId = currentUser?.id
  const memberObjs = memberIds.map((id, i) => {
    const isSelf = id && selfId && id === selfId
    let u = users?.find(u => u.id === id)
    if (!u && isSelf && currentUser) u = currentUser
    let fallbackName = ''
    if (!u) {
      if (room?.lastMessage?.senderId === id) fallbackName = room.lastMessage.senderName || ''
    }
    const nm = u?.username || u?.displayName || fallbackName || '·'
    const isExtra = i===3 && (room?.members||[]).length>4
    const idx = id ? (String(id).charCodeAt(0)*31+(String(id).charCodeAt(1)||0)) % PALETTE.length : i%PALETTE.length
    const isOnline = isSelf || (id ? !!onlineUsers?.has?.(id) : true)
    return { u, id, nm, isExtra, extraCount: (room?.members||[]).length-3, color: avatarBaseColor(u || nm), isOnline }
  })
  const S = 34, gap = 1.5, pad = 2.5, br = 10, bdr = 5, fs = 10
  const bgBase = isGlobal ? '#fde8c8' : '#dde6f5'

  const Cell = ({ m }) => {
    if (m.isExtra) {
      return <div style={{ borderRadius:bdr, background:'#9ab0c8', display:'flex', alignItems:'center', justifyContent:'center', fontSize:fs-1, fontWeight:700, color:'#fff', width:'100%', height:'100%' }}>+{m.extraCount}</div>
    }
    const offlineStyle = {}  // [CHANGE 2026-06-22] 오프라인 흑백 제거 — 항상 컬러
    if (m.u?.avatarUrl) {
      const src = m.u.avatarUrl.startsWith('/')||m.u.avatarUrl.startsWith('http')||m.u.avatarUrl.startsWith('data:')
        ? m.u.avatarUrl : `/${m.u.avatarUrl}`
      return <img src={src} alt={m.nm}
        style={{ borderRadius:bdr, objectFit:'cover', display:'block', width:'100%', height:'100%', transition:'filter .3s', ...offlineStyle }}
        onError={e=>{e.target.style.display='none'}}/>
    }
    const label = (m.nm || '·').charAt(0)
    return <div style={{ borderRadius:bdr, background:m.color, display:'flex', alignItems:'center', justifyContent:'center', fontSize:fs, fontWeight:700, color:'#fff', width:'100%', height:'100%', transition:'filter .3s', ...offlineStyle }}>{label}</div>
  }

  const slots = [0, 1, 2, 3].map(i => memberObjs[i] || null)
  return (
    <div style={{ width:S, height:S, borderRadius:br, display:'grid',
      gridTemplateColumns:'1fr 1fr', gridTemplateRows:'1fr 1fr',
      gap, background:bgBase, padding:pad, flexShrink:0, overflow:'hidden' }}>
      {slots.map((m, i) =>
        m
          ? <Cell key={i} m={m} />
          : <div key={i} style={{ borderRadius:bdr, background:'#d0d8e8', width:'100%', height:'100%' }}/>
      )}
    </div>
  )
}

function ChatHeader({ room, users, user, onlineUsers, onBack, onClose, onMaximize, isMaximized, onGroupSettings, onAddMember, onVideoCall, onLeave, hasBadge = false, isGuestUser = false, videoCount = 0 }) {
  if (!room) return null
  const isGlobal    = (room.scope || 'tenant') === 'global'
  const memberCount = room.members?.length || 0
  const onlineCount = (room.members || []).filter(id => onlineUsers.has(id)).length

  return (
    <div className="flex items-center gap-2 px-4 flex-shrink-0" style={{ ...HEADER_STYLE, height: '52px' }}>
      <button onClick={onBack} className="md:hidden flex-shrink-0" style={{...HDR_ICON_BTN, width:44, height:44, borderRadius:10}}>
        <ArrowLeft size={20} />
      </button>

      {/* [v3 2026-04-28] 그룹 아바타: 멤버 이니셜 2x2 그리드 (Sidebar RoomAvatar 동일 규칙) */}
      <GroupHeaderAvatar room={room} users={users} currentUser={user} onlineUsers={onlineUsers} isGlobal={isGlobal} />

      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:13.5, fontWeight:700, color:HDR_TEXT_COLOR, display:'flex', alignItems:'center', gap:5 }}>
          <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{room.name}</span>
          {isGlobal
            ? <span style={{ fontSize:9, padding:'2px 6px', borderRadius:4, background:'#fff3cd', color:'#92400e', fontWeight:700, flexShrink:0 }}>ERP</span>
            : <span style={{ fontSize:9, padding:'2px 6px', borderRadius:4, background:'#eaf5ec', color:'#27500A', fontWeight:700, flexShrink:0 }}>그룹</span>
          }
        </div>
        <div style={{ fontSize:11, color:HDR_SUB_COLOR, marginTop:1 }}>
          멤버 {memberCount}명{onlineCount > 0 && <span style={{ color:'#5cba6a' }}> · 온라인 {onlineCount}명</span>}
        </div>
      </div>

      {/* 멤버 아바타 스택 인라인 */}
      <div style={{ display:'flex', alignItems:'center', marginRight:2 }}>
        {(room.members || []).slice(0, 4).map((memberId, i) => {
          const u    = users.find(u => u.id === memberId)
          const char = (u?.username || u?.displayName || '?').charAt(0).toUpperCase()
          return (
            <div key={memberId} style={{
              width:22, height:22, borderRadius:'50%',
              background: avatarBaseColor(u?.username || u?.name || char), border:'2px solid #f0f4fa',
              display:'flex', alignItems:'center', justifyContent:'center',
              fontSize:9, fontWeight:700, color:'#fff',
              marginLeft: i === 0 ? 0 : -7, zIndex: 4 - i, position:'relative', flexShrink:0,
            }}>{char}</div>
          )
        })}
        {memberCount > 4 && (
          <div style={{ width:22, height:22, borderRadius:'50%', background:'#e4ecf8', border:'2px solid #f0f4fa', display:'flex', alignItems:'center', justifyContent:'center', fontSize:8, fontWeight:700, color:'#4a6a8a', marginLeft:-7, zIndex:0, flexShrink:0 }}>
            +{memberCount - 4}
          </div>
        )}
      </div>

      <div style={{ display:'flex', alignItems:'center', gap:4 }}>
        {/* 화상채팅 */}
        <div style={{ position:'relative' }}>
          <button onClick={onVideoCall} title="화상채팅"
            style={{ ...HDR_ICON_BTN, background: videoCount > 0 ? '#feeaea' : '#dbeafe', color: videoCount > 0 ? '#cc3030' : '#1d4ed8' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none">
              <rect x="3" y="8" width="12" height="8" rx="2"/>
              <path d="M15.3 10.6l4.3-2.4A.8.8 0 0121 9v6a.8.8 0 01-1.4.5l-4.3-2.4V10.6z"/>
            </svg>
          </button>
          {videoCount > 0 && (
            <span style={{ position:'absolute', top:-3, right:-3, width:14, height:14, background:'#e84040', color:'#fff', fontSize:8, fontWeight:700, borderRadius:'50%', border:'1.5px solid #f0f4fa', display:'flex', alignItems:'center', justifyContent:'center', pointerEvents:'none' }}>{videoCount}</span>
          )}
        </div>

        {/* ≡ 더보기 드롭다운 */}
        <MoreMenu items={[
          ...(!isGuestUser ? [{
            label: '대화상대 초대',
            icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#4a7aff" strokeWidth="2" strokeLinecap="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="16" y1="11" x2="22" y2="11"/></svg>,
            action: onAddMember,
          }] : []),
          {
            label: hasBadge ? '그룹 설정 ●' : '그룹 설정',
            icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#4a7aff" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93l-1.41 1.41M5.34 18.66l-1.41 1.41M4.93 4.93l1.41 1.41"/></svg>,
            action: onGroupSettings,
          },
          'sep',
          {
            label: '채팅방 나가기',
            icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#cc3030" strokeWidth="2" strokeLinecap="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="3" y1="12" x2="15" y2="12"/></svg>,
            action: onLeave, danger: true,
          },
        ]} />
        {/* 최대화 토글 */}
        {onMaximize && (
          <button onClick={onMaximize} title={isMaximized ? '원래 크기' : '최대화'}
            style={{ ...HDR_ICON_BTN }}
            onMouseEnter={e => { e.currentTarget.style.background='var(--accent-light)'; e.currentTarget.style.color='var(--accent)' }}
            onMouseLeave={e => { e.currentTarget.style.background=HDR_ICON_BTN.background; e.currentTarget.style.color=HDR_ICON_BTN.color }}>
            {isMaximized
              ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="10" y1="14" x2="3" y2="21"/><line x1="21" y1="3" x2="14" y2="10"/></svg>
              : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
            }
          </button>
        )}
        {/* 창 닫기 (채팅창 접기) */}
        {onClose && (
          <button onClick={onClose} title="채팅창 닫기"
            style={{ ...HDR_ICON_BTN, marginLeft:2 }}
            onMouseEnter={e => { e.currentTarget.style.background='#feeaea'; e.currentTarget.style.color='#cc3030' }}
            onMouseLeave={e => { e.currentTarget.style.background=HDR_ICON_BTN.background; e.currentTarget.style.color=HDR_ICON_BTN.color }}>
            <X size={14} />
          </button>
        )}
      </div>
    </div>
  )
}

/* ── 1:1 채팅 헤더 ── */
/* [FIX] 화상 + ≡ 드롭다운(사용자차단, 나가기)으로 단순화, 검색·클립 제거 */
function DirectChatHeader({ room, users, user, onlineUsers, onBack, onDirectSettings, onVideoCall, onLeave, onBlockUser, onUnblockUser, isBlockedByMe = false, onClose, onMaximize, isMaximized, videoCount = 0 }) {
  if (!room || room.type !== 'direct') return null
  const otherId  = room.members?.find(id => id !== user?.id)
  const other    = users.find(u => u.id === otherId)
  const name     = other ? getDisplayName(other) : (room.name || '')
  const isOnline = onlineUsers.has(otherId)
  // [FIX 2026-06-02] 회사명 미표시 원인 보강 —
  //   ① other 가 users 에 없음(게스트/외부/숨김) → room.tenantName 폴백
  //   ② other.tenantName 비어있음(게스트 memberType 9 등) → room.tenantName, 그래도 없으면 '게스트'
  const headerCompany =
    other?.tenantName ||
    room.tenantName ||
    (other && Number(other.memberType) === 9 ? '게스트' : '')
  return (
    <div className="flex items-center gap-3 px-4 flex-shrink-0" style={{ ...HEADER_STYLE, height: '52px' }}>
      <button onClick={onBack} className="md:hidden flex-shrink-0" style={{...HDR_ICON_BTN, width:44, height:44, borderRadius:10}}>
        <ArrowLeft size={20} />
      </button>
      {/* 아바타 */}
      <div style={{ position:'relative', flexShrink:0 }}>
        <div style={{ borderRadius:'50%', border:'2px solid #d0daea', overflow:'hidden', width:34, height:34 }}>
          <Avatar user={other} size={8.5} />
        </div>
        <span style={{ position:'absolute', bottom:0, right:0, width:9, height:9, borderRadius:'50%', background: isOnline ? '#22c55e' : '#9ca3af', border:'2px solid #f0f4fa' }} />
      </div>
      {/* 이름/회사/상태 */}
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:13.5, fontWeight:700, color:HDR_TEXT_COLOR, display:'flex', alignItems:'center', gap:5, flexWrap:'nowrap', overflow:'hidden' }}>
          <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{name}</span>
          {headerCompany && (
            <span style={{ fontSize:10, fontWeight:600, color:'#5a7a9a', flexShrink:0 }}>{headerCompany}</span>
          )}
          <span style={{ fontSize:9, padding:'2px 6px', borderRadius:4, background:'#dbeafe', color:'#1d4ed8', fontWeight:700, flexShrink:0 }}>1:1</span>
        </div>
        <div style={{ fontSize:11, color: isOnline ? '#22c55e' : '#9ca3af', marginTop:1 }}>
          {isOnline ? '● 온라인' : '● 오프라인'}
        </div>
      </div>
      <div style={{ display:'flex', alignItems:'center', gap:4 }}>
        {/* 화상채팅 */}
        <div style={{ position:'relative' }}>
          <button onClick={onVideoCall} title="화상채팅"
            style={{ ...HDR_ICON_BTN, background: videoCount > 0 ? '#feeaea' : '#dbeafe', color: videoCount > 0 ? '#cc3030' : '#1d4ed8' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none">
              <rect x="3" y="8" width="12" height="8" rx="2"/>
              <path d="M15.3 10.6l4.3-2.4A.8.8 0 0121 9v6a.8.8 0 01-1.4.5l-4.3-2.4V10.6z"/>
            </svg>
          </button>
          {videoCount > 0 && (
            <span style={{ position:'absolute', top:-3, right:-3, width:14, height:14, background:'#e84040', color:'#fff', fontSize:8, fontWeight:700, borderRadius:'50%', border:'1.5px solid #f0f4fa', display:'flex', alignItems:'center', justifyContent:'center', pointerEvents:'none' }}>{videoCount}</span>
          )}
        </div>
        {/* ≡ 더보기 드롭다운 */}
        <MoreMenu items={[
          {
            label: '대화 설정',
            icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#4a7aff" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93l-1.41 1.41M5.34 18.66l-1.41 1.41M4.93 4.93l1.41 1.41"/></svg>,
            action: onDirectSettings,
          },
          'sep',
          isBlockedByMe ? {
            label: '차단 해제',
            icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#2455a4" strokeWidth="2" strokeLinecap="round"><path d="M1 1l22 22M16.72 11.06A10.94 10.94 0 0 1 19 12s-4 5-9 5a7.4 7.4 0 0 1-4.2-1.4M6.53 6.56A10.83 10.83 0 0 1 10 5c5 0 9 4 9 7a9 9 0 0 1-1.34 2.81"/><path d="M9.9 4.24A9 9 0 0 1 12 4c5 0 9 4 9 7s-4 7-9 7"/></svg>,
            action: () => onUnblockUser?.(other),
            color: '#2455a4',
            bg: '#eff4ff',
          } : {
            label: '차단하기',
            icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#cc5500" strokeWidth="2" strokeLinecap="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>,
            action: () => onBlockUser?.(other),
            color: '#cc5500',
            bg: '#fff4e5',
          },
          'sep',
          {
            label: '채팅방 나가기',
            icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#cc3030" strokeWidth="2" strokeLinecap="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="3" y1="12" x2="15" y2="12"/></svg>,
            action: onLeave, danger: true,
          },
        ]} />
        {/* 최대화 토글 */}
        {onMaximize && (
          <button onClick={onMaximize} title={isMaximized ? '원래 크기' : '최대화'}
            style={{ ...HDR_ICON_BTN, ...(isMaximized ? { background:'var(--accent-light)', color:'var(--accent)' } : {}) }}
            onMouseEnter={e => { e.currentTarget.style.background='var(--accent-light)'; e.currentTarget.style.color='var(--accent)' }}
            onMouseLeave={e => { if (!isMaximized) { e.currentTarget.style.background=HDR_ICON_BTN.background; e.currentTarget.style.color=HDR_ICON_BTN.color } }}>
            {isMaximized
              ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="10" y1="14" x2="3" y2="21"/><line x1="21" y1="3" x2="14" y2="10"/></svg>
              : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
            }
          </button>
        )}
        {/* 창 닫기 */}
        {onClose && (
          <button onClick={onClose} title="채팅창 닫기"
            style={{ ...HDR_ICON_BTN, marginLeft:2 }}
            onMouseEnter={e => { e.currentTarget.style.background='#feeaea'; e.currentTarget.style.color='#cc3030' }}
            onMouseLeave={e => { e.currentTarget.style.background=HDR_ICON_BTN.background; e.currentTarget.style.color=HDR_ICON_BTN.color }}>
            <X size={14} />
          </button>
        )}
      </div>
    </div>
  )
}

function MobileNav({ activeMenu, onMenuChange, onMoreToggle, badges = {}, isAnyRinging = false, isGuest = false }) {
  const { isMobile } = useBreakpoint()
  const TABS = [
    { key: 'contacts', label: '주소록', badge: 0,
      icon: (on) => (
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
          <circle cx="9" cy="8" r="4" fill={on?'#1a1a1a':'#bbbec4'}/>
          <path d="M1 21c0-4 3.6-7 8-7s8 3 8 7" fill={on?'#1a1a1a':'#bbbec4'}/>
          <circle cx="18" cy="8" r="2.8" fill={on?'#1a1a1a':'#bbbec4'} opacity=".5"/>
          <path d="M20 14.5c2 .6 3 2.2 3 4.5" stroke={on?'#1a1a1a':'#bbbec4'} strokeWidth="1.5" fill="none" opacity=".5"/>
        </svg>
      )
    },
    { key: 'chat', label: '채팅', badge: badges.chat, ringAlert: isAnyRinging,
      icon: (on) => (
        <svg width="26" height="26" viewBox="0 0 24 24" fill={on?'#1a1a1a':'#bbbec4'}>
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
        </svg>
      )
    },
    { key: 'note', label: '쪽지', badge: badges.note,
      icon: (on) => (
        <svg width="26" height="26" viewBox="0 0 24 24">
          <rect x="2" y="4" width="20" height="16" rx="2.5" fill={on?'#1a1a1a':'#bbbec4'}/>
          <path d="M2 7l10 7 10-7" stroke="#fff" strokeWidth="1.9" fill="none"/>
        </svg>
      )
    },
    // [CHANGE 2026-06-16] Flutter 모바일 UI 정렬 — '알림'(invites)은 더보기로 이동, 그 자리에 '공지'(notice) 탭
    { key: 'notice', label: '공지', badge: badges.notice,
      icon: (on) => (
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none"
          stroke={on ? '#1a1a1a' : '#bbbec4'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8a3 3 0 0 1 0 6"/>
          <path d="M10 8v11a1 1 0 0 1 -1 1h-1a1 1 0 0 1 -1 -1v-5"/>
          <path d="M12 8l4.524 -3.77a.9 .9 0 0 1 1.476 .692v12.156a.9 .9 0 0 1 -1.476 .692l-4.524 -3.77h-8a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h8"/>
        </svg>
      )
    },
    // [HIDDEN] 메모 메뉴 — 추후 사용 예정 시 아래 주석 해제
    // { key: 'memo', label: '메모', badge: 0,
    //   icon: (on) => (
    //     <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke={on?'#1a1a1a':'#bbbec4'} strokeWidth="2" strokeLinecap="round">
    //       <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
    //       <polyline points="14 2 14 8 20 8"/>
    //       <line x1="16" y1="13" x2="8" y2="13"/>
    //       <line x1="16" y1="17" x2="8" y2="17"/>
    //     </svg>
    //   )
    // },
    { key: '__more__', label: '더보기', badge: 0,
      icon: () => (
        <svg width="26" height="26" viewBox="0 0 26 26">
          <circle cx="7"  cy="13" r="2.2" fill="#bbbec4"/>
          <circle cx="13" cy="13" r="2.2" fill="#bbbec4"/>
          <circle cx="19" cy="13" r="2.2" fill="#bbbec4"/>
        </svg>
      )
    },
  ]

  if (!isMobile) return null

  return (
    <>
    <style>{`@keyframes atpulse{0%,100%{opacity:1}50%{opacity:.45}}`}</style>
    <div className="md:hidden"
      style={{ background:'#fff', borderTop:'1px solid #ebebeb',
        paddingBottom:'env(safe-area-inset-bottom, 0px)', display:'flex',
        flexShrink: 0, width: '100%',
        height: 'calc(54px + env(safe-area-inset-bottom, 0px))',
      }}>
      {(isGuest ? TABS.filter(t => t.key === 'chat' || t.key === '__more__') : TABS).map(({ key, icon, badge, label, ringAlert }) => {
        const isOn = activeMenu === key
        return (
          <button key={key}
            aria-label={label || key}
            onTouchEnd={(e) => {
              e.preventDefault()  // click 이벤트 중복 방지
              e.currentTarget.style.backgroundColor = 'transparent'
              if (key === '__more__') { onMoreToggle() } else { onMenuChange(key) }
            }}
            onClick={(e) => {
              if (key === '__more__') { onMoreToggle() } else { onMenuChange(key) }
            }}
            style={{
              flex:1, display:'flex', flexDirection:'column', alignItems:'center',
              justifyContent:'center', padding:'6px 0 4px',
              border:'none', background:'transparent', cursor:'pointer',
              minHeight:50, minWidth:44, position:'relative',    // [UPDATED] WCAG 44×44 최소 충족
              WebkitTapHighlightColor:'transparent', fontFamily:'inherit',
              touchAction:'manipulation',
              transition: 'background-color .1s',
            }}
            onTouchStart={(e) => { e.currentTarget.style.backgroundColor = '#f5f7fa' }}
            onTouchCancel={(e) => { e.currentTarget.style.backgroundColor = 'transparent' }}
          >
            <div style={{ position:'relative', display:'flex' }}>
              {icon(isOn)}
              {(badge > 0 || ringAlert) && (
                <span style={{
                  position:'absolute', top:-4, right:-8,
                  minWidth:17, height:17, borderRadius:9,
                  background: ringAlert ? '#7c3aed' : '#e5534b',
                  color:'#fff',
                  fontSize:9, fontWeight:700,
                  display:'flex', alignItems:'center', justifyContent:'center',
                  padding:'0 4px', border:'2px solid #fff',
                  animation: ringAlert ? 'atpulse 1s ease-in-out infinite' : 'none',
                }}>{badge > 0 ? (badge > 99 ? '99+' : badge) : ''}</span>
              )}
            </div>
            {label && (
              <span style={{
                fontSize: 9.5, marginTop: 2,
                color: isOn ? '#1a1a1a' : '#bbbec4',
                fontWeight: isOn ? 700 : 400,
                fontFamily: 'inherit', lineHeight: 1,
              }}>{label}</span>
            )}
          </button>
        )
      })}
    </div>
    </>
  )
}

/* ── 요일/시간대별 동적 안내 문구 ── */
function DynamicGreeting() {
  const now   = new Date()
  const day   = now.getDay()        // 0=일 1=월 ... 6=토
  const hour  = now.getHours()
  const user  = useStore(s => s.user)
  const name  = user?.username?.split(' ')[0] || ''

  const dayKo  = ['일요일','월요일','화요일','수요일','목요일','금요일','토요일'][day]
  const isWeekend = day === 0 || day === 6

  // 시간대 구분
  const period =
    hour < 6  ? 'dawn' :
    hour < 12 ? 'morning' :
    hour < 14 ? 'noon' :
    hour < 18 ? 'afternoon' :
    hour < 21 ? 'evening' : 'night'

  // 요일+시간대별 메시지 풀
  const messages = {
    dawn:      ['야근 중이신가요? 커피 한 잔 하세요 ☕', '이른 새벽, 오늘도 파이팅이에요 🌙', '가장 조용한 시간, 집중력이 최고예요 ✨'],
    morning:   [
      isWeekend
        ? `좋은 ${dayKo} 아침이에요 🌤 여유로운 하루 되세요`
        : `좋은 ${dayKo} 아침이에요 ☀️ 오늘도 좋은 하루 시작해요`,
      `${name ? name + '님, ' : ''}오늘 할 일을 정리해볼까요? 📋`,
      '새로운 하루가 시작됐어요. 어떤 대화를 시작해볼까요? 💬',
    ],
    noon:      ['점심 드셨나요? 잠깐 쉬어가요 🍱', '오후도 힘차게 달려봐요 💪', '식곤증 조심하세요 😴 커피 타임~'],
    afternoon: [
      day === 5 ? '불금이에요! 오늘 마무리 잘 하고 주말 즐겨요 🎉' : `${dayKo} 오후, 집중력이 필요할 때예요 🎯`,
      '오늘 중요한 대화, 놓친 건 없나요? 📬',
      `${name ? name + '님, ' : ''}잠깐 팀원들과 소통해보세요 👥`,
    ],
    evening:   ['퇴근 준비 되셨나요? 오늘 수고하셨어요 🙌', '저녁 시간, 마무리 정리 한 번 어때요? 📝', '오늘 하루도 고생하셨어요 ✅'],
    night:     ['늦게까지 고생이 많으세요 🌙', '야간 작업 중이신가요? 집중력 응원해요 💡', `${dayKo} 밤, 오늘도 수고하셨어요 🌟`],
  }

  // 분을 기준으로 메시지 순환 (페이지 새로고침마다 다른 메시지)
  const pool = messages[period]
  const msg  = pool[now.getMinutes() % pool.length]

  return (
    <div style={{ textAlign:'center' }}>
      <p style={{ fontSize:13, color:'var(--text-3)', lineHeight:1.8, marginBottom:4 }}>
        {msg}
      </p>
      <p style={{ fontSize:11, color:'var(--text-4)', lineHeight:1.6 }}>
        {(() => {
          const n = new Date()
          const days = ['일','월','화','수','목','금','토']
          const h = n.getHours(), m = String(n.getMinutes()).padStart(2,'0')
          const ampm = h < 12 ? '오전' : '오후', h12 = h % 12 || 12
          return `${n.getFullYear()}년 ${n.getMonth()+1}월 ${n.getDate()}일 (${days[n.getDay()]}) ${ampm} ${h12}:${m}`
        })()}
      </p>
    </div>
  )
}

/* ── 메인 컨텐츠 ── */

/* ── 팝업 위치: 채팅 영역 타이틀바 아래 우측상단 ── */
function popupPos() {
  const SIDEBAR_W  = 76 + 280  // 아이콘바(at-sb) + 목록패널(at-list)
  const TOOLBAR_H  = 48        // 상단 컨트롤 툴바 높이 + 여백
  const PAD        = 12
  return { x: SIDEBAR_W + PAD, y: TOOLBAR_H }
}

// ── 비회원 이메일 초대 모달 ────────────────────────────────────────────
// [v3 2026-05-07] panelMode='panel' 일 때 좌측 상단 패널 (ERP 초대와 동일)
function ExternalInviteModal({ room, onClose, onOpenPartnerTab, initialMode = 'partner', panelMode = 'modal' }) {
  const isPanel = panelMode === 'panel'
  const [mode,            setMode]            = React.useState(initialMode)  // 'partner' | 'guest'
  const [email,           setEmail]           = React.useState('')
  const [msg,             setMsg]             = React.useState('')
  const [expire,          setExpire]          = React.useState('72h')
  const [state,           setState]           = React.useState('idle')  // idle|sending|done|error|already_partner
  const [errText,         setErrText]         = React.useState('')
  const [linkUrl,         setLinkUrl]         = React.useState('')
  const [copied,          setCopied]          = React.useState(false)
  const [alreadyInfo,     setAlreadyInfo]     = React.useState(null)  // { partnerId, invitedByName }

  // [v3] ESC 닫기 (panel 모드)
  React.useEffect(() => {
    if (!isPanel) return
    const onKey = (e) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isPanel, onClose])

  // 파트너 초대 전송
  const handlePartnerSend = async () => {
    if (!email.trim()) { setErrText('이메일을 입력하세요.'); return }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setErrText('올바른 이메일 형식이 아닙니다.'); return }
    setState('sending'); setErrText('')
    try {
      // inviteeName: 이메일 @ 앞부분 or 직접 입력 이름
      const _inviteeName = email.trim().split('@')[0] || '초대 받는 분'
      const res = await http.post('/external-invite', {
        email: email.trim(),
        roomId: room?.id || null,
        message: msg.trim() || undefined,
        inviteeName: _inviteeName,
      })
      if (res.isErpMember) {
        // [FIX 파트너초대] 당사/타사 ERP 구분 안내
        // [CHANGE 2026-07-30] 문구 통일 — 'ERP' 표현 제거 + 친구 추가로 안내
        setErrText(res.error || '가입 회원입니다. 친구 추가를 이용하세요.')
        setState('idle'); return
      }
      if (res.isAlreadyPartner) {
        setAlreadyInfo({ partnerId: res.partnerId, invitedByName: res.invitedByName, partnerName: res.partnerName })
        setState('already_partner'); return
      }
      if (res.isPendingInvite) {
        setAlreadyInfo({ invitedAt: res.invitedAt })
        setState('pending_invite'); return
      }
      // [FIX 파트너초대 뱃지] 발송 즉시 대기중 목록에 추가 → 알림 뱃지 즉시 반영
      useStore.getState().setPendingPartnerInvites([
        { id: res.id || Date.now(), email: email.trim(), status: 'pending', createdAt: new Date().toISOString() },
        ...(useStore.getState().pendingPartnerInvites || []),
      ])
      // [FIX 배지동기화] 초대 보낸함 목록·카운트 즉시 갱신
      window.dispatchEvent(new CustomEvent('at:invite:refresh'))
      setState('done')
    } catch (e) {
      setErrText(e?.message || '초대 발송에 실패했습니다.')
      setState('error')
    }
  }

  // 1회용 링크 생성
  const handleGuestLink = async () => {
    setState('sending'); setErrText('')
    try {
      const res = await http.post('/external-invite', {
        roomId: room?.id || null,
        guestLink: true,
        expire,
      })
      setLinkUrl(res.inviteUrl || '')
      setState('done')
    } catch (e) {
      setErrText(e?.message || '링크 생성에 실패했습니다.')
      setState('error')
    }
  }

  const handleCopy = () => {
    navigator.clipboard.writeText(linkUrl).then(() => {
      setCopied(true); setTimeout(() => setCopied(false), 2000)
    })
  }

  const reset = () => {
    setState('idle'); setErrText(''); setEmail(''); setMsg('')
    setLinkUrl(''); setCopied(false)
  }

  const S = {
    // [v3 2026-05-07] panel 모드: 좌측 상단 absolute wrapper 안에서 사용 → overlay/card 비활성
    //                modal 모드: 기존 fixed overlay + 가운데 카드
    overlay: isPanel
      ? { display:'flex', flexDirection:'column', flex:1, overflow:'hidden', background:'var(--bg-surface, #fff)' }
      : { position:'fixed', inset:0, background:'rgba(0,0,0,.45)', zIndex:2000,
          display:'flex', alignItems:'center', justifyContent:'center', padding:16 },
    card: isPanel
      ? { display:'flex', flexDirection:'column', flex:1, overflow:'auto', background:'transparent' }
      // [FIX 2026-07-24] 모바일 — 내용이 화면보다 길 때 하단이 잘려 보이지 않던 문제
      : { background:'var(--bg-surface)', borderRadius:16, width:'100%', maxWidth:430,
          maxHeight:'calc(100dvh - 32px)', overflowY:'auto', WebkitOverflowScrolling:'touch',
          boxShadow:'0 24px 64px rgba(0,0,0,.22)' },
    head: { padding:'12px 16px 10px', borderBottom:'.5px solid var(--border-s)',
      display:'flex', alignItems:'center', justifyContent:'space-between' },
    body: { padding:'14px 16px', display:'flex', flexDirection:'column', gap:10 },
    lbl:  { fontSize:11, color:'var(--text-3)', fontWeight:500, marginBottom:3, display:'block' },
    // [FIX 2026-07-24] 모바일 브라우저 다크/야간모드에서 입력 글자색이 흐리게 보이는 문제
    //   → 검정으로 고정 (-webkit-text-fill-color 로 자동반전 방지)
    inp:  { width:'100%', padding:'10px 12px', borderRadius:9, border:'.5px solid var(--border)',
      fontSize:14, color:'var(--text-1)', WebkitTextFillColor:'var(--text-1)', opacity:1,
      outline:'none', fontFamily:'inherit',
      background:'var(--bg-surface)', boxSizing:'border-box' },
    btnP: { flex:1, padding:'10px 0', borderRadius:9, border:'none', background:'#2563eb',
      color:'#fff', fontSize:13, fontWeight:600, cursor:'pointer', fontFamily:'inherit' },
    btnS: { flex:1, padding:'10px 0', borderRadius:9, border:'.5px solid var(--border)',
      background:'none', color:'var(--text-2)', fontSize:13, cursor:'pointer', fontFamily:'inherit' },
  }

  // 대기 중인 초대 존재 화면
  if (state === 'pending_invite') return (
    <div style={S.overlay} onClick={e => { if (isPanel) return; if (e.target === e.currentTarget) onClose() }}>
      <div style={S.card}>
        <div style={{ ...S.body, alignItems:'center', textAlign:'center', gap:14, padding:'28px 20px' }}>
          <div style={{ width:52, height:52, borderRadius:'50%', background:'#eff6ff',
            border:'.5px solid #bfdbfe', display:'flex', alignItems:'center', justifyContent:'center' }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="10"/>
              <polyline points="12 6 12 12 16 14"/>
            </svg>
          </div>
          <div style={{ fontSize:15, fontWeight:600, color:'var(--text-1)' }}>이미 초대가 진행 중입니다</div>
          <div style={{ fontSize:12, color:'var(--text-3)', lineHeight:1.7 }}>
            <strong style={{ color:'var(--text-2)' }}>{email}</strong>에게<br/>
            유효한 초대 링크가 이미 발송되어 있습니다.<br/>
            {alreadyInfo?.invitedAt && (
              <span>발송 시각: {new Date(alreadyInfo.invitedAt).toLocaleString('ko-KR')}<br/></span>
            )}
            <span style={{ color:'#f59e0b' }}>재발송 시 이전 링크는 계속 유효합니다.</span>
          </div>
          <div style={{ display:'flex', gap:8, width:'100%', marginTop:4 }}>
            <button style={{ ...S.btnS, flex:'none', width:80 }} onClick={reset}>취소</button>
            <button style={{ ...S.btnP }} onClick={async () => {
              // 재발송 강제 처리 — 서버에 force 플래그 전달
              setState('sending'); setErrText('')
              try {
                await http.post('/external-invite', {
                  email: email.trim(), roomId: room?.id || null,
                  message: msg.trim() || undefined, forceResend: true,
                })
                setState('done')
              } catch (e) {
                setErrText(e?.message || '재발송 실패'); setState('error')
              }
            }}>재발송</button>
          </div>
        </div>
      </div>
    </div>
  )

  // 이미 파트너 등록됨 화면
  if (state === 'already_partner') return (
    <div style={S.overlay} onClick={e => { if (isPanel) return; if (e.target === e.currentTarget) onClose() }}>
      <div style={S.card}>
        <div style={{ ...S.body, alignItems:'center', textAlign:'center', gap:14, padding:'28px 20px' }}>
          <div style={{ width:52, height:52, borderRadius:'50%', background:'#fffbeb',
            border:'.5px solid #fde68a', display:'flex', alignItems:'center', justifyContent:'center' }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#d97706" strokeWidth="2" strokeLinecap="round">
              <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/>
              <path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/>
            </svg>
          </div>
          <div style={{ fontSize:15, fontWeight:600, color:'var(--text-1)' }}>이미 파트너로 등록된 사용자입니다</div>
          <div style={{ fontSize:12, color:'var(--text-3)', lineHeight:1.7 }}>
            <strong style={{ color:'var(--text-2)' }}>{alreadyInfo?.partnerName || email}</strong>
            {alreadyInfo?.partnerName ? `(${email})` : ''}님은<br/>
            {alreadyInfo?.invitedByName
              ? <><strong style={{ color:'var(--text-2)' }}>{alreadyInfo.invitedByName}</strong>님이 이미 초대한 파트너입니다.<br/></>
              : '이미 파트너 탭에 등록되어 있습니다.'
            }
            주소록 파트너 탭에서 바로 대화를 시작하세요.
          </div>
          <div style={{ display:'flex', gap:8, width:'100%', marginTop:4 }}>
            <button style={{ ...S.btnS, flex:'none', width:80 }} onClick={reset}>다시 입력</button>
            {onOpenPartnerTab && (
              <button style={{ ...S.btnP }}
                onClick={() => { onClose(); onOpenPartnerTab() }}>
                파트너 탭으로 이동
              </button>
            )}
            {!onOpenPartnerTab && (
              <button style={{ ...S.btnP }} onClick={onClose}>확인</button>
            )}
          </div>
        </div>
      </div>
    </div>
  )

  // 완료 화면
  if (state === 'done') {
    if (mode === 'partner') return (
      <div style={S.overlay} onClick={e => { if (isPanel) return; if (e.target === e.currentTarget) onClose() }}>
        <div style={S.card}>
          <div style={{ ...S.body, alignItems:'center', textAlign:'center', gap:14, padding:'32px 20px' }}>
            <div style={{ width:52, height:52, borderRadius:'50%', background:'#f0fdf4',
              border:'.5px solid #bbf7d0', display:'flex', alignItems:'center', justifyContent:'center' }}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="2.5" strokeLinecap="round">
                <polyline points="20 6 9 17 4 12"/>
              </svg>
            </div>
            <div style={{ fontSize:15, fontWeight:600, color:'var(--text-1)' }}>파트너 초대 이메일 발송 완료</div>
            <div style={{ fontSize:12, color:'var(--text-3)', lineHeight:1.7 }}>
              <strong style={{ color:'var(--text-2)' }}>{email}</strong>으로<br/>
              초대 링크를 전송했습니다.
            </div>
            <div style={{ display:'flex', gap:8, width:'100%', marginTop:4 }}>
              <button style={{ ...S.btnS, flex:'none', width:80 }} onClick={reset}>다시 초대</button>
              <button style={{ ...S.btnP }} onClick={onClose}>확인</button>
            </div>
          </div>
        </div>
      </div>
    )
    // guest link done
    return (
      <div style={S.overlay} onClick={e => { if (isPanel) return; if (e.target === e.currentTarget) onClose() }}>
        <div style={S.card}>
          <div style={{ ...S.body, gap:14, padding:'20px 16px' }}>
            <div style={{ display:'flex', alignItems:'center', gap:10 }}>
              <div style={{ width:36, height:36, borderRadius:10, background:'#f3e8ff',
                display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#7c3aed" strokeWidth="2" strokeLinecap="round">
                  <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/>
                  <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/>
                </svg>
              </div>
              <div>
                <div style={{ fontSize:13, fontWeight:600, color:'var(--text-1)' }}>1회용 초대 링크 생성됨</div>
                <div style={{ fontSize:10.5, color:'var(--text-3)', marginTop:1 }}>
                  유효기간: {expire === '24h' ? '24시간' : expire === '72h' ? '72시간' : '7일'} · 1회만 사용 가능
                </div>
              </div>
            </div>
            <div style={{ display:'flex', alignItems:'center', gap:8, padding:'10px 12px',
              borderRadius:9, background:'var(--bg-panel)', border:'.5px solid var(--border)' }}>
              <div style={{ flex:1, fontSize:11, color:'var(--text-3)', overflow:'hidden',
                textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{linkUrl}</div>
              <button onClick={handleCopy}
                style={{ padding:'5px 12px', borderRadius:7, border:'none',
                  background: copied ? '#16a34a' : '#2563eb',
                  color:'#fff', fontSize:11, fontWeight:600,
                  cursor:'pointer', fontFamily:'inherit', flexShrink:0, transition:'background .2s' }}>
                {copied ? '복사됨 ✓' : '복사'}
              </button>
            </div>
            <div style={{ fontSize:11, color:'var(--text-3)', lineHeight:1.6,
              background:'var(--bg-panel)', borderRadius:8, padding:'9px 11px' }}>
              이 링크를 <strong style={{ color:'var(--text-2)' }}>카카오톡·문자·이메일</strong>로 공유하세요.<br/>
              수신자는 닉네임만 입력하면 채팅방에 바로 참여합니다.
            </div>
            <div style={{ display:'flex', gap:8 }}>
              <button style={{ ...S.btnS, flex:'none', width:80 }} onClick={reset}>다시 생성</button>
              <button style={S.btnP} onClick={onClose}>닫기</button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // ── 파트너 초대 전용 페이지 (탭·안내문구 없는 간결한 폼) ──
  if (initialMode === 'partner') {
    return (
      <div style={S.overlay} onClick={e => { if (isPanel) return; if (e.target === e.currentTarget) onClose() }}>
        <div style={S.card}>
          <div style={S.head}>
            <div style={{ display:'flex', alignItems:'center', gap:8 }}>
              <div style={{ width:28, height:28, borderRadius:7, background:'#eff6ff',
                display:'flex', alignItems:'center', justifyContent:'center' }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" strokeLinecap="round">
                  <path d="M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="8.5" cy="7" r="4"/>
                  <line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/>
                </svg>
              </div>
              <div style={{ fontSize:13, fontWeight:600, color:'var(--text-1)' }}>파트너 초대</div>
            </div>
            <button onClick={onClose} style={{ width:24, height:24, borderRadius:'50%',
              background:'var(--bg-hover)', border:'none', cursor:'pointer',
              display:'flex', alignItems:'center', justifyContent:'center' }}>
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2.5" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </div>
          <div style={S.body}>
            {state === 'done' ? (
              <div style={{ textAlign:'center', padding:'12px 0' }}>
                <div style={{ fontSize:28, marginBottom:8 }}>✉️</div>
                <div style={{ fontSize:14, fontWeight:600, color:'var(--text-1)', marginBottom:4 }}>초대 이메일을 발송했습니다</div>
                <div style={{ fontSize:12, color:'var(--text-3)', marginBottom:16 }}>
                  <span style={{ color:'#2563eb' }}>{email}</span>으로 발송됐습니다.
                </div>
                <button style={{ ...S.btnP, width:'100%' }} onClick={onClose}>확인</button>
              </div>
            ) : (
              <>
                {errText && (
                  <div style={{ padding:'8px 11px', borderRadius:8, background:'#fef2f2',
                    border:'.5px solid #fecaca', fontSize:11.5, color:'#dc2626' }}>
                    {errText}
                  </div>
                )}
                <div>
                  <span style={S.lbl}>초대할 이메일 주소 *</span>
                  <input style={{ ...S.inp, borderColor: errText ? '#ef4444' : 'var(--border)' }}
                    type="email" placeholder="partner@company.com"
                    value={email} onChange={e => { setEmail(e.target.value); setErrText('') }}
                    onKeyDown={e => e.key === 'Enter' && handlePartnerSend()}
                    autoFocus
                  />
                </div>
                <div>
                  <span style={S.lbl}>초대 메시지 (선택)</span>
                  <textarea style={{ ...S.inp, resize:'none', height:72, lineHeight:1.5 }}
                    placeholder="안녕하세요, 업무 협의를 위해 초대드립니다."
                    value={msg} onChange={e => setMsg(e.target.value)}
                  />
                </div>
                <div style={{ display:'flex', gap:8, paddingTop:2 }}>
                  <button style={S.btnS} onClick={onClose}>취소</button>
                  <button style={{ ...S.btnP, opacity: state === 'sending' ? .6 : 1 }}
                    disabled={state === 'sending'} onClick={handlePartnerSend}>
                    {state === 'sending' ? '발송 중...' : '초대 이메일 발송'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div style={S.overlay} onClick={e => { if (isPanel) return; if (e.target === e.currentTarget) onClose() }}>
      <div style={S.card}>

        {/* 헤더 */}
        <div style={S.head}>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <div style={{ width:28, height:28, borderRadius:7,
              background: mode === 'partner' ? '#eff6ff' : '#f3e8ff',
              display:'flex', alignItems:'center', justifyContent:'center' }}>
              {mode === 'partner'
                ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" strokeLinecap="round"><path d="M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>
                : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#7c3aed" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg>
              }
            </div>
            <div>
              <div style={{ fontSize:13, fontWeight:600, color:'var(--text-1)' }}>{mode === 'partner' ? '파트너 초대' : '1회용 링크 생성'}</div>
              {room?.name && <div style={{ fontSize:10, color:'var(--text-3)', marginTop:1 }}>{room.name}</div>}
            </div>
          </div>
          <button onClick={onClose} style={{ width:24, height:24, borderRadius:'50%',
            background:'var(--bg-hover)', border:'none', cursor:'pointer',
            display:'flex', alignItems:'center', justifyContent:'center' }}>
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2.5" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        {/* 탭 선택 — initialMode가 지정되면(partner/guest) 탭 숨김, default일 때만 탭 표시 */}
        {initialMode !== 'partner' && initialMode !== 'guest' && (
          <div style={{ display:'flex', gap:6, padding:'10px 16px 0', borderBottom:'.5px solid var(--border-s)' }}>
            {[
              { key:'partner', label:'🔑 파트너 초대', sub:'재로그인 가능' },
              { key:'guest',   label:'🔗 1회용 링크',  sub:'닉네임만·단발' },
            ].map(t => (
              <button key={t.key} onClick={() => { setMode(t.key); reset() }}
                style={{ flex:1, padding:'8px 6px 10px', border:'none', background:'none',
                  cursor:'pointer', fontFamily:'inherit',
                  borderBottom: mode === t.key ? '2px solid #2563eb' : '2px solid transparent',
                  color: mode === t.key ? '#2563eb' : 'var(--text-3)' }}>
                <div style={{ fontSize:12, fontWeight:500 }}>{t.label}</div>
                <div style={{ fontSize:9.5, marginTop:2 }}>{t.sub}</div>
              </button>
            ))}
          </div>
        )}

        <div style={S.body}>
          {errText && (
            <div style={{ padding:'8px 11px', borderRadius:8, background:'#fef2f2',
              border:'.5px solid #fecaca', fontSize:11.5, color:'#dc2626' }}>
              {errText}
            </div>
          )}

          {mode === 'partner' ? (
            <>
              {/* 파트너 안내 — partner 전용(탭 없음) 모드에서는 간결하게 */}
              {initialMode !== 'partner' && (
                <div style={{ background:'#eff6ff', borderRadius:8, padding:'8px 11px',
                  fontSize:11, color:'#1d4ed8', lineHeight:1.6 }}>
                  이메일로 초대 링크를 발송합니다. 수신자가 <strong>닉네임·비밀번호</strong> 설정 후
                  파트너 계정이 만들어지며, 귀사 직원 전체에게 프로필이 공개됩니다.
                </div>
              )}
              <div>
                <span style={S.lbl}>초대할 이메일 주소 *</span>
                <input style={{ ...S.inp, borderColor: errText ? '#ef4444' : 'var(--border)' }}
                  type="email" placeholder="partner@company.com"
                  value={email} onChange={e => { setEmail(e.target.value); setErrText('') }}
                  onKeyDown={e => e.key === 'Enter' && handlePartnerSend()}
                  autoFocus
                />
              </div>
              <div>
                <span style={S.lbl}>초대 메시지 (선택)</span>
                <textarea style={{ ...S.inp, resize:'none', height:60, lineHeight:1.5 }}
                  placeholder="안녕하세요, 업무 협의를 위해 초대드립니다."
                  value={msg} onChange={e => setMsg(e.target.value)}
                />
              </div>
              <div style={{ display:'flex', gap:8, paddingTop:2 }}>
                <button style={S.btnS} onClick={onClose}>취소</button>
                <button style={{ ...S.btnP, opacity: state === 'sending' ? .6 : 1 }}
                  disabled={state === 'sending'} onClick={handlePartnerSend}>
                  {state === 'sending' ? '발송 중...' : '초대 이메일 발송'}
                </button>
              </div>
            </>
          ) : (
            <>
              {/* 1회용 링크 안내 */}
              <div style={{ background:'#f3e8ff', borderRadius:8, padding:'8px 11px',
                fontSize:11, color:'#6b21a8', lineHeight:1.6 }}>
                링크를 받은 사람은 <strong>닉네임만 입력</strong>하면 채팅방에 바로 참여합니다.
                계정이 만들어지지 않으며 주소록에 추가되지 않습니다.
              </div>
              <div>
                <span style={S.lbl}>링크 유효기간</span>
                <div style={{ display:'flex', gap:6 }}>
                  {[['24h','24시간'],['72h','72시간'],['7d','7일']].map(([v,l]) => (
                    <button key={v} onClick={() => setExpire(v)}
                      style={{ flex:1, padding:'8px 0', borderRadius:8, cursor:'pointer',
                        fontFamily:'inherit', fontSize:12, fontWeight: expire===v ? 600 : 400,
                        background: expire===v ? '#eff6ff' : 'var(--bg-panel)',
                        border: expire===v ? '1.5px solid #2563eb' : '.5px solid var(--border)',
                        color: expire===v ? '#1e40af' : 'var(--text-3)' }}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              <div style={{ display:'flex', gap:8, paddingTop:2 }}>
                <button style={S.btnS} onClick={onClose}>취소</button>
                <button style={{ ...S.btnP, background:'#7c3aed', opacity: state === 'sending' ? .6 : 1 }}
                  disabled={state === 'sending'} onClick={handleGuestLink}>
                  {state === 'sending' ? '생성 중...' : '링크 생성'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function ChatContent() {
  const toast = useToast()

  // CFW(플로팅창)에서 toast 요청 수신
  useEffect(() => {
    const handler = (e) => toast(e.detail?.msg || '', e.detail?.type || 'info', e.detail?.action || null)
    window.addEventListener('at:toast', handler)
    return () => window.removeEventListener('at:toast', handler)
  }, [toast])

  // ── 세로정렬(좌측) resize 대응: x 고정값이므로 resize 핸들러 불필요 ──
  // _stackLeft 창은 x = SIDEBAR_W + PAD_LEFT 고정 → resize 영향 없음
  const {
    user, setUser, rooms, setRooms, setUsers, setTenants, noteUnread, setNoteUnread,
    noteReadTick, noteCancelledId,
    clearUnread, addRoom, removeRoom,
    currentRoom, setCurrentRoom, users, onlineUsers, mergeUsers, setContactAliases,
    pendingInvitations, setPendingInvitations, updateRoomMembers,
    groupSettingsBadges, setGroupSettingsBadge, clearGroupSettingsBadge,
    kickedAlert, clearKickedAlert,
    pendingDirectRequests, removePendingDirectRequest, setPendingDirectRequests,
    ws, openWindows, patchUser, logout, unread,
    pendingInvite,  // [FIX 2026-05-08 v6] 알림 카운트 계산용
    pendingPartnerInvites, setPendingPartnerInvites, removePendingPartnerInvite,
  } = useStore()

  // [v3 2026-04-28] 1회성 게스트 판별 — accountType 우선, memberType 호환
  //   사양: 1회성만 "초대받은 방에서만" 대화 가능. 파트너는 ERP와 자유롭게 대화
  const isGuest = isGuestFn(user)

  // ── [초대 링크] openRoom 쿼리파라미터 처리 — 초대 완료 후 해당 방 자동 오픈 ──
  const [searchParams, setSearchParams] = useSearchParams()
  // [FIX 2026-05-08 v6] 멤버용 채팅방 URL — /chat/r/:roomId 라우트 파라미터 처리
  const { roomId: routeRoomId } = useParams()
  const navigate = useNavigate()
  useEffect(() => {
    const openRoomId = searchParams.get('openRoom')
    if (!openRoomId) return
    if (!user || !rooms) return            // user / rooms 로드 대기
    const target = rooms.find(r => r.id === openRoomId)
    if (target) {
      openWindow(target)
      setSearchParams({}, { replace: true })  // URL에서 파라미터 제거
    } else {
      // [FIX 2026-06-10] 초대 자동입장(?openRoom=) 직후엔 방금 추가된 방이 rooms 에 아직 없을 수 있다
      //   (목록 동기화 지연 / 빈 그룹 숨김). 기존엔 여기서 그냥 끝나 메인 화면에 머물렀음.
      //   → /rooms/{id} 단건 조회로 가져와 store 에 추가하면 위 분기가 재실행되어 자동 입장한다.
      http.get(`/rooms/${openRoomId}`)
        .then(roomData => {
          if (roomData?.id) {
            useStore.setState(s => ({
              rooms: s.rooms.find(r => r.id === roomData.id) ? s.rooms : [roomData, ...s.rooms]
            }))
          } else {
            setSearchParams({}, { replace: true })
          }
        })
        .catch(() => setSearchParams({}, { replace: true }))
    }
  }, [searchParams, rooms, user]) // eslint-disable-line

  // [FIX 2026-05-08 v6] 멤버용 채팅방 URL 처리
  //   /chat/r/:roomId 진입 시 → 해당 방 자동 오픈 + URL 을 /chat 으로 변경
  //   권한 체크 — rooms 배열에 있으면 멤버, 없으면 fetch 시도 → 실패시 안내
  useEffect(() => {
    if (!routeRoomId) return
    if (!user || !rooms) return  // user 또는 rooms 로드 대기

    const target = rooms.find(r => r.id === routeRoomId)
    if (target) {
      // 멤버 — 즉시 입장
      openWindow(target)
      // URL 깔끔하게 — /chat 으로 변경 (history 에 잔존 안 함)
      navigate('/chat', { replace: true })
    } else {
      // rooms 에 없으면 fetch 시도 — 멤버지만 아직 sync 안 됐을 수도
      http.get(`/rooms/${routeRoomId}`)
        .then(roomData => {
          if (roomData?.id) {
            // rooms 에 추가 — 위 useEffect 재실행되어 자동 오픈
            useStore.setState(s => ({
              rooms: s.rooms.find(r => r.id === roomData.id)
                ? s.rooms
                : [roomData, ...s.rooms]
            }))
          }
        })
        .catch(err => {
          const status = err?.response?.status
          if (status === 403 || status === 404) {
            useStore.getState().addInAppToast?.({
              title: '접근 불가',
              body: '이 방의 멤버가 아닙니다',
              kind: 'warning',
              tag: `room-access-${routeRoomId}`,
            })
          } else {
            useStore.getState().addInAppToast?.({
              title: '오류',
              body: '방을 열 수 없습니다',
              kind: 'warning',
              tag: `room-error-${routeRoomId}`,
            })
          }
          navigate('/chat', { replace: true })
        })
    }
  }, [routeRoomId, rooms, user]) // eslint-disable-line

  const { settings, update: updateSettings } = useSettings()
  const [modal, setModal]                 = useState(null)

  // [FIX 2026-06-03] 환경설정/도움말 모달 — 바깥(다른 영역) 클릭 시 닫힘
  //   프로필 팝업처럼 모달 밖을 누르면 자동으로 닫힌다.
  //   FloatingPanel 자체([data-floating-panel])나 트레이/포털 메뉴 클릭은 제외.
  useEffect(() => {
    if (modal !== 'settings' && modal !== 'help') return
    const onDown = (e) => {
      const t = e.target
      if (t.closest?.('[data-floating-panel]')) return        // 패널 내부 클릭
      if (t.closest?.('[data-panel-tray]')) return             // 최소화 트레이
      if (t.closest?.('[role="menu"], [data-portal-menu]')) return // 드롭다운/포털
      setModal(null)
    }
    // mousedown 으로 잡아 다른 onClick 보다 먼저 닫음
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [modal])

  const [confirmState, setConfirmState]   = useState(null)
  // [v3 2026-05-07] 좌측 상단 고정 패널 — 동시 1개만 열림
  //   값: 'erpInvite' | 'directChat' | 'groupChat' | 'externalInvite' | null
  //   채팅창과 공존, ESC 또는 X 로 닫힘, 다른 패널 열면 자동 교체
  const [activePanel, setActivePanel]     = useState(null)
  // [NEW 2026-07-12] 사이드바 톱니 → '정렬' 선택 시 우측 패널 오픈 (친구 추가와 동일 위치)
  // [NEW 2026-07-12] 패널(채팅방 관리/정렬/친구 추가/파트너 초대) — '다른 영역' 클릭 시 닫기.
  //   기존 오버레이는 main 영역만 덮어서 좌측 사이드바를 클릭하면 안 닫혔다.
  //   → 문서 전역 mousedown 으로 패널 밖 클릭을 감지한다. (ESC/X 는 기존대로)
  const panelRef = useRef(null)
  useEffect(() => {
    if (!activePanel) return
    const h = (e) => {
      if (panelRef.current && !panelRef.current.contains(e.target)) setActivePanel(null)
    }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [activePanel])

  useEffect(() => {
    const hSort   = () => setActivePanel('chatSort')
    const hManage = () => setActivePanel('chatManage')
    window.addEventListener('at:openChatSortPanel', hSort)
    window.addEventListener('at:openChatManagePanel', hManage)
    return () => {
      window.removeEventListener('at:openChatSortPanel', hSort)
      window.removeEventListener('at:openChatManagePanel', hManage)
    }
  }, [])
  const [groupModalKey, setGroupModalKey] = useState(0)
  const [showSidebar, setShowSidebar]     = useState(true)
  const { isMobile, isTablet, isDesktop } = useBreakpoint()
  const videoCallTypes = useStore(s => s.videoCallTypes || {})
  const unreadNoticeCount = useStore(s => s.unreadNoticeCount || 0)  // [NEW 2026-06-16] 공지 탭 배지
  const [showSearch, setShowSearch]       = useState(false)
  const [initialMemoId, setInitialMemoId] = useState(null)
  const [memoFolderTag, setMemoFolderTag] = useState(null)
  const [initialNoteId,      setInitialNoteId]      = useState(null)
  const [initialNoteCompose, setInitialNoteCompose] = useState(false)
  const [initialNoteReceiver,setInitialNoteReceiver]= useState(null)
  // [NEW 2026-06-07] 복수 받는사람(방 참가자 전원) 지원
  const [initialNoteReceivers, setInitialNoteReceivers] = useState(null)
  const [noteBox,            setNoteBox]            = useState('inbox')
  const [noteModalKey,       setNoteModalKey]       = useState(0)
  const [initialNoteSelf,    setInitialNoteSelf]    = useState(false)
  const [noteRefresh,        setNoteRefresh]        = useState(0)

  /* ── 통합검색 결과 클릭 시 팝업만 오픈 (사이드바 전환 없음) ── */
  const [searchNoteId,  setSearchNoteId]  = useState(null)  // 검색→쪽지 팝업
  const [searchMemoId,  setSearchMemoId]  = useState(null)  // 검색→메모 팝업

  // [FIX 이슈2] 수신자가 쪽지를 읽으면 → NoteSubNav 수신확인 카운트 즉시 갱신
  useEffect(() => {
    if (noteReadTick) setNoteRefresh(v => v + 1)
  }, [noteReadTick])

  // 파트너 초대 모달 이벤트 리스너 — 주소록 파트너 탭 버튼에서 발생
  useEffect(() => {
    const handler = () => setExternalInviteRoom({ id: null, name: null, _mode: 'partner' })
    window.addEventListener('at:openPartnerInvite', handler)
    return () => window.removeEventListener('at:openPartnerInvite', handler)
  }, [])

  // [v3 2026-05-07 5d] ERP 초대 수락 시 자동 생성된 채팅방을 자동 오픈
  //   Sidebar의 handleAcceptContact 가 at:room:openById 이벤트 발생
  useEffect(() => {
    const handler = async (e) => {
      const { roomId, room: roomHint } = e.detail || {}
      if (!roomId) return

      const openIt = (r) => {
        openWindow(r)
        setFocus(r.id)
        setSidebarMenu('chat')
        if (window.innerWidth <= 767) setShowSidebar(false)   // 모바일: 방 오픈 시 대화창 표시
      }

      try {
        // 1) store 에서 찾기 (WS room_created/direct_status_changed 로 이미 추가됐을 수 있음)
        const fromStore = (useStore.getState().rooms || []).find(r => r.id === roomId)
        if (fromStore) { openIt(fromStore); return }

        // 2) [FIX 2026-07-12] 호출부가 서버 응답의 room 객체를 넘겼으면 즉시 오픈.
        //    (목록 동기화를 기다리지 않아도 되므로 '대화 클릭이 안 먹는' 케이스가 사라짐)
        if (roomHint?.id) {
          openIt(roomHint)
          // 목록도 뒤따라 갱신 (실패해도 창은 이미 열림)
          roomAPI.list().then(fresh => { if (fresh) setRooms(fresh) }).catch(() => {})
          return
        }

        // 3) [FIX 2026-07-12] 재시도 강화 —
        //    기존: 200ms 후 1회 재시도 + list 1회 새로고침 → 실패 시 '조용히 포기'(창 안 열림, 에러도 없음).
        //    서버 응답/WS 가 조금만 늦으면 대화 클릭이 먹지 않는 간헐 버그의 원인이었다.
        //    → 최대 ~3초 동안 backoff 재시도하며 매회 목록을 새로고침한다.
        const delays = [150, 300, 500, 800, 1200]
        for (const d of delays) {
          await new Promise(r => setTimeout(r, d))

          const cached = (useStore.getState().rooms || []).find(r => r.id === roomId)
          if (cached) { openIt(cached); return }

          const fresh = await roomAPI.list().catch(() => null)
          if (fresh) {
            setRooms(fresh)
            const found = fresh.find(r => r.id === roomId)
            if (found) { openIt(found); return }
          }
        }

        // 4) 끝까지 못 찾으면 '조용한 실패' 대신 사용자에게 알린다.
        console.warn('[at:room:openById] 방을 찾지 못함 — roomId:', roomId)
        toast('대화방을 여는 데 실패했습니다. 잠시 후 다시 시도해주세요.', 'error')
      } catch (err) {
        console.warn('[at:room:openById]', err)
      }
    }

    window.addEventListener('at:room:openById', handler)
    return () => window.removeEventListener('at:room:openById', handler)
  }, [rooms])

  // [FIX 2026-05-10] OS 알림 클릭 → 새 창 오픈 케이스 처리
  //   SW가 clients.openWindow(url?callRoom=id) 호출 시 → 이 effect가 roomId 감지 → CFW 자동 오픈
  //   기존 창이 있는 경우는 useWebSocket의 SW_NOTIF_CLICK postMessage 핸들러가 처리
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const callRoom = params.get('callRoom')
    if (!callRoom) return
    // URL에서 파라미터 제거 (히스토리 오염 방지)
    const clean = new URL(window.location.href)
    clean.searchParams.delete('callRoom')
    window.history.replaceState({}, '', clean)
    // rooms 로드 후 대상 방 오픈
    const tryOpen = (attempt = 0) => {
      const found = (useStore.getState().rooms || []).find(r => r.id === callRoom)
      if (found) {
        window.dispatchEvent(new CustomEvent('at:room:openById', { detail: { roomId: callRoom } }))
        return
      }
      if (attempt < 5) setTimeout(() => tryOpen(attempt + 1), 600)
    }
    setTimeout(() => tryOpen(), 400)
  }, []) // eslint-disable-line


  useEffect(() => {
    const handleAccept = async (e) => {
      const { roomId } = e.detail || {}
      if (!roomId) return
      const inv = (pendingInvitations || []).find(i => i.roomId === roomId)
      if (inv) {
        try {
          await http.post(`/invitations/${inv.id}/accept`)
          toast('그룹 초대를 수락했습니다', 'success')
          const fresh = await roomAPI.list()
          if (fresh) setRooms(fresh)
          const pending = await http.get('/invitations/pending').catch(() => [])
          setPendingInvitations(Array.isArray(pending) ? pending : [])
        } catch(e) { toast(e?.message || '수락 실패', 'error') }
      }
    }
    const handleReject = async (e) => {
      const { roomId } = e.detail || {}
      if (!roomId) return
      const inv = (pendingInvitations || []).find(i => i.roomId === roomId)
      if (inv) {
        try {
          await http.post(`/invitations/${inv.id}/reject`)
          toast('초대를 거절했습니다', 'info')
          setPendingInvitations((useStore.getState().pendingInvitations || []).filter(i => i.id !== inv.id))
          setRooms((useStore.getState().rooms || []).filter(r => r.id !== roomId))
        } catch(e) { toast(e?.message || '거절 실패', 'error') }
      }
    }
    window.addEventListener('at:acceptInvite', handleAccept)
    window.addEventListener('at:rejectInvite', handleReject)
    return () => {
      window.removeEventListener('at:acceptInvite', handleAccept)
      window.removeEventListener('at:rejectInvite', handleReject)
    }
  }, [pendingInvitations])

  // 그룹초대 토스트 수락/거절 이벤트 처리
  useEffect(() => {
    const handleAccepted = async (e) => {
      const { invitationId, roomId, inviteRoom } = e.detail || {}
      toast('초대를 수락했습니다', 'success')
      try {
        const fresh = await roomAPI.list()
        if (fresh) setRooms(fresh)
        const pending = await http.get('/invitations/pending').catch(() => [])
        setPendingInvitations(Array.isArray(pending) ? pending : [])
        // 수락 후 해당 채팅창 오픈
        const target = (fresh || []).find(r => r.id === roomId) || inviteRoom
        if (target?.id) openWindow(target)
      } catch {}
    }
    const handleRejected = async (e) => {
      const { invitationId, roomId } = e.detail || {}
      toast('초대를 거절했습니다', 'info')
      try {
        const pending = await http.get('/invitations/pending').catch(() => [])
        setPendingInvitations(Array.isArray(pending) ? pending : [])
        // _invitePending 방이 rooms/openWindows에 있으면 제거
        setRooms((useStore.getState().rooms || []).filter(r => r.id !== roomId))
        useStore.setState(s => ({
          openWindows: (s.openWindows || []).filter(w => w.id !== roomId)
        }))
      } catch {}
    }
    window.addEventListener('at:groupInviteAccepted', handleAccepted)
    window.addEventListener('at:groupInviteRejected', handleRejected)
    return () => {
      window.removeEventListener('at:groupInviteAccepted', handleAccepted)
      window.removeEventListener('at:groupInviteRejected', handleRejected)
    }
  }, [])

  // [FIX 이슈2] 발송취소 WS 수신 → 받은함/전체 갱신 + 배지 재조회
  useEffect(() => {
    if (!noteCancelledId) return
    let cancelled = false
    http.get('/notes/unread-count').then(r => { if (!cancelled) setNoteUnread((r?.count || 0) + (r?.sentUnread || 0)) }).catch(() => {})
    // at:note:read 이벤트 수신 시 noteUnread 재조회
    const handleNoteRead = () => http.get('/notes/unread-count').then(r => setNoteUnread((r?.count || 0) + (r?.sentUnread || 0))).catch(() => {})
    window.addEventListener('at:note:read', handleNoteRead)
    setNoteRefresh(v => v + 1)
    return () => { cancelled = true }
  }, [noteCancelledId])
  const [showMsgSearch, setShowMsgSearch] = useState(false)

  // [NEW 2026-06-07] FloatInputBar 쪽지 버튼 → 방 참가자 전원을 받는사람으로 새 쪽지 작성
  useEffect(() => {
    const h = (e) => {
      const { receivers, receiver } = e.detail || {}
      setInitialNoteId(null)
      setInitialNoteSelf(false)
      setNoteBox('inbox')
      if (Array.isArray(receivers) && receivers.length) {
        setInitialNoteReceivers(receivers)
        setInitialNoteReceiver(receivers[0] || null)
      } else {
        setInitialNoteReceivers(null)
        setInitialNoteReceiver(receiver || null)
      }
      setInitialNoteCompose(true)
      setNoteOpen(true)
      setNoteModalKey(k => k + 1)
    }
    window.addEventListener('at:openNoteCompose', h)
    return () => window.removeEventListener('at:openNoteCompose', h)
  }, [])
  const [msgSearchQ, setMsgSearchQ]       = useState('')
  const [addMemberRoom, setAddMemberRoom] = useState(null)
  const [externalInviteRoom, setExternalInviteRoom] = useState(null)   // 비회원 이메일 초대
  const [showInviteModal, setShowInviteModal] = useState(false)
  const [deviceCheck,   setDeviceCheck]   = useState(null)  // { mode:'video'|'audio' }
  const [videoCallOpen, setVideoCallOpen] = useState(false)
  const [callMode,      setCallMode]      = useState('video')  // 'video' | 'audio'
  const [callElapsed,   setCallElapsed]   = useState(0)        // 통화 경과 초
  const callTimerRef = useRef(null)
  const callRoomRef  = useRef(null)  // 통화 중인 방 — currentRoom 변경과 무관하게 유지
  const setActiveCallRoomId  = useStore(s => s.setActiveCallRoomId)
  const activeCallRoomId_    = useStore(s => s.activeCallRoomId)
  // [FIX 2026-05-19] activeCallRoomId 변경 감지 → 타이머 자동 시작/중지 + callMode 동기화
  // 발신자는 startCall에서, 수신자는 이 effect에서 타이머 시작됨
  const prevCallRoomRef = useRef(null)
  useEffect(() => {
    if (activeCallRoomId_ && !prevCallRoomRef.current) {
      // null → 값: 통화 시작 (수신 수락 포함)
      clearInterval(callTimerRef.current)
      setCallElapsed(0)
      callTimerRef.current = setInterval(() => setCallElapsed(s => s + 1), 1000)
      // globalCall.callType으로 callMode 동기화 (lecture/video/voice)
      const gc = useStore.getState().globalCall
      if (gc?.callType) setCallMode(gc.callType === 'voice' ? 'audio' : gc.callType)
    } else if (!activeCallRoomId_ && prevCallRoomRef.current) {
      // 값 → null: 통화 종료
      clearInterval(callTimerRef.current)
      setCallElapsed(0)
    }
    prevCallRoomRef.current = activeCallRoomId_
  }, [activeCallRoomId_])

  // [FIX] 수신자 영상/강의 수락 시 ChatPage VideoCallModal 열기
  useEffect(() => {
    const handler = (e) => {
      const { roomId: evRoomId, callType: evCallType } = e.detail || {}
      if (!evRoomId) return
      const room = (useStore.getState().openWindows || []).find(w => w.id === evRoomId)?.room
        || (useStore.getState().rooms || []).find(r => r.id === evRoomId)
      if (!room) return
      // [통합 2026-06-19] 1:1·그룹 음성 모두 그룹 통화창(VideoCallModal, callMode='audio')으로 통일.
      //   (기존: 1:1 음성은 여기서 skip 하고 VoiceCallOverlay 로 처리했음 → 제거)
      // 기존 음성통화 store 정리 (voiceCallRoomId 잔존 방지)
      useStore.getState().clearVoiceCallRoom()
      callRoomRef.current = room
      setCallMode(evCallType === 'lecture' ? 'lecture' : evCallType === 'voice' ? 'audio' : 'video')
      // [FIX 2026-06-23] globalCall.callType 동기화 — 직전 강의/통화의 stale callType 가
      //   activeCallRoomId effect(callMode 재설정)에서 callMode 를 되돌려(통화인데 강의창) 뜨던 문제 방지.
      {
        const _gc = useStore.getState().globalCall
        const _t  = evCallType === 'lecture' ? 'lecture' : 'voice'
        useStore.getState().setGlobalCall({ ...(_gc || {}), room: _gc?.room || room, type: _t, callType: evCallType || 'voice' })
      }
      openWindow(room)
      setFocus(evRoomId)
      setVideoCallOpen(true)
    }
    const closeHandler = () => setVideoCallOpen(false)
    window.addEventListener('at:openVideoCall', handler)
    window.addEventListener('at:closeVideoCall', closeHandler)
    return () => {
      window.removeEventListener('at:openVideoCall', handler)
      window.removeEventListener('at:closeVideoCall', closeHandler)
    }
  }, [])

  const startCall = useCallback(async (mode) => {
    if (!currentRoom?.id) return
    const senderName = user?.username || user?.displayName || '참가자'
    try {
      ws?.send(JSON.stringify({ type:'message', roomId: currentRoom.id, msgType:'video_invite', content:`${senderName}님이 ${mode==='audio'?'음성통화':'영상채팅'}에 초대했습니다.` }))
      setCallMode(mode)
      callRoomRef.current = currentRoom  // 통화 시작 시 방 저장
      setVideoCallOpen(true)
      setActiveCallRoomId(currentRoom.id)
      setCallElapsed(0)
      clearInterval(callTimerRef.current)
      callTimerRef.current = setInterval(() => setCallElapsed(s => s + 1), 1000)
    } catch (e) {
      toast(e.message || '통화 시작 실패', 'error')
    }
  }, [currentRoom?.id, user?.username, user?.displayName, ws, setActiveCallRoomId])

  const handleVideoCall = useCallback(() => {
    if (videoCallOpen) { setVideoCallOpen(false); setActiveCallRoomId(null); clearInterval(callTimerRef.current); return }
    setDeviceCheck({ mode: 'video' })
  }, [videoCallOpen, setActiveCallRoomId, startCall])

  const handleVoiceCall = useCallback(() => {
    if (videoCallOpen) { setVideoCallOpen(false); setActiveCallRoomId(null); clearInterval(callTimerRef.current); return }
    setDeviceCheck({ mode: 'audio' })
  }, [videoCallOpen, setActiveCallRoomId, startCall])

  // videoParticipants: 얕은 비교로 불필요한 리렌더 방지
  const videoParticipants = useStore(
    (s) => s.videoParticipants || {},
    (a, b) => JSON.stringify(a) === JSON.stringify(b)
  )
  const [blockTargetUser, setBlockTargetUser]     = useState(null)

  // 쪽지·메모 독립 창 상태 (동시에 열릴 수 있음)
  const [noteOpen,  setNoteOpen]  = useState(false)
  const [memoOpen,  setMemoOpen]  = useState(false)
  // 쪽지·메모 FloatingPanel 최소화 제어 ref
  const noteMinimizeRef = useRef(null)
  const memoMinimizeRef = useRef(null)
  // 쪽지·메모 FloatingPanel 위치 제어 ref
  const notePosRef = useRef(null)
  const memoPosRef = useRef(null)

  // 사이드바 활성 메뉴 상태 (note/memo/search 시 메인 영역 전환)
  const [sidebarMenu, setSidebarMenu] = useState('chat')
  const [sidebarW,   setSidebarW]    = useState(360)  // 사이드바 너비 (드래그 resize)
  const sidebarDragging = useRef(false)
  const sidebarStartX   = useRef(0)
  const sidebarStartW   = useRef(360)
  // [FIX 2026-05-08 v6] 알림 메뉴 필터 — Sidebar (좌측 패널) 와 InboxPage (메인) 가 공유
  const [inboxFilter, setInboxFilter] = useState('all')
  const [noticeOpenId, setNoticeOpenId] = useState(null)   // 공지 상세 id

  // 공지 상세 오픈 이벤트
  // [FIX 2026-06-23] 같은 id 재클릭 시에도 NoticeModal이 반응하도록
  //   setNoticeOpenId(null) → requestAnimationFrame → setNoticeOpenId(id) 로 강제 리셋
  useEffect(() => {
    const h = (e) => {
      const id = e.detail?.id || null
      setNoticeOpenId(null)
      requestAnimationFrame(() => setNoticeOpenId(id))
    }
    window.addEventListener('at:notice:open', h)
    return () => window.removeEventListener('at:notice:open', h)
  }, [])

  // [FIX 2026-05-08 v6] at:openInbox 이벤트 리스너 — 다른 곳에서 알림 메뉴 호출 시
  //   주소록 / 채팅 사이드바의 "알림 메뉴에서 응답" 안내 클릭 시 사용
  useEffect(() => {
    const handler = (e) => {
      const filter = e?.detail?.filter || 'all'
      setSidebarMenu('invites')
      setInboxFilter(filter)
    }
    window.addEventListener('at:openInbox', handler)
    return () => window.removeEventListener('at:openInbox', handler)
  }, [])

  // [FIX 2026-05-08 v6] 알림 카운트 — 정책 A
  // [FIX 2026-05-08 v6] 카카오톡 방식 — group/direct 카운트 제거 (자동 수락)
  //   pending (활성): _callPending + pendingDirectRequests(파트너만) + pendingInvite (fallback)
  //   ended:    endedInvites (localStorage 보존)
  //   종류별:    lecture/voice/partner (활성 + 종료 합산)
  const endedInvites = useStore(s => s.endedInvites) || []
  const inboxCounts = useMemo(() => {
    const c = { all:0, pending:0, sent:0, received:0 }
    // 받은 파트너 초대 (pending_received)
    ;(pendingDirectRequests||[]).forEach(req => {
      const requesterUser = (users||[]).find(u => u.id === (req.requester_id || req.requesterId))
      const mt = Number(requesterUser?.memberType)
      if (mt === 2 || mt === 9) { c.received += 1; c.pending += 1 }
    })
    // ERP 초청 수신 (contact_request — pending_received)
    ;(users||[]).forEach(u => {
      if (u.contactStatus !== 'pending_received') return
      if (!u.contactRequestId) return
      c.received += 1; c.pending += 1
    })
    // 내가 보낸 파트너 초대 대기중
    c.sent = (pendingPartnerInvites||[]).length
    c.all = c.pending + c.sent
    return c
  }, [pendingDirectRequests, users, pendingPartnerInvites])
  const [notifNavKey, setNotifNavKey] = useState('invite')  // 기본 화면: 채팅
  const [showMoreSheet, setShowMoreSheet] = useState(false)  // 모바일 더보기 시트
  const [installPrompt, setInstallPrompt] = useState(null)   // PWA 설치 프롬프트

  // ── PWA 설치 유도 (beforeinstallprompt) ───────────────────
  useEffect(() => {
    const handler = (e) => { e.preventDefault(); setInstallPrompt(e) }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  const handleInstallClick = async () => {
    if (!installPrompt) return
    installPrompt.prompt()
    const { outcome } = await installPrompt.userChoice
    if (outcome === 'accepted') setInstallPrompt(null)
  }


  // ── Android 하드웨어 뒤로가기 (popstate) ──────────────────────
  // 우선순위: 더보기시트 → 모달 → 채팅방/패널 → 채팅목록 유지
  useEffect(() => {
    if (!isMobile) return

    // 앱 진입 시 히스토리 스택에 더미 엔트리 추가 (뒤로가기 감지용)
    window.history.pushState({ at: 'app' }, '')

    const onPopState = (e) => {
      // 뒤로가기 발생 — 다시 스택 쌓기 (앱 유지)
      window.history.pushState({ at: 'app' }, '')

      // 우선순위별 닫기
      if (showMoreSheet) {
        setShowMoreSheet(false)
        return
      }
      if (modal) {
        setModal(null)
        return
      }
      if (showSearch) {
        setShowSearch(false)
        return
      }
      // 채팅방이나 서브패널이 열려 있으면 목록으로 복귀
      if (!showSidebar) {
        setShowSidebar(true)
        setSidebarMenu('chat')
        return
      }
      // 채팅 목록이 이미 보이면 아무것도 안 함 (앱 종료 방지)
    }

    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [isMobile, showMoreSheet, modal, showSearch, showSidebar])

  // race condition 방지 — 가장 최근에 요청한 roomId만 메시지 반영
  const activeRoomIdRef = useRef(null)

  useWebSocket()

  // ── [Fix 5] 강퇴 알림: kickedAlert 상태 → toast 표시 후 초기화 ──
  useEffect(() => {
    if (!kickedAlert) return
    toast(
      `"${kickedAlert.roomName}" 채팅방에서 ${kickedAlert.kickerName}님에 의해 내보내졌습니다.`,
      'error'
    )
    clearKickedAlert()
  }, [kickedAlert])

  // ── 로그인 후 Web Push 자동 구독 ──────────────────────────
  useEffect(() => {
    if (!user?.id) return
    const { canPush } = getPushSupport()
    if (!canPush) return

    const trySubscribe = async () => {
      try {
        if (Notification.permission === 'granted') {
          // 이미 허용 → 바로 구독 (재로그인/재접속 포함)
          await subscribePush()
        } else if (Notification.permission === 'default') {
          // 아직 미결정 → 첫 사용자 인터랙션 후 자동 요청
          // (크롬 정책상 사용자 제스처 없이는 요청 불가 → 3초 후 팝업 시도)
          const timer = setTimeout(async () => {
            try {
              const perm = await Notification.requestPermission()
              if (perm === 'granted') await subscribePush()
            } catch (_) {}
          }, 3000)
          return () => clearTimeout(timer)
        }
        // 'denied' 이면 설정 안내 (설정 모달에서 처리)
      } catch (_) {}
    }
    trySubscribe()
  }, [user?.id])

  useEffect(() => {
    let _active = true
    const init = async () => {
      if (!_active) return
      try {
        authLog.log('🔑 로그인 완료, 방 목록 로드')
    const [rooms, tenants] = await Promise.all([roomAPI.list(), userAPI.tenants()])

        const allMemberIds = new Set(rooms.flatMap(r => r.members || []))
        // [FIX] 초기 로드 시 사내 + 협업(global) 동시 조회
        // 이전 코드: 'tenant' 만 로드 → DirectModal 열기 전까지 주소록 협업 탭이 비어있는 버그
        const [tenantUsers, globalUsers] = await Promise.all([
          userAPI.list('tenant'),
          userAPI.list('global'),
        ])
        const us = [...(tenantUsers || []), ...(globalUsers || [])]

        // [FIX 파트너초대 뱃지] 내가 보낸 파트너 초대 대기중 목록 조회
        try {
          const partnerInvites = await http.get('/external-invites/pending')
          setPendingPartnerInvites(Array.isArray(partnerInvites) ? partnerInvites : [])
        } catch (_) {}

        // [NEW 2026-06-24] 연락처 개인 별칭 로드 (카톡식 rename)
        try {
          const aliasRes = await http.get('/contact-aliases')
          setContactAliases(aliasRes?.aliases || {})
        } catch (_) {}

        // [Fix 4] 초기 로드 시 미응답 초대 목록도 함께 조회
        const pending = await http.get('/invitations/pending').catch(() => [])
        const pendingList = Array.isArray(pending) ? pending : []
        setPendingInvitations(pendingList)

        // 재접속 시 미응답 1:1 요청 복원 (서버 최신값으로 전체 교체)
        const directPending = await directRequestAPI.pending().catch(() => [])
        setPendingDirectRequests(Array.isArray(directPending) ? directPending : [])

        // [FIX 2026-05-08 v6] 카카오톡 방식 — 기존 미수락 그룹 초대도 자동 수락
        //   기존: _invitePending stub 추가 → 사용자가 알림 카드에서 수락
        //   변경: 즉시 active 로 추가 + 서버에 자동 수락 API 호출
        const inviteStubRooms = pendingList
          .filter(inv => inv.roomId && !rooms.find(r => r.id === inv.roomId))
          .map(inv => ({
            id:            inv.roomId,
            name:          inv.roomName || '채팅방',
            type:          'group',
            scope:         inv.scope || 'tenant',
            members:       inv.members || [inv.inviterId].filter(Boolean),
            // _invitePending 제거 — 즉시 active
            createdAt:     inv.createdAt,
          }))

        // [SYNC FIX Step7+8] store.users에 자기 자신 보장 — getState()로 최신 user 확실히 참조
        const currentUser = useStore.getState().user
        const usWithMe = currentUser?.id && !us.find(u => String(u.id) === String(currentUser.id))
          ? [...us, currentUser]
          : us

        // [FIX] 초기 로드도 setRooms 의 lastMessage→_last 변환을 반드시 거치게 한다.
        //   직접 useStore.setState({ rooms }) 하면 변환이 누락되어
        //   채팅 목록의 마지막 메시지 미리보기가 전부 "대화를 시작하세요" 로 보였음.
        setRooms([...rooms, ...inviteStubRooms])
        setUsers(usWithMe)                      // [2026-06-24] setUsers 경유 → 개인 별칭 스탬프 적용
        useStore.setState({ tenants })

        // [FIX 2026-05-08 v6] 카카오톡 방식 — 자동 수락 API 호출 (멤버 확정)
        //   실패해도 무시 — 이미 멤버이거나 invitation 만료
        for (const inv of pendingList) {
          if (inv.roomId) {
            http.put(`/rooms/${inv.roomId}/accept`).catch(err => {
              console.log('[그룹 자동수락 skip]', inv.roomId, err?.response?.status || err?.message)
            })
          }
        }

        // 그룹방 멤버 pre-fetch 제거 → /api/rooms 응답에 members[] 포함됨
      } catch { toast('데이터 로드 실패', 'error') }
    }
    if (user?.id) init()  // [FIX Bug1] user 로그인 시마다 재실행 → 배지 복원
    return () => { _active = false }
  }, [user?.id])

  // [FIX 2026-03-20] WS room_created → setCurrentRoom 후 메시지 자동 로드
  // selectRoom()을 거치지 않고 store에서 직접 currentRoom이 바뀌는 경우 대응
  // (재요청 시 새 방 생성 → WS room_created → useWebSocket이 setCurrentRoom 호출)
  const prevRoomIdRef = React.useRef(null)
  useEffect(() => {
    if (!currentRoom) { prevRoomIdRef.current = null; return }
    // 이미 selectRoom()으로 진입한 경우 중복 로드 방지
    if (currentRoom.id === prevRoomIdRef.current) return
    prevRoomIdRef.current = currentRoom.id
    // 메시지 로드
    let _roomActive = true
    setMessages([])
    Promise.all([
      roomAPI.messages(currentRoom.id),
      http.get(`/rooms/${currentRoom.id}/members`).catch(() => []),
    ]).then(([msgs, members]) => {
      if (!_roomActive) return
      setMessages(msgs)
      // [FIX 2026-06-07] 응답은 { members:[...], pendingIds:[...] } 객체.
      //   기존 mergeUsers(members) 는 객체를 넘겨 forEach 실패 → store.users 미갱신
      //   → 멤버 이름이 '(알 수 없음)'으로 표시되던 원인.
      const arr = Array.isArray(members) ? members : (members?.members || [])
      if (arr.length) mergeUsers(arr)
    }).catch(() => {})
    http.get(`/rooms/${currentRoom.id}/files`).catch(() => {})
    clearUnread(currentRoom.id)
    return () => { _roomActive = false }
  }, [currentRoom?.id])

  const selectRoom = useCallback(async (room) => {
    // 1:1 방 열릴 때 상대방 NEW 뱃지 제거
    if (room?.type === 'direct') {
      const me = useStore.getState().user
      const otherId = (room.members || []).find(id => id !== me?.id)
      if (otherId) {
        window.dispatchEvent(new CustomEvent('_clearContactBadge', { detail: { userId: otherId } }))
      }
    }
    const rid = room.id
    activeRoomIdRef.current = rid   // 가장 최근 요청 기록

    // 통화 중인 방이 있으면 openWindows에서 제거하지 않도록 보호
    const callRoomId = useStore.getState().activeCallRoomId
    if (callRoomId && callRoomId !== rid) {
      const callWinExists = (useStore.getState().openWindows || []).find(w => w.id === callRoomId)
      if (!callWinExists) {
        // 통화 방이 openWindows에 없으면 먼저 추가
        const callRoom = (useStore.getState().rooms || []).find(r => r.id === callRoomId)
        if (callRoom) {
          useStore.setState(s => ({
            openWindows: [{ id: callRoomId, room: callRoom }, ...(s.openWindows || []).filter(w => w.id !== callRoomId)]
          }))
        }
      }
    }
    setCurrentRoom(room)
    clearUnread(rid)
    setFocus(rid)
    setShowSidebar(false)
    setMessages([])
    // [FIX 2026-05-25] 채팅방 입장 시 _invitedNew 초대 배지 제거
    useStore.setState(s => ({
      rooms: (s.rooms||[]).map(r => r.id === rid
        ? { ...r, _invitedNew: false, _inviterName: undefined }
        : r
      )
    }))

    // [카카오톡] pending_sent 방 클릭 시 즉시 active 상태로 전환 → 뱃지 제거
    if (room.status === 'pending_sent') {
      useStore.setState(s => ({
        rooms: (s.rooms||[]).map(r => r.id === rid ? { ...r, status: 'active' } : r),
        openWindows: (s.openWindows||[]).map(w => w.id === rid ? { ...w, room: { ...w.room, status: 'active' } } : w),
      }))
    }

    // 임시 pending 방은 메시지 로드 생략
    if (room._isPending || String(rid || '').startsWith('pending_')) return

    try {
      const [msgs, members] = await Promise.all([
        roomAPI.messages(rid),
        http.get(`/rooms/${rid}/members`),
      ])
      // race condition 방지 — 로드 완료 시점에 다른 방이 선택됐으면 무시
      if (activeRoomIdRef.current !== rid) return
      setMessages(msgs)
      // [FIX 2026-06-07] 응답 { members:[...], pendingIds:[...] } 에서 members 배열만 추출.
      const arr = Array.isArray(members) ? members : (members?.members || [])
      if (arr.length) mergeUsers(arr)
      // [버그수정] room.members ID 배열도 갱신 → Sidebar "멤버 N명" 즉시 반영
      if (arr.length) updateRoomMembers(rid, arr.map(m => m.id))
    } catch {
      if (activeRoomIdRef.current !== rid) return
      // [카카오 방식] pending 상태 무관하게 로드 실패 시 에러 표시 (단, 방이 실제로 없는 경우만)
      toast('메시지 로드 실패', 'error')
      setMessages([])
    }
    http.get(`/rooms/${rid}/files`).catch(() => {})
  }, [mergeUsers])

  const goBack = useCallback(() => {
    setShowSidebar(true)
    setSidebarMenu('chat')   // [MOBILE] 채팅방 → 채팅 목록으로 복귀
  }, [setSidebarMenu])

  /* [v3 2026-05-06] ERP 초대 결과·연락처 액션 이후 주소록 갱신
     - ErpInviteModal 초대 완료 / 행 단위 수락·거절·취소 시 발생
     - GET /api/users 의 contactStatus 가 변경되었을 가능성 → 재조회 */
  useEffect(() => {
    const onRefresh = async () => {
      try {
        const [tenantUsers, globalUsers, partnerUsers] = await Promise.all([
          userAPI.list('tenant').catch(() => []),
          userAPI.list('global').catch(() => []),
          userAPI.list('partner').catch(() => []),
        ])
        const merged = [...(tenantUsers || []), ...(globalUsers || []), ...(partnerUsers || [])]
        // [FIX 2026-06-24] 차단 뱃지 유실 방지
        //   scope=partner 응답에는 contactStatus 가 없어(null), dedup 순서/소스에 따라
        //   global(차단 status 포함) 레코드가 partner(null) 로 덮여 차단 뱃지가 사라지던 버그.
        //   → (1) dedup 시 contactStatus 가 있는 레코드를 우선 보존
        //      (2) 새 레코드 status 가 비면 기존 store 의 status 를 승계
        const prevById = new Map((useStore.getState().users || []).map(u => [String(u.id), u]))
        const byId = new Map()
        for (const u of merged) {
          const k = String(u.id)
          const ex = byId.get(k)
          if (!ex) { byId.set(k, u); continue }
          // 이미 존재 → contactStatus 가 있는 쪽을 우선 채택
          if (!ex.contactStatus && u.contactStatus) byId.set(k, u)
        }
        const deduped = [...byId.values()].map(u => {
          let out = u
          if (!u.contactStatus) {
            const prev = prevById.get(String(u.id))
            // self_tenant 는 파생값이라 승계 제외, 그 외(차단/관계 상태)는 보존
            if (prev?.contactStatus && prev.contactStatus !== 'self_tenant') {
              out = { ...u, contactStatus: prev.contactStatus }
            }
          }
          // [FIX 2026-07-22] isExternalVisible 승계 — 재조회 레코드에 값이 없으면(undefined)
          //   기존 store 값을 유지한다. mergeUsers 와 동일 규칙. 전체 교체(setUsers) 경로에서
          //   방멤버/파트너 소스로 값이 누락돼 '외부비공개' 뱃지가 깜박이다 사라지던 문제 방지.
          const uVis = (out.isExternalVisible ?? out.is_external_visible)
          if (uVis === undefined) {
            const prev = prevById.get(String(u.id))
            const pVis = prev ? (prev.isExternalVisible ?? prev.is_external_visible) : undefined
            if (pVis !== undefined) out = { ...out, isExternalVisible: pVis }
          }
          return out
        })
        // 자기 자신 보장
        const me = useStore.getState().user
        let mergedWithMe = me && !deduped.find(u => String(u.id) === String(me.id))
          ? [...deduped, me]
          : deduped
        // [FIX 2026-07-22] 비공개 전환된 기존 연락처가 목록에서 사라지는 문제 방지.
        //   전체 교체(setUsers) 시, 재조회 결과에 빠졌지만 '이미 관계가 있는(accepted/차단)'
        //   기존 store 회원은 승계해 유지한다. (상대가 외부비공개로 전환되어 특정 scope 응답에서
        //   누락되어도 주소록에서 통째로 사라지지 않고 '외부비공개' 뱃지로 남는다.)
        const nextIds = new Set(mergedWithMe.map(u => String(u.id)))
        const keepPrev = (useStore.getState().users || []).filter(u => {
          if (nextIds.has(String(u.id))) return false
          const st = u.contactStatus
          return st === 'accepted' || st === 'blocked_by_me' || st === 'blocked_by_them'
        })
        if (keepPrev.length) mergedWithMe = [...mergedWithMe, ...keepPrev]
        setUsers(mergedWithMe)
        console.log('[contacts:refresh] users 갱신:', mergedWithMe.length, '명')
      } catch (e) {
        console.warn('[at:contacts:refresh] 재조회 실패', e)
      }
    }
    window.addEventListener('at:contacts:refresh', onRefresh)
    return () => window.removeEventListener('at:contacts:refresh', onRefresh)
  }, [setUsers])

  /* ── 그룹 패널: 항상 완전 초기화 후 열기 ── */
  const openGroupModal = useCallback(() => {
    setActivePanel(null)
    setGroupModalKey(k => k + 1)
    requestAnimationFrame(() => setActivePanel('group'))
  }, [])

  // ── 단일창 열기/닫기 (시스템 부하 최소화) ──────────────────
  // openWindows 배열은 1개만 유지 — 새 방 선택 시 교체

  const openWindow = useCallback((room) => {
    if (!room?.id) return
    // 창 열릴 때 → clearUnread(PUT /read DB 갱신) + 초대 배지 제거
    clearUnread(room.id)
    useStore.setState(s => {
      const prev = s.openWindows || []
      // 이미 열려있으면 room 정보만 업데이트
      if (prev.find(w => w.id === room.id)) {
        return { openWindows: prev.map(w => w.id === room.id ? { ...w, room } : w) }
      }
      // pending 임시창 교체
      const tempIdx = prev.findIndex(w =>
        w.room?._isPending &&
        room.members?.every(id => w.room?.members?.includes(id))
      )
      if (tempIdx >= 0) {
        const next = [...prev]
        next[tempIdx] = { id: room.id, room }
        return { openWindows: next }
      }
      // 통화/강의 중인 방은 무조건 유지
      // activeCallRoomId 외에도 voiceCallOpen/videoCallOpen 상태 확인
      const callRoomId = s.activeCallRoomId
      const callWins = callRoomId
        ? prev.filter(w => w.id === callRoomId)
        : prev.filter(w => {
            // activeCallRoomId가 아직 안 잡혔을 때 대비 — openWindows에 있는 방 중
            // 직전에 통화가 시작된 방이 있으면 보존
            return false // 보수적으로 처리
          })
      if (callRoomId && callRoomId !== room.id) {
        // 통화 방 찾기 (openWindows 또는 rooms store)
        const callWin = prev.find(w => w.id === callRoomId)
          || (() => {
            const r = (s.rooms || []).find(r => r.id === callRoomId)
            return r ? { id: r.id, room: r } : null
          })()
        if (callWin) {
          return { openWindows: [callWin, { id: room.id, room }] }
        }
      }
      const rooms = (s.rooms||[]).map(r =>
        r.id === room.id ? { ...r, _invitedNew: false } : r
      )
      return { openWindows: [{ id: room.id, room }], rooms }
    })
  }, [clearUnread])

  const closeWindow = useCallback((roomId) => {
    if (roomId) useStore.getState().clearUnread(roomId)
    useStore.setState(s => ({
      openWindows: (s.openWindows || []).filter(w => w.id !== roomId),
      focusedWindowId: s.focusedWindowId === roomId ? null : s.focusedWindowId,
    }))
  }, [])

  const [focusedWindow, setFocusedWindow] = useState(null)
  const setFocus = useCallback((id) => {
    setFocusedWindow(id)
    useStore.setState({ focusedWindowId: id })
    if (id) useStore.getState().clearUnread(id)
  }, [])

  // 영상채팅에서 대화창 열기 (채팅창을 앞으로 올리는 로직 제거)
  const handleOpenChat = useCallback((room) => {
    if (!room?.id) return
    openWindow(room)
    setFocus(room.id)
    setSidebarMenu('chat')  // [MOBILE] 채팅방 열 때 항상 chat 메뉴 활성
  }, [openWindow, setFocus, setSidebarMenu])

    const startDirect = async (targetUser) => {
    setModal(null)
    if (isMobile) setShowSidebar(false)   // [FIX 2026-06-15] 모바일: '대화' 클릭 시 대화창(main) 표시 (채팅목록 아님)
    try {
      // [NEW] 나와의 채팅 — 주소록의 '(나)' 행. 방 조회/생성 후 기존과 동일하게 openById 로 창을 연다.
      if (targetUser?.id && targetUser.id === user?.id) {
        const selfRoom = await roomAPI.createSelf()
        window.dispatchEvent(new CustomEvent('at:room:openById', {
          detail: { roomId: selfRoom.id, room: { ...selfRoom, isSelf: true, status: undefined } },
        }))
        return
      }
      // 이미 열린 창이 있으면 포커스 — 단, closed/rejected 상태면 재요청 필요하므로 skip
      // [FIX 2026-06-02] 정확히 '나 + 상대' 2명짜리 direct 방만 매칭.
      //   (이전: members.includes(target) && members.includes(me) 만 검사 →
      //    상대가 끼어있는 그룹방도 매칭되어 엉뚱한 그룹방이 열리는 버그)
      const isOneToOne = (rm) =>
        rm && rm.type === 'direct' &&
        Array.isArray(rm.members) && rm.members.length === 2 &&
        rm.members.includes(targetUser.id) && rm.members.includes(user?.id)
      const openedWindow = (useStore.getState().openWindows || []).find(w => isOneToOne(w.room))
      if (openedWindow) {
        const ws = openedWindow.room?.status
        const needReRequest = ws === 'closed' || ws === 'rejected' || ws === 'request_cancelled'
        if (!needReRequest) {
          // active / pending / pending_sent → 창 포커스만
          setFocus(openedWindow.id)
          toast(`${getDisplayName(targetUser)}님과의 대화창이 이미 열려있습니다`, 'info')
          return
        }
        // closed 등 → 재요청 진행 (창은 이미 열려있으므로 openWindow 스킵)
      }
      // 이미 방이 있을 때 상태별 분기
      // [FIX5] rooms 스토어 우선, 없으면 store.rooms에서도 탐색
      const storeRooms = useStore.getState().rooms || []
      const existingRoom = [...(rooms || []), ...storeRooms]
        .filter((r, i, arr) => arr.findIndex(x => x.id === r.id) === i)
        .find(r => {
          if (r.type !== 'direct' || r._isPending) return false
          if (!r.members?.includes(targetUser.id) || !r.members?.includes(user?.id)) return false
          // [FIX 2026-06-02] 1:1 은 반드시 멤버 2명(나+상대). 그룹/잘못된 방 매칭 차단
          if ((r.members?.length ?? 0) !== 2) return false
          return true
        })
      if (existingRoom) {
        const st = existingRoom.status
        // active(정상 대화) 또는 pending_sent(내가 이미 요청 중) → 창만 열기
        if (!st || st === 'active' || st === 'pending_sent' || st === 'pending') {
          openWindow(existingRoom)
          setFocus(existingRoom.id)  // [FIX] 창 앞으로 포커스
          return
        }
        // closed → 기존 방 창만 열기 (재요청은 창 안 버튼에서)
        if (st === 'closed') {
          openWindow({ ...existingRoom, status: 'closed' })
          setFocus(existingRoom.id)  // [FIX] 창 앞으로 포커스
          return
        }
        // rejected / pre_request / request_cancelled → 아래서 API 재요청
      }
      // 통합 directAPI.request → 서버가 방 생성 + direct_status_changed 전파
      // [FIX3] result.room으로 창 오픈 제거 — WS direct_status_changed가 담당
      const res = await directAPI.request(targetUser.id)
      // [FIX 2026-06-12] 다른 대화창이 열려있을 때 첫 클릭에 새 창이 안 보이던 문제.
      //   WS direct_status_changed(applyOpen)는 openWindows에 append만 하고 focus를 안 줘서,
      //   기존 focus된 창에 가려 둘째 클릭에야 열렸음. 응답의 roomId로 at:room:openById 발생 →
      //   open + setFocus 보장 (방이 store에 아직 없으면 핸들러가 WS/list 새로고침까지 대기).
      const newRoomId = res?.roomId || res?.room?.id || res?.id
      if (newRoomId) {
        // [FIX 2026-07-12] 서버 응답의 room 객체를 함께 전달 →
        //   목록(store) 동기화를 기다리지 않고 즉시 창을 열 수 있다.
        //   (기존엔 store/list 에 방이 늦게 들어오면 '대화' 클릭이 먹지 않는 간헐 버그가 있었다)
        window.dispatchEvent(new CustomEvent('at:room:openById', {
          detail: { roomId: newRoomId, room: res?.room || null },
        }))
      } else {
        // roomId 조차 못 받은 비정상 응답 — 조용히 실패하지 않도록 알림
        console.warn('[startDirect] 응답에 roomId 없음:', res)
        toast('대화방을 여는 데 실패했습니다. 잠시 후 다시 시도해주세요.', 'error')
      }
      // WS가 수신되면 direct_status_changed 핸들러가 창 오픈 + rooms 갱신 처리
    } catch (err) {
      const msg  = err?.message || ''
      const code = err?.code    || ''
      if (msg.includes('BLOCKED') || msg.includes('차단')) {
        toast('메시지를 전송할 수 없습니다.', 'error')
      } else if (code === 'PARTNER_NOT_INVITED' || msg.includes('초대받지 않은')) {
        toast('초대받지 않은 회사의 직원에게는 먼저 대화를 시작할 수 없습니다.', 'warning')
      } else {
        toast(msg || '채팅 시작 실패', 'error')
      }
    }
  }

  const respondDirectRequest = async (requesterId, action) => {
    try {
      // [NEW] 통합 directAPI 사용
      const result = await directAPI[action === 'accept' ? 'accept' : 'reject'](requesterId)
      removePendingDirectRequest(requesterId)
      if (action === 'accept') {
        toast('채팅 요청을 수락했습니다', 'success')
        // direct_status_changed WS가 창을 열어줌 — 추가 처리 불필요
      } else if (action === 'reject') {
        toast('요청을 거절했습니다', 'info')
      }
    } catch (e) { toast(e?.message || '처리 실패', 'error') }
  }

  const createGroup = async (name, memberIds, scope) => {
    setModal(null)
    await new Promise(r => setTimeout(r, 0)) // modal unmount 후 실행
    try {
      // [통일] Flutter와 동일 흐름 — 빈 그룹 생성 후 /members 로 추가(room_added).
      //   기존: /rooms/group 에 memberIds 전달 → 초대 대상에게 room_invitation(pending) 발송.
      //   변경: memberIds 없이 그룹 생성 → addMembers 로 즉시 가입 → 모든 클라이언트가 room_added 단일 경로.
      const inviteeIds = (memberIds || []).filter(id => id !== user?.id)
      const room = await roomAPI.createGroup(name, [], scope)
      addRoom(room)
      openWindow(room)
      if (inviteeIds.length > 0) {
        await roomAPI.addMembers(room.id, inviteeIds)
      }
      const msg = inviteeIds.length > 0
        ? `"${room.name}" 생성됨 · ${inviteeIds.length}명을 추가했습니다`
        : `"${room.name}" 생성됨`
      toast(msg, 'success')
    } catch(e) { toast(e?.message || '그룹 생성 실패', 'error') }
  }

  const inviteMembers = async (memberIds) => {
    const targetRoom = addMemberRoom
    if (!targetRoom) return
    try {
      // [통일] /invite(pending) → /members(즉시 가입, room_added). 1:1→그룹 전환 기능은 없음.
      await roomAPI.addMembers(targetRoom.id, memberIds)
      setAddMemberRoom(null)
      setGroupSettingsBadge(targetRoom.id, true)
      toast(`${memberIds.length}명을 추가했습니다`, 'success')
      // 패널 멤버/초대 목록 즉시 갱신
      window.dispatchEvent(new CustomEvent('at:room:invited:force', { detail: { roomId: String(targetRoom.id) } }))
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('at:room:invited:force', { detail: { roomId: String(targetRoom.id) } }))
      }, 500)
    } catch { toast('멤버 추가 실패', 'error') }
  }

  // [카카오톡 UX] 시스템메시지 "나갔습니다" → 채팅방으로 초대하기 — 단일 유저 초대
  const inviteSingleUser = async (userId, userName, roomId) => {
    if (!roomId || !userId) return
    try {
      // [통일] /invite → /members (즉시 가입)
      await roomAPI.addMembers(roomId, [userId])
      toast(`${userName || '상대방'}님을 추가했습니다`, 'success')
    } catch(e) {
      toast(e?.message || '추가 실패', 'error')
    }
  }

  const leaveRoom = () => {
    if (!currentRoom) return
    setConfirmState({
      message: `"${currentRoom.name}" 채팅방에서 나가시겠습니까?`,
      confirmLabel: '나가기', danger: true,
      onConfirm: async () => {
        try {
          await http.delete(`/rooms/${currentRoom.id}/members/me`)
          setCurrentRoom(null)
          const rooms = await roomAPI.list()
          setRooms(rooms)
          toast('채팅방에서 나갔습니다', 'success')
          setShowSidebar(true)
        } catch { toast('나가기 실패', 'error') }
      },
    })
  }

  const kickMember = (targetUser) => {
    if (!currentRoom) return
    setConfirmState({
      message: `"${targetUser.username}"님을 채팅방에서 내보내시겠습니까?`,
      confirmLabel: '내보내기', danger: true,
      onConfirm: async () => {
        try {
          await http.delete(`/rooms/${currentRoom.id}/members/${targetUser.id}`)
          const rooms = await roomAPI.list()
          setRooms(rooms)
          const updated = (rooms||[]).find(r => r.id === currentRoom.id)
          if (updated) setCurrentRoom(updated)
          toast(`${targetUser.username}님을 내보냈습니다`, 'success')
        } catch (e) { toast(e.message || '방출 실패', 'error') }
      },
    })
  }

  return (
    <div className="flex h-[100dvh] relative" style={{ background: '#edf0f4', overflow: isMobile ? 'visible' : 'hidden', flexDirection: isMobile ? 'column' : 'row' }}>

      {/* 사이드바 — 최대화해도 유지, 모바일에서만 숨김 */}
      <div className="flex-shrink-0 flex"
        style={{
          width: isMobile ? '100%' : isTablet ? 'auto' : sidebarW,
          flexDirection: isMobile ? 'column' : 'row',
          flex: isMobile ? '1 1 0' : isTablet ? '0 0 auto' : `0 0 ${sidebarW}px`,
          // [FIX 2026-06-18] 모바일: 열린 대화가 없으면(빈 대화창) 대화창 영역을 skip 하고 목록을 표시
          display: isMobile
            ? ((showSidebar || ((sidebarMenu === 'chat' || sidebarMenu === 'contacts') && openWindows.length === 0)) ? 'flex' : 'none')
            : 'flex',
          minHeight: 0,
          overflow: 'hidden',
          borderRight: 'none',
          position: 'relative',
          '--list-width': isMobile ? undefined : `${sidebarW - 76}px`,
        }}>
        <Sidebar
          activeMenuProp={sidebarMenu}
          notifNavKey={notifNavKey}
          onNotifNavChange={setNotifNavKey}
          // [FIX 2026-05-08 v6] 알림 메뉴 필터 props
          inboxFilter={inboxFilter}
          onInboxFilterChange={setInboxFilter}
          inboxCounts={inboxCounts}
          onMobileSelectPanel={isMobile ? () => {
            // [MOBILE] 폴더/항목 선택 → 사이드바 숨기고 main 표시
            if (isMobile) setShowSidebar(false)
          } : null}
          onSelectRoom={(room) => {
            if (!room?.id) return
            const wins = useStore.getState().openWindows || []
            const existing = wins.find(w => w.id === room.id)
            const callRoomId = useStore.getState().activeCallRoomId
            if (existing?._minimized) {
              useStore.setState(s => ({
                openWindows: (s.openWindows||[]).map(w =>
                  w.id === room.id ? { ...w, _minimized: false } : w
                )
              }))
            } else if (callRoomId && callRoomId !== room.id) {
              // 통화 중 — openWindows에 두 방 모두 유지, focusedWindow만 전환
              useStore.setState(s => {
                const prev = s.openWindows || []
                const callWin = prev.find(w => w.id === callRoomId)
                  || (() => { const r = (s.rooms||[]).find(r=>r.id===callRoomId); return r ? {id:r.id,room:r} : null })()
                const alreadyNew = prev.find(w => w.id === room.id)
                if (alreadyNew) return {} // 이미 있으면 focusedWindow만 변경
                const newWin = { id: room.id, room }
                if (callWin) return { openWindows: [callWin, newWin] }
                return { openWindows: [newWin] }
              })
            } else {
              openWindow(room)
            }
            setFocus(room.id)
            if (isMobile) setShowSidebar(false)  // [FIX 2026-06-15] 모바일: 방 선택 시 대화창(main) 표시
            setTimeout(() => {
              window.dispatchEvent(new CustomEvent('at:focusInput', { detail: { roomId: room.id } }))
            }, 50)
          }}
          onNewDirect={() => {
            if (isMobile) setShowSidebar(false)  // [5e-mobile] 패널 보이려면 main 보여야 함
            setActivePanel('direct')
          }}
          onNewGroup={() => {
            if (isMobile) setShowSidebar(false)
            openGroupModal()
          }}
          onExternalInvite={() => {
            if (isMobile) setShowSidebar(false)
            setActivePanel('externalInvite')
          }}
          onErpInvite={() => {
            if (isMobile) setShowSidebar(false)
            setActivePanel('erpInvite')
          }}
          onStartDirect={startDirect}
          onSettings={() => setModal('settings')}
          onMemo={({ compose, memoId, folderTag } = {}) => {
            setInitialMemoId(memoId || null)
            // [FIX] folderTag는 { id, label } 객체 또는 'starred'/null
            setMemoFolderTag(folderTag !== undefined ? folderTag : null)
            setSidebarMenu('memo')
          }}
          onNote={({ compose, noteId, box, receiver, receiverId, receiverName, isSelf, forceRefresh } = {}) => {
            setInitialNoteId(noteId || null)
            setInitialNoteCompose(compose === true)
            if (receiver) {
              setInitialNoteReceiver(receiver)
            } else if (receiverId && receiverName) {
              setInitialNoteReceiver({ id: receiverId, username: receiverName })
            } else {
              setInitialNoteReceiver(null)
            }
            setInitialNoteSelf(isSelf === true)
            setNoteBox(box || 'inbox')
            if (compose) {
              // [FIX 2026-05-21] compose=true → FloatingPanel 팝업만 (메인 영역 전환 없음)
              setNoteOpen(true)
              setNoteModalKey(k => k + 1)
            } else {
              // 일반 쪽지 메뉴 진입 — 메인 영역 전환
              if (forceRefresh) setNoteRefresh(v => v + 1)
              setSidebarMenu('note')
            }
          }}
          onMenuChange={(menu) => {
            // [FIX 2026-06-03] 환경설정/도움말 등 모달이 열린 상태에서 다른 레일 메뉴를
            //   클릭하면 모달을 닫고 해당 메뉴로 전환 (모달이 떠 있어도 네비게이션 동작)
            setModal(null)
            // [FIX] 채팅 외 메뉴 클릭 시 currentRoom 초기화 → isActiveWindow=false → 배지 정상 표시
            if (menu !== 'chat') {
              setCurrentRoom(null)
            }
            if (menu === 'note') {
              // [FIX 2026-05-21] 단순 메뉴 클릭 시 compose/팝업 초기화
              setInitialNoteCompose(false)
              setInitialNoteReceiver(null)
              setNoteOpen(false)
            }
            setSidebarMenu(menu)
          }}
          noteUnread={noteUnread}
          noteRefresh={noteRefresh}
          isAdmin={user?.isAdmin}
          onInvite={() => setShowInviteModal(true)}
          inviteCount={
            // [FIX] 초기값: 그룹초대 + 1:1요청 수신 대기
            // InviteSubNav 마운트 후 at:inviteCount 이벤트로 전체 대기 건수로 덮어씀
            (pendingInvitations?.length || 0) +
            (pendingDirectRequests?.length || 0)
          }
          onNotice={() => { setModal(null); setSidebarMenu('notice') }}
          onHelp={() => setModal('help')}
          onSearch={() => { if (isMobile) { setSidebarMenu('search'); setShowSidebar(true) } else setShowSearch(true) }}
          videoParticipants={videoParticipants}
          videoCallTypes={useStore.getState().videoCallTypes || {}}
          onRespondDirect={respondDirectRequest}
          onAcceptInvite={async (id, action, type = 'invite') => {
            try {
              if (type === 'room') {
                const targetRoom = (rooms || []).find(r => r.id === id)
                const myId = user?.id

                // 같은 테넌트 방 (chat_requests 없음) → roomAPI.acceptDirect / reject
                const isSameTenantRoom = targetRoom && !targetRoom.requesterTenant &&
                  !(pendingDirectRequests || []).find(r =>
                    targetRoom?.members?.includes(r.requesterId)
                  )

                if (isSameTenantRoom || (targetRoom && !targetRoom.requesterId &&
                    !(pendingDirectRequests||[]).find(r => r.requesterId && targetRoom?.members?.includes(r.requesterId)))) {
                  // [NEW] 통합 directAPI — 같은 테넌트도 동일 경로
                  const targetUserId = targetRoom?.members?.find(mid => mid !== myId)
                  if (!targetUserId) { toast('상대 정보 없음', 'error'); return }
                  if (action === 'accept') {
                    await directAPI.accept(targetUserId)
                    toast('채팅 요청을 수락했습니다', 'success')
                    // direct_status_changed WS가 상태 갱신
                  } else {
                    await directAPI.reject(targetUserId)
                    toast('요청을 거절했습니다', 'info')
                  }
                  return
                }

                // 외부 테넌트 방 → directRequestAPI.respond
                const requesterId =
                  targetRoom?.requesterId ||
                  (myId && targetRoom?.members?.find(mid => mid !== myId)) ||
                  (pendingDirectRequests || []).find(r =>
                    r.requesterId && targetRoom?.members?.includes(r.requesterId)
                  )?.requesterId ||
                  (pendingDirectRequests || []).find(r => r.requesterId)?.requesterId

                if (!requesterId) {
                  toast('요청 정보를 찾을 수 없습니다. 잠시 후 다시 시도해주세요.', 'error')
                  return
                }
                await respondDirectRequest(requesterId, action)
              } else {
                // 그룹 초대: invitationId로 수락/거절
                if (action === 'accept') {
                  let roomId = null
                  try {
                    const res = await http.post(`/invitations/${id}/accept`)
                    // 서버가 roomId를 반환하는 경우
                    roomId = res?.roomId || res?.room?.id || null
                  } catch (e) {
                    // "이미 수락됨" 등 soft 오류면 방 목록 재조회 시도
                    const msg = e?.message || ''
                    if (!msg.includes('없') && !msg.includes('invalid') && !msg.includes('not found')) {
                      toast(msg || '처리 실패', 'error')
                      return
                    }
                  }
                  toast('초대를 수락했습니다', 'success')
                  const roomList = await roomAPI.list()
                  setRooms(roomList)
                  // roomId → invitationId 순으로 방 찾기
                  const invitation = (pendingInvitations || []).find(i => i.id === id)
                  const targetRoomId = roomId || invitation?.roomId
                  const found = (roomList || []).find(r =>
                    r.id === targetRoomId ||
                    r.invitationId === id ||
                    (r.type === 'group' && r.id === id)
                  )
                  if (found) openWindow(found)
                  else if (targetRoomId) {
                    // [FIX] 불완전한 stub 객체 대신 API에서 실제 room 조회 후 전달 → blank 방지
                    try {
                      const freshRoom = await http.get(`/rooms/${targetRoomId}`).catch(() => null)
                      if (freshRoom?.id) openWindow(freshRoom)
                    } catch { /* 조회 실패 시 무시 */ }
                  }
                } else {
                  await http.post(`/invitations/${id}/reject`).catch(() => {})
                  toast('초대를 거절했습니다', 'info')
                  // _invitePending 방 목록에서 제거
                  const invitation = (pendingInvitations || []).find(i => i.id === id)
                  const rejectRoomId = invitation?.roomId
                  if (rejectRoomId) {
                    setRooms((useStore.getState().rooms || []).filter(r => r.id !== rejectRoomId))
                    useStore.setState(s => ({
                      openWindows: (s.openWindows || []).filter(w => w.id !== rejectRoomId)
                    }))
                  }
                }
                // 대기 초대 목록 갱신
                const pending = await http.get('/invitations/pending').catch(() => [])
                setPendingInvitations(Array.isArray(pending) ? pending : [])
              }
            } catch (e) { toast(e?.message || '처리 실패', 'error') }
          }}
          onCallAccept={(roomId, callPending) => {
            // [FIX] at:callCleanup 중복 제거 — Sidebar 수락 버튼에서 이미 발송
            // 채팅창 오픈
            const room = (rooms || []).find(r => r.id === roomId)
            if (room) openWindow(room)
            // [WARN1] CFW 마운트 완료 후 pendingInvite 세팅 → 150ms 딜레이
            setTimeout(() => {
              useStore.setState({
                pendingInvite: {
                  roomId,
                  senderId:    callPending?.senderId,
                  senderName:  callPending?.senderName || '상대방',
                  callType:    callPending?.callType || 'voice',
                  _ts:         Date.now(),
                  _autoAccept: true,
                }
              })
            }, 150)
          }}
          /* [NEW 2026-04-24] 알림 단축 아이콘 — 환경설정과 동기화 */
          settings={settings}
          onSettingsUpdate={updateSettings}
          callElapsed={callElapsed}
          callMode={callMode}
          onCallBarClick={() => {
            const r = openWindows.find(w => w.id === activeCallRoomId_)?.room
            if (r) { openWindow(r); setFocus(activeCallRoomId_); setSidebarMenu('chat') }
          }}
          pendingInvite={pendingInvite}
          onInviteAccept={() => {
            const inv = pendingInvite
            if (!inv) return
            const r = (rooms||[]).find(rm => rm.id === inv.roomId)
            // [FIX v3] 수락 처리:
            // 1) pendingInvite 클리어
            // 2) 채팅방 오픈 + 포커스
            // 3) 즉시 이벤트 발송 (이미 마운트된 CFW에 전달)
            // 4) CFW가 없었다면(remount 중) 300ms 후 재시도
            useStore.setState({ pendingInvite: null })
            if (r) { openWindow(r); setFocus(inv.roomId); setSidebarMenu('chat') }
            const _inv = inv
            window.dispatchEvent(new CustomEvent('at:sidebarCallAccept', { detail: _inv }))
            // 안전망: CFW remount로 이벤트를 못 받은 경우 재시도
            setTimeout(() => {
              const _active = useStore.getState().activeCallRoomId
              if (!_active || _active !== _inv.roomId) {
                window.dispatchEvent(new CustomEvent('at:sidebarCallAccept', { detail: _inv }))
              }
            }, 400)
          }}
          onInviteReject={() => {
            const inv = pendingInvite
            if (!inv) return
            // [FIX] ChatPage에서 직접 처리 (CFW 마운트 불필요)
            const _ringtone = useStore.getState()
            if (window._wsCallTimers?.[inv.roomId]) { clearTimeout(window._wsCallTimers[inv.roomId]); delete window._wsCallTimers[inv.roomId] }
            useStore.setState(s => ({
              pendingInvite: null,
              videoParticipants: { ...(s.videoParticipants||{}), [inv.roomId]: 0 },
              videoCallTypes:    { ...(s.videoCallTypes||{}),    [inv.roomId]: {} },
              rooms: (s.rooms||[]).map(r => r.id === inv.roomId ? { ...r, _callPending: null } : r),
            }))
            if (inv.callType !== 'lecture' && ws && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type:'video_signal', roomId: inv.roomId,
                event:'call_reject', from: user?.id,
                fromName: user?.username || user?.displayName || '상대방',
                callType: inv.callType || 'voice', callerId: inv.senderId || null }))
            }
            // at:callCleanup 불필요 — store 정리 완료, WS reject으로 서버 처리됨
          }}
          onInviteDismiss={() => {
            const inv = pendingInvite
            if (!inv) return
            useStore.setState({ pendingInvite: null })
            window.dispatchEvent(new CustomEvent('at:callCleanup', { detail: { roomId: inv.roomId } }))
          }}
          onInviteMicChange={(checked) => {
            const inv = pendingInvite
            if (inv) useStore.setState({ pendingInvite: { ...inv, _micOnAccept: checked } })
          }}
        />
        {/* ── 사이드바 경계선 (드래그 resize 제거 — 폭 고정) ── */}
        {!isMobile && (
          <div
            style={{
              position: 'absolute', right: 0, top: 0, bottom: 0,
              width: 0, zIndex: 10,
              borderRight: '1.5px solid var(--border)',
            }}
          />
        )}
      </div>

      {/* 채팅 메인 — 멀티모드: 항상 환영 화면, 대화창은 플로팅으로 */}
      {/* 채팅 메인 — 모바일: 사이드바 숨겨진 상태에서 표시 */}
      <main className="flex-1 flex flex-col min-w-0"
        style={{ background: 'var(--bg-page)', position:'relative', flex:'1 1 0', minHeight:0, overflow: isMobile ? 'visible' : 'hidden',
          // [FIX 2026-06-15] 모바일(≤767) 단일 패널: 목록(사이드바) 표시 중엔 메인(채팅) 숨김 →
          //   주소록/채팅목록과 대화창이 동시에 겹쳐 보이던 위치 깨짐 방지. 데스크톱은 영향 없음.
          // [FIX 2026-06-18] 모바일: 열린 대화가 없으면 빈 대화창(환영화면) 대신 목록 — 대화창 영역 skip
          display: isMobile && (showSidebar || ((sidebarMenu === 'chat' || sidebarMenu === 'contacts') && openWindows.length === 0)) ? 'none' : 'flex' }}>

        {/* ── 단일 채팅방 모드 ── */}
        {(sidebarMenu === 'chat' || sidebarMenu === 'contacts') && openWindows.length > 0 && (() => {
          const focusedWin = openWindows.find(w => w.id === focusedWindow) || openWindows[openWindows.length - 1]
          if (!focusedWin) return null

          // [FIX v3] 단순화: focusedWin 하나만 렌더
          // voiceCallOpen 등 통화 상태가 store에 있으므로 remount돼도 유지됨
          // VoiceCallOverlay는 createPortal(document.body)로 CFW와 독립 렌더
          return (
            <div style={{ position:'absolute', inset:0 }}>
              <div style={{ position:'absolute', inset:0, display:'flex', flexDirection:'column', overflow:'hidden', zIndex:10, background:'var(--bg-surface)' }}>
                <ChatFloatingWindow key="single-cfw"
                  win={focusedWin} index={0} isFocused={true} singleMode={true}
                  onFocus={() => setFocus(focusedWin.id)}
                  onClose={() => closeWindow(focusedWin.id)}
                  onOpenInvite={async () => {
                    try {
                      const data = await http.get(`/rooms/${focusedWin.room.id}/members`)
                      const memberIds = (data?.members || []).map(m => m.id ?? m)
                      const pendingIds = data?.pendingIds || []
                      setAddMemberRoom({ ...focusedWin.room, members: [...new Set([...memberIds, ...pendingIds])] })
                    } catch { setAddMemberRoom(focusedWin.room) }
                  }}
                  onAddMember={async () => {
                    try {
                      const data = await http.get(`/rooms/${focusedWin.room.id}/members`)
                      const memberIds = (data?.members || []).map(m => m.id ?? m)
                      const pendingIds = data?.pendingIds || []
                      setAddMemberRoom({ ...focusedWin.room, members: [...new Set([...memberIds, ...pendingIds])] })
                    } catch { setAddMemberRoom(focusedWin.room) }
                  }}
                  onExternalInvite={() => setExternalInviteRoom({ ...focusedWin.room, _mode: 'guest' })}
                  minimizedExternal={false} posOverride={null} onMinimizedChange={() => {}} />
              </div>
            </div>
          )
        })()}

        {/* ── 빈 상태: 창이 없을 때만 표시 ── */}
        {/* ── 쪽지 메인 영역 (sidebarMenu === 'note') ── */}
        {sidebarMenu === 'note' && (
          <div style={{ flex:1, overflow: isMobile ? 'visible' : 'hidden', display:'flex', flexDirection:'column' }}>
            {isMobile && (
              <div style={{ height:46, borderBottom:'0.5px solid var(--border-s)', display:'flex', alignItems:'center', padding:'0 12px', gap:8, background:'var(--bg-surface)', flexShrink:0, zIndex:10 }}>
                <button onClick={() => setShowSidebar(true)} style={{ display:'flex', alignItems:'center', gap:6, border:'none', background:'#e4ecf8', cursor:'pointer', color:'#4a6a8a', fontSize:13, fontWeight:500, padding:'0 10px', height:40, minWidth:44, borderRadius:9, fontFamily:'inherit', WebkitTapHighlightColor:'transparent', touchAction:'manipulation' }}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
                  쪽지
                </button>
              </div>
            )}
            <NoteModal
              key={`${noteModalKey}-${noteBox}`}
              onClose={() => {}}
              initialNoteId={initialNoteId}
              initialCompose={false}
              initialReceiver={null}
              initialSelf={false}
              box={noteBox}
              externalRefresh={noteRefresh}
              onDirectAccept={async (req) => {
                // [NEW] 초대 받은함 — 파트너 요청 수락
                try {
                  await directRequestAPI.accept(req.id)
                  useStore.setState(s => ({
                    pendingDirectRequests: (s.pendingDirectRequests || []).filter(r => r.id !== req.id)
                  }))
                  window.dispatchEvent(new CustomEvent('at:invite:refresh'))
                  setNoteRefresh(v => v + 1)
                  if (req.roomId) { openWindow(req.roomId); setSidebarMenu('chat') }
                } catch (e) { console.warn('[note invite accept]', e) }
              }}
              onSent={() => {
                // [FIX] 전송 후: 미읽음 배지 + 모든 폴더 카운트(보낸함/수신확인 포함) 즉시 갱신
                http.get('/notes/unread-count').then(r => setNoteUnread((r?.count || 0) + (r?.sentUnread || 0))).catch(() => {})
                setNoteRefresh(v => v + 1)
              }}
            />
          </div>
        )}

        {/* [FIX 2026-05-08 v6] ── 초대 메인 영역 (sidebarMenu === 'invites') ── */}
        {sidebarMenu === 'invites' && (
          <div style={{ flex:1, overflow: isMobile ? 'visible' : 'hidden', display:'flex', flexDirection:'column' }}>
            {isMobile && (
              <div style={{ height:46, borderBottom:'0.5px solid var(--border-s)', display:'flex',
                alignItems:'center', padding:'0 12px', gap:8, background:'var(--bg-surface)',
                flexShrink:0, zIndex:10 }}>
                <button onClick={() => setShowSidebar(true)}
                  style={{ display:'flex', alignItems:'center', gap:6, border:'none',
                    background:'#e4ecf8', cursor:'pointer', color:'#4a6a8a',
                    fontSize:13, fontWeight:500, padding:'0 10px', height:40,
                    minWidth:44, borderRadius:9, fontFamily:'inherit',
                    WebkitTapHighlightColor:'transparent', touchAction:'manipulation' }}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <polyline points="15 18 9 12 15 6"/>
                  </svg>
                  알림
                </button>
              </div>
            )}
            <InboxPage
              ws={ws}
              filter={inboxFilter}
              isMobile={isMobile}
              onCallAccept={(roomId, cp) => {
                // 강의/통화 수락 → 채팅창 자동 오픈 후 처리는 ChatFloatingWindow 가 _callPending 받아 처리
                openWindow(roomId)
                setSidebarMenu('chat')
              }}
              onGroupAccept={(room) => {
                openWindow(room.id)
                setSidebarMenu('chat')
              }}
              onDirectAccept={async (req) => {
                try {
                  await directRequestAPI.accept(req.id)
                  useStore.setState(s => ({
                    pendingDirectRequests: (s.pendingDirectRequests||[]).filter(r => r.id !== req.id)
                  }))
                  // 채팅방으로 이동
                  if (req.roomId) { openWindow(req.roomId); setSidebarMenu('chat') }
                } catch (e) { console.warn('[direct accept]', e) }
              }}
              onPartnerAccept={async (req) => {
                try {
                  await directRequestAPI.accept(req.id)
                  useStore.setState(s => ({
                    pendingDirectRequests: (s.pendingDirectRequests||[]).filter(r => r.id !== req.id)
                  }))
                } catch (e) { console.warn('[partner accept]', e) }
              }}
            />
          </div>
        )}

        {/* ── 메모 메인 영역 (sidebarMenu === 'memo') ── */}
        {sidebarMenu === 'memo' && (
          <div style={{ flex:1, overflow: isMobile ? 'visible' : 'hidden', display:'flex', flexDirection:'column' }}>
            {isMobile && (
              <div style={{ height:46, borderBottom:'0.5px solid var(--border-s)', display:'flex', alignItems:'center', padding:'0 12px', gap:8, background:'var(--bg-surface)', flexShrink:0, zIndex:10 }}>
                <button onClick={() => setShowSidebar(true)} style={{ display:'flex', alignItems:'center', gap:6, border:'none', background:'#e4ecf8', cursor:'pointer', color:'#4a6a8a', fontSize:13, fontWeight:500, padding:'0 10px', height:40, minWidth:44, borderRadius:9, fontFamily:'inherit', WebkitTapHighlightColor:'transparent', touchAction:'manipulation' }}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
                  메모
                </button>
              </div>
            )}
            <MemoModal
              onClose={() => {}}
              initialMemoId={initialMemoId}
              initialFolderTag={memoFolderTag}
            />
          </div>
        )}

        {/* ── 알림센터 메인 영역 (sidebarMenu === 'notifcenter') ── */}
        {sidebarMenu === 'notifcenter' && (
          <div style={{ flex:1, overflow:'hidden', display:'flex', flexDirection:'column' }}>
            {isMobile && (
              <div style={{ height:46, borderBottom:'0.5px solid var(--border-s)', display:'flex', alignItems:'center', padding:'0 12px', gap:8, background:'var(--bg-surface)', flexShrink:0, zIndex:10 }}>
                <button onClick={() => setShowSidebar(true)} style={{ display:'flex', alignItems:'center', gap:6, border:'none', background:'#e4ecf8', cursor:'pointer', color:'#4a6a8a', fontSize:13, fontWeight:500, padding:'0 10px', height:40, minWidth:44, borderRadius:9, fontFamily:'inherit', WebkitTapHighlightColor:'transparent', touchAction:'manipulation' }}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
                  알림센터
                </button>
              </div>
            )}
            <NotifMainPanel
              activeKey={notifNavKey}
              onKeyChange={setNotifNavKey}
              onAcceptInvite={null}
              onRespondDirect={respondDirectRequest}
            />
          </div>
        )}

        {/* ── 공지사항 메인 영역 (sidebarMenu === 'notice') ── */}
        {sidebarMenu === 'notice' && (
          <div style={{ flex:1, overflow:'hidden', display:'flex', flexDirection:'column', background:'#fff' }}>
            <NoticeModal onClose={() => setSidebarMenu('chat')} fullPage openId={noticeOpenId} />
          </div>
        )}

        {/* ── 통합검색 메인 영역 (sidebarMenu === 'search') ── */}
        {sidebarMenu === 'search' && (
          <div style={{ flex:1, overflow: isMobile ? 'visible' : 'hidden', display:'flex', flexDirection:'column' }}>
            {isMobile && (
              <div style={{ height:46, borderBottom:'0.5px solid var(--border-s)', display:'flex', alignItems:'center', padding:'0 12px', gap:8, background:'var(--bg-surface)', flexShrink:0, zIndex:10 }}>
                <button onClick={() => setShowSidebar(true)} style={{ display:'flex', alignItems:'center', gap:6, border:'none', background:'#e4ecf8', cursor:'pointer', color:'#4a6a8a', fontSize:13, fontWeight:500, padding:'0 10px', height:40, minWidth:44, borderRadius:9, fontFamily:'inherit', WebkitTapHighlightColor:'transparent', touchAction:'manipulation' }}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
                  검색
                </button>
              </div>
            )}
            <SearchAllPanel
              onSelectRoom={(room) => {
                openWindow(room)
                if (room?.id) setFocus(room.id)
                setSidebarMenu('chat')
              }}
              onStartDirect={(targetUser) => {
                setSidebarMenu('chat')
                startDirect(targetUser)
              }}
              onOpenNote={(opts) => { setSidebarMenu('note'); setInitialNoteId(opts?.noteId || null) }}
              onOpenMemo={(memoId) => { setSidebarMenu('memo'); setInitialMemoId(memoId || null) }}
            />
          </div>
        )}

        {/* [v3 2026-05-07] ERP 회원 초대 / 1:1 / 그룹 / 파트너 초대 패널은
            메인 영역 좌측 상단 고정 패널로 통일 — activePanel state 로 관리,
            채팅창과 공존, 동시 1개만 열림, ESC/X 로 닫힘
            (실제 렌더링은 채팅 영역 안쪽에 absolute positioning) */}

        {/* ── 채팅 메인 영역 (chat/contacts 메뉴에서만 표시) ── */}
        {(sidebarMenu === 'chat' || sidebarMenu === 'contacts') && (
          <>
        {openWindows.length === 0 && (
          <div className="flex-1 flex flex-col items-center justify-center gap-5">
            {/* ── [v3 2026-04-28] 1회성 게스트 전용 웰컴 카드 ── */}
            {/*    isGuest 는 utils/user.js 의 헬퍼로 1회성(member_type=9)만 true   */}
            {/*    파트너(member_type=2) 는 이 분기 안 들어옴 → 일반 사용자 웰컴으로 */}
            {isGuest ? (
              <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:14, padding:'0 20px', maxWidth:400, width:'100%' }}>
                {!isMobile && (
                  <img src={`${import.meta.env.BASE_URL}assettalk-full-logo.png`} alt="assetTalk"
                    style={{ height: 60, width: 'auto', objectFit: 'contain', marginBottom: 4,
                      filter: 'grayscale(100%) opacity(0.4)' }} />
                )}
                <div style={{ fontSize:13, color:'var(--text-3)' }}>안녕하세요, {user?.displayName || user?.username}님</div>
                {/* 1회성 게스트 안내 카드 */}
                <div style={{ background:'var(--bg-surface)', border:'.5px solid var(--border-s)', borderRadius:16,
                  padding:'22px 24px', width:'100%', boxShadow:'0 2px 16px rgba(0,0,0,.06)' }}>
                  {/* 프로필 헤더 */}
                  <div style={{ display:'flex', alignItems:'center', gap:12, marginBottom:16 }}>
                    <div style={{ width:44, height:44, borderRadius:'50%', background:'linear-gradient(135deg,#a16207,#f59e0b)',
                      display:'flex', alignItems:'center', justifyContent:'center',
                      fontSize:18, fontWeight:700, color:'#fff', flexShrink:0 }}>
                      {(user?.displayName || user?.username || '?')[0]}
                    </div>
                    <div>
                      <div style={{ fontSize:15, fontWeight:700, color:'var(--text-1)' }}>{user?.displayName || user?.username}</div>
                      <div style={{ fontSize:11, color:'var(--text-3)', marginTop:2, display:'flex', alignItems:'center', gap:5 }}>
                        <span>{user?.tenantName || '게스트'}</span>
                        <span style={{ fontSize:9, fontWeight:600, padding:'1px 6px', borderRadius:5,
                          background:'#fef3c7', color:'#92400e', border:'.5px solid #fde68a' }}>1회성</span>
                      </div>
                    </div>
                  </div>
                  <div style={{ height:1, background:'var(--border)', marginBottom:14 }}/>
                  {/* 대화 요청 수신 시 수락 카드 / 대기 시 가이드 */}
                  {(pendingDirectRequests||[]).length > 0 ? (
                    /* 상태 B: 요청 수신 */
                    <div>
                      <div style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:10.5,
                        fontWeight:600, padding:'3px 10px', borderRadius:20, background:'#fef3c7',
                        color:'#92400e', marginBottom:14 }}>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                        </svg>
                        새 채팅 요청
                      </div>
                      <div style={{ fontSize:15, fontWeight:700, color:'var(--text-1)', marginBottom:4 }}>
                        대화 요청이 도착했습니다
                      </div>
                      <div style={{ fontSize:12, color:'var(--text-3)', marginBottom:14 }}>
                        수락하면 바로 대화를 시작할 수 있습니다
                      </div>
                      {(pendingDirectRequests||[]).slice(0,1).map(req => (
                        <div key={req.requesterId} style={{ background:'var(--search-bg,#f8fafc)', borderRadius:10,
                          padding:'10px 12px', marginBottom:14, display:'flex', alignItems:'center', gap:10 }}>
                          <div style={{ width:36, height:36, borderRadius:'50%', background:'linear-gradient(135deg,#152d4a,#2563eb)',
                            display:'flex', alignItems:'center', justifyContent:'center',
                            fontSize:13, fontWeight:700, color:'#fff', flexShrink:0 }}>
                            {(req.requesterName||'?')[0]}
                          </div>
                          <div>
                            <div style={{ fontSize:13, fontWeight:600, color:'var(--text-1)' }}>{req.requesterName}</div>
                            <div style={{ fontSize:11, color:'var(--text-3)' }}>{req.requesterTenant}</div>
                          </div>
                        </div>
                      ))}
                      <div style={{ fontSize:11.5, color:'var(--text-3)', lineHeight:1.7, marginBottom:16 }}>
                        수락 시 닉네임·이메일이 <strong style={{color:'var(--text-1)'}}>
                          {(pendingDirectRequests||[])[0]?.requesterTenant}
                        </strong> 직원 전체에게 공개됩니다.
                      </div>
                      <button
                        onClick={() => respondDirectRequest((pendingDirectRequests||[])[0]?.requesterId, 'accept')}
                        style={{ width:'100%', padding:'11px 0', background:'var(--accent)', color:'#fff',
                          border:'none', borderRadius:9, fontSize:13, fontWeight:600,
                          cursor:'pointer', fontFamily:'inherit', marginBottom:8 }}>
                        채팅 수락하기 →
                      </button>
                      <button
                        onClick={() => respondDirectRequest((pendingDirectRequests||[])[0]?.requesterId, 'reject')}
                        style={{ width:'100%', padding:'11px 0', background:'var(--bg-surface)', color:'var(--text-3)',
                          border:'.5px solid var(--border-s)', borderRadius:9, fontSize:13,
                          cursor:'pointer', fontFamily:'inherit' }}>
                        거절
                      </button>
                    </div>
                  ) : (
                    /* 상태 A: 대기 중 — 1회성 게스트 이용 가이드 */
                    <>
                      <div style={{ fontSize:12, color:'var(--text-2)', lineHeight:1.8, marginBottom:14 }}>
                        {[
                          { n:1, text:<>초대받은 채팅방에서만 <b style={{color:'var(--text-1)'}}>대화</b>가 가능합니다</> },
                          { n:2, text:<>새 메시지가 도착하면 <b style={{color:'var(--text-1)'}}>알림</b>으로 알려드립니다</> },
                          { n:3, text:<>초대 링크는 <b style={{color:'var(--text-1)'}}>일정 기간 후 만료</b>됩니다</> },
                        ].map(({n, text}) => (
                          <div key={n} style={{ display:'flex', alignItems:'flex-start', gap:8, marginBottom:7 }}>
                            <div style={{ width:18, height:18, borderRadius:'50%', background:'#fef3c7',
                              display:'flex', alignItems:'center', justifyContent:'center',
                              fontSize:9, fontWeight:700, color:'#92400e', flexShrink:0, marginTop:2 }}>{n}</div>
                            <div>{text}</div>
                          </div>
                        ))}
                      </div>
                      <div style={{ display:'flex', gap:8 }}>
                        <button disabled style={{ flex:1, padding:'9px 0', background:'rgba(0,0,0,0.04)',
                          border:'none', borderRadius:9, color:'#b0bac4', fontSize:12, fontWeight:600,
                          cursor:'not-allowed', fontFamily:'inherit' }}>1:1 채팅 시작</button>
                        <button disabled style={{ flex:1, padding:'9px 0', background:'rgba(0,0,0,0.04)',
                          border:'none', borderRadius:9, color:'#b0bac4', fontSize:12,
                          cursor:'not-allowed', fontFamily:'inherit' }}>그룹방 만들기</button>
                      </div>
                      <div style={{ fontSize:10, color:'var(--text-4)', textAlign:'center', marginTop:8 }}>
                        1회성 게스트는 초대받은 채팅에만 참여 가능합니다
                      </div>
                    </>
                  )}
                </div>
              </div>
            ) : (
              /* ── 일반 사용자 웰컴 ── */
              <>
                {!isMobile && (
                  <img src={`${import.meta.env.BASE_URL}assettalk-full-logo.png`} alt="assetTalk"
                    style={{ height: 70, width: 'auto', objectFit: 'contain',
                      filter: 'grayscale(100%) opacity(0.4)' }} />
                )}
                <DynamicGreeting />
                <div style={{ display:'flex', gap:10 }}>
                  <button onClick={() => setActivePanel('direct')}
                    style={{ display:'flex', alignItems:'center', gap:7, padding:'9px 18px',
                      background:'var(--accent)', border:'none', borderRadius:10, color:'#fff',
                      fontSize:13, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
                    <svg width="15" height="14" viewBox="0 0 26 22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><ellipse cx="13" cy="10" rx="11" ry="8"/><path d="M7 18 Q6 21 4 22 Q8 21 10 19"/></svg> 1:1 채팅 시작
                  </button>
                  <button onClick={openGroupModal}
                    style={{ display:'flex', alignItems:'center', gap:7, padding:'9px 18px',
                      background:'var(--accent-light)', border:'.5px solid var(--accent-border)', borderRadius:10,
                      color:'var(--accent)', fontSize:13, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
                    <Users size={15}/> 그룹방 만들기
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* 창이 있을 때 빈 공간 채우기 */}
        {openWindows.length > 0 && <div className="flex-1"/>}
          </>
        )}

        {/* [v3 2026-05-07] 좌측 상단 고정 패널 — 4가지 액션 (ERP초대/Direct/Group/External)
            모두 동일 위치, 동시 1개, ESC/X 로만 닫힘
            main(position:relative) 기준 absolute */}
        {/* [v3 2026-05-07 5e-3] 패널 오픈 시 채팅창 잠금 오버레이
            - 채팅창(z:1500) 위, 패널(z:1600) 아래 → z:1550
            - 아주 엷은 배경 (클릭만 차단)
            - 오버레이 클릭해도 패널 안 닫힘 (엄격 차단) — ESC 또는 X 로만 닫기
            - [모바일] 패널이 풀스크린이라 오버레이 불필요 */}
        {activePanel && !isMobile && (
          <div
            onClick={() => setActivePanel(null)}
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(0,0,0,0.05)',
              zIndex: 1550,
              cursor: 'pointer',
            }}
            aria-hidden="true"
          />
        )}

        {activePanel && (
          <div ref={panelRef} style={isMobile ? {
            // [v3 2026-05-07 5e-mobile] 모바일: 화면 전체를 패널로
            position: 'absolute',
            top: 0, left: 0, right: 0, bottom: 0,
            width: '100%', maxHeight: '100%',
            background: 'var(--bg-surface, #fff)',
            display: 'flex', flexDirection: 'column',
            overflow: 'hidden',
            zIndex: 1600,
          } : {
            // 데스크탑: 좌측 상단 380px 패널
            position: 'absolute',
            top: 14, left: 14,
            width: 380,
            maxHeight: 'calc(100% - 28px)',
            background: 'var(--bg-surface, #fff)',
            border: '0.5px solid var(--border-2, #d6dde7)',
            borderRadius: 12,
            boxShadow: '0 8px 28px rgba(0,0,0,0.10), 0 2px 8px rgba(0,0,0,0.06)',
            display: 'flex', flexDirection: 'column',
            overflow: 'hidden',
            // [v3 2026-05-07 5e-3] 채팅창(z-index:1500) 위로 올림
            //   사용자 의도: 패널을 열면 채팅창 위에 보이고 ESC/X 로 닫으면 다시 채팅창 보임
            zIndex: 1600,
          }}>
            {/* [NEW 2026-07-12] 채팅방 순서 정렬 — 친구 추가와 동일한 우측 패널 위치/톤 */}
            {activePanel === 'chatSort' && (
              <ChatSortPanel
                value={(() => { try { return localStorage.getItem('at_chat_sort_v2') || 'recent' } catch { return 'recent' } })()}
                onChange={(v) => {
                  try { localStorage.setItem('at_chat_sort_v2', v) } catch {}
                  window.dispatchEvent(new CustomEvent('at:chatSortChanged', { detail: { sort: v } }))
                }}
                onClose={() => setActivePanel(null)}
              />
            )}

            {activePanel === 'chatManage' && (
              <ChatManagePanel onClose={() => setActivePanel(null)} />
            )}

            {activePanel === 'erpInvite' && (
              <ErpInviteModal
                mode="panel"
                onClose={() => setActivePanel(null)}
                onInvited={(r) => {
                  const auto = r?.autoAcceptedCount || 0
                  const succ = r?.successCount || 0
                  const fail = r?.failureCount || 0
                  const failures = Array.isArray(r?.failures) ? r.failures : []
                  const sentOnly = succ - auto

                  // [v3 2026-05-07] 실패 사유별 분류 — 사용자 친화적 안내
                  const alreadyPending  = failures.filter(f => f.reason === 'already_pending').length
                  const alreadyAccepted = failures.filter(f => f.reason === 'already_accepted').length
                  const otherFailures   = fail - alreadyPending - alreadyAccepted

                  const parts = []
                  if (sentOnly > 0)        parts.push(`${sentOnly}명 초대 요청`)
                  if (auto > 0)            parts.push(`${auto}명 자동 수락`)
                  if (alreadyPending > 0)  parts.push(`${alreadyPending}명 이미 진행 중`)
                  if (alreadyAccepted > 0) parts.push(`${alreadyAccepted}명 이미 협업 중`)
                  if (otherFailures > 0)   parts.push(`${otherFailures}명 실패`)

                  const msg = parts.length ? parts.join(' · ') : '초대 처리 완료'
                  // 모두 already_* 인 경우는 warning, 일부 성공이면 success
                  const allBlocked = succ === 0 && (alreadyPending + alreadyAccepted) > 0
                  const variant = (otherFailures > 0 && succ === 0) ? 'error'
                                : allBlocked                       ? 'warning'
                                                                   : 'success'
                  toast(msg, variant)
                  window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
                  setActivePanel(null)
                }}
              />
            )}
            {activePanel === 'direct' && (
              <DirectModal
                mode="panel"
                onClose={() => setActivePanel(null)}
                onStart={(u) => { startDirect(u); setActivePanel(null) }}
                onBlock={() => toast('차단 완료', 'success')}
                onInvitePartner={() => setActivePanel('externalInvite')}
              />
            )}
            {activePanel === 'group' && (
              <GroupModal
                key={groupModalKey}
                mode="panel"
                onClose={() => setActivePanel(null)}
                onCreate={(name, members, scope) => {
                  createGroup(name, members, scope)
                  setActivePanel(null)
                }}
              />
            )}
            {activePanel === 'externalInvite' && (
              <ExternalInviteModal
                room={{ id: null, name: null }}
                initialMode={'partner'}
                panelMode="panel"
                onClose={() => setActivePanel(null)}
                onOpenPartnerTab={() => {
                  setActivePanel(null)
                  setSidebarMenu('contacts')
                  setTimeout(() => window.dispatchEvent(new CustomEvent('at:contactsTab', { detail: { tab: 'partner' } })), 100)
                }}
              />
            )}
          </div>
        )}
      </main>

      {/* 모바일 더보기 시트 — ChatPage 최상위 레벨 렌더 (stacking context 영향 없음) */}
      {showMoreSheet && isMobile && (
        <>
          <div onTouchEnd={(e) => { e.preventDefault(); setShowMoreSheet(false) }} onClick={() => setShowMoreSheet(false)}
            style={{ position:'fixed', inset:0, zIndex:9998, background:'rgba(0,0,0,0.3)' }}/>
          <div style={{
            position:'fixed', left:0, right:0, bottom:'calc(54px + env(safe-area-inset-bottom, 0px))',
            zIndex:9999, background:'#fff',
            borderRadius:'18px 18px 0 0',
            padding:'14px 0 10px',
            boxShadow:'0 -4px 20px rgba(0,0,0,0.1)',
          }}>
            <div
              onTouchStart={e => { e._sheetStartY = e.touches[0].clientY }}
              onTouchMove={e => {
                const dy = e.touches[0].clientY - (e.currentTarget.parentElement._startY || e._sheetStartY || 0)
                if (dy > 0 && e.currentTarget.parentElement) {
                  e.currentTarget.parentElement._startY = e.currentTarget.parentElement._startY || e.touches[0].clientY - dy
                  const delta = e.touches[0].clientY - e.currentTarget.parentElement._startY
                  if (delta > 0) e.currentTarget.parentElement.style.transform = `translateY(${delta}px)`
                }
              }}
              onTouchEnd={e => {
                const el = e.currentTarget.parentElement
                if (!el) return
                const dy = parseFloat(el.style.transform?.replace('translateY(','') || 0)
                el._startY = null
                el.style.transition = 'transform .22s ease'
                if (dy > 60) { el.style.transform = 'translateY(100%)'; setTimeout(() => setShowMoreSheet(false), 200) }
                else { el.style.transform = 'translateY(0)' }
              }}
              style={{ padding:'10px 0 6px', cursor:'grab', display:'flex', justifyContent:'center', touchAction:'none' }}>
              <div style={{ width:36, height:4, background:'#e2e6ea', borderRadius:2 }}/>
            </div>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', padding:'0 8px', gap:0 }}>
              {[
                { key:'search',  label:'검색',
                  svg: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#1a1a1a" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg> },
                { key:'notifcenter', label:'알림센터',
                  svg: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#1a1a1a" strokeWidth="2" strokeLinecap="round"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/></svg> },
                { key:'blocked', label:'차단',
                  svg: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#1a1a1a" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg> },
                { key:'settings',label:'설정',
                  svg: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#1a1a1a" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></svg> },
                // [CHANGE 2026-06-16] 하단 탭바에서 이동: 초대·통화 대기(invites), 도움말(help)
                { key:'invites', label:'초대',
                  svg: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#1a1a1a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg> },
                { key:'help', label:'도움말',
                  svg: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#1a1a1a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> },
              ].map(({ key, label, svg }) => {
                const handleMore = (e) => {
                  e.stopPropagation()
                  setShowMoreSheet(false)
                  if (key === 'settings') { setModal('settings') }
                  else if (key === 'search')      { setSidebarMenu('search'); setShowSidebar(true) }
                  else if (key === 'notifcenter') { setSidebarMenu('notifcenter'); setShowSidebar(true) }
                  else if (key === 'blocked')     { setSidebarMenu('blocked'); setShowSidebar(true) }
                  else if (key === 'invites')     { setSidebarMenu('invites'); setShowSidebar(true) }
                  else if (key === 'help')        { setModal('help') }
                }
                return (
                  <button key={key}
                    onTouchEnd={(e) => { e.preventDefault(); handleMore(e) }}
                    onClick={handleMore}
                    style={{
                      display:'flex', flexDirection:'column', alignItems:'center',
                      justifyContent:'center', gap:5, padding:'10px 0',
                      border:'none', background:'transparent', cursor:'pointer',
                      fontFamily:'inherit', WebkitTapHighlightColor:'transparent',
                      touchAction:'manipulation', minHeight:64,
                    }}>
                    {svg}
                    <span style={{ fontSize:11, fontWeight:500, color:'#1a1a1a' }}>{label}</span>
                  </button>
                )
              })}
            </div>
            {/* 앱 설치 버튼 — Android Chrome에서만 표시 */}
            {installPrompt && (
              <>
                <div style={{ margin:'2px 16px 0', borderTop:'.5px solid #f0f2f5' }} />
                <button
                  onTouchEnd={(e) => { e.preventDefault(); handleInstallClick() }}
                  onClick={handleInstallClick}
                  style={{
                    display:'flex', alignItems:'center', justifyContent:'center', gap:8,
                    width:'100%', padding:'12px 0', border:'none', background:'transparent',
                    cursor:'pointer', fontFamily:'inherit', WebkitTapHighlightColor:'transparent',
                    touchAction:'manipulation',
                  }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 2v13M7 11l5 5 5-5"/>
                    <path d="M3 18v1a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-1"/>
                  </svg>
                  <span style={{ fontSize:13, fontWeight:600, color:'#2563eb' }}>홈 화면에 추가</span>
                </button>
              </>
            )}
            {/* 구분선 + 로그아웃 */}
            <div style={{ margin:'2px 16px 0', borderTop:'.5px solid #f0f2f5' }} />
            <button
              onTouchEnd={(e) => { e.preventDefault(); setShowMoreSheet(false); logout?.() }}
              onClick={() => { setShowMoreSheet(false); logout?.() }}
              style={{
                display:'flex', alignItems:'center', justifyContent:'center', gap:8,
                width:'100%', padding:'13px 0', border:'none', background:'transparent',
                cursor:'pointer', fontFamily:'inherit', WebkitTapHighlightColor:'transparent',
                touchAction:'manipulation',
              }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                <polyline points="16 17 21 12 16 7"/>
                <line x1="21" y1="12" x2="9" y2="12"/>
              </svg>
              <span style={{ fontSize:13, fontWeight:600, color:'#ef4444' }}>로그아웃</span>
            </button>
          </div>
        </>
      )}

      <MobileNav
        activeMenu={sidebarMenu}
        isGuest={isGuest}
        onMoreToggle={() => {
          setShowMoreSheet(v => !v)
        }}
        onMenuChange={(menu) => {
          // [FIX 2026-06-18] 비회원(1회성 게스트)은 채팅만 — 그 외 메뉴 진입 차단
          if (isGuest && menu !== 'chat') { setSidebarMenu('chat'); return }
          // [FIX] 채팅 외 메뉴 클릭 시 currentRoom 초기화 → 배지 정상 표시
          if (menu !== 'chat') {
            setCurrentRoom(null)
          }
          if (menu === 'settings') {
            setModal('settings')
          } else if (menu === 'memo') {
            setInitialMemoId(null)
            setMemoFolderTag(null)
            setSidebarMenu('memo')
            setShowSidebar(true)      // [FIX] 사이드바 패널 표시
          } else if (menu === 'search') {
            setSidebarMenu('search')
            setShowSidebar(true)      // [FIX]
          } else if (menu === 'blocked') {
            setSidebarMenu('blocked')
            setShowSidebar(true)      // [FIX]
          } else if (menu === 'note') {
            setInitialNoteId(null)
            setInitialNoteCompose(false)
            setNoteBox('inbox')
            setSidebarMenu('note')
            setShowSidebar(true)      // [FIX]
          } else if (menu === 'help') {
            setModal('help')
          } else {
            setSidebarMenu(menu)
            setShowSidebar(true)      // [FIX]
          }
        }}
        isAnyRinging={Object.values(videoCallTypes||{}).some(t=>Object.values(t).includes('ringing'))}
        badges={{
          // [FIX] chat 배지: unread 합계 + 미처리 요청
          chat: Array.from((unread instanceof Map ? unread : new Map()).values()).reduce((a,b)=>a+b,0)
                + (pendingDirectRequests?.length || 0)
                + (pendingInvitations?.length || 0),
          notif: (pendingInvitations?.length || 0) + (pendingDirectRequests?.length || 0),
          note:  noteUnread || 0,
          // [FIX 2026-05-08 v6] 초대 메뉴 배지 — 모든 초대 합산
          // [FIX 파트너초대 뱃지] users.contactStatus==='pending_received' + 내가 보낸 파트너 초대 대기중 포함
          invites: (pendingDirectRequests?.length || 0)
                 + (pendingInvitations?.length || 0)
                 + (rooms||[]).filter(r => r._invitePending || r._callPending).length
                 + (users||[]).filter(u => u.contactStatus === 'pending_received' && u.contactRequestId).length
                 + (pendingPartnerInvites?.length || 0),
          notice: unreadNoticeCount,
        }}
      />

      {/* [v3 2026-05-07] DirectModal/GroupModal/ExternalInvite 모두 좌측 상단 패널로 통일됨
          → modal/setModal 사용 X, activePanel state 로 관리 (메인 영역 안 absolute wrapper) */}

      {/* 사용자 차단 확인 모달 */}
      {blockTargetUser && (
        <div style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.5)',
          display:'flex', alignItems:'center', justifyContent:'center' }}
          onClick={e => e.target === e.currentTarget && setBlockTargetUser(null)}>
          <div style={{ background:'#fff', borderRadius:14, width:300, overflow:'hidden', boxShadow:'0 8px 32px rgba(0,0,0,0.2)' }}>
            <div style={{ background:'#2b2b2b', padding:'12px 16px', display:'flex', alignItems:'center', gap:8 }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fca" strokeWidth="2" strokeLinecap="round">
                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
                <line x1="1" y1="1" x2="23" y2="23"/>
              </svg>
              <span style={{ fontSize:13, fontWeight:500, color:'#fff' }}>사용자 차단</span>
            </div>
            <div style={{ padding:16 }}>
              <div style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 12px',
                background:'#fff5f5', borderRadius:8, marginBottom:12, border:'.5px solid #fdd' }}>
                <div style={{ width:30, height:30, borderRadius:'50%', background:'#c06030',
                  display:'flex', alignItems:'center', justifyContent:'center', fontSize:12, fontWeight:500, color:'#fff', flexShrink:0 }}>
                  {(blockTargetUser.username || blockTargetUser.displayName || '?').charAt(0)}
                </div>
                <div>
                  <div style={{ fontSize:12.5, fontWeight:600, color:'#1a2433' }}>{getDisplayName(blockTargetUser)}</div>
                  <div style={{ fontSize:10, color:'#888' }}>{blockTargetUser.tenantName || ''}</div>
                </div>
              </div>
              <div style={{ fontSize:12, color:'#555', lineHeight:1.7, marginBottom:14 }}>
                차단하면 이 사용자는 나에게<br/>
                1:1 채팅을 시작할 수 없습니다.<br/>
                <span style={{ color:'#cc3030', fontWeight:600 }}>차단 후에도 대화 내용은 유지됩니다.</span>
              </div>
              <div style={{ display:'flex', gap:8 }}>
                <button onClick={() => setBlockTargetUser(null)}
                  style={{ flex:1, padding:8, border:'1px solid #ddd', borderRadius:8, background:'#fff',
                    fontSize:12, fontWeight:500, cursor:'pointer', fontFamily:'inherit', color:'#555' }}>
                  취소
                </button>
                <button onClick={async () => {
                    try {
                      await blockAPI.block(blockTargetUser.id)
                      // store 즉시 갱신 — 모바일도 메뉴 토글 동기화
                      const blockedRoomId = (rooms||[]).find(r =>
                        r.type === 'direct' &&
                        r.members?.includes(blockTargetUser.id)
                      )?.id
                      if (blockedRoomId) {
                        useStore.setState(s => ({
                          rooms: (s.rooms||[]).map(r =>
                            r.id === blockedRoomId ? { ...r, status: 'blocked_by_me' } : r
                          ),
                        }))
                        // 시스템 메시지 주입
                        const sysMsg = {
                          id: `__block_mobile_${Date.now()}`,
                          type: 'system', msg_type: 'system',
                          content: `${getDisplayName(blockTargetUser)}님을 차단했습니다.`,
                          createdAt: new Date().toISOString(),
                          roomId: blockedRoomId,
                        }
                        useStore.setState(s => ({
                          messages: { ...(s.messages||{}),
                            [blockedRoomId]: [...((s.messages||{})[blockedRoomId]||[]), sysMsg] }
                        }))
                      }
                      toast(`${getDisplayName(blockTargetUser)}님을 차단했습니다`, 'success')
                    } catch (e) { toast(e?.message || '차단 실패', 'error') }
                    setBlockTargetUser(null)
                  }}
                  style={{ flex:1, padding:8, border:'none', borderRadius:8, background:'#cc3030',
                    color:'#fff', fontSize:12, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
                  차단하기
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {addMemberRoom && (
        <AddMemberModal
          room={addMemberRoom}
          onClose={() => setAddMemberRoom(null)}
          onAdd={inviteMembers}
        />
      )}
      {externalInviteRoom !== null && (
        <ExternalInviteModal
          room={externalInviteRoom}
          initialMode={externalInviteRoom?._mode || 'guest'}
          onClose={() => setExternalInviteRoom(null)}
          onOpenPartnerTab={() => {
            setExternalInviteRoom(null)
            setSidebarMenu('contacts')
            // ContactsPanel에 파트너 탭 전환 이벤트 전달
            setTimeout(() => window.dispatchEvent(new CustomEvent('at:contactsTab', { detail: { tab: 'partner' } })), 100)
          }}
        />
      )}
      {showInviteModal && (
        <InviteModal
          onClose={() => setShowInviteModal(false)}
          onRespondDirect={respondDirectRequest}
          onAccepted={async (roomId) => {
            setShowInviteModal(false)
            if (!roomId) return
            try {
              // 방 목록 재조회 — 완전한 room 객체 확보 (computed 필드 포함)
              const rooms = await roomAPI.list()
              setRooms(rooms)  // rooms 먼저 갱신
              const room = (rooms||[]).find(r => r.id === roomId)
              if (!room) { toast('채팅방 정보를 찾을 수 없습니다', 'error'); return }
              // currentRoom은 rooms 갱신 후 설정 (렌더 안전)
              setCurrentRoom(room)
              clearUnread(room.id)
              setShowSidebar(false)
              const [msgs, memberList, files] = await Promise.all([
                roomAPI.messages(room.id),
                http.get(`/rooms/${room.id}/members`),
                http.get(`/rooms/${room.id}/files`),
              ])
              setMessages(msgs)
              // [FIX 2026-06-07] 응답 { members:[...], pendingIds:[...] } 에서 배열만 추출
              const _arr = Array.isArray(memberList) ? memberList : (memberList?.members || [])
              if (_arr.length) mergeUsers(_arr)
            } catch (e) {
              console.error('[onAccepted]', e)
              toast('채팅방 입장 실패', 'error')
            }
          }}
        />
      )}
      {noteOpen && initialNoteCompose && (
        <FloatingPanel
          title={initialNoteSelf ? '내게 쓰기' : '새 쪽지'}
          icon={initialNoteSelf
            ? <PenLine size={14} strokeWidth={2.5} color="#fff" />
            : <Plus size={14} strokeWidth={2.5} color="#fff" />}
          onClose={() => { setNoteOpen(false); setInitialNoteId(null); setInitialNoteCompose(false); setInitialNoteReceiver(null); setInitialNoteReceivers(null) }}
          defaultWidth={isMobile ? window.innerWidth : 720}
          defaultHeight={isMobile ? window.innerHeight : 560}
          defaultPos={isMobile ? { x:0, y:0 } : popupPos()}
          trayColor="var(--accent)"
          minimizeRef={noteMinimizeRef}
          posRef={notePosRef}
        >
          <NoteModal
            key={noteModalKey}
            onClose={() => { setNoteOpen(false); setInitialNoteId(null); setInitialNoteCompose(false); setInitialNoteReceiver(null); setInitialNoteReceivers(null) }}
            initialNoteId={initialNoteId}
            initialCompose={initialNoteCompose}
            initialReceiver={initialNoteReceiver}
            initialReceivers={initialNoteReceivers}
            initialSelf={initialNoteSelf}
            box={noteBox}
          />
        </FloatingPanel>
      )}
      {showSearch && sidebarMenu !== 'search' && (
        <SearchPanel
          onClose={() => setShowSearch(false)}
          onSelectRoom={(room) => { openWindow(room); if(room?.id) setFocus(room.id); setSidebarMenu('chat') }}
          onOpenNote={(opts) => { setSidebarMenu('note'); setInitialNoteId(opts?.noteId || opts || null) }}
          onOpenMemo={(memoId) => { setSidebarMenu('memo'); setInitialMemoId(memoId || null) }}
        />
      )}
      {/* [FIX 2026-04-28] NoticeModal 을 FloatingPanel 로 감싸 위치 일관성 확보
         (환경설정·도움말 등 다른 더보기 메뉴와 동일한 popupPos 사용) */}
      {/* [2026-05-21] 공지사항 → sidebarMenu='notice' 메인 영역으로 이동 */}
      {modal === 'help' && (
        <FloatingPanel
          title="엣셋톡(assetTalk) 사용 안내"
          icon={<HelpCircle size={15}/>}
          onClose={() => setModal(null)}
          defaultWidth={isMobile ? window.innerWidth : 720}
          defaultHeight={isMobile ? window.innerHeight : 620}
          defaultPos={isMobile ? { x:0, y:0 } : popupPos()}
          trayColor="var(--accent)"
        >
          <HelpModal onClose={() => setModal(null)} />
        </FloatingPanel>
      )}
      {modal === 'groupSettings' && currentRoom && (
        <GroupSettingsModal
          room={currentRoom}
          onClose={() => setModal(null)}
          onRoomRenamed={name => {
            setRooms((rooms || []).map(r => r.id === currentRoom.id ? { ...r, name } : r))
            setCurrentRoom(r => r ? { ...r, name } : r)
          }}
          onKick={u => updateRoomMembers(currentRoom.id, currentRoom.members?.filter(id => id !== u.id))}
          onLeave={() => { setCurrentRoom(null); setRooms((rooms || []).filter(r => r.id !== currentRoom.id)) }}
        />
      )}
      {modal === 'directSettings' && currentRoom && (
        <DirectSettingsModal
          room={currentRoom}
          onClose={() => setModal(null)}
          onLeave={() => {
            setCurrentRoom(null)
            setRooms((rooms || []).filter(r => r.id !== currentRoom.id))
            setModal(null)
          }}
        />
      )}
      {videoCallOpen && callRoomRef.current && (
        <VideoCallModal
          room={callRoomRef.current}
          user={user}
          ws={ws}
          callMode={callMode}
          onClose={() => {
            setVideoCallOpen(false)
            setActiveCallRoomId(null)
            clearInterval(callTimerRef.current)
            setCallElapsed(0)
            callRoomRef.current = null
            // CFW videoCallOpen 동기화 (수신자 영상통화 종료 후 배너 제거)
            window.dispatchEvent(new CustomEvent('at:closeVideoCall'))
          }}
          onSessionConflict={(msg) => {
            toast(msg || '이미 다른 채팅방에서 영상채팅 중입니다.', 'error')
            setVideoCallOpen(false)
          }}
          onOpenChat={handleOpenChat}
        />
      )}
      {modal === 'settings' && (
        <FloatingPanel
          title="환경설정"
          icon={<Settings size={15}/>}
          onClose={() => setModal(null)}
          defaultWidth={isMobile ? window.innerWidth : 680}
          defaultHeight={isMobile ? window.innerHeight : 540}
          defaultPos={isMobile ? { x:0, y:0 } : popupPos()}
          trayColor="var(--accent)"
        >
          <SettingsModal
            user={user}
            settings={settings}
            onUpdate={updateSettings}
            onClose={() => setModal(null)}
            onProfileSaved={({ username, avatarUrl }) => {
              const patch = { username, ...(avatarUrl !== undefined ? { avatarUrl } : {}) }
              setUser(patch)
              // users[] 배열도 동기화 → 채팅 목록·플로팅 창 헤더 즉시 반영
              if (user?.id) patchUser(user.id, patch)
            }}
          />
        </FloatingPanel>
      )}

      {/* ── 패널 활성 시 채팅창 위 오버레이 (zIndex 1600: 채팅창(1400~1500) 위, FloatingPanel(9100+) 아래) ── */}
      {(() => {
        // 설정 모달·쪽지작성 팝업이 열린 경우에만 오버레이 표시
        // (sidebarMenu note/memo/search는 이제 창 자체가 display:none으로 숨겨짐)
        const panelActive =
          modal === 'settings' ||
          modal === 'help' ||
          (noteOpen && initialNoteCompose) ||
          showSearch
        return panelActive && openWindows.length > 0 ? (
          <div
            style={{
              position: 'fixed', inset: 0,
              zIndex: 1600,
              background: 'rgba(0,0,0,0.25)',
              cursor: 'default',
            }}
            onClick={(e) => e.stopPropagation()}
          />
        ) : null
      })()}

      {/* ── 멀티 플로팅 채팅 창들 — singleMode에서는 불필요 (위 단일창이 소켓 유지) ── */}

    </div>
  )
}

// ── 알림센터 메인 콘텐츠 패널 (ChatPage at-chatcol 영역, 메모 MemoModal과 동일 위치) ──
function NotifMainPanel({ activeKey, onKeyChange, onAcceptInvite, onRespondDirect }) {
  const user                  = useStore(s => s.user)
  const users                 = useStore(s => s.users)
  const pendingInvitations    = useStore(s => s.pendingInvitations)
  const rooms                 = useStore(s => s.rooms)
  const notifHistory          = useStore(s => s.notifHistory)
  const removeNotifHistory    = useStore(s => s.removeNotifHistory)

  const invites   = pendingInvitations || []
  const unreadItems = [...invites.map(i => ({ ...i, _kind:'invite' }))]
  const histIn    = (notifHistory||[]).filter(h =>
    h.direction==='in' &&
    !(h.status==='pending' && (h.type==='direct_request' || h._kind==='direct' || h._kind==='pending_room'))
  )
  const histOut   = (notifHistory||[]).filter(h => h.direction==='out')
  const sentPend  = (rooms||[]).filter(r => r.status==='pending_sent')

  const [busy, setBusy] = useState({})
  const [notices,       setNotices]       = useState([])
  const [noticeLoading, setNoticeLoading] = useState(false)
  const [selectedNotice, setSelectedNotice] = useState(null)
  const [sysNotifs, setSysNotifs] = useState([])

  const loadNotices = useCallback(async () => {
    setNoticeLoading(true)
    try {
      const raw  = await http.get('/notices')
      setNotices(Array.isArray(raw?.data) ? raw.data : Array.isArray(raw) ? raw : [])
    } catch { setNotices([]) }
    finally { setNoticeLoading(false) }
  }, [])

  useEffect(() => {
    if (activeKey === 'notice') loadNotices()
  }, [activeKey, loadNotices])

  useEffect(() => {
    const onErp = (e) => setSysNotifs(p => [{
      id:Date.now(), kind:'erp',
      title:'ERP 동기화 오류',
      body:`오류 ${e.detail?.errorCount||'?'}건 발생`,
      createdAt:new Date().toISOString(), isRead:false,
    },...p].slice(0,50))
    const onKicked = (e) => {
      if (!e.detail?.kickerName) return
      setSysNotifs(p => [{
        id:Date.now(), kind:'kicked',
        title:`"${e.detail.roomName||'채팅방'}"에서 강제 퇴장됨`,
        body:`처리자: ${e.detail.kickerName}`,
        createdAt:new Date().toISOString(), isRead:false,
      },...p].slice(0,50))
    }
    window.addEventListener('at:erp_alert', onErp)
    window.addEventListener('at:kicked',    onKicked)
    return () => {
      window.removeEventListener('at:erp_alert', onErp)
      window.removeEventListener('at:kicked',    onKicked)
    }
  }, [])

  const avatarColors = ['#378ADD','#1D9E75','#D85A30','#7F77DD','#BA7517','#A32D2D']
  const avColor = (name) => avatarBaseColor(name)  // [UNIFY 2026-07-05]
  const avStyle = (bg) => ({
    width:40, height:40, borderRadius:'50%', background:bg, color:'#fff',
    display:'flex', alignItems:'center', justifyContent:'center',
    fontSize:15, fontWeight:700, flexShrink:0,
  })
  const statusMap = {
    accepted:{ label:'수락됨', bg:'#e8f5e9', color:'#2e7d32' },
    rejected:{ label:'거절됨', bg:'#fce4ec', color:'#c62828' },
    blocked: { label:'차단됨', bg:'#fce4ec', color:'#c62828' },
    pending: { label:'대기중', bg:'#fff8e1', color:'#f57f17' },
  }

  const mainTitles = {
    invite:{ title:'그룹 초대',   sub: unreadItems.length > 0 ? `미확인 ${unreadItems.length}건` : '새 초대 없음' },
    notice:{ title:'공지사항',    sub: notices.filter(n=>!n.isRead).length > 0 ? `안읽음 ${notices.filter(n=>!n.isRead).length}건` : '모두 읽음' },
    system:{ title:'시스템',      sub: sysNotifs.filter(n=>!n.isRead).length > 0 ? `안읽음 ${sysNotifs.filter(n=>!n.isRead).length}건` : '새 알림 없음' },
    sent:  { title:'1:1 요청중',  sub: sentPend.length > 0 ? `${sentPend.length}건 대기중` : '요청 없음' },
  }
  const { title:mainTitle, sub:mainSub } = mainTitles[activeKey] || {}

  const SectionHead = ({ label, count, onClear }) => (
    <div style={{ padding:'6px 20px 4px', fontSize:10, fontWeight:700,
      color:'var(--text-4)', background:'var(--bg-page)', letterSpacing:'.04em',
      display:'flex', alignItems:'center', justifyContent:'space-between',
      borderBottom:'0.5px solid var(--border-s)' }}>
      <span style={{ display:'flex', alignItems:'center', gap:6 }}>
        <span style={{ width:5, height:5, borderRadius:'50%',
          background: count > 0 ? '#2563eb' : 'var(--border-s)', display:'inline-block' }}/>
        {label}{count > 0 ? ` · ${count}` : ''}
      </span>
      {onClear && (
        <button onClick={onClear}
          style={{ fontSize:10, color:'var(--text-4)', background:'none',
            border:'none', cursor:'pointer', fontFamily:'inherit' }}>
          전체 삭제
        </button>
      )}
    </div>
  )

  return (
    <div style={{ flex:1, overflow:'hidden', display:'flex', flexDirection:'column', background:'var(--bg-page)' }}>

      {/* 헤더 */}
      <div style={{ padding:'14px 20px 12px', borderBottom:'0.5px solid var(--border-s)',
        display:'flex', alignItems:'center', justifyContent:'space-between',
        background:'var(--bg-surface)', flexShrink:0 }}>
        <div>
          <div style={{ fontSize:16, fontWeight:700, color:'var(--text-1)' }}>{mainTitle}</div>
          <div style={{ fontSize:11.5, color:'var(--text-3)', marginTop:2 }}>{mainSub}</div>
        </div>
        {activeKey === 'sent' && sentPend.length > 0 && (
          <button
            style={{ fontSize:11, padding:'5px 12px', borderRadius:7,
              border:'0.5px solid var(--border-s)', background:'none',
              color:'var(--text-3)', cursor:'pointer', fontFamily:'inherit' }}
            onClick={() => sentPend.forEach(r =>
              http.delete?.(`/rooms/${r.id}`).catch(()=>{})
            )}>
            전체 취소
          </button>
        )}
      </div>

      {/* ══ 그룹 초대 ══ */}
      {activeKey === 'invite' && (
        <div style={{ flex:1, overflowY:'auto' }}>
          {unreadItems.length > 0 && (
            <>
              <SectionHead label="미확인" count={unreadItems.length} />
              {unreadItems.map((item, i) => {
                const uid = item.requesterId || item.inviterId
                const u   = uid ? (users||[]).find(u=>String(u.id)===String(uid)) : null
                const name = u?.username || item.requesterName || item.inviterName || '알 수 없음'
                const co   = u?.tenantName || item.requesterTenant || item.inviterTenant || ''
                const roomName = item.roomName || item.name || ''
                return (
                  <div key={item.id||i} style={{
                    display:'flex', gap:14, padding:'14px 20px',
                    borderBottom:'0.5px solid var(--border-s)',
                    borderLeft:'3px solid var(--accent)',
                    background:'var(--bg-surface)',
                  }}>
                    <div style={avStyle(avColor(name))}>{name.charAt(0)}</div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ display:'flex', alignItems:'center', gap:7, marginBottom:4 }}>
                        <span style={{ fontSize:14, fontWeight:700, color:'var(--text-1)' }}>{name}</span>
                        <span style={{ fontSize:10, padding:'2px 7px', borderRadius:5, fontWeight:600,
                          background:'#fef9c3', color:'#854d0e' }}>그룹 초대</span>
                      </div>
                      {roomName && <div style={{ fontSize:13, fontWeight:500, color:'var(--text-2)', marginBottom:2 }}>{roomName}</div>}
                      {co && <div style={{ fontSize:12, color:'var(--text-3)', marginBottom:10 }}>{co}</div>}
                      <div style={{ display:'flex', gap:7 }}>
                        <button
                          style={{ padding:'6px 18px', borderRadius:7, border:'none',
                            background:'var(--accent)', color:'#fff', fontSize:12,
                            fontWeight:700, cursor:'pointer', fontFamily:'inherit' }}
                          disabled={busy[`${item.id}_accept`]}
                          onClick={async () => {
                            setBusy(b=>({...b,[`${item.id}_accept`]:true}))
                            try {
                              if (onAcceptInvite) {
                                await (item._kind==='invite'
                                  ? onAcceptInvite(item.id,'accept','invite')
                                  : onAcceptInvite(item.id,'accept','room'))
                              } else {
                                await http.post(`/invitations/${item.id}/respond`, { action:'accept' })
                                  .catch(() => http.put(`/invitations/${item.id}`, { action:'accept' }))
                              }
                            } catch(e){} finally { setBusy(b=>{const n={...b};delete n[`${item.id}_accept`];return n}) }
                          }}>수락</button>
                        <button
                          style={{ padding:'6px 14px', borderRadius:7,
                            border:'0.5px solid var(--border-s)', background:'var(--bg-surface)',
                            color:'var(--text-2)', fontSize:12, cursor:'pointer', fontFamily:'inherit' }}
                          disabled={busy[`${item.id}_reject`]}
                          onClick={async () => {
                            setBusy(b=>({...b,[`${item.id}_reject`]:true}))
                            try {
                              if (onAcceptInvite) {
                                await onAcceptInvite(item.id,'reject','invite')
                              } else {
                                await http.post(`/invitations/${item.id}/respond`, { action:'reject' })
                              }
                            } catch(e){} finally { setBusy(b=>{const n={...b};delete n[`${item.id}_reject`];return n}) }
                          }}>거절</button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </>
          )}
          {histIn.length > 0 && (
            <>
              <SectionHead label="확인됨" count={0}
                onClear={() => {
                  const next = (notifHistory||[]).filter(h=>h.direction!=='in')
                  try { localStorage.setItem('at_notif_history', JSON.stringify(next)) } catch {}
                  useStore.setState({ notifHistory: next })
                }}
              />
              {histIn.map(h => {
                const uid  = h.requesterId||h.inviterId||h.senderId
                const u    = uid ? (users||[]).find(u=>String(u.id)===String(uid)) : null
                const name = u?.username || h.senderName || '알 수 없음'
                const co   = u?.tenantName || h.senderCompany || ''
                const st   = statusMap[h.status] || { label:h.status||'', bg:'#f5f5f5', color:'#555' }
                return (
                  <div key={h.id} style={{
                    display:'flex', alignItems:'center', gap:14, padding:'12px 20px',
                    borderBottom:'0.5px solid var(--border-s)', opacity:.75,
                    transition:'opacity .1s',
                  }}
                    onMouseEnter={e=>{e.currentTarget.style.opacity='1';e.currentTarget.style.background='var(--list-hover-bg)'}}
                    onMouseLeave={e=>{e.currentTarget.style.opacity='.75';e.currentTarget.style.background=''}}>
                    <div style={avStyle(avColor(name))}>{name.charAt(0)}</div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:500, color:'var(--text-1)',
                        overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{name}</div>
                      {co && <div style={{ fontSize:11.5, color:'var(--text-3)' }}>{co}</div>}
                    </div>
                    <span style={{ fontSize:10.5, padding:'2px 9px', borderRadius:6, fontWeight:500,
                      background:st.bg, color:st.color, flexShrink:0 }}>{st.label}</span>
                    <button onClick={()=>removeNotifHistory?.(h.id)}
                      style={{ background:'none', border:'none', cursor:'pointer',
                        color:'var(--text-4)', fontSize:14, padding:'0 3px', lineHeight:1 }}>x</button>
                  </div>
                )
              })}
            </>
          )}
          {unreadItems.length===0 && histIn.length===0 && (
            <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center',
              flex:1, height:'100%', color:'var(--text-4)', gap:10, padding:60 }}>
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
                <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/>
              </svg>
              <span style={{ fontSize:13 }}>그룹 초대가 없습니다</span>
            </div>
          )}
        </div>
      )}

      {/* ══ 공지사항 ══ */}
      {activeKey === 'notice' && (
        <div style={{ flex:1, overflowY:'auto', display:'flex', flexDirection:'column' }}>
          {selectedNotice ? (
            <>
              <div style={{ display:'flex', alignItems:'center', gap:10, padding:'12px 20px',
                borderBottom:'0.5px solid var(--border-s)', background:'var(--bg-surface)', flexShrink:0 }}>
                <button onClick={()=>setSelectedNotice(null)}
                  style={{ background:'none', border:'none', cursor:'pointer', color:'var(--text-3)',
                    display:'flex', alignItems:'center', padding:2, flexShrink:0 }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <polyline points="15 18 9 12 15 6"/>
                  </svg>
                </button>
                <span style={{ fontSize:14, fontWeight:700, color:'var(--text-1)', flex:1,
                  overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {selectedNotice.title}
                </span>
              </div>
              <div style={{ padding:'20px', overflowY:'auto', flex:1 }}>
                <div style={{ display:'flex', justifyContent:'space-between',
                  fontSize:12, color:'var(--text-3)', marginBottom:16 }}>
                  <span>{selectedNotice.authorName}</span>
                  <span>{selectedNotice.createdAt
                    ? new Date(selectedNotice.createdAt).toLocaleDateString('ko-KR',
                        { year:'numeric', month:'2-digit', day:'2-digit' })
                    : ''}</span>
                </div>
                <div style={{ fontSize:14, lineHeight:1.9, color:'var(--text-1)', whiteSpace:'pre-wrap' }}>
                  {selectedNotice.content}
                </div>
              </div>
            </>
          ) : noticeLoading ? (
            <div style={{ display:'flex', justifyContent:'center', padding:60 }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="2" strokeLinecap="round" style={{ animation:'spin 1s linear infinite' }}>
                <path d="M21 12a9 9 0 11-6.219-8.56"/>
              </svg>
            </div>
          ) : notices.length === 0 ? (
            <div style={{ display:'flex', flexDirection:'column', alignItems:'center',
              justifyContent:'center', flex:1, color:'var(--text-4)', gap:10, padding:60 }}>
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
                <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/>
                <polyline points="14 2 14 8 20 8"/>
              </svg>
              <span style={{ fontSize:13 }}>공지사항이 없습니다</span>
            </div>
          ) : notices.map((n, idx) => (
            <div key={n.id||idx}
              onClick={()=>setSelectedNotice(n)}
              style={{ padding:'14px 20px', borderBottom:'0.5px solid var(--border-s)',
                cursor:'pointer', transition:'background .1s', background:'var(--bg-surface)',
                borderLeft: n.isPinned ? '3px solid #f97316' : '3px solid transparent' }}
              onMouseEnter={e=>e.currentTarget.style.background='var(--list-hover-bg)'}
              onMouseLeave={e=>e.currentTarget.style.background='var(--bg-surface)'}>
              <div style={{ display:'flex', alignItems:'center', gap:7, marginBottom:5 }}>
                {!n.isRead && <span style={{ width:6, height:6, borderRadius:'50%',
                  background:'#2563eb', flexShrink:0, display:'inline-block' }}/>}
                {n.isPinned && <span style={{ fontSize:9.5, fontWeight:700, padding:'2px 6px',
                  borderRadius:5, background:'#fff7ed', color:'#c2410c', flexShrink:0 }}>필독</span>}
                <span style={{ fontSize:14, fontWeight: n.isRead ? 400 : 600, color:'var(--text-1)',
                  flex:1, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {n.title}
                </span>
              </div>
              {n.content && (
                <div style={{ fontSize:12, color:'var(--text-3)', lineHeight:1.5,
                  overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', marginBottom:5 }}>
                  {n.content}
                </div>
              )}
              <div style={{ fontSize:11, color:'var(--text-4)' }}>
                {n.authorName} · {n.createdAt ? new Date(n.createdAt).toLocaleDateString('ko-KR') : ''}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ══ 시스템 ══ */}
      {activeKey === 'system' && (
        <div style={{ flex:1, overflowY:'auto' }}>
          {sysNotifs.length > 0 && (
            <div style={{ padding:'7px 20px', borderBottom:'0.5px solid var(--border-s)',
              display:'flex', justifyContent:'flex-end', background:'var(--bg-surface)' }}>
              <button onClick={()=>setSysNotifs([])}
                style={{ fontSize:11, color:'var(--text-3)', background:'none',
                  border:'none', cursor:'pointer', fontFamily:'inherit' }}>
                전체 삭제
              </button>
            </div>
          )}
          {sysNotifs.length === 0
            ? <div style={{ display:'flex', flexDirection:'column', alignItems:'center',
                justifyContent:'center', flex:1, color:'var(--text-4)', gap:10, padding:60 }}>
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
                  <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
                </svg>
                <span style={{ fontSize:13 }}>시스템 알림이 없습니다</span>
              </div>
            : sysNotifs.map(n => {
                const ic = n.kind==='erp'
                  ? { sym:'!', bg:'#fff7ed', color:'#c2410c' }
                  : n.kind==='kicked'
                  ? { sym:'x', bg:'#fef2f2', color:'#dc2626' }
                  : { sym:'i', bg:'#f3f4f6', color:'#374151' }
                return (
                  <div key={n.id}
                    onClick={()=>setSysNotifs(p=>p.map(x=>x.id===n.id?{...x,isRead:true}:x))}
                    style={{ display:'flex', alignItems:'flex-start', gap:14, padding:'14px 20px',
                      borderBottom:'0.5px solid var(--border-s)',
                      borderLeft: !n.isRead ? '3px solid #f97316' : '3px solid transparent',
                      cursor:'default', transition:'background .1s', background:'var(--bg-surface)' }}
                    onMouseEnter={e=>e.currentTarget.style.background='var(--list-hover-bg)'}
                    onMouseLeave={e=>e.currentTarget.style.background='var(--bg-surface)'}>
                    <div style={{ width:38, height:38, borderRadius:10, background:ic.bg,
                      color:ic.color, display:'flex', alignItems:'center', justifyContent:'center',
                      fontSize:17, fontWeight:700, flexShrink:0 }}>{ic.sym}</div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight: n.isRead ? 400 : 600,
                        color:'var(--text-1)', marginBottom:3 }}>{n.title}</div>
                      <div style={{ fontSize:12, color:'var(--text-3)', lineHeight:1.5 }}>{n.body}</div>
                      <div style={{ fontSize:11, color:'var(--text-4)', marginTop:5 }}>
                        {n.createdAt ? (() => {
                          const d = new Date(n.createdAt)
                          return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
                        })() : ''}
                      </div>
                    </div>
                    <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:6 }}>
                      <span style={{ fontSize:10, padding:'2px 8px', borderRadius:6,
                        fontWeight:600, background:ic.bg, color:ic.color }}>
                        {n.kind==='erp' ? 'ERP' : '시스템'}
                      </span>
                      <button onClick={e=>{e.stopPropagation();setSysNotifs(p=>p.filter(x=>x.id!==n.id))}}
                        style={{ background:'none', border:'none', cursor:'pointer',
                          color:'var(--text-4)', fontSize:13, lineHeight:1, padding:'1px 3px' }}>x</button>
                    </div>
                  </div>
                )
              })
          }
        </div>
      )}

      {/* ══ 전송: 1:1 요청중 ══ */}
      {activeKey === 'sent' && (
        <div style={{ flex:1, overflowY:'auto' }}>
          {sentPend.length > 0 && (
            <>
              <SectionHead label="대기중" count={sentPend.length} />
              {sentPend.map((room, i) => {
                const otherId = room.members?.find(id => id !== useStore.getState().user?.id)
                const u = (users||[]).find(u=>String(u.id)===String(otherId))
                const name = u?.username || u?.displayName || room._displayName || '상대방'
                return (
                  <div key={room.id||i} style={{
                    display:'flex', alignItems:'center', gap:14, padding:'12px 20px',
                    borderBottom:'0.5px solid var(--border-s)', borderLeft:'3px solid #7c3aed',
                    background:'var(--bg-surface)', transition:'background .1s',
                  }}
                    onMouseEnter={e=>e.currentTarget.style.background='var(--list-hover-bg)'}
                    onMouseLeave={e=>e.currentTarget.style.background='var(--bg-surface)'}>
                    <div style={avStyle(avColor(name))}>{name.charAt(0)}</div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:600, color:'var(--text-1)',
                        overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{name}</div>
                      {u?.tenantName && <div style={{ fontSize:12, color:'var(--text-3)' }}>{u.tenantName}</div>}
                    </div>
                    <span style={{ fontSize:10, padding:'2px 9px', borderRadius:6,
                      fontWeight:600, background:'#fff8e1', color:'#b45309', flexShrink:0 }}>대기중</span>
                  </div>
                )
              })}
            </>
          )}
          {histOut.length > 0 && (
            <>
              <SectionHead label="처리됨" count={0}
                onClear={() => {
                  const next = (notifHistory||[]).filter(h=>h.direction!=='out')
                  try { localStorage.setItem('at_notif_history', JSON.stringify(next)) } catch {}
                  useStore.setState({ notifHistory: next })
                }}
              />
              {histOut.map(h => {
                const uid  = h.requesterId||h.inviterId||h.senderId
                const u    = uid ? (users||[]).find(u=>String(u.id)===String(uid)) : null
                const name = u?.username || h.senderName || '알 수 없음'
                const st   = statusMap[h.status] || { label:h.status||'', bg:'#f5f5f5', color:'#555' }
                return (
                  <div key={h.id} style={{
                    display:'flex', alignItems:'center', gap:14, padding:'12px 20px',
                    borderBottom:'0.5px solid var(--border-s)', opacity:.75,
                    transition:'opacity .1s',
                  }}
                    onMouseEnter={e=>{e.currentTarget.style.opacity='1';e.currentTarget.style.background='var(--list-hover-bg)'}}
                    onMouseLeave={e=>{e.currentTarget.style.opacity='.75';e.currentTarget.style.background=''}}>
                    <div style={avStyle(avColor(name))}>{name.charAt(0)}</div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:500, color:'var(--text-1)',
                        overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{name}</div>
                      <div style={{ fontSize:12, color:'var(--text-3)', marginTop:2 }}>{h.body}</div>
                    </div>
                    <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:5 }}>
                      <span style={{ fontSize:10.5, padding:'2px 9px', borderRadius:6,
                        fontWeight:500, background:st.bg, color:st.color }}>{st.label}</span>
                      <button onClick={()=>removeNotifHistory?.(h.id)}
                        style={{ background:'none', border:'none', cursor:'pointer',
                          color:'var(--text-4)', fontSize:13, lineHeight:1, padding:'1px 3px' }}>x</button>
                    </div>
                  </div>
                )
              })}
            </>
          )}
          {sentPend.length===0 && histOut.length===0 && (
            <div style={{ display:'flex', flexDirection:'column', alignItems:'center',
              justifyContent:'center', flex:1, color:'var(--text-4)', gap:10, padding:60 }}>
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
                <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
              </svg>
              <span style={{ fontSize:13 }}>전송 내역이 없습니다</span>
            </div>
          )}
        </div>
      )}

            {/* ── 최소화된 채팅방 탭 바 ── */}
      {openWindows.filter(w => w.id !== focusedWindow && w.id === activeCallRoomId_).length > 0 && (
        <div style={{
          position:'fixed', bottom:0, left:'50%', transform:'translateX(-50%)',
          zIndex:99990, display:'flex', gap:6, padding:'6px 10px',
          background:'#1a1e2e', borderRadius:'12px 12px 0 0',
          border:'1px solid rgba(255,255,255,0.1)', borderBottom:'none',
        }}>
          {openWindows.filter(w => w.id !== focusedWindow && w.id === activeCallRoomId_).map(w => {
            const isCallRoom = w.id === activeCallRoomId_
            const roomName = w.room?.name || w.room?._displayName || '채팅방'
            return (
              <div key={w.id}
                onClick={() => { setFocus(w.id) }}
                style={{ display:'flex', alignItems:'center', gap:7, padding:'5px 12px',
                  borderRadius:8, cursor:'pointer',
                  background: isCallRoom ? 'rgba(239,68,68,0.15)' : 'rgba(255,255,255,0.07)',
                  border: isCallRoom ? '1px solid rgba(239,68,68,0.4)' : '1px solid rgba(255,255,255,0.1)',
                  transition:'background .15s' }}
                onMouseEnter={e => e.currentTarget.style.background = isCallRoom ? 'rgba(239,68,68,0.25)' : 'rgba(255,255,255,0.12)'}
                onMouseLeave={e => e.currentTarget.style.background = isCallRoom ? 'rgba(239,68,68,0.15)' : 'rgba(255,255,255,0.07)'}>
                {isCallRoom && (
                  <div style={{ width:7, height:7, borderRadius:'50%', background:'#ef4444',
                    animation:'cpulse 1.5s ease-in-out infinite', flexShrink:0 }}/>
                )}
                <span style={{ fontSize:12, fontWeight:500, color: isCallRoom ? '#fca5a5' : 'rgba(255,255,255,0.7)',
                  maxWidth:100, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {roomName}
                </span>
                {isCallRoom && (
                  <span style={{ fontSize:10, color:'rgba(239,68,68,0.8)', fontFamily:'monospace' }}>
                    {String(Math.floor(callElapsed/60)).padStart(2,'0')}:{String(callElapsed%60).padStart(2,'0')}
                  </span>
                )}
                <button
                  onClick={e => { e.stopPropagation(); closeWindow(w.id) }}
                  style={{ width:16, height:16, border:'none', background:'none', cursor:'pointer',
                    display:'flex', alignItems:'center', justifyContent:'center',
                    color:'rgba(255,255,255,0.35)', borderRadius:3, padding:0, flexShrink:0 }}>
                  <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                    <path d="M2 2l8 8M10 2l-8 8"/>
                  </svg>
                </button>
              </div>
            )
          })}
        </div>
      )}

      {/* ── 통화 플로팅 바 — document.body 포털, 항상 최상단 ── */}
      {activeCallRoomId_ && activeCallRoomId_ !== currentRoom?.id && createPortal(
        <div
          onClick={() => { const r = openWindows.find(w => w.id === activeCallRoomId_)?.room; if (r) selectRoom(r) }}
          style={{
            position:'fixed', bottom:24, left:'50%', transform:'translateX(-50%)',
            zIndex:99998, display:'flex', alignItems:'center', gap:12,
            background:'#1a1a2e', border:'1px solid rgba(249,208,0,0.2)',
            borderRadius:40, padding:'10px 18px 10px 14px',
            boxShadow:'0 4px 24px rgba(0,0,0,0.5)', minWidth:260,
            cursor:'pointer',
          }}
          title="클릭하여 통화 중인 채팅방으로 이동">
          <div style={{ width:8, height:8, borderRadius:'50%', background:'#f9d000', flexShrink:0,
            animation:'cpulse 1.5s ease-in-out infinite' }}/>
          <style>{`@keyframes cpulse{0%,100%{opacity:1}50%{opacity:.4}}`}</style>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:12, fontWeight:600, color:'#f9d000' }}>
              {callMode === 'audio' ? '음성통화' : '영상통화'} 진행 중
            </div>
            <div style={{ fontSize:11, color:'rgba(255,255,255,0.45)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
              {(openWindows.find(w => w.id === activeCallRoomId_)?.room?.name || '')} · 탭하여 돌아가기
            </div>
          </div>
          <div style={{ fontSize:12, color:'rgba(249,208,0,0.8)', fontVariantNumeric:'tabular-nums', minWidth:38, fontFamily:'monospace' }}>
            {String(Math.floor(callElapsed/60)).padStart(2,'0')}:{String(callElapsed%60).padStart(2,'0')}
          </div>
          <button
            onClick={e => { e.stopPropagation(); window.dispatchEvent(new CustomEvent('at:endCall', { detail: { roomId: activeCallRoomId_ } })) }}
            title="통화 종료"
            style={{ width:32, height:32, borderRadius:'50%', border:'none',
              background:'#dc2626', color:'#fff', cursor:'pointer',
              display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M10.68 13.31a16 16 0 003.41 2.6l1.27-1.27a2 2 0 012.11-.45 12.84 12.84 0 002.81.7 2 2 0 012 2v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.42 19.42 0 013.43 9.58a19.79 19.79 0 01-3.07-8.67A2 2 0 012.34 1h3a2 2 0 012 1.72c.127.96.361 1.903.7 2.81a2 2 0 01-.45 2.11L6.32 8.91a16 16 0 004.36 4.4z"/>
              <line x1="1" y1="1" x2="23" y2="23"/>
            </svg>
          </button>
        </div>,
        document.body
      )}

      {/* ── 사전 디바이스 체크 모달 ── */}
      {deviceCheck && createPortal(
        <div style={{ position:'fixed', inset:0, zIndex:99997, background:'rgba(0,0,0,0.55)',
          display:'flex', alignItems:'center', justifyContent:'center' }}
          onClick={e => { if(e.target===e.currentTarget) setDeviceCheck(null) }}>
          <div style={{ background:'#1a1e2e', borderRadius:16, padding:'28px 28px 24px',
            width:340, boxShadow:'0 8px 48px rgba(0,0,0,0.6)' }}>
            <div style={{ fontSize:16, fontWeight:600, color:'#fff', marginBottom:4 }}>
              {deviceCheck.mode === 'audio' ? '음성통화' : '영상통화'} 시작
            </div>
            <div style={{ fontSize:12, color:'rgba(255,255,255,0.4)', marginBottom:20 }}>
              {currentRoom?.name}
            </div>
            {[
              { icon:'🎤', label:'마이크' },
              ...(deviceCheck.mode === 'video' ? [{ icon:'📷', label:'카메라' }] : []),
              { icon:'🔊', label:'스피커' },
            ].map(item => (
              <div key={item.label} style={{ display:'flex', alignItems:'center', gap:12,
                padding:'10px 14px', borderRadius:10, marginBottom:8,
                background:'rgba(255,255,255,0.06)', border:'0.5px solid rgba(255,255,255,0.1)' }}>
                <span style={{ fontSize:18 }}>{item.icon}</span>
                <span style={{ fontSize:13, color:'rgba(255,255,255,0.8)', flex:1 }}>{item.label}</span>
                <span style={{ fontSize:11, color:'#22c55e', fontWeight:500 }}>사용 가능</span>
              </div>
            ))}
            <div style={{ display:'flex', gap:10, marginTop:20 }}>
              <button onClick={() => setDeviceCheck(null)}
                style={{ flex:1, height:40, borderRadius:10, border:'0.5px solid rgba(255,255,255,0.2)',
                  background:'transparent', color:'rgba(255,255,255,0.6)', cursor:'pointer',
                  fontSize:13, fontFamily:'inherit' }}>취소</button>
              <button onClick={() => { startCall(deviceCheck.mode); setDeviceCheck(null) }}
                style={{ flex:2, height:40, borderRadius:10, border:'none',
                  background: deviceCheck.mode==='audio' ? '#2563eb' : '#16a34a',
                  color:'#fff', cursor:'pointer', fontSize:13, fontWeight:600, fontFamily:'inherit' }}>
                {deviceCheck.mode === 'audio' ? '음성통화 시작' : '영상통화 시작'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
    </div>
  )
}


export default function ChatPage() {
  return (
    <ToastProvider>
      <ChatContent />
    </ToastProvider>
  )
}