// 경로: client/src/components/ui/StatusMessageBadge.jsx
// 기능: 상태 메시지 표시 (이모지 + 텍스트)
// 사용 위치: Sidebar 채팅방 목록, ChatPage 헤더, 프로필 카드, 멤버 패널
//
// Props:
//   user.statusMessage  string  — 상태 텍스트 (~80자)
//   user.statusEmoji    string  — 이모지 (선택)
//   user.statusUntil    string  — 자동 만료 시각 (선택)
//   variant             string  — 'inline' | 'card' | 'compact' (기본: inline)
//   maxWidth            number  — 텍스트 최대 너비 (기본: 200)
//
// 작성일: 2026-04-27

import React from 'react'

// 상태 만료 여부 판단
function isExpired(statusUntil) {
  if (!statusUntil) return false
  return new Date(statusUntil) < new Date()
}

// 만료까지 남은 시간 (간단 포맷)
function formatRemaining(statusUntil) {
  if (!statusUntil) return ''
  const ms = new Date(statusUntil) - new Date()
  if (ms <= 0) return ''
  const minutes = Math.floor(ms / 60000)
  if (minutes < 60) return `${minutes}분 후 복귀`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}시간 후 복귀`
  const days = Math.floor(hours / 24)
  return `${days}일 후 복귀`
}

export default function StatusMessageBadge({
  user,
  variant = 'inline',
  maxWidth = 200,
}) {
  if (!user) return null
  const { statusMessage, statusEmoji, statusUntil } = user
  if (!statusMessage && !statusEmoji) return null
  if (isExpired(statusUntil)) return null

  const remaining = formatRemaining(statusUntil)

  // ── compact: 12px, 한 줄, 말줄임 (Sidebar 채팅방 목록용) ──
  if (variant === 'compact') {
    return (
      <span style={{
        fontSize: 11,
        color: '#ba7517',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        maxWidth,
        display: 'inline-block',
      }}>
        {statusEmoji && <span style={{ marginRight: 3 }}>{statusEmoji}</span>}
        {statusMessage}
      </span>
    )
  }

  // ── card: 헤더 박스 형태 (프로필 카드용) ──
  if (variant === 'card') {
    return (
      <div style={{
        background: '#fff5e6',
        border: '0.5px solid #f0e0c0',
        padding: '8px 10px',
        borderRadius: 8,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
      }}>
        {statusEmoji && (
          <span style={{ fontSize: 16, lineHeight: 1 }}>{statusEmoji}</span>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 11, color: '#854f0b', fontWeight: 500 }}>
            {statusMessage}
          </div>
          {remaining && (
            <div style={{ fontSize: 9, color: '#ba7517', marginTop: 1 }}>
              {remaining}
            </div>
          )}
        </div>
      </div>
    )
  }

  // ── inline (기본): 한 줄, 작은 글씨 (이름 옆) ──
  return (
    <span style={{
      fontSize: 11,
      color: '#ba7517',
      display: 'inline-flex',
      alignItems: 'center',
      gap: 3,
      maxWidth,
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    }}>
      {statusEmoji && <span>{statusEmoji}</span>}
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {statusMessage}
      </span>
    </span>
  )
}

// ── Quick Set 프리셋 (상태 변경 모달에서 사용) ──
export const QUICK_STATUS_PRESETS = [
  { emoji: '🚗', message: '외근 중',  hours: 2 },
  { emoji: '☕', message: '미팅 중',  hours: 1 },
  { emoji: '🍽️', message: '식사 중',  hours: 1 },
  { emoji: '🎯', message: '집중 모드', hours: 2 },
  { emoji: '🏝️', message: '휴가 중',  hours: 24 },
  { emoji: '💼', message: '업무 중',  hours: null },
  { emoji: '🏠', message: '재택 근무', hours: 8 },
  { emoji: null, message: '',         hours: null },  // 상태 해제
]
