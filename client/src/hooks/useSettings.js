// 경로: client/src/hooks/useSettings.js
// 수정: 2026-05-17 [TEXT-SCALE] fontSize 4단계 (작게/보통/크게/아주크게) + 배율 시스템
//        모바일과 동일한 5단계 사용자 경험. CSS 변수 --text-scale 로 모든 채팅 텍스트가 자동 반영.

import { useState, useEffect, useCallback } from 'react'

const KEY = 'at_settings'

// [NEW 2026-05-17] 글자 크기 4단계 배율 — 모바일 앱과 동일
//   기존 sm/md/lg 3단계 (13/15/17px 절대값) → 배율 시스템
//   기존값 호환: 'sm' → 'small', 'md' → 'normal', 'lg' → 'large'
export const TEXT_SCALES = {
  small:  0.85,
  normal: 1.0,
  large:  1.2,
  xlarge: 1.4,
}

export const TEXT_SCALE_LABELS = {
  small:  '작게',
  normal: '보통',
  large:  '크게',
  xlarge: '아주 크게',
}

export const DEFAULTS = {
  theme:          'dark',
  colorTheme:     'navy', // [FIX 2026-07-05] 원래 배경색 = navy(#1A2236). 테마 7종 유지, 기본만 navy
  fontSize:       'normal',     // [CHANGED] small | normal | large | xlarge
  density:        'normal',
  enterSend:      true,
  imgPreview:     true,
  soundOn:        true,
  pushOn:         true,
  messageNotify:  true,
  noteNotify:     true,
  inviteNotify:   true,
  approvalNotify: true,
}

// [NEW] 구 버전 fontSize 값 마이그레이션
function migrateFontSize(v) {
  if (v in TEXT_SCALES) return v
  // 구 값: sm/md/lg
  if (v === 'sm') return 'small'
  if (v === 'md') return 'normal'
  if (v === 'lg') return 'large'
  return 'normal'
}

// [THEME 2026-07-05] 테마 3종(navy·forest·ochre)으로 정리 — 제거된 테마는 색 계열이 가까운 쪽으로.
//   erp(ERP 전용 라이트 테마)는 그대로 유지.
function migrateColorTheme(v) {
  if (!v) return DEFAULTS.colorTheme
  const KEEP = new Set(['navy', 'forest', 'ochre', 'erp'])
  if (KEEP.has(v)) return v
  const map = {
    'slack-aubergine': 'ochre',
    'deep-purple':     'ochre',
    'slack-ocean':     'navy',
    'slack-original':  'navy',
    'blue-dark':       'navy',
    'charcoal':        'navy',
    'charcoal-dark':   'navy',
    'slate':           'navy',
  }
  return map[v] || 'navy'
}

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}')
    return {
      ...DEFAULTS,
      ...raw,
      fontSize: migrateFontSize(raw.fontSize || DEFAULTS.fontSize),
      colorTheme: migrateColorTheme(raw.colorTheme),
    }
  } catch {
    return { ...DEFAULTS }
  }
}

function applyAll(s) {
  const root = document.documentElement
  /* [THEME 2026-05-20] colorTheme → data-theme 속성으로 CSS 변수 전환
     slack-original | slack-aubergine | slack-ocean | navy | charcoal-dark | deep-purple | charcoal | slate | erp */
  root.setAttribute('data-theme', s.colorTheme || 'navy')
  root.classList.toggle('at-light', s.theme === 'light')

  /* [CHANGED 2026-05-17] 절대값(px) 대신 배율을 CSS 변수로 — 모든 채팅 텍스트 자동 반영 */
  const scale = TEXT_SCALES[s.fontSize] || 1.0
  root.style.setProperty('--text-scale', scale)
  /* 기존 절대값도 호환 유지 (--app-font-size 사용처가 있을 수 있음) */
  root.style.setProperty('--app-font-size', `${Math.round(15 * scale)}px`)

  /* [FIX 2026-07-03] 채팅 간격(밀도) — .at-msgs 의 flex gap 으로 실제 반영.
     .at-msgs 기본 gap 이 12px 이므로 normal=12px 로 맞춰 기존 룩 유지, 촘촘/여유로 조정. */
  root.style.setProperty('--msg-gap',
    { compact: '4px', normal: '12px', comfortable: '22px' }[s.density] || '12px')
}

export function useSettings() {
  const [settings, setSettings] = useState(load)

  // 첫 마운트 시 적용
  useEffect(() => { applyAll(settings) }, [])

  const update = useCallback((patch) => {
    setSettings(prev => {
      const next = { ...prev, ...patch }
      localStorage.setItem(KEY, JSON.stringify(next))
      applyAll(next)
      return next
    })
  }, [])

  return { settings, update }
}
