// 경로: client/src/components/chat/MessageList.jsx
// [v2 REDESIGN] 답장 인용 + 이모지 반응 + 외부 파트너 배지 추가
//   - 메시지 long-press / hover → ReactionPicker 표시
//   - 답장한 메시지는 상단에 인용 박스 표시 (클릭 시 원본 점프)
//   - 메시지 하단에 reactions 칩 (자기 거는 강조)
//   - 외부 파트너 메시지에 [🤝 외부] 배지
// 작성일: 2026-04-27

import { useEffect, useRef, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Paperclip, Reply, Copy, Bell, Trash2 } from 'lucide-react'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { format } from 'date-fns'
import { ko } from 'date-fns/locale'
import useStore from '../../store/useStore'
import http from '../../api'
import Avatar from '../ui/Avatar'
import FileOpenLinks, { FilePreviewTrigger } from './FileOpenLinks'   // [NEW 2026-12-01] 첨부파일 열기 · [2026-12-05] 말풍선 클릭 미리보기
import { isDesktopFiles, desktopDownload, toastOpenError } from '../../utils/fileOpen'
import ReactionPicker, { QUICK_REACTIONS } from '../ui/ReactionPicker'
import PartnerBadge, { getUserBadgeVariant } from '../ui/PartnerBadge'

function isImage(n) { return /\.(jpg|jpeg|png|gif|webp|bmp)$/i.test(n || '') }

// ── [NEW 2026-09-13] 이미지 클립보드 복사 ─────────────────────
//   제약:
//    · 클립보드 규격이 보장하는 이미지 타입은 image/png 뿐이다.
//      JPEG/GIF/WEBP 는 canvas 로 PNG 변환 후 복사한다(애니메이션 GIF 는 첫 프레임).
//    · Safari 는 ClipboardItem 에 Blob 이 아니라 Promise 를 넣어야 사용자 제스처가
//      유지된다. await 를 먼저 하면 조용히 실패한다.
//    · 보안 컨텍스트(HTTPS) 필요. 운영은 :50443 HTTPS 라 충족.
const CAN_COPY_IMAGE =
  typeof window !== 'undefined' &&
  typeof window.ClipboardItem !== 'undefined' &&
  !!navigator.clipboard?.write &&
  window.isSecureContext !== false &&
  import.meta.env.VITE_IS_CAPACITOR !== 'true'   // 앱 웹뷰는 이미지 클립보드가 불안정

function _toast(msg, type = 'info') {
  try { window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg, type } })) } catch (_) {}
}

/** Blob → PNG Blob (이미 PNG 면 그대로) */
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
    _toast('이 브라우저는 이미지 복사를 지원하지 않습니다. 다운로드를 이용해 주세요.', 'error')
    return
  }
  try {
    // Safari 대응 — Promise 를 그대로 ClipboardItem 에 넘긴다
    const png = (async () => {
      const res = await fetch(url, { credentials: 'include' })
      if (!res.ok) throw new Error('fetch failed')
      return await _toPngBlob(await res.blob())
    })()
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': png })])
    _toast('이미지를 복사했습니다', 'success')
  } catch (e) {
    console.error('[image-copy]', e)
    _toast('이미지를 복사하지 못했습니다.', 'error')
  }
}

/** 이미지 저장 — <a download> 는 교차 출처에서 무시되므로 blob 경유 */
async function downloadImage(url, fileName) {
  try {
    const res  = await fetch(url, { credentials: 'include' })
    const blob = await res.blob()
    const obj  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href = obj; a.download = fileName || 'image.png'
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(obj), 1000)
  } catch (_) {
    window.open(url, '_blank')
  }
}

