// 경로: client/src/main.jsx
// 수정: 2026-04-24
// [FIX] Service Worker 등록 — SSL 인증서 신뢰 불가 환경(IP 직접 접속, self-signed) 대응
// [NEW] Capacitor Keyboard 플러그인 초기화 (안드로이드 앱 입력창 자동 리사이즈)
// [NEW] iOS Safari 입력 확대 방지 (viewport meta 동적 조정)

import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'

// ── Capacitor 네이티브 앱 초기화 ─────────────────────────────
const isCapacitorApp = import.meta.env.VITE_IS_CAPACITOR === 'true'

if (isCapacitorApp) {
  // [NEW 2026-04-24] Keyboard 플러그인: 입력창 포커스 시 WebView 자동 리사이즈
  //   - mode 'native'   : 안드로이드 기본 adjustResize 동작 (입력창 가려짐 방지)
  //   - resize 'native' : body 리사이즈 → safe-area 자동 반영
  import('@capacitor/keyboard').then(({ Keyboard }) => {
    try {
      Keyboard.setResizeMode({ mode: 'native' })
      Keyboard.setScroll({ isDisabled: false })

      // 키보드 열림 시 body에 .kb-open 클래스 추가 (CSS hook 제공)
      Keyboard.addListener('keyboardWillShow',  ({ keyboardHeight }) => {
        document.body.classList.add('kb-open')
        document.body.style.setProperty('--kb-height', `${keyboardHeight}px`)
      })
      Keyboard.addListener('keyboardWillHide', () => {
        document.body.classList.remove('kb-open')
        document.body.style.setProperty('--kb-height', '0px')
      })
    } catch (e) {
      console.debug('[Keyboard] 초기화 실패:', e.message)
    }
  }).catch(() => {})

  // [NEW] StatusBar 색상 보정 (테마 변경에 따라 동적 조정 가능하도록)
  import('@capacitor/status-bar').then(({ StatusBar }) => {
    try { StatusBar.setBackgroundColor({ color: '#152d4a' }) } catch(_) {}
  }).catch(() => {})
}

// ── iOS Safari 입력 확대 방지 (font-size ≥ 16px 강제 적용) ──
// viewport meta의 maximum-scale=1.0 + user-scalable=no는 이미 index.html에 있음
// 추가 보강: iOS 감지 후 input/textarea 포커스 시 viewport 조정
if (/iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream) {
  document.addEventListener('touchstart', () => {
    // iOS Safari 자동 확대 방지: focusin 이벤트 시 viewport를 잠시 고정
    const meta = document.querySelector('meta[name="viewport"]')
    if (meta && !meta.content.includes('maximum-scale')) {
      meta.content = meta.content + ', maximum-scale=1.0, user-scalable=no'
    }
  }, { once: true, passive: true })
}

// ── Service Worker 등록 ────────────────────────────────────
if ('serviceWorker' in navigator && !isCapacitorApp) {
  // [FIX] Capacitor 앱에서는 SW 등록 불필요 (FCM 네이티브 푸시 사용)
  window.addEventListener('load', async () => {
    const host = window.location.hostname
    const isIpAddress = /^(\d{1,3}\.){3}\d{1,3}$/.test(host)
    const isLocalhost  = host === 'localhost' || host === '127.0.0.1' || host.startsWith('[::]')

    if (isLocalhost) {
      // localhost: SW 등록 (개발 환경)
    } else if (isIpAddress) {
      // IP 접속: SSL 자체서명 환경에서도 HTTPS이면 SW 등록 시도
      console.debug('[SW] IP 주소 접속 — SW 등록 시도 (자체서명 SSL 신뢰 필요)')
    }

    try {
      const reg = await navigator.serviceWorker.register('/talk/sw.js', { scope: '/talk/' })
      console.log('[SW] 등록 완료:', reg.scope)
    } catch (e) {
      // SW 등록 실패 시 In-App Toast가 대신 동작
      console.debug('[SW] 등록 실패 (백그라운드 알림 비활성):', e.message)
    }
  })
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
