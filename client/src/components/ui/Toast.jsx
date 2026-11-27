import { createContext, useContext, useState, useCallback } from 'react'

const ToastCtx = createContext(null)

const STYLES = {
  success: { bg:'#ecfdf5', border:'#6ee7b7', icon:'#059669', text:'#065f46' },
  error:   { bg:'#fff1f2', border:'#fca5a5', icon:'#dc2626', text:'#991b1b' },
  info:    { bg:'#eff6ff', border:'#93c5fd', icon:'#2563eb', text:'#1e40af' },
  warning: { bg:'#fffbeb', border:'#fcd34d', icon:'#d97706', text:'#92400e' },
}

const ICONS = {
  success: (color) => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round">
      <polyline points="20 6 9 17 4 12"/>
    </svg>
  ),
  error: (color) => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round">
      <circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>
    </svg>
  ),
  info: (color) => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round">
      <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
    </svg>
  ),
  warning: (color) => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round">
      <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/>
      <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
    </svg>
  ),
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])

  const toast = useCallback((msg, type = 'info', action = null) => {
    const id = Date.now()
    setToasts(p => [...p, { id, msg, type, action }])
    const duration = action ? 6000 : 3500  // action 있으면 6초
    setTimeout(() => setToasts(p => p.filter(t => t.id !== id)), duration)
  }, [])

  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div style={{
        // [FIX 2026-09-13] 이미지 미리보기 라이트박스(z-index:99999) 위에 보이도록 상향.
        //   기존 9999 는 라이트박스에 가려 '이미지를 복사했습니다' 토스트가 안 보였다.
        position:'fixed', bottom:24, right:24, zIndex:100000,
        display:'flex', flexDirection:'column', gap:8, alignItems:'flex-end',
        pointerEvents:'none',
      }}>
        {toasts.map(t => {
          const s = STYLES[t.type] || STYLES.info
          const icon = (ICONS[t.type] || ICONS.info)(s.icon)
          return (
            <div key={t.id} style={{
              display:'flex', alignItems:'center', gap:10,
              padding:'11px 16px 11px 14px',
              background: s.bg,
              border: `1.5px solid ${s.border}`,
              borderRadius: 10,
              boxShadow: '0 4px 16px rgba(0,0,0,0.10)',
              maxWidth: 340,
              minWidth: 200,
              pointerEvents: 'auto',
              animation: 'at-toast-in .2s ease',
            }}>
              <span style={{ flexShrink:0 }}>{icon}</span>
              <span style={{ fontSize:13, fontWeight:600, color:s.text, flex:1, lineHeight:1.5 }}>
                {t.msg}
              </span>
              {t.action && (
                <button
                  onClick={() => {
                    t.action.onClick?.()
                    setToasts(p => p.filter(x => x.id !== t.id))
                  }}
                  style={{ border:`1px solid ${s.border}`, background:'none', cursor:'pointer',
                    padding:'3px 10px', borderRadius:6, fontSize:11.5, fontWeight:600,
                    color:s.icon, flexShrink:0, whiteSpace:'nowrap' }}>
                  {t.action.label}
                </button>
              )}
              <button
                onClick={() => setToasts(p => p.filter(x => x.id !== t.id))}
                style={{ border:'none', background:'none', cursor:'pointer', padding:2,
                  color:s.icon, opacity:0.6, flexShrink:0, display:'flex', lineHeight:1 }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
          )
        })}
      </div>
      <style>{`
        @keyframes at-toast-in {
          from { opacity:0; transform:translateY(8px) scale(.97); }
          to   { opacity:1; transform:translateY(0)  scale(1); }
        }
      `}</style>
    </ToastCtx.Provider>
  )
}

export const useToast = () => useContext(ToastCtx)