// [FIX 2026-06-10] 채팅 메시지 내 URL 처리
//   - 방(초대) 링크: 앱 호스트 + /talk/invite/{UUID} → 인앱 라우팅(/invite/:token) → 회원 자동입장
//   - 일반 링크: 새 탭(외부)으로 오픈
//   구분 기준이 명확해 오탐 없음(외부 도메인의 유사 경로는 호스트 불일치로 일반 링크 처리)
const _URL_RE    = /(https?:\/\/[^\s<>"')]+)/g
const _INVITE_RE = /\/talk\/invite\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/
function inviteTokenFromUrl(url) {
  const m = _INVITE_RE.exec(url)
  if (!m) return null
  try {
    const h = new URL(url).hostname
    if (h !== window.location.hostname && h !== 'talk.k-fs.co.kr') return null  // 같은 앱 호스트만
  } catch { return null }
  return m[1]
}
function openUrlExternal(url) {
  // [FIX 2026-07-07] Electron 데스크톱에서 링크를 앱 내부로 열면 화면이 바뀌며 멈추는 문제 →
  //   외부 브라우저 새 창으로 연다. talkDesktop.openExternal 이 있으면 시스템 브라우저로, 없으면 window.open 폴백.
  try { if (window.talkDesktop?.openExternal) { window.talkDesktop.openExternal(url); return } } catch {}
  try { window.open(url, '_blank', 'noopener,noreferrer') } catch {}
}
function renderTextWithLinks(text, onInvite) {
  const isElectron = !!window.talkDesktop?.isElectron
  const segs = String(text ?? '').split(_URL_RE)
  return segs.map((seg, i) => {
    if (i % 2 === 0) return seg                       // 일반 텍스트
    const tok = inviteTokenFromUrl(seg)               // URL 세그먼트
    if (tok) return (
      <a key={i} href={seg}
         onClick={e => {
           e.preventDefault()
           // [FIX 2026-07-07] Electron: 초대 링크를 앱 내부(navigate)로 열면 초대 페이지에서 멈춤 →
           //   외부 브라우저 새 창으로 연다. 웹 브라우저에서는 기존대로 인앱 처리(자동입장 등).
           if (isElectron) openUrlExternal(seg)
           else onInvite(tok)
         }}
         style={{ color:'#5856d6', textDecoration:'underline', cursor:'pointer', wordBreak:'break-all' }}>
        {seg}
      </a>
    )
    return (
      <a key={i} href={seg} target="_blank" rel="noopener noreferrer"
         onClick={e => { e.preventDefault(); openUrlExternal(seg) }}
         style={{ color:'#2563eb', textDecoration:'underline', cursor:'pointer', wordBreak:'break-all' }}>
        {seg}
      </a>
    )
  })
}
function fmtSize(b) {
  if (b < 1024) return b + ' B'
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB'
  return (b / 1024 / 1024).toFixed(1) + ' MB'
}

function DateSep({ date }) {
  return <div className="at-dsep" data-date-sep={date}><span className="at-dlbl">{date}</span></div>
}

function SystemBadge() { return null }

/* ── [NEW 2026-09-13] 이미지 호버 액션 버튼 ──────────────────
   어두운 반투명 배경 + 흰 아이콘. 이미지 밝기와 무관하게 대비를 확보한다. */
function ImgActBtn({ title, onClick, children }) {
  return (
    <button
      title={title}
      onClick={(e) => { e.stopPropagation(); onClick?.() }}
      style={{
        width: 26, height: 26, borderRadius: 7, border: 'none',
        background: 'rgba(12,18,28,0.72)', color: '#e6edf7',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        cursor: 'pointer', padding: 0,
      }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none"
           stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {children}
      </svg>
    </button>
  )
}

/* ── 답장 인용 박스 (카카오톡 방식 + assetTalk 테마) ─────── */
function ForwardBadge({ isMine }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 3,
      marginBottom: 3,
      opacity: 0.65,
    }}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
        stroke={isMine ? 'rgba(255,255,255,0.8)' : '#88A4C4'}
        strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>
      </svg>
      <span style={{
        fontSize: 10.5,
        color: isMine ? 'rgba(255,255,255,0.6)' : '#88A4C4',
        fontStyle: 'italic',
      }}>전달된 메시지</span>
    </div>
  )
}

function ReplyQuote({ replyTo, isMine, onJump }) {
  if (!replyTo) return null

  // [FIX] 서버 필드명 양쪽 호환 (content/text, fileName/file_name)
  const rContent  = replyTo.content || replyTo.text || ''
  const rFileName = replyTo.fileName || replyTo.file_name || ''
  const isDeleted = !rContent && !rFileName
  const isFile    = !isDeleted && rFileName && !rContent
  const previewText = isDeleted
    ? '(삭제된 메시지)'
    : rContent.replace(/<[^>]+>/g, '').slice(0, 60)

  return (
    <div
      onClick={onJump}
      style={{
        padding: '8px 13px 0',
        cursor: 'pointer',
        opacity: isDeleted ? 0.6 : 1,
      }}>
      <div style={{
        fontSize: 11,
        fontWeight: 700,
        color: 'var(--accent)',
        marginBottom: 2,
      }}>
        {replyTo.senderName || replyTo.sender_name || '알 수 없음'}
      </div>
      {isFile ? (
        <div style={{
          fontSize: 11.5,
          color: 'var(--text-3)',
          display: 'flex', alignItems: 'center', gap: 4,
          fontStyle: 'normal',
        }}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none"
            stroke="var(--text-3)"
            strokeWidth="2.5" strokeLinecap="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
            <polyline points="14 2 14 8 20 8"/>
          </svg>
          {rFileName}
        </div>
      ) : (
        <div style={{
          fontSize: 12,
          color: 'var(--text-3)',
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          fontStyle: isDeleted ? 'italic' : 'normal',
        }}>
          {previewText}
        </div>
      )}
      {/* [CHANGE 2026-07-05] 원본과 답장 사이 가는 구분선 */}
      <div style={{ height: 1, background: 'rgba(0,0,0,0.10)', marginTop: 7 }} />
    </div>
  )
}

/* ── 이모지 반응 칩들 ────────────────────────────────────── */
function ReactionChips({ reactions, currentUserId, onToggle }) {
  if (!reactions || reactions.length === 0) return null

  return (
    <div style={{
      display: 'flex',
      gap: 4,
      marginTop: 4,
      flexWrap: 'wrap',
    }}>
      {reactions.map(r => {
        const myReaction = (r.userIds || []).includes(currentUserId)
        return (
          <button
            key={r.emoji}
            onClick={() => onToggle?.(r.emoji)}
            style={{
              background: myReaction ? '#e6f1fb' : '#fff',
              border: `0.5px solid ${myReaction ? '#2455a4' : '#d0daea'}`,
              color: myReaction ? '#185fa5' : '#5a7a9a',
              padding: '2px 7px',
              borderRadius: 11,
              fontSize: 11,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
              fontFamily: 'inherit',
              transition: 'all 0.15s',
            }}>
            <span>{r.emoji}</span>
            <span style={{ fontWeight: myReaction ? 500 : 400 }}>{r.count}</span>
          </button>
        )
      })}
    </div>
  )
}

