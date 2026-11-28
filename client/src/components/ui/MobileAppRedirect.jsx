// 경로: client/src/components/ui/MobileAppRedirect.jsx
// 기능: 모바일 브라우저로 1회 초대 링크 진입 시 앱 사용 안내 (Phase 2)
//
// 동작:
//   1. 모바일 UA 감지 + 1회 초대 링크 경로(/invite/...)에 들어왔을 때만 노출
//      — 사내 사용자가 들어오는 방 URL(/chat/r/...)은 옵션 1 결정으로 제거됨.
//        사내 멤버 초대는 talk 앱 안에서 '멤버 초대'로 일원화.
//   2. talk 모바일 앱 내부 WebView 에서 열린 게 아닐 때만 (UserAgent 에 'AssetTalk/' 없을 때)
//   3. 사용자별 최초 1회는 모달 시트, 이후엔 상단 슬림 배너 (sessionStorage 로 기억)
//   4. 시트의 "앱으로 열기" 버튼:
//        - 같은 URL 을 재호출 → Universal Link / App Link 가 설정되어 있으면 OS 가 앱으로 가로챔
//        - 1.5 초 안에 visibility 가 바뀌지 않으면 (앱이 안 열렸으면) 스토어로 fallback
//   5. "브라우저로 계속" 버튼: 시트 닫고 sessionStorage 마킹
//
// App.jsx 의 <BrowserRouter> 안 어디든 한 번 마운트하면 됨:
//   <MobileAppRedirect />

import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { appConfirm } from './AppDialog'

/* ── 스토어 URL ─────────────────────────────────────────────── */
// [CHANGE 2026-09-01] 실제 배포 주소 반영 (HelpModal.jsx QRSection 과 동일하게 유지)
//   - Android 패키지명 정정: com.kfs.assettalk → com.kfs.assettalk.app
//   - iOS: Unlisted App Distribution 도 App Store 정식 등록 상태이므로 표준 URL 사용
const PLAY_STORE_URL  = 'https://play.google.com/store/apps/details?id=com.kfs.assettalk.app'
const APP_STORE_URL   = 'https://apps.apple.com/app/id6777901864'

/* ── UA / 환경 감지 ────────────────────────────────────────── */
function detectEnv() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  return {
    isIOS:     /iPhone|iPad|iPod/i.test(ua),
    isAndroid: /Android/i.test(ua),
    isMobile:  /iPhone|iPad|iPod|Android/i.test(ua),
    inApp:     /AssetTalk\//i.test(ua),  // 모바일 앱 WebView (Flutter dio 헤더로 마킹)
    inKakao:   /KAKAOTALK/i.test(ua),    // 카카오톡 인앱 브라우저
    inLine:    /Line\//i.test(ua),       // 라인 인앱 브라우저
  }
}

/* ── 어느 경로가 딥링크 가능한가? ─────────────────────────── */
// [2026-05-17 옵션1] '/chat/r/...' 방 URL 경로 제거.
//   사내 사용자 초대는 talk 안에서 '멤버 초대'로 일원화 → 웹에서 방 URL 인터스티셜 불필요.
//   외부 사용자 1회 초대 링크만 앱 전환 안내.
function isDeepLinkable(pathname) {
  return /^\/invite\/[\w-]+/.test(pathname)
}

/* ── 본 컴포넌트 ──────────────────────────────────────────── */
export default function MobileAppRedirect() {
  const location = useLocation()
  const env = detectEnv()
  const [mode, setMode] = useState('hidden')  // 'hidden' | 'sheet' | 'banner'

  useEffect(() => {
    // 1. 표시 조건 검사
    if (!env.isMobile)         return setMode('hidden')
    if (env.inApp)             return setMode('hidden')  // 앱 안에서 열린 거니까 안내 불필요
    if (!isDeepLinkable(location.pathname)) return setMode('hidden')

    // 2. 사용자가 "브라우저로 계속" 선택한 적 있나? (탭 세션 동안 유지)
    const skipped = sessionStorage.getItem('talk:skipMobileAppPrompt') === '1'
    if (skipped) return setMode('banner')   // 작은 배너만

    // 3. 이번 탭에서 시트를 이미 띄운 적 있나?
    const seen = sessionStorage.getItem('talk:mobileSheetSeen') === '1'
    if (seen) return setMode('banner')

    // 4. 처음 진입 — 시트 표시
    setMode('sheet')
    sessionStorage.setItem('talk:mobileSheetSeen', '1')
  }, [location.pathname, env.isMobile, env.inApp])

  /* ── 앱으로 열기 시도 ──────────────────────────────────── */
  const tryOpenApp = () => {
    const currentUrl = window.location.href
    const storeUrl   = env.isIOS ? APP_STORE_URL : PLAY_STORE_URL
    let didHide = false
    const onVis = () => { if (document.hidden) didHide = true }
    document.addEventListener('visibilitychange', onVis)

    // 같은 URL 재호출 — Universal/App Link 가 설정되어 있으면 OS 가 앱으로 가로챔
    // 카카오톡 인앱브라우저에서는 https 재호출 트릭이 안 통하니 안내만 (별도 처리)
    if (env.inKakao || env.inLine) {
      // 인앱브라우저에서는 외부 브라우저 열도록 안내
      alert('상단 우측 메뉴에서 "다른 브라우저로 열기" 를 선택하면 앱으로 진입할 수 있어요.')
      document.removeEventListener('visibilitychange', onVis)
      return
    }

    window.location.href = currentUrl

    // 1.5 초 안에 visibility 가 hidden 으로 바뀌지 않으면 = 앱 미설치
    setTimeout(async () => {
      document.removeEventListener('visibilitychange', onVis)
      if (!didHide) {
        // 스토어로 이동 (사용자 의사 확인) — 브라우저 기본 confirm 대신 앱 팝업
        if (await appConfirm({ message: 'talk 앱이 설치되어 있지 않은 것 같아요.\n앱 스토어로 이동할까요?', confirmLabel: '이동' })) {
          window.location.href = storeUrl
        }
      }
    }, 1500)
  }

  const dismiss = (permanent = false) => {
    setMode('banner')
    if (permanent) sessionStorage.setItem('talk:skipMobileAppPrompt', '1')
  }

  /* ── 렌더링 ───────────────────────────────────────────── */
  if (mode === 'hidden') return null

  if (mode === 'sheet') {
    return <Sheet onOpen={tryOpenApp} onContinue={() => dismiss(true)} env={env} />
  }
  return <Banner onOpen={tryOpenApp} env={env} />
}

