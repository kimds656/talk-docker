/**
 * useBreakpoint — 공통 반응형 훅
 *
 * 브레이크포인트
 *   mobile  : ≤ 767px
 *   tablet  : 768px ~ 1023px
 *   desktop : ≥ 1024px
 *
 * 사용법:
 *   import { useBreakpoint } from '../hooks/useBreakpoint'
 *   const { isMobile, isTablet, isDesktop, bp } = useBreakpoint()
 */
import { useState, useEffect } from 'react'

function getBreakpoint(w) {
  if (w <= 767) return 'mobile'
  if (w <= 1023) return 'tablet'
  return 'desktop'
}

export function useBreakpoint() {
  const [bp, setBp] = useState(() => getBreakpoint(window.innerWidth))

  useEffect(() => {
    const mqMobile  = window.matchMedia('(max-width:767px)')
    const mqTablet  = window.matchMedia('(min-width:768px) and (max-width:1023px)')

    const update = () => setBp(getBreakpoint(window.innerWidth))

    mqMobile.addEventListener('change', update)
    mqTablet.addEventListener('change', update)
    return () => {
      mqMobile.removeEventListener('change', update)
      mqTablet.removeEventListener('change', update)
    }
  }, [])

  return {
    bp,
    isMobile:  bp === 'mobile',
    isTablet:  bp === 'tablet',
    isDesktop: bp === 'desktop',
    // 편의 조합
    isMobileOrTablet: bp !== 'desktop',
    isTabletOrDesktop: bp !== 'mobile',
  }
}

/** 훅 없이 현재 브레이크포인트 즉시 조회 (렌더 외부용) */
export function getBp() {
  return getBreakpoint(window.innerWidth)
}
