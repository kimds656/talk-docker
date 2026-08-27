// 경로: client/src/components/ui/ReactionPicker.jsx
// 기능: 메시지 이모지 반응 선택 UI
//   - 모바일: 메시지 길게 터치 시 하단 시트
//   - 데스크톱: 메시지 호버 시 작은 팝오버
// 사용 위치: MessageList.jsx
//
// Props:
//   message       object     — 메시지 객체 (id, content, senderName, createdAt)
//   onReact       function   — (emoji) => void
//   onReply       function   — () => void
//   onCopy        function   — () => void
//   onPin         function   — () => void  (선택)
//   onDelete      function   — () => void  (선택, 본인 메시지만)
//   onClose       function   — () => void
//   isMobile      boolean    — 화면 크기 (사이즈 다름)
//   isOwner       boolean    — 본인 메시지 여부 (삭제 표시)
//
// 작성일: 2026-04-27

import React from 'react'
import { Reply, Copy, Bell, ExternalLink, Trash2, Plus } from 'lucide-react'

// 자주 쓰는 이모지 5개 (카카오톡 + Slack 표준)
export const QUICK_REACTIONS = ['👍', '✅', '👀', '❤️', '🎉']

// 더보기 이모지 (2단계 표시)
export const ALL_REACTIONS = [
  '👍', '👎', '✅', '❌', '👀', '❤️', '🎉', '🔥',
  '😂', '😮', '😢', '🙏', '💡', '🚀', '⭐', '☕',
]

export default function ReactionPicker({
  message,
  onReact,
  onReply,
  onCopy,
  onPin,
  onDelete,
  onClose,
  isMobile = false,
  isOwner  = false,
}) {
  const [showAll, setShowAll] = React.useState(false)

  // ── 공통: 이모지 + 액션 메뉴 ──
  const content = (
    <>
      {/* 이모지 행 */}
      <div style={{
        display: 'flex',
        gap: 6,
        padding: isMobile ? '8px 0' : '4px',
        marginBottom: isMobile ? 6 : 0,
        justifyContent: showAll ? 'flex-start' : 'space-around',
        flexWrap: showAll ? 'wrap' : 'nowrap',
      }}>
        {(showAll ? ALL_REACTIONS : QUICK_REACTIONS).map(emoji => (
          <button
            key={emoji}
            onClick={() => { onReact(emoji); onClose?.() }}
            style={{
              fontSize: isMobile ? 22 : 18,
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              padding: isMobile ? 4 : 3,
              borderRadius: 6,
              transition: 'transform 0.15s',
              minWidth: isMobile ? 36 : 28,
              minHeight: isMobile ? 36 : 28,
              fontFamily: 'inherit',
            }}
            onMouseEnter={e => e.currentTarget.style.transform = 'scale(1.2)'}
            onMouseLeave={e => e.currentTarget.style.transform = 'scale(1)'}>
            {emoji}
          </button>
        ))}

        {!showAll && (
          <button
            onClick={() => setShowAll(true)}
            style={{
              fontSize: 14,
              border: '0.5px solid #d0daea',
              background: '#fff',
              cursor: 'pointer',
              padding: 4,
              borderRadius: '50%',
              width: isMobile ? 36 : 28,
              height: isMobile ? 36 : 28,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#5a7a9a',
            }}
            title="더보기">
            <Plus size={isMobile ? 16 : 12} />
          </button>
        )}
      </div>

      {/* 액션 메뉴 (모바일에서만 표시 — 데스크톱은 별도 컨텍스트 메뉴 사용) */}
      {isMobile && (
        <div style={{ borderTop: '0.5px solid #eef2f7', paddingTop: 8 }}>
          {[
            { icon: Reply,  label: '답장',     action: onReply,  show: !!onReply },
            { icon: Copy,   label: '복사',     action: onCopy,   show: !!onCopy },
            { icon: Bell,   label: '공지로 등록', action: onPin,    show: !!onPin },
            { icon: ExternalLink, label: '원본 보기', action: () => {
              window.scrollTo({ top: 0, behavior: 'smooth' })
              onClose?.()
            }, show: true },
            { icon: Trash2, label: '삭제',     action: onDelete, show: isOwner && !!onDelete, danger: true },
          ].filter(a => a.show).map((a, i) => (
            <button
              key={i}
              onClick={() => { a.action?.(); onClose?.() }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                width: '100%',
                padding: '11px 8px',
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                fontSize: 13,
                color: a.danger ? '#c93030' : '#1a2a3a',
                fontFamily: 'inherit',
                textAlign: 'left',
              }}
              onMouseEnter={e => e.currentTarget.style.background = '#f5f6f8'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
              <a.icon size={15} color={a.danger ? '#c93030' : '#5a7a9a'} />
              {a.label}
            </button>
          ))}
        </div>
      )}
    </>
  )

  // ── 모바일: 하단 시트 ──
  if (isMobile) {
    return (
      <div
        onClick={onClose}
        style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.45)',
          display: 'flex',
          alignItems: 'flex-end',
          zIndex: 9999,
        }}>
        <div
          onClick={e => e.stopPropagation()}
          style={{
            background: '#fff',
            width: '100%',
            borderRadius: '16px 16px 0 0',
            padding: '12px 16px 22px',
            maxHeight: '70vh',
            overflowY: 'auto',
          }}>
          {/* 그립 핸들 */}
          <div style={{
            width: 36,
            height: 3.5,
            background: '#d0daea',
            borderRadius: 2,
            margin: '0 auto 14px',
          }}/>

          {/* 메시지 미리보기 */}
          <div style={{
            background: '#f0f4fa',
            padding: '8px 10px',
            borderRadius: 8,
            marginBottom: 12,
            maxHeight: 80,
            overflow: 'hidden',
          }}>
            <div style={{ fontSize: 9, color: '#5a7a9a', marginBottom: 2 }}>
              {message?.senderName || ''}
            </div>
            <div style={{
              fontSize: 11,
              color: '#1a2a3a',
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}>
              {message?.content || '(미리보기 없음)'}
            </div>
          </div>

          {content}
        </div>
      </div>
    )
  }

  // ── 데스크톱: 작은 팝오버 (호버 시) ──
  return (
    <div
      onClick={e => e.stopPropagation()}
      style={{
        background: '#fff',
        border: '0.5px solid #d0daea',
        borderRadius: 8,
        boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
        padding: 4,
        display: 'inline-flex',
      }}>
      {content}
    </div>
  )
}
