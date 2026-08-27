// 경로: client/public/sw.js
// 수정: 2026-03-31
// - 오프라인 캐시 (Shell 캐싱 전략)
// - Web Push 수신 → showNotification
// - 알림 클릭 시 해당 URL 포커스 또는 새 탭 오픈

// [FIX] SW scope가 포트 없이 등록된 경우 location 기준으로 보정
// self.location.origin은 SW가 실제 서비스되는 오리진(:50443 포함)을 반환
const _scope    = self.registration.scope.replace(/\/$/, '')
const _origin   = self.location.origin  // https://talk.k-fs.co.kr:50443
const APP_URL   = _scope.startsWith(_origin) ? _scope : _origin + new URL(_scope).pathname.replace(/\/$/, '')
const CACHE_VER = 'at-v2'
const SHELL     = [
  '/',
  '/chat',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/manifest.json',
]

// ── 설치: Shell 리소스 캐싱 ──────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_VER)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  )
})

// ── 활성화: 구버전 캐시 삭제 ────────────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(k => k !== CACHE_VER).map(k => caches.delete(k))
      )
    ).then(() => clients.claim())
  )
})

// ── Fetch: 캐시 우선 → 네트워크 폴백 ───────────────────────
self.addEventListener('fetch', event => {
  const { request } = event
  // API, WebSocket, 외부 리소스는 캐시 안 함
  if (
    request.method !== 'GET' ||
    request.url.includes('/api/') ||
    request.url.includes('/ws') ||
    !request.url.startsWith(APP_URL)
  ) return

  event.respondWith(
    caches.match(request).then(cached => {
      // 캐시 히트: 즉시 반환 + 백그라운드 갱신
      if (cached) {
        fetch(request).then(res => {
          if (res && res.status === 200) {
            caches.open(CACHE_VER).then(c => c.put(request, res))
          }
        }).catch(() => {})
        return cached
      }
      // 캐시 미스: 네트워크 요청 후 캐싱
      return fetch(request).then(res => {
        if (!res || res.status !== 200 || res.type === 'opaque') return res
        const clone = res.clone()
        caches.open(CACHE_VER).then(c => c.put(request, clone))
        return res
      })
    }).catch(() => caches.match('/'))
  )
})

// ── Push 수신 ─────────────────────────────────────────────────
self.addEventListener('push', event => {
  if (!event.data) return
  let payload
  try { payload = event.data.json() } catch { payload = { title: 'talk', body: event.data.text() } }

  const { title, body, icon, tag, url } = payload
  event.waitUntil(
    self.registration.showNotification(title || 'talk', {
      body:    body  || '',
      icon:    icon  || '/icon-192.png',
      badge:   '/icon-192.png',
      tag:     tag   || 'talk',
      data:    { url: url || APP_URL + '/chat' },
      vibrate: [100, 50, 100],
      requireInteraction: (tag || '').startsWith('call-'),  // 통화 알림은 클릭 전까지 유지
    })
  )
})

// ── 알림 클릭 ─────────────────────────────────────────────────
self.addEventListener('notificationclick', event => {
  event.notification.close()
  const data = event.notification.data || {}
  const targetUrl = data.url || APP_URL + '/chat'
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then(list => {
        const existing = list.find(c => c.url.startsWith(APP_URL))
        if (existing) {
          // [FIX 2026-05-10] navigate → postMessage + focus
          //   navigate(targetUrl) 호출 시 React 상태(pendingInvite 등)가 초기화되어
          //   거절/수락 알림창이 사라지는 버그 수정
          //   대신 postMessage로 callRoom 정보를 React 앱에 전달하고 focus만 수행
          existing.postMessage({ type: 'SW_NOTIF_CLICK', url: targetUrl })
          return existing.focus()
        }
        // 열린 창 없음 — 새 창 오픈 (callRoom 파라미터 포함 URL)
        return clients.openWindow(targetUrl)
      })
  )
})
