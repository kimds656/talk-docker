// 경로: client/src/App.jsx
// 수정: 2026-04-30 v28 — SSO 빈 화면 자동 복구
// - PrivateRoute: token 있는데 user 없을 때 /api/auth/cookie 로 자동 복구
// - 복구 중 로딩 표시 (빈 화면 방지)

import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AppDialogHost } from './components/ui/AppDialog'   // [NEW 2026-07-12] OS confirm/alert 대체 (전역 1회)
import { useEffect, useState } from 'react'

// Capacitor 조건부 import
const isCapacitorApp = import.meta.env.VITE_IS_CAPACITOR === 'true'
import useStore from './store/useStore'
import LoginPage      from './pages/LoginPage'
import RegisterPage   from './pages/RegisterPage'
import FindIdPage     from './pages/FindIdPage'
import FindPwPage     from './pages/FindPwPage'
import ChatPage       from './pages/ChatPage'
import AdminPage      from './pages/AdminPage'
import AdminLoginPage from './pages/AdminLoginPage'
import TenantAdminPage from './pages/TenantAdminPage'   // [NEW 2026-11-24] 고객사 관리자 화면
import InvitePage     from './pages/InvitePage'
import RoomJoinPage   from './pages/RoomJoinPage'
// [NEW 2026-09-13] 소속 회원사 비활성 → 사용 제한 안내 (SSO/로그인/이용중 차단 공용)
import RestrictedPage from './pages/RestrictedPage'
import { FloatingTray } from './components/ui/FloatingPanel'
import InAppNotification from './components/ui/InAppNotification'
// [FIX 2026-05-08 v6] 옵션 1 — 글로벌 콜 초대 토스트 (lecture/voice/video 통합)
import GlobalCallInviteBanner from './components/chat/GlobalCallInviteBanner'
import ErrorBoundary from './components/ui/ErrorBoundary'