/* ════════════════════════════════════════════════════════════
   하단 시트 — 처음 진입 시 1회 노출
   ════════════════════════════════════════════════════════════ */
function Sheet({ onOpen, onContinue, env }) {
  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 9999,
        background: 'rgba(15, 23, 42, 0.55)',
        display: 'flex', alignItems: 'flex-end',
        animation: 'tk-fade-in 200ms ease',
      }}
      onClick={onContinue}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%', background: '#fff',
          borderRadius: '18px 18px 0 0',
          padding: '20px 20px 28px',
          animation: 'tk-slide-up 280ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {/* 핸들 */}
        <div style={{
          width: 40, height: 4, borderRadius: 2,
          background: '#E5E8EB', margin: '0 auto 16px',
        }} />

        {/* 아이콘 + 타이틀 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <div style={{
            width: 44, height: 44, borderRadius: 12,
            background: 'linear-gradient(135deg, #185FA5, #378ADD)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            color: '#fff', fontSize: 22, fontWeight: 700, flexShrink: 0,
          }}>
            T
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: '#0F172A' }}>
              talk 앱에서 보기
            </div>
            <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
              빠르고 편리하게 대화하세요
            </div>
          </div>
        </div>

        {/* 본문 */}
        <div style={{
          fontSize: 13, color: '#475569', lineHeight: 1.6, marginBottom: 18,
        }}>
          이 채팅을 talk 모바일 앱으로 열어보세요.
          앱이 설치되어 있지 않으면 {env.isIOS ? 'App Store' : 'Play 스토어'}로 안내해드립니다.
        </div>

        {/* 버튼들 */}
        <button
          onClick={onOpen}
          style={{
            width: '100%', padding: '13px 16px',
            background: '#185FA5', color: '#fff',
            border: 'none', borderRadius: 10,
            fontSize: 14, fontWeight: 600, cursor: 'pointer',
            marginBottom: 8,
          }}
        >
          앱으로 열기
        </button>
        <button
          onClick={onContinue}
          style={{
            width: '100%', padding: '11px 16px',
            background: 'transparent', color: '#64748B',
            border: 'none', borderRadius: 10,
            fontSize: 13, cursor: 'pointer',
          }}
        >
          브라우저에서 계속
        </button>
      </div>

      <style>{`
        @keyframes tk-fade-in { from { opacity: 0 } to { opacity: 1 } }
        @keyframes tk-slide-up {
          from { transform: translateY(100%) }
          to   { transform: translateY(0) }
        }
      `}</style>
    </div>
  )
}

/* ════════════════════════════════════════════════════════════
   상단 슬림 배너 — 시트를 한 번 닫은 후 잔류 표시
   ════════════════════════════════════════════════════════════ */
function Banner({ onOpen }) {
  const [hidden, setHidden] = useState(false)
  if (hidden) return null

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, zIndex: 9998,
      background: '#fff',
      borderBottom: '0.5px solid #E5E8EB',
      padding: '8px 12px',
      display: 'flex', alignItems: 'center', gap: 10,
      animation: 'tk-banner-down 240ms ease',
    }}>
      <div style={{
        width: 28, height: 28, borderRadius: 7,
        background: 'linear-gradient(135deg, #185FA5, #378ADD)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: '#fff', fontSize: 14, fontWeight: 700, flexShrink: 0,
      }}>
        T
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12.5, fontWeight: 500, color: '#0F172A' }}>
          talk 앱으로 보기
        </div>
        <div style={{ fontSize: 10.5, color: '#94A3B8', marginTop: 1 }}>
          더 빠른 접근
        </div>
      </div>
      <button
        onClick={onOpen}
        style={{
          padding: '6px 12px',
          background: '#185FA5', color: '#fff',
          border: 'none', borderRadius: 6,
          fontSize: 12, fontWeight: 600, cursor: 'pointer',
        }}
      >
        열기
      </button>
      <button
        onClick={() => setHidden(true)}
        aria-label="배너 닫기"
        style={{
          width: 24, height: 24,
          background: 'transparent', color: '#94A3B8',
          border: 'none', cursor: 'pointer',
          fontSize: 18, padding: 0, lineHeight: 1,
        }}
      >
        ×
      </button>
      <style>{`
        @keyframes tk-banner-down {
          from { transform: translateY(-100%) }
          to   { transform: translateY(0) }
        }
      `}</style>
    </div>
  )
}