/* ── 개별 메시지 ──────────────────────────────────────────── */
function Message({
  msg, isMine, showSender, isGlobal, prevMsg, nextMsg, fileGroup, roomId,
  onReply, onReact, onJumpToMessage, currentUser,
}) {
  const { isMobile } = useBreakpoint()
  const { users } = useStore()
  const navigate = useNavigate()
  const [showPicker, setShowPicker] = useState(false)
  const longPressTimer = useRef(null)

  const _sameMin = (a, b) => {
    if (!a || !b) return false
    const da = new Date(a), db = new Date(b)
    return da.getFullYear() === db.getFullYear()
      && da.getMonth()      === db.getMonth()
      && da.getDate()       === db.getDate()
      && da.getHours()      === db.getHours()
      && da.getMinutes()    === db.getMinutes()
  }
  // [FIX 2026-06-25] 메시지는 senderId/sender_id, senderName/sender_name 둘 다로 올 수 있음.
  //   snake_case 만 올 때 발신자를 못 찾아 이름 없는 폴백 → Avatar 가 기본색(파랑)으로 떨어져
  //   목록/헤더(주황)와 색이 달라지던 문제. 양쪽 키를 정규화해 store 매칭 + 색/이미지 일치.
  const _sid   = msg.senderId   ?? msg.sender_id
  const _sname = msg.senderName ?? msg.sender_name
  const _psid  = prevMsg?.senderId ?? prevMsg?.sender_id
  const _nsid  = nextMsg?.senderId ?? nextMsg?.sender_id
  const sameSender = _sid === _psid
  const grouped    = sameSender && _sameMin(prevMsg?.createdAt, msg.createdAt)
  const sameAsNext = _nsid === _sid && _sameMin(msg.createdAt, nextMsg?.createdAt)
  const showTime   = !sameAsNext
  const senderUser = users.find(u => String(u.id) === String(_sid))
                  || { id: _sid, username: _sname }

  // 외부 파트너 메시지 여부
  const senderBadge = currentUser
    ? getUserBadgeVariant(senderUser, currentUser)
    : null
  const isExternal = senderBadge === 'partner' || senderBadge === 'erp'

  // ── 모바일: 길게 터치 → 시트 표시 ──
  const handleTouchStart = () => {
    longPressTimer.current = setTimeout(() => setShowPicker(true), 500)
  }
  const handleTouchEnd = () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current)
  }

  // ── 데스크톱: 우클릭 또는 호버 + 버튼 ──
  const handleContextMenu = (e) => {
    e.preventDefault()
    setShowPicker(true)
  }

  return (
    <>
    {/* [NEW 2026-09-13] 첨부 일괄 다운로드 바 — 연속 파일 묶음의 첫 메시지 위에 1회 */}
    {fileGroup?.length >= 2 && (
      <FileGroupBar files={fileGroup} roomId={roomId} isMine={isMine} isMobile={isMobile} />
    )}
    <div
      onContextMenu={!isMobile ? handleContextMenu : undefined}
      onTouchStart={isMobile ? handleTouchStart : undefined}
      onTouchEnd={isMobile ? handleTouchEnd : undefined}
      onTouchCancel={isMobile ? handleTouchEnd : undefined}
      style={{
        display: 'flex',
        gap: 5,
        marginBottom: grouped ? 2 : 10,
        flexDirection: isMine ? 'row-reverse' : 'row',
      }}>

      {/* 아바타 */}
      {!isMine && (
        grouped
          ? <div style={{ width: 28, flexShrink: 0 }} />
          : <div style={{ width: 28, flexShrink: 0, alignSelf: 'flex-start',
                          marginTop: showSender && !grouped ? 0 : 2 }}>
              <Avatar user={senderUser} size={7} rounded="md" keepColor />
            </div>
      )}

      <div style={{
        maxWidth: isMobile ? '82%' : '62%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: isMine ? 'flex-end' : 'flex-start',
      }}>
        {/* 발신자명 + 외부 배지 */}
        {!isMine && showSender && !grouped && (
          <div style={{
            fontSize: 11, marginBottom: 2, paddingLeft: 0,
            fontWeight: 400, color: 'var(--text-2)',
            display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap',
          }}>
            {msg.senderName}
            {isGlobal && msg.senderTenantName && (
              <span style={{
                fontSize: 10, fontWeight: 400, color: 'var(--text-4)',
                background: '#f0f0f0', padding: '1px 5px', borderRadius: 5,
              }}>
                {msg.senderTenantName}
              </span>
            )}
            {isExternal && (
              <PartnerBadge variant={senderBadge} size="sm" />
            )}
          </div>
        )}

        {/* 말풍선 + 시간 */}
        <div style={{
          display: 'flex',
          flexDirection: isMine ? 'row-reverse' : 'row',
          alignItems: 'flex-end',
          gap: 4,
        }}>
          {msg.type === 'file' || msg.msgType === 'file' ? (
            isImage(msg.fileName) ? (
              // [NEW 2026-09-13] 이미지 호버 오버레이 — 복사 / 저장 / 새 창
              <div className="at-imgwrap" style={{ position: 'relative', lineHeight: 0 }}>
                <img src={msg.fileUrl} alt={msg.fileName}
                  style={{ maxWidth: isMobile ? '100%' : 260, maxHeight: 180,
                           borderRadius: 10, objectFit: 'cover', cursor: 'pointer',
                           border: '1px solid var(--border)' }}
                  onClick={() => window.open(msg.fileUrl, '_blank')} />
                {!isMobile && (
                  <div className="at-imgacts" style={{
                    position: 'absolute', top: 7, right: 7,
                    display: 'flex', gap: 5, opacity: 0, transition: 'opacity 0.15s',
                  }}>
                    {CAN_COPY_IMAGE && (
                      <ImgActBtn title="이미지 복사"
                        onClick={() => copyImageToClipboard(msg.fileUrl)}>
                        <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
                        <path d="M15.5 5.5H6a1.5 1.5 0 0 0-1.5 1.5v9.5" />
                      </ImgActBtn>
                    )}
                    <ImgActBtn title="저장"
                      onClick={() => downloadImage(msg.fileUrl, msg.fileName)}>
                      <path d="M12 4v11" /><path d="M7.5 11l4.5 4.5 4.5-4.5" /><path d="M5 19.5h14" />
                    </ImgActBtn>
                    <ImgActBtn title="새 창에서 열기"
                      onClick={() => window.open(msg.fileUrl, '_blank')}>
                      <path d="M14 5h5v5" /><path d="M19 5l-7.5 7.5" />
                      <path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-10A1.5 1.5 0 0 1 5 18.5v-10A1.5 1.5 0 0 1 6.5 7H11" />
                    </ImgActBtn>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ display:'flex', flexDirection:'column' }}>
                {msg.replyTo && (
                  <div style={{
                    borderRadius: isMine ? '14px 4px 0 0' : '4px 14px 0 0',
                    overflow: 'hidden',
                  }}>
                    <ReplyQuote
                      replyTo={msg.replyTo}
                      isMine={isMine}
                      onJump={() => onJumpToMessage?.(msg.replyTo.id)}
                    />
                  </div>
                )}
                {/* [CHANGE 2026-12-05] 브라우저: 말풍선을 누르면 바로 미리보기 창('열기' 링크 삭제) */}
                <FilePreviewTrigger as="a" msg={msg} href={msg.fileUrl}
                  target="_blank" rel="noreferrer" className="at-fbub"
                  onClick={e => {
                    // [NEW 2026-12-01] 데스크톱 앱 — 앱이 받아 저장 ('파일 열기 · 폴더 열기' 가능)
                    if (isDesktopFiles() && msg.id) {
                      e.preventDefault()
                      desktopDownload(msg.id, msg.fileUrl, msg.fileName).then(ok => { if (!ok) toastOpenError({ error: 'download' }) })
                    }
                  }}
                  style={isMine ? {
                    background: 'var(--bg-surface)',
                    borderRadius: msg.replyTo ? '0 0 14px 14px' : '10px 3px 10px 10px',
                  } : {
                    borderRadius: msg.replyTo ? '0 0 14px 14px' : undefined,
                  }}>
                {(() => {
                  const ext = (msg.fileName || '').split('.').pop().toLowerCase()
                  const extColors = {
                    xlsx:'#217346', xls:'#217346',
                    pptx:'#D04423', ppt:'#D04423',
                    docx:'#2B579A', doc:'#2B579A',
                    pdf:'#E53935',
                    zip:'#795548', rar:'#795548',
                    jpg:'#7B1FA2', jpeg:'#7B1FA2', png:'#7B1FA2', gif:'#7B1FA2',
                    mp4:'#00796B', mov:'#00796B',
                    mp3:'#E64A19', wav:'#E64A19',
                  }
                  /* [FIX] 미인식 확장자: 어두운 배경(#546E7A) + 흰 텍스트로 충분한 대비 확보 */
                  const iconColor = extColors[ext] || '#546E7A'
                  return (
                    <div className="at-fic" style={{ background: iconColor, color: '#fff' }}>
                      <span style={{ fontSize:8, fontWeight:800, letterSpacing:'-0.3px', lineHeight:1 }}>
                        {ext.slice(0,4).toUpperCase()}
                      </span>
                    </div>
                  )
                })()}
                <div style={{ minWidth: 0 }}>
                  {/* [FIX] 하드코딩 #1a2433 → CSS 변수 사용으로 테마 대응 */}
                  <div style={{
                    fontSize: 12, fontWeight: 600,
                    overflow: 'hidden', textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap', maxWidth: 160,
                    color: 'var(--text-1)',
                  }}>
                    {msg.fileName}
                  </div>
                  <div style={{
                    fontSize: 10, marginTop: 2, fontWeight: 500,
                    color: 'var(--text-2)',
                  }}>
                    {fmtSize(msg.fileSize || 0)}
                  </div>
                  <FileOpenLinks msg={msg} href={msg.fileUrl} />
                </div>
              </FilePreviewTrigger>
              </div>
            )
          ) : (
            <div className={`at-bub${isMine ? ' me' : ''}`}
                 style={msg.replyTo ? {
                   padding: 0,
                   overflow: 'hidden',
                 } : undefined}>
              {msg.replyTo && (
                <ReplyQuote
                  replyTo={msg.replyTo}
                  isMine={isMine}
                  onJump={() => onJumpToMessage?.(msg.replyTo.id)}
                />
              )}
              <div style={msg.replyTo ? { padding: '6px 13px 9px', display:'flex', gap:6, alignItems:'flex-start' } : undefined}>
              {msg.replyTo && (
                <span style={{ color:'var(--accent)', fontSize:14, fontWeight:800, lineHeight:1.35, flexShrink:0 }}>↳</span>
              )}
              <div style={msg.replyTo ? { minWidth:0, flex:1 } : { display:'contents' }}>
              {(msg.isForwarded || msg.is_forwarded) && <ForwardBadge isMine={isMine} />}
              {(() => {
                return /<[a-zA-Z]/.test(msg.content || '')
                  ? <span
                      onClickCapture={e => {
                        const a = e.target.closest && e.target.closest('a')
                        const tok = a && inviteTokenFromUrl(a.getAttribute('href') || '')
                        if (tok) { e.preventDefault(); navigate(`/invite/${tok}`) }
                      }}
                      dangerouslySetInnerHTML={{ __html: msg.content }} />
                  : <span style={{ whiteSpace:'pre-wrap', wordBreak:'break-word' }}>
                      {renderTextWithLinks(msg.content, tok => navigate(`/invite/${tok}`))}
                    </span>
              })()}
              </div>
              </div>
            </div>
          )}

          {/* 미읽음 멤버수 + 시간 — isMine 메시지 옆에 세로로 표시 */}
          {(() => {
            const tot = msg.total_recipients ?? msg.totalRecipients
            const rd  = msg.read_count       ?? msg.readCount
            const unreadCnt = (isMine && tot != null && rd != null && (tot - rd) > 0)
              ? (tot - rd) : null
            if (!showTime && unreadCnt == null) return null
            return (
              <div style={{
                display: 'flex', flexDirection: 'column',
                alignItems: isMine ? 'flex-end' : 'flex-start',
                gap: 1, flexShrink: 0, marginBottom: 2,
              }}>
                {unreadCnt != null && (
                  <span style={{
                    fontSize: 10, fontWeight: 600,
                    color: '#f59e0b', lineHeight: 1.2,
                    textAlign: isMine ? 'right' : 'left',
                  }}>
                    {unreadCnt}
                  </span>
                )}
                {showTime && (
                  <div className={`at-bt${isMine ? ' me' : ''}`}>
                    {format(new Date(msg.createdAt), 'HH:mm')}
                  </div>
                )}
              </div>
            )
          })()}
        </div>

        {/* 이모지 반응 */}
        <ReactionChips
          reactions={msg.reactions}
          currentUserId={currentUser?.id}
          onToggle={(emoji) => onReact?.(msg.id, emoji)}
        />
      </div>

      {/* 데스크톱: 메시지 호버 시 리액션 + 답장 버튼 (옵션) */}
      {!isMobile && (
        <div className="at-msg-actions" style={{
          opacity: 0,
          alignSelf: 'center',
          display: 'flex',
          gap: 4,
          transition: 'opacity 0.15s',
        }}>
          <button
            onClick={() => onReact?.(msg.id, '👍')}
            style={{
              border: '0.5px solid #d0daea', background: '#fff',
              padding: '2px 7px', borderRadius: 11, fontSize: 13, cursor: 'pointer',
            }}
            title="좋아요">
            👍
          </button>
          <button
            onClick={() => onReply?.(msg)}
            style={{
              border: '0.5px solid #d0daea', background: '#fff',
              padding: '2px 6px', borderRadius: 11, cursor: 'pointer',
              display: 'flex', alignItems: 'center',
            }}
            title="답장">
            <Reply size={12} color="#5a7a9a" />
          </button>
        </div>
      )}

      {/* ReactionPicker (long-press / 우클릭 시) */}
      {showPicker && (
        <ReactionPicker
          message={msg}
          isMobile={isMobile}
          isOwner={isMine}
          onReact={(emoji) => onReact?.(msg.id, emoji)}
          onReply={() => onReply?.(msg)}
          onCopy={() => {
            // [CHANGE 2026-09-13] 이미지 메시지는 이미지 자체를 복사한다
            if (isImage(msg.fileName) && msg.fileUrl) {
              copyImageToClipboard(msg.fileUrl)
              return
            }
            const text = msg.content?.replace(/<[^>]+>/g, '') || msg.fileName || ''
            navigator.clipboard?.writeText(text)
          }}
          onClose={() => setShowPicker(false)}
        />
      )}
    </div>
    </>
  )
}

