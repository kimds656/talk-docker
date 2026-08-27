// 경로: client/src/components/ui/MobileSheet.jsx
// 기능: 모바일 바텀시트 래퍼
// - 모바일: 화면 하단에서 슬라이드업, 스와이프 다운으로 닫기
// - 데스크톱: 중앙 정렬 모달 (children style 그대로)
// - 안드 백버튼: Capacitor App.addListener('backButton') 으로 닫기
// 작성일: 2026-04-27

import React, { useEffect, useRef, useState } from 'react'

/**
 * @param {boolean} open
 * @param {() => void} onClose
 * @param {ReactNode} children
 * @param {string} maxWidth - 데스크톱 최대 너비 (default 500)
 * @param {boolean} fullHeight - 모바일에서 100dvh 사용 (default false = 85dvh)
 * @param {number} zIndex - 기본 9000
 */
export default function MobileSheet({
  open,
  onClose,
  children,
  maxWidth = 500,
  fullHeight = false,
  zIndex = 9000,
}) {
  const sheetRef = useRef(null)
  const startYRef = useRef(null)
  const [translateY, setTranslateY] = useState(0)
  const [dragging, setDragging] = useState(false)

  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 767

  // ── ESC + 안드 백버튼 ──
  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape') onClose?.() }
    document.addEventListener('keydown', onKey)

    let backBtnHandle = null
    if (window.Capacitor?.Plugins?.App) {
      window.Capacitor.Plugins.App.addListener('backButton', () => {
        onClose?.()
      }).then(h => { backBtnHandle = h }).catch(() => {})
    }

    return () => {
      document.removeEventListener('keydown', onKey)
      try { backBtnHandle?.remove?.() } catch (_) {}
    }
  }, [open, onClose])

  // ── 스크롤 잠금 ──
  useEffect(() => {
    if (!open) return
    const orig = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = orig }
  }, [open])

  // ── 스와이프 다운 (모바일) ──
  const onTouchStart = (e) => {
    if (!isMobile) return
    startYRef.current = e.touches[0].clientY
    setDragging(true)
  }
  const onTouchMove = (e) => {
    if (!isMobile || startYRef.current == null) return
    const dy = e.touches[0].clientY - startYRef.current
    if (dy > 0) setTranslateY(dy)  // 위로는 안 움직임
  }
  const onTouchEnd = () => {
    if (!isMobile) return
    setDragging(false)
    if (translateY > 100) {  // 100px 이상 끌면 닫기
      onClose?.()
    }
    setTranslateY(0)
    startYRef.current = null
  }

  if (!open) return null

  function handleBackdrop(e) {
    if (e.target === e.currentTarget) onClose?.()
  }

  return (
    <div
      onClick={handleBackdrop}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.45)',
        zIndex,
        display: 'flex',
        alignItems: isMobile ? 'flex-end' : 'center',
        justifyContent: 'center',
        padding: isMobile ? 0 : 20,
        animation: 'mfade .18s ease-out',
      }}>
      <div
        ref={sheetRef}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        style={{
          background: '#fff',
          borderRadius: isMobile ? '16px 16px 0 0' : 16,
          width: '100%',
          maxWidth: isMobile ? '100%' : maxWidth,
          maxHeight: isMobile ? (fullHeight ? '100dvh' : '90dvh') : '85dvh',
          height: isMobile && fullHeight ? '100dvh' : undefined,
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 12px 40px rgba(0,0,0,0.18)',
          overflow: 'hidden',
          transform: dragging ? `translateY(${translateY}px)` : 'translateY(0)',
          transition: dragging ? 'none' : 'transform .18s ease-out',
          // safe-area 하단 패딩 (홈 인디케이터)
          paddingBottom: isMobile ? 'env(safe-area-inset-bottom, 0px)' : 0,
          animation: isMobile ? 'mslide-up .22s ease-out' : 'mfade-in .15s ease-out',
        }}>

        {/* 모바일: 스와이프 핸들 */}
        {isMobile && (
          <div style={{
            display: 'flex',
            justifyContent: 'center',
            paddingTop: 8, paddingBottom: 4,
            flexShrink: 0,
            cursor: 'grab',
          }}>
            <div style={{
              width: 36, height: 4, borderRadius: 2,
              background: '#d1d5db',
            }}/>
          </div>
        )}

        {children}
      </div>

      <style>{`
        @keyframes mfade {
          from { background: rgba(0,0,0,0); }
          to   { background: rgba(0,0,0,0.45); }
        }
        @keyframes mslide-up {
          from { transform: translateY(100%); }
          to   { transform: translateY(0); }
        }
        @keyframes mfade-in {
          from { opacity: 0; transform: scale(0.95); }
          to   { opacity: 1; transform: scale(1); }
        }
      `}</style>
    </div>
  )
}
