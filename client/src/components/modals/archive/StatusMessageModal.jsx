// 경로: client/src/components/modals/StatusMessageModal.jsx
// 기능: 상태 메시지 설정 (환경설정에서 분리됨)
// 진입: 사이드바 프로필 클릭 → 팝업 메뉴 → "상태 메시지"
//
// [FIX 2026-04-28] 위치 일관성 — 환경설정·공지사항·차단목록과 동일한 좌상단 popupPos
//   기존: MobileSheet → 데스크톱 가운데 정렬 (다른 모달과 위치 불일치, Image 우하단처럼 보임)
//   변경: FloatingPanel + popupPos() → 사이드바 옆 우상단 (= 환경설정과 같은 위치)

import React, { useState, useMemo } from 'react'
import { MessageCircle } from 'lucide-react'
import useStore from '../../store/useStore'
import { QUICK_STATUS_PRESETS } from '../ui/StatusMessageBadge'
import FloatingPanel from '../ui/FloatingPanel'

// ── 팝업 위치: 사이드바(76+280) + PAD(12) 우측, 툴바(48) 아래 ──
//   ChatPage.jsx 의 popupPos() 와 동일 — 환경설정 / 공지사항 / 도움말 / 차단목록과 같은 위치
function popupPos() {
  const SIDEBAR_W = 76 + 280
  const TOOLBAR_H = 48
  const PAD       = 12
  return { x: SIDEBAR_W + PAD, y: TOOLBAR_H }
}

const isMobileFn = () =>
  typeof window !== 'undefined' && window.innerWidth <= 767

// 자동 해제 옵션 (시간)
const DURATION_OPTIONS = [
  { label: '30분 후',     hours: 0.5 },
  { label: '1시간 후',    hours: 1 },
  { label: '2시간 후',    hours: 2 },
  { label: '4시간 후',    hours: 4 },
  { label: '오늘 하루',   hours: 8 },
  { label: '해제 안 함',  hours: null },
]