/* ════════════════════════════════════════════════════════════
   [NEW 2026-09-13] 첨부 일괄 다운로드 바
   연속 파일 메시지 묶음 위에 1회 렌더. 서버가 ZIP 을 스트리밍한다.
     POST /api/rooms/:roomId/files/zip { messageIds }
   Content-Length 를 주므로 브라우저 다운로드 진행률이 표시된다.
═══════════════════════════════════════════════════════════ */
function FileGroupBar({ files, roomId, isMine, isMobile }) {
  const [busy, setBusy] = useState(false)
  const totalSize = files.reduce((a, m) => a + (Number(m.fileSize) || 0), 0)
  const fmt = b =>
    b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB`
    : b >= 1024      ? `${Math.round(b / 1024)} KB`
    : `${b} B`

  const download = async () => {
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
        window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg, type: 'error' } }))
        return
      }
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      const cd   = res.headers.get('content-disposition') || ''
      const m    = cd.match(/filename="([^"]+)"/)
      a.href = url
      a.download = m ? m[1] : 'attachments.zip'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (_) {
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: '다운로드에 실패했습니다. 잠시 후 다시 시도해 주세요.', type: 'error' } }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{
      display: 'flex',
      justifyContent: isMine ? 'flex-end' : 'flex-start',
      paddingLeft: isMine ? 0 : 33,   // 아바타 폭(28) + gap(5) 만큼 들여쓰기
      marginBottom: 5,
    }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10,
        maxWidth: isMobile ? '82%' : '62%',
        background: 'var(--bg-surface)',
        border: '0.5px solid var(--border)',
        borderRadius: 9, padding: '6px 8px 6px 11px',
      }}>
        <span style={{ fontSize: 11.5, color: 'var(--text-2)', whiteSpace: 'nowrap' }}>
          파일 {files.length}개 · {fmt(totalSize)}
        </span>
        <button onClick={download} disabled={busy}
          style={{
            display: 'flex', alignItems: 'center', gap: 4,
            background: busy ? 'var(--text-4)' : 'var(--accent)',
            color: '#fff', border: 'none', borderRadius: 7,
            padding: '5px 11px', fontSize: 11.5, fontWeight: 600,
            cursor: busy ? 'default' : 'pointer', whiteSpace: 'nowrap',
          }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
               stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3v12" /><path d="M7 11l5 5 5-5" /><path d="M4 20h16" />
          </svg>
          {busy ? '준비 중...' : '전체 다운로드'}
        </button>
      </div>
    </div>
  )
}

/* ════════════════════════════════════════════════════════════
   MAIN
═══════════════════════════════════════════════════════════ */
export default function MessageList({ searchQuery = '', maximized = false, onInviteUser, onReply }) {
  const { messages, currentRoom, user, users, typingUsers } = useStore()
  const bottomRef         = useRef(null)
  const messageRefs       = useRef({})
  const containerRef      = useRef(null)   // 메시지 컨테이너 ref
  const [atBottom,     setAtBottom]     = useState(true)   // 하단 근접 여부
  const [unreadBelow,  setUnreadBelow]  = useState(0)      // 미읽음 카운트
  const [scrollDate,   setScrollDate]   = useState(null)   // 스크롤 중 날짜 레이블
  const scrollDateTimer = useRef(null)
  const currentRoomTyping = currentRoom ? (typingUsers.get(currentRoom.id) || new Map()) : new Map()

  // 이모지 반응 토글
  const handleReact = useCallback(async (messageId, emoji) => {
    try {
      const res = await http.post(`/messages/${messageId}/reactions`, { emoji })
      // WebSocket 으로 자동 업데이트되지만, 즉시 반영 위해 store 업데이트
      useStore.setState(s => ({
        messages: s.messages.map(m =>
          m.id === messageId ? { ...m, reactions: res.reactions || [] } : m
        )
      }))
    } catch (e) {
      console.error('[reaction] 실패:', e)
    }
  }, [])

  // 답장할 메시지 선택 → ChatPage 의 InputBar 에 전달
  const handleReply = useCallback((msg) => {
    onReply?.(msg)
  }, [onReply])

  // 인용 클릭 시 원본 메시지로 점프
  const handleJumpToMessage = useCallback((messageId) => {
    const el = messageRefs.current[messageId]
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      // 짧은 하이라이트
      el.style.transition = 'background 0.4s'
      el.style.background = 'rgba(255, 235, 130, 0.5)'
      setTimeout(() => {
        el.style.background = 'transparent'
      }, 1200)
    }
  }, [])

  // ── 스크롤 이벤트 — 하단 감지 + 날짜 오버레이 ──
  // [CHANGE 2026-06-29] 상단 날짜를 '고정(sticky)'으로 — 대화창을 열자마자(스크롤 전)에도
  //   현재 위치의 날짜가 항상 상단에 보이게 한다. (기존: 스크롤할 때만 1.5초 표시 → 최초 진입 시
  //   하단으로 자동 스크롤돼 '날짜 출력 안됨'으로 보이던 문제)
  const updateTopDate = useCallback(() => {
    const el = containerRef.current
    if (!el) return
    const dateSeps = el.querySelectorAll('[data-date-sep]')
    if (dateSeps.length === 0) { setScrollDate(null); return }
    const containerTop = el.getBoundingClientRect().top
    // 폴백: 맨 위(첫 구분선보다 위로 스크롤된 경우)면 첫 구분선 날짜
    let topDate = dateSeps[0].dataset.dateSep
    dateSeps.forEach(sep => {
      if (sep.getBoundingClientRect().top < containerTop + 60) {
        topDate = sep.dataset.dateSep
      }
    })
    setScrollDate(topDate)
  }, [])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onScroll = () => {
      const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
      const near = distFromBottom < 80
      setAtBottom(prev => {
        if (prev !== near) {
          if (near) setUnreadBelow(0)
          return near
        }
        return prev
      })
      // [CHANGE 2026-06-29] 상단 고정 날짜 갱신 (자동 숨김 제거 — 항상 표시)
      updateTopDate()
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    // 초기 진입 시에도 상단 날짜 표시 (레이아웃·자동스크롤 후 계산)
    const t = setTimeout(updateTopDate, 150)
    return () => {
      el.removeEventListener('scroll', onScroll)
      clearTimeout(t)
      clearTimeout(scrollDateTimer.current)
    }
  }, [updateTopDate])

  // [NEW 2026-06-29] 메시지 변경 시에도 상단 날짜 재계산
  useEffect(() => {
    const t = setTimeout(updateTopDate, 120)
    return () => clearTimeout(t)
  }, [messages.length, updateTopDate]) // eslint-disable-line

  // ── 새 메시지 수신 — 하단이면 자동 스크롤, 아니면 미읽음 카운트 ──
  useEffect(() => {
    if (!searchQuery) {
      if (atBottom) {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
        setUnreadBelow(0)
      } else {
        // 새 메시지 추가됐으면 미읽음++ (첫 렌더 제외)
        if (messages.length > 0) {
          setUnreadBelow(prev => prev + 1)
        }
      }
    }
  }, [messages.length]) // eslint-disable-line

  // 방 변경 시 초기화
  useEffect(() => {
    setAtBottom(true)
    setUnreadBelow(0)
    setScrollDate(null)
    setTimeout(() => {
      bottomRef.current?.scrollIntoView({ behavior: 'auto' })
      // [NEW 2026-06-29] 자동 스크롤 후 상단 고정 날짜 계산 (최초 진입 시 날짜 표시 보장)
      setTimeout(updateTopDate, 80)
    }, 50)
  }, [currentRoom?.id]) // eslint-disable-line

  if (!currentRoom) return null

  const isRequesterPending =
    currentRoom.status === 'pending_sent' ||
    (currentRoom.status === 'pending' && (
      currentRoom.created_by
        ? currentRoom.created_by === user?.id
        : !currentRoom.requesterName
    )) ||
    currentRoom._isPending

  const pendingOtherUser = isRequesterPending
    ? users.find(u => u.id === currentRoom.members?.find(id => id !== user?.id))
    : null
  const pendingName = pendingOtherUser
    ? (pendingOtherUser.username || pendingOtherUser.displayName || '상대방')
    : (currentRoom.name || '상대방')

  const isGlobal = currentRoom.scope === 'global'
  // [FIX] 1:1 판별 강화 — type='direct' 또는 멤버 2명 이하
  const isGroup  = currentRoom.type === 'group'
                || (currentRoom.type !== 'direct' && (currentRoom.members?.length ?? 0) > 2)
  const q        = searchQuery.trim().toLowerCase()

  let lastDateStr = null
  const allItems = []
  messages.forEach((msg, i) => {
    const dateStr = format(new Date(msg.createdAt), 'yyyy년 M월 d일 EEEE', { locale: ko })
    if (dateStr !== lastDateStr) {
      allItems.push({ type: 'date', key: `d-${i}`, date: dateStr })
      lastDateStr = dateStr
    }
    const msgType = msg.type || msg.msg_type || 'text'
    if (msgType === 'system') allItems.push({ type: 'system', key: msg.id, msg })
    else {
      // [FIX] prev/next — 시스템 메시지 건너뛰고 실제 채팅 메시지만 비교 (grouped 정확도 향상)
      const prevMsg = messages.slice(0, i).reverse().find(m => (m.type || m.msg_type || 'text') !== 'system')
      const nextMsg = messages.slice(i + 1).find(m => (m.type || m.msg_type || 'text') !== 'system')
      allItems.push({ type: 'msg', key: msg.id, msg, prev: prevMsg, next: nextMsg })
    }
  })

  // ── [NEW 2026-09-13] 첨부 일괄 다운로드 — 연속 파일 메시지 묶기 ──────
  //   기준: 같은 발신자 + 연속된 file 메시지 + 앞 파일과 5분 이내 + 2개 이상.
  //   사이에 텍스트/시스템 메시지가 끼면 묶음이 끊긴다.
  //   묶음의 '첫' 항목에만 fileGroup 을 달아 상단 바 1개만 렌더한다.
  //   파일 버블 자체는 접지 않고 전부 그대로 보여준다(리액션·답장·검색 하이라이트 유지).
  {
    const GROUP_GAP_MS = 5 * 60 * 1000
    const isFileItem = it =>
      it?.type === 'msg' && ((it.msg.type || it.msg.msg_type) === 'file')
    const sid = m => (m.senderId ?? m.sender_id ?? '').toString()

    let run = []
    const flush = () => {
      if (run.length >= 2) run[0].fileGroup = run.map(it => it.msg)
      run = []
    }
    for (const it of allItems) {
      if (!isFileItem(it)) { flush(); continue }
      const prev = run[run.length - 1]
      const contiguous = prev
        && sid(prev.msg) === sid(it.msg)
        && Math.abs(new Date(it.msg.createdAt) - new Date(prev.msg.createdAt)) <= GROUP_GAP_MS
      if (prev && !contiguous) flush()
      run.push(it)
    }
    flush()
  }

  const items = q
    ? allItems.filter(item =>
        item.type === 'date' ||
        (item.type === 'msg'    && item.msg.content?.toLowerCase().includes(q)) ||
        (item.type === 'system' && item.msg.content?.toLowerCase().includes(q))
      )
    : allItems

  const typingArr = [...currentRoomTyping.values()]

  const jumpToBottom = () => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
    setAtBottom(true)
    setUnreadBelow(0)
  }

  return (
    <div style={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      {/* ── 스크롤 중 날짜 오버레이 ── */}
      {scrollDate && (
        <div style={{
          position: 'absolute', top: 10, left: 0, right: 0,
          display: 'flex', justifyContent: 'center', zIndex: 10,
          pointerEvents: 'none',
        }}>
          <div style={{
            background: 'rgba(0,0,0,0.4)', color: '#fff',
            fontSize: 11, fontWeight: 500, padding: '4px 14px',
            borderRadius: 20, backdropFilter: 'blur(4px)',
            whiteSpace: 'nowrap',
          }}>
            {scrollDate}
          </div>
        </div>
      )}

      {/* ── 하단 바로가기 버튼 ── */}
      {!atBottom && (
        <div
          onClick={jumpToBottom}
          style={{
            position: 'absolute', right: 16, bottom: 16, zIndex: 10,
            width: 36, height: 36, borderRadius: '50%',
            background: 'var(--bg-primary)',
            border: '.5px solid var(--border)',
            boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
            cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
            stroke="var(--text-2)" strokeWidth="2.5" strokeLinecap="round">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
          {unreadBelow > 0 && (
            <div style={{
              position: 'absolute', top: -5, right: -5,
              minWidth: 16, height: 16, borderRadius: 8,
              background: 'var(--accent)', color: '#fff',
              fontSize: 9, fontWeight: 700,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              padding: '0 4px', lineHeight: 1,
            }}>
              {unreadBelow > 99 ? '99+' : unreadBelow}
            </div>
          )}
        </div>
      )}

      <div
        ref={containerRef}
        className={`at-msgs${maximized ? ' at-msgs--max' : ''}`}
        style={{
          ...(maximized ? { padding: '20px 32px', gap: 14 } : undefined),
          flex: 1, overflowY: 'auto', minHeight: 0,
        }}>

      {isRequesterPending && (
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
          <span style={{
            fontSize: 11.5, color: 'var(--text-3)', background: 'var(--bg-surface)',
            border: '1px solid var(--border)', borderRadius: 20,
            padding: '5px 14px', lineHeight: 1.6,
          }}>
            <b>{pendingName}</b>님에게 1:1 채팅을 요청했습니다
          </span>
        </div>
      )}

      {q && items.filter(i => i.type !== 'date').length === 0 && (
        <div style={{
          textAlign: 'center', color: 'var(--text-4)',
          fontSize: 12, paddingTop: 40,
        }}>
          "{searchQuery}" 검색 결과가 없습니다
        </div>
      )}

      {items.map(item => {
        if (item.type === 'date')   return <DateSep key={item.key} date={item.date} />
        if (item.type === 'system') return <SystemBadge key={item.key} msg={item.msg} onInviteUser={onInviteUser} />
        const isMatch = q && item.msg.content?.toLowerCase().includes(q)

        return (
          <div
            key={item.key}
            ref={el => { if (el) messageRefs.current[item.msg.id] = el }}
            style={isMatch ? {
              outline: '2px solid var(--accent)',
              outlineOffset: 2, borderRadius: 10, marginBottom: 4,
            } : undefined}>
            <Message
              msg={item.msg}
              isMine={(() => {
                const sid = (item.msg.senderId ?? item.msg.sender_id ?? '').toString().trim()
                const uid = (user?.id ?? '').toString().trim()
                return sid.length > 0 && uid.length > 0 && sid === uid
              })()}
              showSender={isGroup}
              isGlobal={isGlobal}
              prevMsg={item.prev}
              nextMsg={item.next}
              fileGroup={item.fileGroup}
              roomId={currentRoom.id}
              onReact={handleReact}
              onReply={handleReply}
              onJumpToMessage={handleJumpToMessage}
              currentUser={user}
            />
          </div>
        )
      })}

      {typingArr.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 2px', marginTop: 4 }}>
          <div style={{
            display: 'flex', gap: 3, padding: '11px 13px',
            background: 'var(--bg-surface)',
            borderRadius: '4px 12px 12px 12px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
          }}>
            {[0,1,2].map(i => (
              <span key={i} style={{
                width: 6, height: 6, borderRadius: '50%',
                background: 'var(--text-4)', display: 'inline-block',
                animation: 'at-typing 1.1s ease-in-out infinite',
                animationDelay: `${i*0.2}s`,
              }} />
            ))}
          </div>
          {/* [FIX 2026-06-04] "XXX 입력 중..." 문구 제거 + Flutter 동일 모션(투명도 웨이브) */}
          <style>{`@keyframes at-typing{0%,100%{opacity:.3}50%{opacity:.8}}`}</style>
        </div>
      )}

      <div ref={bottomRef} />

      {/* 데스크톱: 메시지 호버 시 액션 보이게 */}
      <style>{`
        .at-msgs > div:hover .at-msg-actions { opacity: 1 !important; }
        /* [NEW 2026-09-13] 이미지 호버 시에만 액션 버튼 노출 */
        .at-imgwrap:hover .at-imgacts { opacity: 1 !important; }
      `}</style>
      </div>
    </div>
  )
}