// ── 부트스트랩 로딩 화면 ─────────────────────────────────────
// [v28] SSO 직후 user 복구 중 빈 화면 대신 표시
function BootstrapLoader({ message = '잠시만 기다려 주세요...' }) {
  return (
    <div style={{
      position: 'fixed', inset: 0,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      flexDirection: 'column', gap: 16,
      background: 'linear-gradient(135deg, #f0f4fb 0%, #e6edf7 100%)',
      fontFamily: "'Segoe UI','Malgun Gothic',sans-serif",
    }}>
      <div style={{
        width: 48, height: 48,
        border: '4px solid rgba(36,85,164,0.15)',
        borderTopColor: '#2455a4',
        borderRadius: '50%',
        animation: 'at-spin 0.9s linear infinite',
      }} />
      <div style={{ fontSize: 13, color: '#6b7a99' }}>{message}</div>
      <style>{`@keyframes at-spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  )
}

// ── 일반 사용자 전용 ────────────────────────────────────────────
// [FIX 2026-04-24] launcher.html SSO 직후 blank 방지
//   ERP launcher가 토큰을 localStorage에 저장하고 /talk/chat으로 리다이렉트할 때,
//   기존 React 앱이 메모리에 남아있으면 zustand store의 token이 stale(null)인 상태가 됨
//   → localStorage를 재조회하여 복원
//
// [FIX 2026-04-30 v28] SSO 빈 화면 race condition 해결
//   증상: SSO 직후 간혹 /talk/chat 이 빈 화면 → 새로고침 시 정상화
//   원인: launcher 가 at_token 은 저장했지만 at_user 가 누락/부분 저장된 경우
//         또는 store user 가 null 인데 ChatPage 가 user?.id 가드로 init 실행 안 함
//   해결: token 은 있는데 user 가 없으면 /api/auth/cookie 호출로 서버에서 user 복구
//         복구 중에는 로딩 화면 표시 (빈 화면 방지)
function PrivateRoute({ children }) {
  const storeToken = useStore(s => s.token)
  const storeUser  = useStore(s => s.user)
  const setAuth    = useStore(s => s.setAuth)
  const [recovering, setRecovering] = useState(false)
  const [recoveryFailed, setRecoveryFailed] = useState(false)

  // localStorage 폴백 (zustand 에 없는 경우)
  const lsToken = !storeToken
    ? (localStorage.getItem('at_token') || sessionStorage.getItem('at_token_s'))
    : null
  const token = storeToken || lsToken

  useEffect(() => {
    if (!token) return
    if (storeUser?.id) return  // 이미 복구됨
    if (recovering || recoveryFailed) return

    // 1) localStorage 의 at_user 시도
    let lsUser = null
    try {
      const raw = localStorage.getItem('at_user')
      if (raw && raw !== 'null' && raw !== 'undefined') {
        lsUser = JSON.parse(raw)
      }
    } catch (_) {}

    if (lsUser?.id) {
      setAuth(token, lsUser)
      return
    }

    // 2) localStorage 에도 없으면 서버에 /api/auth/cookie 로 복구 요청
    setRecovering(true)
    const apiPrefix = isCapacitorApp ? 'https://talk.k-fs.co.kr/talk/api' : '/talk/api'
    fetch(apiPrefix + '/auth/cookie', { credentials: 'include' })
      .then(r => r.ok ? r.json() : Promise.reject(new Error('cookie auth failed')))
      .then(data => {
        if (data?.user?.id && data?.token) {
          setAuth(data.token, data.user)
        } else {
          throw new Error('invalid response')
        }
      })
      .catch(() => {
        // 복구 실패 — token 도 정리하고 로그인 화면으로
        setRecoveryFailed(true)
        try {
          window._atLogoutFlag = true
          localStorage.removeItem('at_token')
          localStorage.removeItem('at_user')
          sessionStorage.removeItem('at_token_s')
          window._atLogoutFlag = false
        } catch (_) {}
      })
      .finally(() => setRecovering(false))
  }, [token, storeUser, recovering, recoveryFailed, setAuth])

  // 토큰이 아예 없거나 복구 실패 → 로그인 페이지
  // (토큰 없는 경우의 at_session 쿠키 복원은 App() 루트 부트스트랩에서 이미 처리됨)
  if (!token || recoveryFailed) return <Navigate to="/login" replace />
  // 토큰 있는데 user 가 없는 동안 로딩 표시 (빈 화면 방지)
  if (!storeUser?.id) return <BootstrapLoader message="로그인 정보 확인 중..." />
  return children
}

// ── 관리자 전용 — at_admin_token 기준 ─────────────────────────
function AdminRoute({ children }) {
  const token = localStorage.getItem('at_admin_token')
  const user  = (() => {
    try { return JSON.parse(localStorage.getItem('at_admin_user') || 'null') } catch { return null }
  })()
  if (!token || !user?.isAdmin) return <Navigate to="/sysadmin/login" replace />
  return children
}

// ── 이미 관리자 로그인 상태면 /admin 으로 ─────────────────────
function AdminLoginRoute({ children }) {
  const token = localStorage.getItem('at_admin_token')
  const user  = (() => {
    try { return JSON.parse(localStorage.getItem('at_admin_user') || 'null') } catch { return null }
  })()
  if (token && user?.isAdmin) return <Navigate to="/sysadmin" replace />
  return children
}

// ── 비로그인 전용 ───────────────────────────────────────────────
// [FIX] localStorage 폴백 체크 — launcher 직후 stale 상태 처리
function PublicRoute({ children }) {
  const storeToken = useStore(s => s.token)
  const lsToken = !storeToken
    ? (localStorage.getItem('at_token') || sessionStorage.getItem('at_token_s'))
    : null
  const token = storeToken || lsToken
  return token ? <Navigate to="/chat" replace /> : children
}

export default function App() {
  const setAuth    = useStore(s => s.setAuth)
  const storeToken = useStore(s => s.token)
  // [NEW 2026-06-07] 부팅 시 at_session 쿠키로 세션을 1회 복원할 때까지 라우팅 보류.
  //   불변식: SSO/세션 쿠키가 유효하면 절대 로그인 화면이 나오면 안 된다.
  //   기존엔 PublicRoute(/login)·PrivateRoute(/chat) 모두 localStorage 토큰만 보고
  //   쿠키를 무시 → 토큰이 origin/port 로 분리돼 없으면 곧장 /login 으로 튕겼다.
  //   해결: 라우트 판정 전에 /talk/api/auth/cookie 로 httpOnly at_session 을 확인해
  //   store 에 토큰을 채운다. (쿠키는 포트 무관·도메인 단위 → :50443/:443 차이와 무관)
  const [booting, setBooting] = useState(true)

  // ── Capacitor Android 뒤로가기 버튼 처리 ────────────────────
  useEffect(() => {
    if (!isCapacitorApp) return
    let AppPlugin = null
    import('@capacitor/app').then(({ App: CapApp }) => {
      AppPlugin = CapApp
      CapApp.addListener('backButton', ({ canGoBack }) => {
        if (canGoBack) window.history.back()
        else CapApp.exitApp()
      })
    })
    return () => { AppPlugin?.removeAllListeners() }
  }, [])

  // [NEW 2026-06-07] 쿠키 세션 부트스트랩 (1회)
  useEffect(() => {
    // 관리자 페이지는 별도 토큰 체계 → 건너뜀
    const path = (typeof window !== 'undefined' ? window.location.pathname : '') || ''
    //   [2026-11-24] /tenant-admin 은 일반 로그인 세션 기반이므로 예외(쿠키 복원 필요)
    if (path.includes('/sysadmin')) { setBooting(false); return }

    // 이미 토큰 보유(스토어 또는 localStorage)면 쿠키 조회 불필요 → 즉시 진행
    const hasToken = storeToken
      || (typeof localStorage !== 'undefined' && (localStorage.getItem('at_token') || sessionStorage.getItem('at_token_s')))
    if (hasToken) { setBooting(false); return }

    let cancelled = false
    const apiPrefix = isCapacitorApp ? 'https://talk.k-fs.co.kr/talk/api' : '/talk/api'
    fetch(apiPrefix + '/auth/cookie', { credentials: 'include' })
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (!cancelled && d?.user?.id && d?.token) setAuth(d.token, d.user)
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setBooting(false) })
    return () => { cancelled = true }
  }, [])  // 최초 1회만 — 의존성 비움 의도

  // 쿠키 복원 완료 전에는 라우팅 보류 (성급한 /login 방지)
  if (booting) return <BootstrapLoader message="로그인 정보 확인 중..." />

  return (
    <ErrorBoundary>
      <BrowserRouter basename={isCapacitorApp ? "/" : "/talk"}>
        {/* [NEW 2026-07-12] 앱 확인/알림 다이얼로그 — OS 기본 팝업 대체 (전역 1개) */}
        <AppDialogHost />

        <Routes>
          <Route path="/login"       element={<PublicRoute><LoginPage /></PublicRoute>} />
          <Route path="/register"    element={<PublicRoute><RegisterPage /></PublicRoute>} />
          <Route path="/find-id"     element={<PublicRoute><FindIdPage /></PublicRoute>} />
          <Route path="/find-pw"     element={<PublicRoute><FindPwPage /></PublicRoute>} />
          <Route path="/chat"        element={<PrivateRoute><ErrorBoundary><ChatPage /></ErrorBoundary></PrivateRoute>} />
          {/* [FIX 2026-05-08 v6] 멤버용 채팅방 URL — 라우트 파라미터로 방 자동 진입 */}
          <Route path="/chat/r/:roomId" element={<PrivateRoute><ErrorBoundary><ChatPage /></ErrorBoundary></PrivateRoute>} />
          {/* [CHANGE] 시스템 관리자 = /sysadmin (기존 /admin), 고객사 관리자 = /admin (기존 /tenant-admin) */}
          <Route path="/sysadmin/login" element={<AdminLoginRoute><AdminLoginPage /></AdminLoginRoute>} />
          <Route path="/sysadmin"       element={<AdminRoute><AdminPage /></AdminRoute>} />
          {/* [NEW 2026-11-24] 고객사(ERP 회원사) 관리자 — 일반 로그인 + 비밀번호 재확인 */}
          <Route path="/admin" element={<PrivateRoute><ErrorBoundary><TenantAdminPage /></ErrorBoundary></PrivateRoute>} />
          {/* 구 주소 호환 — 북마크/이전 링크 */}
          <Route path="/admin/login"   element={<Navigate to="/sysadmin/login" replace />} />
          <Route path="/tenant-admin"  element={<Navigate to="/admin" replace />} />
          {/* [NEW 2026-09-13] 사용 제한 — PublicRoute 로 감싸지 않는다.
              토큰이 남아 있으면 /chat 으로 튕겨 안내를 볼 수 없다. */}
          <Route path="/restricted" element={<RestrictedPage />} />
          <Route path="/invite/:token" element={<InvitePage />} />
          <Route path="/room/:roomId" element={<PrivateRoute><RoomJoinPage /></PrivateRoute>} />
          <Route path="*"            element={<Navigate to="/login" replace />} />
        </Routes>
        <FloatingTray />
        <InAppNotification />
        {/* [FIX 2026-06-15] GlobalCallInviteBanner 비활성화 유지 — 수신 통화 알림은
            MainSidebar 의 pendingInvite 사이드바 카드(좌측하단, 링톤·타이머·수락/거절 포함)로 단일화.
            (재활성화 시 사이드바 카드와 배너가 중복 표시됨) */}
      </BrowserRouter>
    </ErrorBoundary>
  )
}
