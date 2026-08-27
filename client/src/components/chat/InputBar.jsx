// 경로: client/src/components/chat/InputBar.jsx
// [REDESIGN] Clean Business UI
//  - 입력 툴바: 파일 | 이미지 | 이모지 | [구분] | 쪽지 | 메모 | [구분] | 편집도구
//  - 화상버튼: 이 컴포넌트에서 제거 → ChatPage 헤더에서 렌더
//  - 기존 모든 비즈니스 로직(pending/blocked/closed, WS, 파일업로드) 그대로 유지

import React, { useState, useRef, useCallback } from 'react'
import { Paperclip, Send, WifiOff, TypeOutline, Image as ImageIcon } from 'lucide-react'
import SvgIcon from '../ui/SvgIcon'
import useStore from '../../store/useStore'
import { roomAPI, uploadFile } from '../../api'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { useSettings } from '../../hooks/useSettings'
import WysiwygEditor from '../ui/WysiwygEditor'

const bc = typeof BroadcastChannel !== 'undefined'
  ? new BroadcastChannel('talk_ws') : null

export default function InputBar({ onOpenNote, onOpenMemo, maximized = false }) {
  const [isEmpty,     setIsEmpty]     = useState(true)
  const [uploading,   setUploading]   = useState(false)
  const [showTools,   setShowTools]   = useState(false)
  const [attachments, setAttachments] = useState([])   // { id, file, dataUrl, type:'image'|'file' }
  const [isDragOver,  setIsDragOver]  = useState(false)
  const [showAttachMenu, setShowAttachMenu] = useState(false)  // [NEW 2026-06-16] 모바일 + 첨부 메뉴
  const { ws, currentRoom, user, users } = useStore()
  const { settings }   = useSettings()
  const fileRef        = useRef(null)
  const imgRef         = useRef(null)
  const typingTimer    = useRef(null)
  const editorRef      = useRef(null)
  const dropZoneRef    = useRef(null)
  const attachIdRef    = useRef(0)
  const dragCounterRef = useRef(0)   // 중첩 dragenter/leave 오작동 방지

  const isConnected   = ws && ws.readyState === 1
  const roomStatus    = currentRoom?.status
  const isClosed        = roomStatus === 'closed'
  const isBlocked       = roomStatus === 'blocked'
  const isBlockedByMe   = roomStatus === 'blocked_by_me'
  const isPending       = roomStatus === 'pending'
  const isPendingSent      = roomStatus === 'pending_sent'     // A가 요청 발신 후 대기 상태
  const isPreRequest       = roomStatus === 'pre_request'       // A가 아직 요청 전 — 입력 가능
  const isRequestCancelled = roomStatus === 'request_cancelled' // 취소된 요청 수락 시
  const isRejected         = roomStatus === 'rejected'           // B가 거절 — 재요청 배너
  const isDisabled         = isClosed || isBlocked || isBlockedByMe || isPending || isPendingSent || isRequestCancelled || isPreRequest || isRejected
  // pre_request: 배너 버튼 클릭으로 요청 전송, 입력창 비활성화

  const sendViaWs = (payload) => {
    if (isConnected) { ws.send(JSON.stringify(payload)); return true }
    if (bc)          { bc.postMessage({ type: 'SEND_MESSAGE', payload }); return true }
    return false
  }
  const sendTyping = (v) => {
    if (!currentRoom) return
    sendViaWs({ type: 'typing', roomId: currentRoom.id, isTyping: v })
  }

  const sendMessage = useCallback(() => {
    if (!editorRef.current || !currentRoom) return
    const html = editorRef.current.getHTML()
    const text = editorRef.current.getText()
    if (!text.trim()) return
    // v2 reply: replyTarget 이 있으면 replyToId 첨부
    const sent = sendViaWs({
      type:'message',
      roomId:currentRoom.id,
      msgType:'text',
      content:html,
      replyToId: useStore.getState().replyTarget?.id || null,
    })
    if (!sent) return
    editorRef.current.clear()
    setIsEmpty(true)
    sendTyping(false)
    clearTimeout(typingTimer.current)
    // 답장 상태 해제
    useStore.getState().clearReplyTarget?.()
  }, [currentRoom, ws])

  // pre_request 상태에서 첫 메시지 전송 → 상태를 pending_sent로 전환
  const sendRequestMessage = useCallback(() => {
    if (!editorRef.current || !currentRoom) return
    const html = editorRef.current.getHTML()
    const text = editorRef.current.getText()
    if (!text.trim()) return
    // WS로 메시지 전송 — 서버에서 B에게 요청 알림 발송 처리
    const sent = sendViaWs({ type:'message', roomId:currentRoom.id, msgType:'text', content:html })
    if (!sent) return
    editorRef.current.clear()
    setIsEmpty(true)
    sendTyping(false)
    clearTimeout(typingTimer.current)
    // 클라이언트 상태: pre_request → pending_sent
    useStore.setState(s => ({
      rooms: (s.rooms || []).map(r =>
        r.id === currentRoom.id ? { ...r, status: 'pending_sent' } : r
      ),
      currentRoom: s.currentRoom?.id === currentRoom.id
        ? { ...s.currentRoom, status: 'pending_sent' } : s.currentRoom,
      openWindows: (s.openWindows || []).map(w =>
        w.id === currentRoom.id
          ? { ...w, room: { ...w.room, status: 'pending_sent' } } : w
      ),
    }))
  }, [currentRoom, ws])

  const handleChange = (html) => {
    const empty = !(html || '').replace(/<[^>]*>/g, '').trim()
    setIsEmpty(empty)
    sendTyping(true)
    clearTimeout(typingTimer.current)
    typingTimer.current = setTimeout(() => sendTyping(false), 2000)
  }

  const handleFile = (e, isImage = false) => {
    const files = Array.from(e.target.files || [])
    files.forEach(addAttachment)
    e.target.value = ''
  }

  // ── 첨부 파일 추가 헬퍼 ────────────────────────────────────
  const addAttachment = (file) => {
    if (!file) return
    const id   = ++attachIdRef.current
    const type = file.type.startsWith('image/') ? 'image' : 'file'
    if (type === 'image') {
      const reader = new FileReader()
      reader.onload = (ev) =>
        setAttachments(prev => [...prev, { id, file, dataUrl: ev.target.result, type }])
      reader.readAsDataURL(file)
    } else {
      setAttachments(prev => [...prev, { id, file, dataUrl: null, type }])
    }
  }

  const removeAttachment = (id) =>
    setAttachments(prev => prev.filter(a => a.id !== id))

  // ── 클립보드 붙여넣기 ──────────────────────────────────────
  // WysiwygEditor(contenteditable)가 paste를 소비하므로
  // document 레벨에서 캡처하여 이미지만 가로채기
  const handlePaste = React.useCallback((e) => {
    if (isDisabled) return
    const items = Array.from(e.clipboardData?.items || [])
    const imageItem = items.find(i => i.type.startsWith('image/'))
    if (imageItem) {
      e.preventDefault()
      e.stopPropagation()
      addAttachment(imageItem.getAsFile())
    }
  }, [isDisabled])

  React.useEffect(() => {
    // document 레벨 paste → 이미지만 처리 (입력창이 포커스된 경우만)
    const onDocPaste = (e) => {
      if (isDisabled) return
      // dropZoneRef 내부에 포커스가 있을 때만
      if (!dropZoneRef.current?.contains(document.activeElement)) return
      const items = Array.from(e.clipboardData?.items || [])
      const imageItem = items.find(i => i.type.startsWith('image/'))
      if (imageItem) {
        e.preventDefault()
        addAttachment(imageItem.getAsFile())
      }
    }
    document.addEventListener('paste', onDocPaste, true) // capture phase
    return () => document.removeEventListener('paste', onDocPaste, true)
  }, [isDisabled])

  // ── CFW 드롭 이벤트 수신 (at:addAttachment) ──────────────
  // ChatFloatingWindow 전체에서 드롭 시 이 inputBar의 첨부 카드에 추가
  React.useEffect(() => {
    const handler = (e) => {
      if (isDisabled) return
      const { roomId: evRoomId, files } = e.detail || {}
      // 현재 방 ID와 일치할 때만 처리
      if (evRoomId && currentRoom?.id && String(evRoomId) !== String(currentRoom.id)) return
      if (!files?.length) return
      Array.from(files).forEach(addAttachment)
      // 입력창 포커스 이동
      setTimeout(() => editorRef.current?.focus?.(), 50)
    }
    window.addEventListener('at:addAttachment', handler)
    return () => window.removeEventListener('at:addAttachment', handler)
  }, [isDisabled, currentRoom?.id])

  // ── 드래그 앤 드롭 (dragenter 카운터로 중첩 오작동 방지) ──
  const handleDragEnter = (e) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current++
    if (!isDisabled && e.dataTransfer?.types?.includes('Files')) setIsDragOver(true)
  }
  const handleDragOver = (e) => {
    e.preventDefault()
    e.stopPropagation()
  }
  const handleDragLeave = (e) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current--
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0
      setIsDragOver(false)
    }
  }
  const handleDrop = (e) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current = 0
    setIsDragOver(false)
    if (isDisabled) return
    const files = Array.from(e.dataTransfer?.files || [])
    if (files.length) files.forEach(addAttachment)
  }

  // ── 전송 (텍스트 + 첨부) ──────────────────────────────────
  const sendAll = useCallback(async () => {
    if (!currentRoom) return
    const html = editorRef.current?.getHTML() || ''
    const text = editorRef.current?.getText()?.trim() || ''
    const hasText = !!text
    const hasFiles = attachments.length > 0

    if (!hasText && !hasFiles) return

    // 첨부 파일 먼저 업로드 + 전송
    if (hasFiles) {
      setUploading(true)
      try {
        for (const att of attachments) {
          const up = await uploadFile(att.file)
          sendViaWs({
            type: 'message', roomId: currentRoom.id, msgType: 'file',
            content: `[${att.type === 'image' ? '이미지' : '파일'}] ${att.file.name}`,
            fileName: att.file.name,
            fileSize: att.file.size,
            fileUrl:  up.url,
          })
        }
        setAttachments([])
      } catch (err) {
        console.error('[sendAll file]', err)
      } finally { setUploading(false) }
    }

    // 텍스트 전송
    if (hasText) {
      const sent = sendViaWs({ type:'message', roomId:currentRoom.id, msgType:'text', content:html })
      if (sent) {
        editorRef.current.clear()
        setIsEmpty(true)
        sendTyping(false)
        clearTimeout(typingTimer.current)
      }
    }
  }, [currentRoom, ws, attachments])

  const { isMobile } = useBreakpoint()
  const placeholder = (isPendingSent || isRequestCancelled)
    ? '대화를 시작할 수 없습니다'
    : isPreRequest
    ? '요청 보내기 버튼을 클릭하면 대화 요청이 발송됩니다'
    : isMobile ? '메시지 입력...'
    : settings.enterSend
      ? '메시지 입력... (Enter 전송 · Shift+Enter 줄바꿈)'
      : '메시지 입력... (Enter 줄바꿈 · Ctrl+Enter 전송)'

  return (
    <>
    <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    <div
      ref={dropZoneRef}
      className="at-inp"
      onPaste={handlePaste}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      style={{
        ...(maximized ? { padding:'12px 32px 16px' } : {}),
        ...(isDragOver ? {
          outline: '2px dashed var(--accent, #2455a4)',
          outlineOffset: '-2px',
          background: 'rgba(36,85,164,0.04)',
        } : {}),
        transition: 'outline 0.12s, background 0.12s',
        position: 'relative',
      }}>
      {/* 드래그 오버레이 */}
      {isDragOver && (
        <div style={{
          position: 'absolute', inset: 0, zIndex: 10, borderRadius: 'inherit',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          pointerEvents: 'none',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7,
            padding: '8px 18px', borderRadius: 20,
            background: 'var(--accent, #2455a4)', color: '#fff',
            fontSize: 12, fontWeight: 700, opacity: 0.9 }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            파일을 여기에 놓으세요
          </div>
        </div>
      )}
      {/* 연결 끊김 배너 */}
      {!isConnected && (
        <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:5,
          padding:'5px 12px', background:'#fff3cd', borderBottom:'1px solid #ffc107',
          fontSize:11, color:'#856404', marginBottom:6, borderRadius:6 }}>
          <WifiOff size={11} /><span>서버 연결이 끊겼습니다. 재연결 중...</span>
        </div>
      )}

      {/* 요청 전 안내 — 외부 테넌트, 아직 요청 안 보냄 */}
      {isPreRequest && <PreRequestBar room={currentRoom} />}

      {/* 요청 취소됨 — B가 뒤늦게 수락 시 */}
      {isRequestCancelled && <RequestCancelledBar room={currentRoom} />}

      {/* 요청 발신 대기 (A) — pending_sent */}
      {isPendingSent && <PendingSentBar room={currentRoom} />}

      {/* 수락 대기 (B) */}
      {isPending && <PendingRequestBar room={currentRoom} />}

      {/* 거절됨 — 재요청 */}
      {isRejected && <RejectedBar room={currentRoom} />}

      {/* 닫힘 */}
      {isClosed && <ClosedRoomBar room={currentRoom} />}

      {/* 차단 */}
      {(isBlocked || isBlockedByMe) && (
        <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:5,
          padding:'10px 12px', fontSize:12, color:'var(--text-3)', background:'#f5f5f5',
          borderRadius:6, marginBottom:6 }}>
          {isBlockedByMe
            ? <span>차단한 상대입니다. 메시지를 보낼 수 없습니다.</span>
            : <span>메시지 전송이 불가합니다. (차단됨)</span>
          }
        </div>
      )}

      {/* ── 첨부 미리보기 목록 ── */}
      {attachments.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '6px 4px 4px' }}>
          {attachments.map(att => (
            <div key={att.id} style={{
              display: 'flex', alignItems: 'center', gap: 7,
              padding: '5px 8px 5px 6px',
              background: 'var(--bg-panel, #f4f5f7)',
              border: '0.5px solid var(--border-s, #dce1e8)',
              borderRadius: 8, maxWidth: 220, minWidth: 120,
            }}>
              {att.type === 'image' && att.dataUrl ? (
                <img src={att.dataUrl} alt="" style={{
                  width: 32, height: 32, borderRadius: 4,
                  objectFit: 'cover', flexShrink: 0,
                  border: '0.5px solid var(--border-s, #dce1e8)',
                }} />
              ) : (
                <div style={{ width: 32, height: 32, borderRadius: 4, flexShrink: 0,
                  background: '#e8edf2', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8d9baa" strokeWidth="2" strokeLinecap="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                </div>
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-1)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {att.file.name || (att.type === 'image' ? '이미지' : '파일')}
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-3)' }}>
                  {att.file.size > 1024 * 1024
                    ? `${(att.file.size / 1024 / 1024).toFixed(1)} MB`
                    : `${(att.file.size / 1024).toFixed(1)} KB`}
                </div>
              </div>
              <button onClick={() => removeAttachment(att.id)} style={{
                width: 16, height: 16, borderRadius: '50%', border: 'none',
                background: '#c5ccd5', color: '#fff', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                flexShrink: 0, padding: 0, lineHeight: 1,
              }}>
                <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 파일 input */}
      <input ref={fileRef} type="file" style={{ display:'none' }} onChange={(e) => handleFile(e)} />
      <input ref={imgRef}  type="file" accept="image/*" style={{ display:'none' }} onChange={(e) => handleFile(e, true)} />

      {/* ── 툴바 ── [CHANGE 2026-06-16] 데스크탑만 풀 툴바, 모바일은 입력행 + 버튼의 첨부 메뉴로 통합 */}
      {!isMobile && (
      <div className="at-itools">
        {/* 파일 첨부 */}
        <button className="at-it" onClick={() => fileRef.current?.click()} disabled={uploading || isDisabled} title="파일 첨부">
          <SvgIcon name="attach" size={12} color="currentColor" />
        </button>
        {/* 이미지 */}
        <button className="at-it" onClick={() => imgRef.current?.click()} disabled={uploading || isDisabled} title="이미지 전송">
          <ImageIcon size={12} />
        </button>
        {/* 이모지 */}
        <button className="at-it" disabled={isDisabled} title="이모지">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10"/>
            <path d="M8 13s1.5 2 4 2 4-2 4-2"/>
            <line x1="9" y1="9" x2="9.01" y2="9"/>
            <line x1="15" y1="9" x2="15.01" y2="9"/>
          </svg>
        </button>

        <div className="at-itsep" />

        {/* ★ 쪽지 단축 */}
        <button className="at-it" onClick={onOpenNote} title="쪽지 보내기">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/>
            <polyline points="22,6 12,13 2,6"/>
          </svg>
        </button>
        {/* ★ 메모 단축 */}
        <button className="at-it" onClick={onOpenMemo} title="메모 작성">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
            <polyline points="14 2 14 8 20 8"/>
            <line x1="16" y1="13" x2="8" y2="13"/>
            <line x1="16" y1="17" x2="8" y2="17"/>
          </svg>
        </button>

        <div className="at-itsep" />

        {/* 편집 도구 토글 */}
        <button className="at-it" onClick={() => setShowTools(v => !v)} title="서식 도구"
          disabled={isDisabled}
          style={{ background: showTools ? 'var(--accent-light)' : 'transparent', color: showTools ? 'var(--accent)' : '#bbb' }}>
          <TypeOutline size={12} />
        </button>
      </div>
      )}

      {/* ── 입력 행 ── */}
      <div className="at-irow" style={{ opacity: isDisabled ? 0.4 : 1, pointerEvents: isDisabled ? 'none' : 'auto', position:'relative' }}>
        {/* [NEW 2026-06-16] 모바일 + 첨부 버튼 — 파일/이미지/쪽지/메모/서식 통합 메뉴 (Flutter UI 정렬) */}
        {isMobile && (
          <div style={{ position:'relative', flexShrink:0 }}>
            <button onClick={() => setShowAttachMenu(v=>!v)} disabled={isDisabled}
              style={{ width:32, height:32, borderRadius:'50%', border:'none',
                background: showAttachMenu ? 'var(--accent)' : 'transparent',
                color: showAttachMenu ? '#fff' : 'var(--accent)', display:'flex',
                alignItems:'center', justifyContent:'center', cursor:'pointer', flexShrink:0,
                transition:'all .12s' }} title="첨부">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            </button>
            {showAttachMenu && (
              <>
                <div onClick={() => setShowAttachMenu(false)} style={{ position:'fixed', inset:0, zIndex:40 }} />
                <div style={{ position:'absolute', bottom:42, left:0, zIndex:41,
                  background:'var(--bg-surface,#fff)', borderRadius:12, padding:6,
                  boxShadow:'0 6px 24px rgba(0,0,0,0.18)', border:'.5px solid var(--border-s)',
                  display:'flex', flexDirection:'column', minWidth:148 }}>
                  {[
                    { label:'파일', on:() => fileRef.current?.click() },
                    { label:'이미지', on:() => imgRef.current?.click() },
                    { label:'쪽지', on:() => onOpenNote?.() },
                    { label:'메모', on:() => onOpenMemo?.() },
                    { label:'서식 도구', on:() => setShowTools(v=>!v) },
                  ].map(it => (
                    <button key={it.label} onClick={() => { it.on(); setShowAttachMenu(false) }}
                      disabled={isDisabled}
                      style={{ padding:'11px 12px', border:'none', background:'transparent',
                        textAlign:'left', fontSize:14, color:'var(--text-1)', cursor:'pointer',
                        borderRadius:8, fontFamily:'inherit' }}>
                      {it.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        <div style={{
          flex:1,
          borderRadius: showTools ? '14px 14px 6px 6px' : 14,
          overflow:'hidden', transition:'all .15s',
        }}>
          <WysiwygEditor
            ref={editorRef}
            initialContent=""
            onChange={handleChange}
            onSubmit={sendAll}
            submitOnEnter={settings.enterSend}
            submitOnCtrlEnter={!settings.enterSend}
            placeholder={placeholder}
            minHeight={36}
            maxHeight={120}
            showToolbar={showTools}
            toolbarPosition="bottom"
            editorStyle={{ padding:'6px 10px', fontSize:13, lineHeight:1.5, background:'transparent' }}
            onEditorDrop={handleDrop}
            onEditorPaste={handlePaste}
          />
        </div>

        {/* 전송 버튼 */}
        <button onClick={sendAll} disabled={(isEmpty && attachments.length === 0) || uploading || isDisabled}
          className="at-sbtn">
          {uploading
            ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{animation:'spin .8s linear infinite'}}><path d="M21 12a9 9 0 11-6.219-8.56"/></svg>
            : <SvgIcon name="send" size={13} color="currentColor" />
          }
        </button>
      </div>

      {!isMobile && <div className="at-ihint">Enter 전송 · Shift+Enter 줄바꿈</div>}
    </div>
    </>
  )
}

/* ── 요청 전 안내 배너 (A측 — pre_request) ── */
function PreRequestBar({ room }) {
  const [busy, setBusy] = React.useState(false)
  const [sent, setSent] = React.useState(false)
  const { user, users, ws } = useStore()
  const otherId   = room?.members?.find(id => id !== user?.id)
  const otherUser = otherId ? users.find(u => u.id === otherId) : null
  const name      = otherUser?.username || otherUser?.displayName || room?.name || '상대방'

  const sendRequest = async () => {
    if (busy || sent || !room?.id) return
    setBusy(true)
    try {
      // directRequestAPI 대신 WS message로 첫 메시지와 함께 요청 전송
      // → 서버에서 B에게 room_created + chat_requests 생성
      const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('talk_ws') : null
      const isConnected = ws && ws.readyState === 1
      const payload = { type: 'message', roomId: room.id, msgType: 'system_request', content: '1:1 대화를 요청합니다.' }
      if (isConnected) ws.send(JSON.stringify(payload))
      else if (bc) bc.postMessage({ type: 'SEND_MESSAGE', payload })
      // 클라이언트 상태: pre_request → pending_sent
      useStore.setState(s => ({
        rooms: (s.rooms || []).map(r =>
          r.id === room.id ? { ...r, status: 'pending_sent' } : r
        ),
        currentRoom: s.currentRoom?.id === room.id
          ? { ...s.currentRoom, status: 'pending_sent' } : s.currentRoom,
        openWindows: (s.openWindows || []).map(w =>
          w.id === room.id
            ? { ...w, room: { ...w.room, status: 'pending_sent' } } : w
        ),
      }))
      setSent(true)
    } catch (e) {
      console.error('[PreRequestBar sendRequest]', e)
      alert(e.message || '요청 실패')
    } finally { setBusy(false) }
  }

  return (
    <div style={{
      margin:'0 0 8px', padding:'10px 14px',
      background:'#eff6ff',
      border:'1.5px solid #bfdbfe',
      borderRadius:10,
      display:'flex', alignItems:'center', gap:10,
    }}>
      <div style={{
        width:36, height:36, borderRadius:'50%',
        background:'rgba(59,130,246,.12)',
        display:'flex', alignItems:'center', justifyContent:'center',
        flexShrink:0,
      }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
      </div>
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:12, fontWeight:700, color:'var(--text-1)', marginBottom:2 }}>
          {name}님과 처음 대화를 시작합니다
        </div>
        <div style={{ fontSize:10.5, color:'#1e40af' }}>
          {sent ? '요청을 보냈습니다. 수락 대기 중...' : '요청 보내기 버튼을 클릭하면 대화 요청이 발송됩니다'}
        </div>
      </div>
      {!sent && (
        <button
          onClick={sendRequest}
          disabled={busy}
          style={{
            padding:'6px 14px', borderRadius:7, border:'none',
            background: busy ? '#93c5fd' : '#3b82f6',
            color:'#fff', fontSize:11, fontWeight:700,
            cursor: busy ? 'not-allowed' : 'pointer',
            fontFamily:'inherit', flexShrink:0,
            display:'flex', alignItems:'center', gap:4,
          }}
        >
          {busy ? (
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 11-6.219-8.56"/></svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="22 2 11 13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          )}
          {busy ? '전송 중...' : '요청 보내기'}
        </button>
      )}
    </div>
  )
}

/* ── 요청 취소 안내 배너 (B측 — request_cancelled) ── */
function RequestCancelledBar({ room }) {
  const [busy, setBusy] = React.useState(false)
  const [sent,  setSent]  = React.useState(false)
  const { user, users } = useStore()
  const otherId   = room?.members?.find(id => id !== user?.id)
  const otherUser = otherId ? users.find(u => u.id === otherId) : null
  const name      = otherUser?.username || otherUser?.displayName || room?.name || '상대방'

  const sendRequest = async () => {
    if (busy || sent || !otherId) return
    setBusy(true)
    try {
      const result = await roomAPI.createDirect(otherId)
      // 방 상태를 pending_sent로 전환
      const newRoomId = result?.id || room.id
      useStore.setState(s => ({
        rooms: (s.rooms || []).map(r =>
          r.id === room.id || r.id === newRoomId
            ? { ...r, status: 'pending_sent' } : r
        ),
        currentRoom: s.currentRoom?.id === room.id || s.currentRoom?.id === newRoomId
          ? { ...s.currentRoom, status: 'pending_sent' } : s.currentRoom,
        openWindows: (s.openWindows || []).map(w =>
          w.id === room.id || w.id === newRoomId
            ? { ...w, room: { ...w.room, status: 'pending_sent' } } : w
        ),
      }))
      setSent(true)
    } catch (e) {
      console.error('[RequestCancelledBar]', e)
      alert(e.message || '요청 실패')
    } finally { setBusy(false) }
  }

  return (
    <div style={{
      margin:'0 0 8px', padding:'12px 14px',
      background:'#fdf6ec',
      border:'1.5px solid #fcd34d',
      borderRadius:10,
      display:'flex', alignItems:'center', gap:10,
    }}>
      {/* 아이콘 */}
      <div style={{
        width:36, height:36, borderRadius:'50%',
        background:'rgba(251,191,36,.18)',
        display:'flex', alignItems:'center', justifyContent:'center',
        flexShrink:0,
      }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#b45309" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
      </div>

      {/* 텍스트 */}
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:12, fontWeight:700, color:'var(--text-1)', marginBottom:2 }}>
          {name}님이 채팅 요청을 취소했습니다
        </div>
        <div style={{ fontSize:10.5, color:'#92400e' }}>
          {sent ? '요청을 보냈습니다. 상대방의 수락을 기다려주세요.' : '대화를 원하시면 새로 채팅 요청을 보내세요.'}
        </div>
      </div>

      {/* 요청 버튼 */}
      {!sent ? (
        <button
          onClick={sendRequest}
          disabled={busy}
          style={{
            padding:'6px 14px', borderRadius:7, border:'none',
            background: busy ? '#93c5fd' : 'var(--accent)',
            color:'#fff', fontSize:11, fontWeight:700,
            cursor: busy ? 'not-allowed' : 'pointer',
            fontFamily:'inherit', flexShrink:0,
            display:'flex', alignItems:'center', gap:4,
          }}
        >
          {busy ? (
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 11-6.219-8.56"/></svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="22 2 11 13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          )}
          {busy ? '전송 중...' : '채팅 요청'}
        </button>
      ) : (
        <span style={{ fontSize:11, color:'#16a34a', fontWeight:600, flexShrink:0, display:'flex', alignItems:'center', gap:4 }}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
          요청 전송됨
        </span>
      )}
    </div>
  )
}

/* ── 요청 발신 대기 배너 (A측 — pending_sent) ── */
function PendingSentBar({ room }) {
  const [busy, setBusy] = React.useState(false)
  const [cancelled, setCancelled] = React.useState(false)
  const { user, users } = useStore()
  const otherId   = room?.members?.find(id => id !== user?.id)
  const otherUser = otherId ? users.find(u => u.id === otherId) : null
  const name      = otherUser?.username || otherUser?.displayName || room?.name || '상대방'

  const [showCancelConfirm, setShowCancelConfirm] = React.useState(false)
  const cancel = async () => {
    if (busy || cancelled) return
    setBusy(true)
    try {
      // 방에서 나가기 → 서버에서 pending 취소 처리
      await roomAPI.leave(room.id)
      useStore.setState(s => ({
        rooms:       (s.rooms || []).filter(r => r.id !== room.id),
        currentRoom: s.currentRoom?.id === room.id ? null : s.currentRoom,
        openWindows: (s.openWindows || []).filter(w => w.id !== room.id),
      }))
      setCancelled(true)
    } catch (e) {
      console.error('[PendingSentBar cancel]', e)
      alert(e.message || '취소 실패')
    } finally { setBusy(false) }
  }

  return (
    <div style={{
      margin:'0 0 8px', padding:'10px 14px',
      background:'#f0f7ff',
      border:'1.5px solid #bfdbfe',
      borderRadius:10,
      display:'flex', alignItems:'center', gap:10,
    }}>
      {/* 아이콘 */}
      <div style={{
        width:36, height:36, borderRadius:'50%',
        background:'rgba(59,130,246,.14)',
        display:'flex', alignItems:'center', justifyContent:'center',
        fontSize:15, fontWeight:700, color:'#1d4ed8', flexShrink:0,
      }}>
        {name.charAt(0).toUpperCase()}
      </div>

      {/* 텍스트 */}
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:12, fontWeight:700, color:'var(--text-1)', marginBottom:2 }}>
          {name}님에게 1:1 채팅 요청을 보냈습니다
        </div>
        <div style={{ fontSize:10.5, color:'#1e40af', display:'flex', alignItems:'center', gap:4 }}>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#1e40af" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          수락 대기 중 — 상대방이 수락하면 대화가 시작됩니다
        </div>
      </div>

      {/* 취소 버튼 */}
      <button
        onClick={() => !busy && !cancelled && setShowCancelConfirm(true)}
        disabled={busy || cancelled}
        style={{
          padding:'6px 12px', borderRadius:7,
          border:'1px solid #bfdbfe',
          background: busy ? '#e0e7ff' : '#fff',
          color:'#6366f1',
          fontSize:11, fontWeight:600,
          cursor: (busy || cancelled) ? 'not-allowed' : 'pointer',
          fontFamily:'inherit', flexShrink:0,
          display:'flex', alignItems:'center', gap:4,
          opacity: cancelled ? 0.5 : 1,
        }}
      >
        {busy ? (
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 11-6.219-8.56"/></svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        )}
        {cancelled ? '취소됨' : busy ? '취소 중...' : '요청 취소'}
      </button>
      {showCancelConfirm && (
        <div style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.4)',
          display:'flex', alignItems:'center', justifyContent:'center' }}
          onClick={() => setShowCancelConfirm(false)}>
          <div style={{ background:'#fff', borderRadius:12, padding:'22px 24px',
            width:340, maxWidth:'90vw', boxShadow:'0 10px 30px rgba(0,0,0,0.15)' }}
            onClick={e => e.stopPropagation()}>
            <div style={{ fontSize:14, color:'#1a2433', lineHeight:1.7, marginBottom:20 }}>
              {name}님에게 보낸 채팅 요청을 취소하시겠습니까?
            </div>
            <div style={{ display:'flex', justifyContent:'flex-end', gap:8 }}>
              <button onClick={() => setShowCancelConfirm(false)}
                style={{ height:34, padding:'0 18px', border:'0.5px solid #e5e7eb',
                  borderRadius:8, background:'#f9fafb', fontSize:13, color:'#6b7280',
                  cursor:'pointer', fontFamily:'inherit' }}>
                닫기
              </button>
              <button onClick={() => { setShowCancelConfirm(false); cancel() }}
                style={{ height:34, padding:'0 18px', border:'none', borderRadius:8,
                  background:'#dc2626', fontSize:13, color:'#fff',
                  cursor:'pointer', fontFamily:'inherit', fontWeight:700 }}>
                취소하기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/* ── 수락 대기 카드 (B) ── */
function PendingRequestBar({ room }) {
  const [busy, setBusy] = React.useState(false)
  const name = room?.requesterName || '상대방'

  const accept = async () => {
    setBusy(true)
    try {
      await roomAPI.acceptDirect(room.id)
      useStore.setState(s => {
        const updated = (s.rooms || []).map(r =>
          r.id === room.id ? { ...r, status: undefined, requesterName: undefined } : r
        )
        const accepted = updated.find(r => r.id === room.id)
        return { rooms: updated, currentRoom: accepted ?? s.currentRoom }
      })
    } catch (e) { alert(e.message || '수락 실패') }
    finally { setBusy(false) }
  }

  const [showRejectConfirm, setShowRejectConfirm] = React.useState(false)
  const reject = async () => {
    setBusy(true)
    try {
      await roomAPI.rejectDirect(room.id)
      useStore.setState(s => ({
        rooms: (s.rooms || []).filter(r => r.id !== room.id),
        currentRoom: s.currentRoom?.id === room.id ? null : s.currentRoom,
      }))
    } catch (e) { alert(e.message || '거절 실패') }
    finally { setBusy(false) }
  }

  return (
    <div style={{
      margin:'0 0 8px', padding:'12px 14px', background:'#fffbf0',
      border:'1.5px solid #fde68a', borderRadius:10,
      display:'flex', alignItems:'center', gap:10,
    }}>
      <div style={{ width:36, height:36, borderRadius:'50%', background:'rgba(251,191,36,.18)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:15, fontWeight:700, color:'#b45309', flexShrink:0 }}>
        {name.charAt(0).toUpperCase()}
      </div>
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:12, fontWeight:700, color:'var(--text-1)', marginBottom:2 }}>{name}님이 1:1 채팅을 요청했습니다</div>
        <div style={{ fontSize:10, color:'#92400e' }}>수락하면 대화를 시작할 수 있습니다</div>
      </div>
      <div style={{ display:'flex', gap:5, flexShrink:0 }}>
        <button onClick={accept} disabled={busy}
          style={{ padding:'6px 14px', borderRadius:7, border:'none', background: busy ? '#93c5fd' : 'var(--accent)', color:'#fff', fontSize:11, fontWeight:700, cursor: busy ? 'not-allowed' : 'pointer', fontFamily:'inherit' }}>
          ✓ 수락
        </button>
        <button onClick={() => !busy && setShowRejectConfirm(true)} disabled={busy}
          style={{ padding:'6px 12px', borderRadius:7, border:'1px solid var(--border)', background:'#fff', color:'var(--text-3)', fontSize:11, fontWeight:600, cursor: busy ? 'not-allowed' : 'pointer', fontFamily:'inherit' }}>
          거절
        </button>
      </div>
      {showRejectConfirm && (
        <div style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.4)',
          display:'flex', alignItems:'center', justifyContent:'center' }}
          onClick={() => setShowRejectConfirm(false)}>
          <div style={{ background:'#fff', borderRadius:12, padding:'22px 24px',
            width:340, maxWidth:'90vw', boxShadow:'0 10px 30px rgba(0,0,0,0.15)' }}
            onClick={e => e.stopPropagation()}>
            <div style={{ fontSize:14, color:'#1a2433', lineHeight:1.7, marginBottom:20 }}>
              {name}님의 채팅 요청을 거절하시겠습니까?
            </div>
            <div style={{ display:'flex', justifyContent:'flex-end', gap:8 }}>
              <button onClick={() => setShowRejectConfirm(false)}
                style={{ height:34, padding:'0 18px', border:'0.5px solid #e5e7eb',
                  borderRadius:8, background:'#f9fafb', fontSize:13, color:'#6b7280',
                  cursor:'pointer', fontFamily:'inherit' }}>
                닫기
              </button>
              <button onClick={() => { setShowRejectConfirm(false); reject() }}
                style={{ height:34, padding:'0 18px', border:'none', borderRadius:8,
                  background:'#dc2626', fontSize:13, color:'#fff',
                  cursor:'pointer', fontFamily:'inherit', fontWeight:700 }}>
                거절
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/* ── 거절됨 재요청 배너 (A측) ── */
function RejectedBar({ room }) {
  const [busy, setBusy] = React.useState(false)
  const [done, setDone] = React.useState(false)
  const { user, users } = useStore()
  const otherId   = room?.members?.find(id => id !== user?.id)
  const otherUser = otherId ? users.find(u => u.id === otherId) : null
  const name      = room?.rejectedBy || otherUser?.username || otherUser?.displayName || '상대방'

  const reRequest = async () => {
    if (busy || done || !otherId) return
    setBusy(true)
    try {
      const result = await roomAPI.createDirect(otherId)
      const newRoomId = result?.id || room.id
      useStore.setState(s => ({
        rooms: (s.rooms||[]).map(r =>
          r.id === room.id || r.id === newRoomId
            ? { ...r, status: 'pre_request', rejectedBy: undefined } : r
        ),
        currentRoom: s.currentRoom?.id === room.id
          ? { ...s.currentRoom, status: 'pre_request', rejectedBy: undefined } : s.currentRoom,
        openWindows: (s.openWindows||[]).map(w =>
          w.id === room.id || w.id === newRoomId
            ? { ...w, room: { ...w.room, status: 'pre_request', rejectedBy: undefined } } : w
        ),
      }))
      setDone(true)
    } catch(e) {
      console.error('[RejectedBar]', e)
      alert(e?.message || '재요청 실패')
    } finally { setBusy(false) }
  }

  return (
    <div style={{
      margin:'0 0 8px', padding:'10px 14px',
      background:'#fef2f2', border:'1.5px solid #fecaca',
      borderRadius:10, display:'flex', alignItems:'center', gap:10,
    }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="2" strokeLinecap="round" style={{flexShrink:0}}>
        <circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>
      </svg>
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:12, fontWeight:700, color:'#dc2626', marginBottom:2 }}>
          {name}님이 요청을 거절했습니다
        </div>
        <div style={{ fontSize:10.5, color:'#b91c1c' }}>
          {done ? '재요청을 보냈습니다.' : '재요청하면 다시 대화를 시작할 수 있습니다'}
        </div>
      </div>
      {!done && (
        <button onClick={reRequest} disabled={busy}
          style={{ padding:'6px 14px', borderRadius:7, border:'none',
            background: busy ? '#fca5a5' : '#dc2626', color:'#fff',
            fontSize:11, fontWeight:700, cursor: busy ? 'not-allowed' : 'pointer',
            fontFamily:'inherit', flexShrink:0, display:'flex', alignItems:'center', gap:4 }}>
          {busy ? (
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 11-6.219-8.56"/></svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 102.13-9.36L1 10"/></svg>
          )}
          {busy ? '요청 중...' : '재요청'}
        </button>
      )}
    </div>
  )
}

/* ── 닫힘 재요청 카드 ── */
function ClosedRoomBar({ room }) {
  const [busy, setBusy] = React.useState(false)
  const [done, setDone] = React.useState(false)
  const { user, users } = useStore()
  const otherId   = room?.members?.find(id => id !== user?.id)
  const otherUser = otherId ? users.find(u => u.id === otherId) : null
  const name      = otherUser?.username || otherUser?.displayName || room?.name || '상대방'

  const reRequest = async () => {
    if (!otherId || busy || done) return
    setBusy(true)
    try {
      const result = await roomAPI.createDirect(otherId)
      const newRoomId = result?.id || room.id
      const updatedRoom = result || {}
      // 상태를 pending_sent로 전환 + 전체 방 정보 갱신
      useStore.setState(s => {
        const existingIds = new Set([room.id, newRoomId])
        const updatedRooms = s.rooms?.map(r =>
          existingIds.has(r.id)
            ? { ...r, ...updatedRoom, id: newRoomId, status: 'pending_sent' }
            : r
        ) || []
        // 기존 방이 목록에 없으면 추가 (closed 방이 목록에서 제거됐던 경우)
        const hasRoom = updatedRooms.some(r => r.id === newRoomId)
        if (!hasRoom) updatedRooms.unshift({ ...updatedRoom, id: newRoomId, status: 'pending_sent' })
        return {
          rooms: updatedRooms,
          currentRoom: s.currentRoom?.id === room.id || s.currentRoom?.id === newRoomId
            ? { ...s.currentRoom, ...updatedRoom, id: newRoomId, status: 'pending_sent' }
            : s.currentRoom,
          openWindows: s.openWindows?.map(w =>
            w.id === room.id || w.id === newRoomId
              ? { ...w, id: newRoomId, room: { ...w.room, ...updatedRoom, id: newRoomId, status: 'pending_sent' } }
              : w
          ) || [],
        }
      })
      setDone(true)
    } catch (e) {
      console.error('[ClosedRoomBar]', e)
      alert(e.message || '재요청 실패')
    } finally { setBusy(false) }
  }

  return (
    <div style={{
      margin:'0 0 8px', padding:'10px 14px', background:'#f8f8f8',
      border:'0.5px solid var(--border)', borderRadius:10,
      display:'flex', alignItems:'center', gap:10,
    }}>
      <div style={{ width:34, height:34, borderRadius:'50%', background:'#e8eaed', display:'flex', alignItems:'center', justifyContent:'center', fontSize:14, fontWeight:700, color:'var(--text-3)', flexShrink:0 }}>
        {name.charAt(0).toUpperCase()}
      </div>
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:12, fontWeight:600, color:'var(--text-1)', marginBottom:2 }}>{name}님이 채팅방을 나갔습니다</div>
        <div style={{ fontSize:11, color:'var(--text-3)' }}>
          {done ? '재요청을 보냈습니다. 수락을 기다리는 중입니다.' : '재요청하면 대화를 다시 시작할 수 있습니다'}
        </div>
      </div>
      {!done ? (
        <button onClick={reRequest} disabled={busy}
          style={{ padding:'7px 16px', borderRadius:8, border:'none', background: busy ? '#93c5fd' : 'var(--accent)', color:'#fff', fontSize:12, fontWeight:600, cursor: busy ? 'not-allowed' : 'pointer', flexShrink:0, fontFamily:'inherit', display:'flex', alignItems:'center', gap:5 }}>
          {busy ? (
            <>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 11-6.219-8.56"/></svg>
              요청 중...
            </>
          ) : (
            <>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 102.13-9.36L1 10"/></svg>
              재요청
            </>
          )}
        </button>
      ) : (
        <span style={{ fontSize:11, color:'#16a34a', fontWeight:600, flexShrink:0,
          display:'flex', alignItems:'center', gap:4 }}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
          요청 전송됨
        </span>
      )}
    </div>
  )
}