// 경로: client/src/components/ui/AppDialog.jsx
// 기능: OS 기본 confirm()/alert() 전면 대체 — 앱 디자인의 확인/알림 다이얼로그 (전역 1개)
//
// [NEW 2026-07-12]
//   기존엔 화면마다 window.confirm / alert 을 직접 호출해 브라우저 기본 팝업이 떴다.
//   ("talk.k-fs.co.kr:50443 내용:" 헤더가 붙는 그 창)
//   → App 최상단에 <AppDialogHost /> 를 1회 렌더하고, 어디서든 아래 함수로 호출한다.
//
// 사용:
//   import { appConfirm, appAlert } from '../ui/AppDialog'
//
//   // confirm 대체 (async 함수 안에서)
//   if (!(await appConfirm({
//     title: '채팅방 1개 나가기',
//     message: '채팅방을 나가시겠어요?\n나갈 수 없는 채팅방은 제외됩니다.',
//     confirmLabel: '나가기',
//     danger: true,
//   }))) return
//
//   // alert 대체 (await 불필요 — 그냥 호출하면 됨)
//   appAlert('저장에 실패했습니다.')
//
// 특징
//   · appConfirm → Promise<boolean> (await 필요, 호출부는 async 여야 함)
//   · appAlert   → await 없이 호출 가능 (fire-and-forget)
//   · ESC=취소 / Enter=확인 / 배경 클릭=취소
//   · 앱 모달 테마(친구 추가 모달 규격: radius 14, 버튼 h38/r9, 주버튼 #1e40af)

import { useEffect, useState, useCallback } from 'react'

// ── 전역 브리지 ───────────────────────────────────────────────
let _open = null   // AppDialogHost 가 마운트되면 주입

/** OS confirm 대체 — Promise<boolean> */
export function appConfirm(opts = {}) {
  const o = typeof opts === 'string' ? { message: opts } : opts
  return new Promise((resolve) => {
    if (!_open) { resolve(false); return }   // 호스트 미마운트 → 안전하게 취소 처리
    _open({ type: 'confirm', ...o, _resolve: resolve })
  })
}

/** OS alert 대체 — Promise<void> (await 없이 호출 가능) */
export function appAlert(opts = {}) {
  const o = typeof opts === 'string' ? { message: opts } : opts
  return new Promise((resolve) => {
    if (!_open) { resolve(); return }
    _open({ type: 'alert', ...o, _resolve: resolve })
  })
}

// ── 호스트 (App 최상단에 1회 렌더) ────────────────────────────
export function AppDialogHost() {
  const [state, setState] = useState(null)

  useEffect(() => {
    _open = (s) => setState(s)
    return () => { _open = null }
  }, [])

  const close = useCallback((ok) => {
    setState((cur) => {
      if (cur?._resolve) cur._resolve(cur.type === 'confirm' ? !!ok : undefined)
      return null
    })
  }, [])

  useEffect(() => {
    if (!state) return
    const h = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(false) }
      else if (e.key === 'Enter') { e.preventDefault(); close(true) }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [state, close])

  if (!state) return null

  const {
    type,
    title,
    message = '',
    confirmLabel = '확인',
    cancelLabel = '취소',
    danger = false,
  } = state

  const accent = danger ? '#dc2626' : '#1e40af'

  return (
    <div
      onClick={(e) => { if (e.target === e.currentTarget) close(false) }}
      style={{
        position: 'fixed', inset: 0, zIndex: 10000,
        background: 'rgba(0,0,0,0.5)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      }}>
      <div style={{
        width: '100%', maxWidth: 340, background: 'var(--bg-surface, #fff)',
        borderRadius: 14, boxShadow: '0 20px 50px rgba(0,0,0,0.25)', overflow: 'hidden',
      }}>
        <div style={{ padding: '20px 20px 16px' }}>
          {title && (
            <div style={{
              fontSize: 14.5, fontWeight: 700, color: 'var(--text-1)', marginBottom: 8,
            }}>
              {title}
            </div>
          )}
          <div style={{
            fontSize: 13, lineHeight: 1.7, color: 'var(--text-2)', whiteSpace: 'pre-line',
          }}>
            {message}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, padding: '0 20px 18px' }}>
          {type === 'confirm' && (
            <button onClick={() => close(false)}
              style={{
                flex: 1, height: 38, borderRadius: 9,
                border: '1px solid #d8dee6', background: '#fff',
                color: '#5f6b7a', fontSize: 13, fontWeight: 600,
                cursor: 'pointer', fontFamily: 'inherit',
              }}>
              {cancelLabel}
            </button>
          )}
          <button onClick={() => close(true)} autoFocus
            style={{
              flex: type === 'confirm' ? 2 : 1, height: 38, borderRadius: 9,
              border: 'none', background: accent, color: '#fff',
              fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
            }}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export default AppDialogHost
