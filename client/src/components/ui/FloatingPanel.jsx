// 경로: client/src/components/ui/FloatingPanel.jsx
// 기능: 드래그 가능 플로팅 패널
//       - 최소화 시 전역 트레이(useStore.floatingTray)에 칩 등록
//       - 복원 클릭 시 패널 다시 표시
//       - 닫기 시 트레이에서도 제거

import { useRef, useState, useEffect, useCallback, useId } from 'react'
import { X, Minus, Maximize2, ChevronDown, ArrowLeft } from 'lucide-react'
import useStore from '../../store/useStore'

// ── 전역 z-index 카운터 (클릭 시 최상위로) ──────────────
let _zTop = 9100
const nextZ = () => { _zTop += 1; return _zTop }

// ── 반응형 훅 ──────────────────────────────────────────
function useIsMobile() {
  const [v, setV] = useState(() => window.innerWidth <= 767)
  useEffect(() => {
    const mq = window.matchMedia('(max-width:767px)')
    const h = e => setV(e.matches)
    mq.addEventListener('change', h)
    return () => mq.removeEventListener('change', h)
  }, [])
  return v
}

// ── 트레이 바 (App 최상단에서 한 번만 렌더) ──────────────
export function FloatingTray() {
  return null  // [비활성화] 하단 최소화 트레이 제거
}