// 만료까지 남은 시간 포맷
function formatRemaining(until) {
  if (!until) return ''
  const ms = new Date(until) - new Date()
  if (ms <= 0) return '만료됨'
  const minutes = Math.floor(ms / 60000)
  if (minutes < 60) return `${minutes}분 후 해제`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}시간 후 해제`
  return `${Math.floor(hours / 24)}일 후 해제`
}

export default function StatusMessageModal({ open, onClose }) {
  const user = useStore(s => s.user)
  const setUser = useStore(s => s.setUser)

  const [customText, setCustomText] = useState('')
  const [durationHours, setDurationHours] = useState(1)
  const [saving, setSaving] = useState(false)

  const currentMessage = user?.statusMessage || user?.status_message || ''
  const currentEmoji = user?.statusEmoji || user?.status_emoji || ''
  const currentUntil = user?.statusUntil || user?.status_until || null
  const hasCurrent = !!currentMessage

  const remaining = useMemo(() => formatRemaining(currentUntil), [currentUntil])

  // 상태 설정 (preset 또는 직접입력)
  async function setStatus(message, emoji, hours) {
    if (saving) return
    setSaving(true)
    try {
      const until = hours
        ? new Date(Date.now() + hours * 3600000).toISOString()
        : null
      // [FIX 2026-04-27] statusAPI 미정의 → 직접 fetch
      const r = await fetch('/talk/api/users/me/status', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('at_token') || ''}`,
        },
        body: JSON.stringify({
          message: message || null,
          emoji: emoji || null,
          until: until,
        }),
      })
      if (!r.ok) {
        const err = await r.json().catch(() => ({}))
        throw new Error(err.error || `HTTP ${r.status}`)
      }
      // 로컬 user 갱신 (즉시 UI 반영)
      setUser({
        statusMessage: message || null,
        statusEmoji: emoji || null,
        statusUntil: until,
      })
      onClose?.()
    } catch (e) {
      console.error('[status] update fail', e)
      window.alert('상태 변경 실패: ' + (e?.message || ''))
    } finally {
      setSaving(false)
    }
  }

  // 상태 해제
  async function clearStatus() {
    await setStatus(null, null, null)
  }

  // 직접 입력 저장
  async function saveCustom() {
    const text = customText.trim()
    if (!text) return
    await setStatus(text, null, durationHours)
    setCustomText('')
  }

  // 빠른 설정 클릭
  async function pickPreset(preset) {
    if (!preset.message) {
      // 상태 해제 프리셋
      await clearStatus()
    } else {
      await setStatus(preset.message, preset.emoji, preset.hours)
    }
  }

  if (!open) return null

  const isMobile = isMobileFn()

  return (
    <FloatingPanel
      title="상태 메시지"
      icon={<MessageCircle size={15}/>}
      onClose={onClose}
      defaultWidth={isMobile ? window.innerWidth : 460}
      defaultHeight={isMobile ? window.innerHeight : 480}
      defaultPos={isMobile ? { x: 0, y: 0 } : popupPos()}
      trayColor="#854f0b"
    >
      {/* 본문 — FloatingPanel 이 헤더 자동 제공 */}
      <div style={{
        flex: 1,
        overflowY: 'auto',
        padding: 18,
        background: '#fff',
        height: '100%',
      }}>

        {/* 현재 상태 */}
        {hasCurrent && (
          <div style={{
            background: '#faeeda',
            border: '0.5px solid #ebd09a',
            padding: '10px 11px',
            borderRadius: 8,
            marginBottom: 14,
            display: 'flex',
            alignItems: 'center',
            gap: 9,
          }}>
            {currentEmoji && (
              <span style={{ fontSize: 22, lineHeight: 1 }}>{currentEmoji}</span>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, color: '#854f0b', fontWeight: 500 }}>
                {currentMessage}
              </div>
              {remaining && (
                <div style={{ fontSize: 12, color: '#ba7517', marginTop: 2 }}>
                  {remaining}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={clearStatus}
              disabled={saving}
              style={{
                fontSize: 12,
                color: '#993556',
                background: '#fff',
                border: '0.5px solid #f4c0d1',
                padding: '6px 12px',
                borderRadius: 6,
                cursor: saving ? 'default' : 'pointer',
                fontFamily: 'inherit',
              }}>
              해제
            </button>
          </div>
        )}

        {/* 빠른 설정 */}
        <div style={{ fontSize: 13, color: '#5a7a9a', marginBottom: 8, fontWeight: 500 }}>
          빠른 설정
        </div>
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 14 }}>
          {QUICK_STATUS_PRESETS.filter(p => p.message).map((preset, i) => {
            const isCurrent = preset.message === currentMessage
            return (
              <button
                key={i}
                type="button"
                disabled={saving}
                onClick={() => pickPreset(preset)}
                style={{
                  padding: '8px 13px',
                  border: isCurrent
                    ? '1px solid #ba7517'
                    : '0.5px solid #d0daea',
                  borderRadius: 16,
                  background: isCurrent ? '#faeeda' : '#fff',
                  color: isCurrent ? '#854f0b' : '#1a2a3a',
                  fontWeight: isCurrent ? 500 : 400,
                  fontSize: 13,
                  fontFamily: 'inherit',
                  cursor: saving ? 'default' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                }}>
                {preset.emoji && <span>{preset.emoji}</span>}
                <span>{preset.message}</span>
              </button>
            )
          })}
        </div>

        {/* 직접 입력 */}
        <div style={{ fontSize: 13, color: '#5a7a9a', marginBottom: 7, fontWeight: 500 }}>
          직접 입력
        </div>
        <input
          type="text"
          value={customText}
          onChange={e => setCustomText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); saveCustom() }
          }}
          placeholder="80자 이내"
          maxLength={80}
          disabled={saving}
          style={{
            width: '100%',
            padding: '10px 12px',
            border: '0.5px solid #d0daea',
            borderRadius: 8,
            fontSize: 13,
            fontFamily: 'inherit',
            boxSizing: 'border-box',
            marginBottom: 10,
          }}
        />

        {/* 자동 해제 + 저장 버튼 */}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: '#5a7a9a', flexShrink: 0 }}>자동 해제</span>
          <select
            value={durationHours === null ? 'null' : String(durationHours)}
            onChange={e => {
              const v = e.target.value
              setDurationHours(v === 'null' ? null : Number(v))
            }}
            disabled={saving}
            style={{
              flex: 1,
              padding: '8px 10px',
              border: '0.5px solid #d0daea',
              borderRadius: 7,
              fontSize: 13,
              fontFamily: 'inherit',
              background: '#fff',
            }}>
            {DURATION_OPTIONS.map((opt, i) => (
              <option key={i} value={opt.hours === null ? 'null' : String(opt.hours)}>
                {opt.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={saveCustom}
            disabled={saving || !customText.trim()}
            style={{
              padding: '9px 16px',
              background: customText.trim() ? '#185fa5' : '#d0daea',
              color: '#fff',
              border: 'none',
              borderRadius: 7,
              fontSize: 13,
              fontWeight: 500,
              fontFamily: 'inherit',
              cursor: customText.trim() && !saving ? 'pointer' : 'default',
              flexShrink: 0,
            }}>
            저장
          </button>
        </div>

      </div>
    </FloatingPanel>
  )
}
