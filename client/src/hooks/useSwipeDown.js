/**
 * useSwipeDown — 바텀시트 아래로 스와이프 닫기 훅
 *
 * 사용법:
 *   const { sheetRef, handleStyle } = useSwipeDown({ onClose, threshold: 80 })
 *   <div ref={sheetRef} style={{ ...handleStyle }}>
 *     <div style={{ ...dragHandleStyle }} {...dragHandleProps} />
 *     ...
 *   </div>
 */
import { useRef, useCallback, useEffect } from 'react'

export function useSwipeDown({ onClose, threshold = 80 } = {}) {
  const sheetRef  = useRef(null)
  const startY    = useRef(0)
  const currentY  = useRef(0)
  const dragging  = useRef(false)

  const onTouchStart = useCallback((e) => {
    startY.current  = e.touches[0].clientY
    currentY.current = 0
    dragging.current = true
  }, [])

  const onTouchMove = useCallback((e) => {
    if (!dragging.current) return
    const dy = e.touches[0].clientY - startY.current
    if (dy < 0) return  // 위로 스와이프는 무시
    currentY.current = dy
    if (sheetRef.current) {
      sheetRef.current.style.transform = `translateY(${dy}px)`
      sheetRef.current.style.transition = 'none'
      sheetRef.current.style.opacity    = String(Math.max(0.4, 1 - dy / 300))
    }
  }, [])

  const onTouchEnd = useCallback((e) => {
    if (!dragging.current) return
    dragging.current = false
    const dy = currentY.current
    if (sheetRef.current) {
      sheetRef.current.style.transition = 'transform .25s ease, opacity .25s'
      if (dy >= threshold) {
        // 임계값 초과 → 닫기 애니메이션 후 콜백
        sheetRef.current.style.transform = 'translateY(100%)'
        sheetRef.current.style.opacity   = '0'
        setTimeout(() => { onClose?.() }, 220)
      } else {
        // 임계값 미달 → 원위치
        sheetRef.current.style.transform = 'translateY(0)'
        sheetRef.current.style.opacity   = '1'
      }
    }
  }, [threshold, onClose])

  // 드래그 핸들 props (상단 핸들바에 붙임)
  const dragHandleProps = {
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    style: {
      touchAction: 'none',
      cursor: 'grab',
    }
  }

  return { sheetRef, dragHandleProps }
}
