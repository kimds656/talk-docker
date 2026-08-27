// 경로: client/src/api/pushUtils.js
// 수정: 2026-04-24
// - Samsung Internet UA 감지 추가
// - iOS 감지 로직 유지
// - canPush 조건 통합
// [FIX 2026-04-24] Capacitor Push race condition / 리스너 중복 등록 / platform 하드코딩 수정

import http from './index'

// ── Capacitor 네이티브 푸시 (조건부 import) ────────────────────
const isCapacitorApp = import.meta.env.VITE_IS_CAPACITOR === 'true'

// [FIX] Promise 기반 로드로 변경 — race condition 방지
let capPushLoader = null
function loadCapPush() {
  if (!isCapacitorApp) return Promise.resolve(null)
  if (!capPushLoader) {
    capPushLoader = import('@capacitor/push-notifications')
      .then(m => m.PushNotifications)
      .catch(e => { console.debug('[Push] Capacitor 로드 실패:', e.message); return null })
  }
  return capPushLoader
}

// [FIX] 리스너 중복 등록 방지
let _pushListenersRegistered = false

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4)
  const base64  = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw     = window.atob(base64)
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
}

// ── 플랫폼 감지 ───────────────────────────────────────────────
export function getPushSupport() {
  const ua = navigator.userAgent

  // iOS 감지 (iPhone / iPad)
  const isIOS = /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

  // Samsung Internet 감지
  const isSamsung = /SamsungBrowser/i.test(ua)
  const samsungVersion = isSamsung
    ? parseFloat(ua.match(/SamsungBrowser\/([\d.]+)/)?.[1] || '0')
    : 0

  // PWA 여부 (홈화면에서 실행 중)
  const isPWA = window.matchMedia('(display-mode: standalone)').matches
             || window.navigator.standalone === true

  // iOS 버전 추출
  const iosMatch = ua.match(/OS (\d+)_(\d+)/)
  const iosVersion = iosMatch ? parseFloat(`${iosMatch[1]}.${iosMatch[2]}`) : 0

  const supportsSW   = 'serviceWorker' in navigator
  const supportsPush = 'PushManager' in window

  // canPush 조건 분기
  let canPush = false
  let guideMessage = null

  if (isIOS) {
    // iOS: PWA 설치 + iOS 16.4+ 필요
    canPush = isPWA && iosVersion >= 16.4 && supportsPush
    if (!isPWA) {
      guideMessage = 'iPhone에서 알림을 받으려면 Safari → 공유(□↑) → 홈 화면에 추가 후 앱으로 실행해주세요.'
    } else if (iosVersion < 16.4) {
      guideMessage = 'iOS 16.4 이상에서만 알림을 지원합니다.'
    }
  } else if (isSamsung) {
    // Samsung Internet: v12 이상이면 Web Push 지원 (현재 출시 기기 대부분 v20+)
    canPush = samsungVersion >= 12.0 && supportsSW && supportsPush
    if (!canPush) {
      guideMessage = 'Samsung Internet 12 이상으로 업데이트하면 알림을 받을 수 있습니다.'
    }
  } else {
    // 일반 브라우저 (Chrome, Edge, Firefox 등) — IP 접속 포함
    // HTTPS이면 자체서명 인증서 수동 신뢰 후 SW/Push 동작 가능
    canPush = supportsSW && supportsPush
  }

  return {
    isIOS,
    isSamsung,
    samsungVersion,
    isPWA,
    iosVersion,
    supportsSW,
    supportsPush,
    canPush,
    guideMessage,
  }
}

// ── Web Push 구독 ────────────────────────────────────────────
// ── 네이티브 앱 푸시 등록 (Capacitor) ──────────────────────────
export async function subscribePushNative(serverKey) {
  // [FIX] await로 로드 보장 (이전: 즉시 실행 시 CapPush=null 실패)
  const CapPush = await loadCapPush()
  if (!CapPush) return { ok: false, guide: 'Capacitor Push 미초기화' }

  try {
    const perm = await CapPush.requestPermissions()
    if (perm.receive !== 'granted') {
      return { ok: false, guide: '알림 권한을 허용해 주세요' }
    }
    await CapPush.register()

    // [FIX] 리스너는 한 번만 등록 (중복 호출 시 addListener 누적 방지)
    if (!_pushListenersRegistered) {
      _pushListenersRegistered = true

      // [FIX] Capacitor Device 플러그인으로 실제 플랫폼 감지 (iOS/Android 구분)
      let platform = 'android'
      try {
        const { Capacitor } = await import('@capacitor/core')
        platform = Capacitor.getPlatform() || 'android'   // 'ios' | 'android' | 'web'
      } catch(_) {}

      // FCM/APNs 토큰 수신 → 서버 전송
      CapPush.addListener('registration', async (token) => {
        try {
          await http.post('/push/subscribe-native', {
            token: token.value,
            platform,
          })
          console.log('[Push] 토큰 등록 완료:', platform)
        } catch (e) { console.warn('[Push] 서버 등록 실패', e) }
      })

      // 등록 오류 핸들러 (이전에 누락)
      CapPush.addListener('registrationError', (err) => {
        console.error('[Push] 등록 오류:', err)
      })

      // 포그라운드 알림 수신
      CapPush.addListener('pushNotificationReceived', (notification) => {
        console.log('[Push] 수신:', notification?.title || '')
        // 포그라운드에서 사용자에게 토스트로 알림 (앱 내부 이벤트)
        window.dispatchEvent(new CustomEvent('at:push-received', { detail: notification }))
      })

      // 알림 탭 → 앱 열기 처리 (백그라운드/종료 상태)
      CapPush.addListener('pushNotificationActionPerformed', (action) => {
        const data = action?.notification?.data
        if (data?.roomId) {
          window.dispatchEvent(new CustomEvent('at:push-open', { detail: data }))
        }
      })
    }

    return { ok: true }
  } catch (e) {
    return { ok: false, guide: e.message }
  }
}

export async function subscribePush() {
  // 네이티브 앱이면 Capacitor Push 사용
  if (isCapacitorApp) return subscribePushNative()
  // 웹 Web Push 로직
  const support = getPushSupport()

  if (!support.canPush) {
    console.warn('[push] 미지원:', support.guideMessage || '브라우저 미지원')
    return { ok: false, guide: support.guideMessage }
  }

  try {
    const data = await http.get('/push/vapid-key')
    const sw   = await navigator.serviceWorker.ready
    const sub  = await sw.pushManager.subscribe({
      userVisibleOnly:      true,
      applicationServerKey: urlBase64ToUint8Array(data.publicKey),
    })
    await http.post('/push/subscribe', { subscription: sub.toJSON() })
    console.log('[push] 구독 완료')
    return { ok: true }
  } catch (e) {
    console.error('[push] 구독 실패:', e.message)
    return { ok: false, error: e.message }
  }
}

// ── Web Push 구독 해제 ────────────────────────────────────────
// endpoint를 서버에 전달 → 현재 기기만 해제 (다른 기기 구독 유지)
export async function unsubscribePush() {
  try {
    const sw  = await navigator.serviceWorker?.ready
    const sub = await sw?.pushManager.getSubscription()
    const endpoint = sub?.endpoint || null
    if (sub) await sub.unsubscribe()
    await http.post('/push/unsubscribe', { endpoint })
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}