// ── FloatingPanel ─────────────────────────────────────────
export default function FloatingPanel({
  title,
  icon,
  onClose,
  children,
  defaultWidth  = 720,
  defaultHeight = 560,
  defaultPos    = null,
  minWidth      = 400,
  style         = {},
  headerStyle   = {},
  trayColor     = 'var(--accent)',
  minimizeRef   = null,   // (bool) => void — 외부에서 최소화/복원 제어
  posRef        = null,   // ({x,y}) => void — 외부에서 위치 제어
}) {
  const uid = useId()
  const panelRef = useRef(null)
  const isMobile = useIsMobile()
  const [minimized, setMinimized] = useState(false)
  const [pos, setPos] = useState(null)
  const [myZ, setMyZ] = useState(() => nextZ())
  const bringToFront = useCallback(() => setMyZ(nextZ()), [])
  const dragRef = useRef({ dragging: false, sx: 0, sy: 0, ox: 0, oy: 0 })
  const { addTrayItem, removeTrayItem } = useStore()

  // 외부 ref 연결 — 최소화/위치 제어
  useEffect(() => {
    if (minimizeRef) minimizeRef.current = (v) => {
      setMinimized(prev => {
        if (prev === v) return prev
        if (v) {
          addTrayItem({ id:uid, title, icon,
            color: trayColor.startsWith('var') ? undefined : trayColor,
            onRestore: () => setMinimized(false), onClose: () => onClose?.() })
        } else { removeTrayItem(uid) }
        return v
      })
    }
    if (posRef) posRef.current = (p) => setPos(p)
    return () => {
      if (minimizeRef) minimizeRef.current = null
      if (posRef) posRef.current = null
    }
  }, [minimizeRef, posRef, uid, title, icon, trayColor, addTrayItem, removeTrayItem, onClose])

  useEffect(() => {
    if (defaultPos) { setPos(defaultPos); return }
    // 모든 패널 동일 시작 위치: 채팅영역 좌상단(x=336, y=100)
    const CHAT_AREA_X = 64 + 268 + 4   // 아이콘바 + 목록 + 여백
    const CHAT_AREA_Y = 44 + 56         // 상단바 + 여백
    const x = Math.min(CHAT_AREA_X, Math.max(20, window.innerWidth  - defaultWidth  - 20))
    const y = Math.min(CHAT_AREA_Y, Math.max(20, window.innerHeight - defaultHeight - 20))
    setPos({ x, y })
  }, [])

  // 최소화 토글 — 트레이 등록/해제
  const toggleMinimize = useCallback(() => {
    setMinimized(v => {
      const next = !v
      if (next) {
        addTrayItem({
          id: uid,
          title,
          icon,
          color: trayColor.startsWith('var') ? undefined : trayColor,
          onRestore: () => setMinimized(false),
          onClose:   () => onClose?.(),
        })
      } else {
        removeTrayItem(uid)
      }
      return next
    })
  }, [uid, title, icon, trayColor, addTrayItem, removeTrayItem, onClose])

  const handleClose = useCallback(() => {
    removeTrayItem(uid)
    onClose?.()
  }, [uid, removeTrayItem, onClose])

  /* 드래그 */
  const onMouseDown = useCallback((e) => {
    if (e.target.closest('button')) return
    e.preventDefault()
    const panel = panelRef.current; if (!panel) return
    dragRef.current = { dragging:true, sx:e.clientX, sy:e.clientY, ox:panel.offsetLeft, oy:panel.offsetTop }
    const onMove = (e) => {
      if (!dragRef.current.dragging) return
      const dx = e.clientX - dragRef.current.sx, dy = e.clientY - dragRef.current.sy
      dragRef.current.sx = e.clientX; dragRef.current.sy = e.clientY
      const nx = Math.max(0, Math.min(panel.offsetLeft + dx, window.innerWidth  - panel.offsetWidth))
      const ny = Math.max(0, Math.min(panel.offsetTop  + dy, window.innerHeight - 60))
      setPos({ x: nx, y: ny })
    }
    const onUp = () => { dragRef.current.dragging = false; document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp) }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }, [])

  const onTouchStart = useCallback((e) => {
    if (e.target.closest('button')) return
    const t = e.touches[0]; const panel = panelRef.current; if (!panel) return
    dragRef.current = { dragging:true, sx:t.clientX, sy:t.clientY, ox:panel.offsetLeft, oy:panel.offsetTop }
    const onMove = (e) => {
      if (!dragRef.current.dragging) return
      const tc = e.touches[0]
      const dx = tc.clientX - dragRef.current.sx, dy = tc.clientY - dragRef.current.sy
      dragRef.current.sx = tc.clientX; dragRef.current.sy = tc.clientY
      const nx = Math.max(0, Math.min(panel.offsetLeft + dx, window.innerWidth  - panel.offsetWidth))
      const ny = Math.max(0, Math.min(panel.offsetTop  + dy, window.innerHeight - 60))
      setPos({ x: nx, y: ny })
    }
    const onUp = () => { dragRef.current.dragging = false; document.removeEventListener('touchmove', onMove); document.removeEventListener('touchend', onUp) }
    document.addEventListener('touchmove', onMove, { passive:false })
    document.addEventListener('touchend', onUp)
  }, [])

  if (!pos && !isMobile) return null

  // ── 모바일: 전체화면 모달 ───────────────────────────────
  if (isMobile) {
    return (
      <>
        {/* 백드롭 — 하단 탭바 영역 제외 (탭바 항상 보이게) */}
        <div onClick={handleClose}
          style={{
            position:'fixed', left:0, right:0, top:0,
            bottom: 'calc(54px + env(safe-area-inset-bottom, 0px))',
            background:'rgba(0,0,0,0.45)',
            zIndex: myZ - 1,
          }}/>
        <div
          ref={panelRef}
          data-floating-panel
          onClick={bringToFront}
          style={{
            position: 'fixed', left:0, right:0,
            // [v2 모바일] 하단 탭바(54px+safe-area) 위로 띄움
            bottom: 'calc(54px + env(safe-area-inset-bottom, 0px))',
            height: minimized ? 52 : 'calc(100dvh - 48px - 54px - env(safe-area-inset-bottom, 0px))',
            zIndex: myZ,
            background: 'var(--bg-surface)',
            borderRadius: '16px 16px 0 0',
            border: '.5px solid var(--border-s)',
            boxShadow: '0 -4px 24px rgba(0,0,0,0.22)',
            display: 'flex', flexDirection: 'column',
            overflow: 'hidden',
            transition: 'height .22s ease',
            ...style,
          }}>
          {/* [v2 모바일] 카톡식 헤더 — 좌: 뒤로가기 / 가운데: 제목 / 우: 접기 */}
          <div style={{
            height: 48, background: 'var(--header-bg)',
            borderBottom: minimized ? 'none' : '.5px solid var(--header-border)',
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '0 8px 0 4px', flexShrink: 0, userSelect: 'none',
            ...headerStyle,
          }}>
            {/* 좌측 ← 뒤로가기 */}
            <button onClick={handleClose} title="뒤로"
              style={{
                width: 40, height: 40, borderRadius: 10, border: 'none',
                background: 'transparent', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: 'var(--header-text)', flexShrink: 0,
                WebkitTapHighlightColor: 'transparent',
              }}>
              <ArrowLeft size={20} strokeWidth={2.4}/>
            </button>
            {/* 가운데: 아이콘 + 제목 */}
            {icon && (
              <span style={{ color:'var(--accent)', display:'flex', alignItems:'center', flexShrink:0 }}>
                {icon}
              </span>
            )}
            <span style={{
              flex:1, fontSize:15, fontWeight:600, color:'var(--header-text)',
              overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
            }}>
              {title}
            </span>
            {/* [FIX] 접기 버튼 제거 — 불필요한 최소화 기능 */}
          </div>
          {!minimized && (
            <div style={{ flex:1, overflow:'hidden', display:'flex', flexDirection:'column' }}>
              {children}
            </div>
          )}
        </div>
      </>
    )
  }

  // ── 데스크탑: 플로팅 창 (기존 동작) ───────────────────
  return (
    <div
      ref={panelRef}
      data-floating-panel
      onClick={bringToFront}
      style={{
        position: 'fixed',
        left: pos.x, top: pos.y,
        width: defaultWidth,
        height: minimized ? 46 : defaultHeight,
        minWidth,
        zIndex: myZ,
        background: 'var(--bg-surface)',
        borderRadius: 14,
        border: '.5px solid var(--border-s)',
        boxShadow: '0 8px 40px rgba(0,0,0,0.18)',
        display: 'flex', flexDirection: 'column',
        overflow: 'hidden',
        transition: 'height .18s ease',
        ...style,
      }}>

      <div
        onMouseDown={onMouseDown}
        onTouchStart={onTouchStart}
        style={{
          height: 46,
          background: 'var(--header-bg)',
          borderBottom: minimized ? 'none' : '.5px solid var(--header-border)',
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '0 14px', cursor: 'grab',
          flexShrink: 0, userSelect: 'none',
          ...headerStyle,
        }}>
        {icon && <span style={{ color:'var(--accent)', display:'flex', alignItems:'center', flexShrink:0 }}>{icon}</span>}
        <span style={{ flex:1, fontSize:13.5, fontWeight:700, color:'var(--header-text)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
          {title}
        </span>
        <div style={{ display:'flex', gap:4, flexShrink:0 }}>
          {/* [FIX] 최소화 버튼 제거 */}
          <button onClick={handleClose} title="닫기"
            style={{ width:26, height:26, borderRadius:7, border:'none', background:'var(--search-bg)', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', color:'var(--text-3)' }}
            onMouseEnter={e => { e.currentTarget.style.background='#fee2e2'; e.currentTarget.style.color='#dc2626' }}
            onMouseLeave={e => { e.currentTarget.style.background='var(--search-bg)'; e.currentTarget.style.color='var(--text-3)' }}>
            <X size={13}/>
          </button>
        </div>
      </div>

      {!minimized && (
        <div style={{ flex:1, overflow:'hidden', display:'flex', flexDirection:'column' }}>
          {children}
        </div>
      )}
    </div>
  )
}