// 경로: client/public/sw.js
// 수정: 2026-07-24
// - [FIX 2026-07-24] 흰 화면(해시 번들 404) 근본 수정 — 내비게이션 요청을 network-first 로.
//     기존: 모든 요청 cache-first → 캐시된 옛 index.html 이 네트워크보다 먼저 반환되어
//           이미 삭제된 해시 번들(/assets/index-XXXX.js)을 요청 → 404 → React 미실행 → 흰 화면.
//           nginx 의 Cache-Control: no-store 도 SW 가 가로채므로 무의미했다.
//     변경: HTML(navigate)은 항상 네트워크 우선, 실패 시에만 캐시(오프라인 폴백).
//           해시 붙은 /assets/ 만 cache-first(파일명이 곧 버전이라 안전).
// - [FIX 2026-07-24] CACHE_VER at-v3 → at-v4. activate 에서 구버전 캐시를 지우므로
//     기존 사용자의 낡은 index.html 캐시가 이 배포 시점에 제거된다.
// - [FIX 2026-07-24] /uploads/ 는 캐시하지 않는다. 첨부파일까지 무제한 캐싱되어
//     스토리지 할당량을 잠식하고, 할당량 초과 시 Shell 캐시까지 함께 evict 된다.
//
// 이전 수정 (2026-07-08)
// - /talk/ 서브경로 배포 대응 — SHELL/아이콘/URL 을 앱 base 기준 절대경로로.
// - install 을 Promise.allSettled 로 — 자산 하나가 404 여도 SW 는 반드시 등록되게.
// - 오프라인 캐시(Shell) / Web Push 수신 → showNotification / 알림 클릭 포커스·오픈

// SW scope 기준 앱 오리진·base 보정 (self.location.origin 은 :50443 포함)
const _scope    = self.registration.scope.replace(/\/$/, '')
const _origin   = self.location.origin  // https://talk.k-fs.co.kr:50443
const APP_URL   = _scope.startsWith(_origin) ? _scope : _origin + new URL(_scope).pathname.replace(/\/$/, '')
// [NEW 2026-07-08] 앱 base 경로 — '/talk' (루트 배포면 ''). SHELL/아이콘/URL 결합에 사용.
const BASE      = new URL(APP_URL).pathname.replace(/\/$/, '')

// [FIX 2026-07-24] 버전을 올리면 activate 에서 구버전 캐시가 전부 삭제된다.
//   웹 배포 후 낡은 캐시가 의심되면 이 값을 올려서 배포할 것.
const CACHE_VER = 'at-v4'

// 오프라인 폴백용 최소 Shell.
// [FIX 2026-07-24] BASE + '/chat' 제거 — index.html 과 동일 문서라 중복이고,
//   내비게이션이 network-first 로 바뀌어 라우트별 precache 가 불필요하다.
const SHELL     = [
  BASE + '/',
  BASE + '/favicon.svg',
  BASE + '/icon-192.png',
  BASE + '/icon-512.png',
  BASE + '/apple-touch-icon.png',
  BASE + '/manifest.json',
]

// 오프라인 폴백 문서 키 — 내비게이션 응답은 항상 이 키로 저장한다.
// (/talk/chat, /talk/invite/... 등 어떤 라우트로 들어와도 같은 index.html 이므로)
const SHELL_DOC = BASE + '/'

// URL 보정 헬퍼 — 절대 URL 이면 그대로, 아니면 APP_URL 기준으로 결합(중복 base 방지)
function resolveAppUrl(u) {
  let s = (u == null || u === '') ? '/chat' : String(u)
  if (/^https?:\/\//i.test(s)) return s
  if (BASE && s.startsWith(BASE + '/')) s = s.slice(BASE.length)   // '/talk/chat' → '/chat'
  if (!s.startsWith('/')) s = '/' + s
  return APP_URL + s
}

// ── 설치: Shell 리소스 캐싱 (관대하게 — 하나 404 여도 install 실패 안 함) ──
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_VER)
      .then(cache => Promise.allSettled(SHELL.map(u => cache.add(u))))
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

// ── Fetch ──────────────────────────────────────────────────
// [FIX 2026-07-24] 요청 종류별로 전략을 분리한다.
//   ① HTML(navigate)   : network-first  — 항상 최신 index.html 을 받아야 번들 해시가 맞는다
//   ② /assets/ (해시)  : cache-first    — 파일명에 해시가 있어 내용이 바뀌면 이름도 바뀜
//   ③ 그 외 정적자산    : stale-while-revalidate
self.addEventListener('fetch', event => {
  const { request } = event

  if (request.method !== 'GET') return
  if (!request.url.startsWith(APP_URL)) return

  let path
  try { path = new URL(request.url).pathname } catch (_) { return }

  // API / WebSocket / 업로드 첨부는 SW 가 관여하지 않는다
  if (path.includes('/api/') || path.includes('/ws') || path.includes('/uploads/')) return

  // ── ① 내비게이션(HTML) — network-first ──────────────────
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(res => {
          if (res && res.status === 200) {
            const clone = res.clone()
            caches.open(CACHE_VER).then(c => c.put(SHELL_DOC, clone)).catch(() => {})
          }
          return res
        })
        // 네트워크 실패(오프라인)일 때만 캐시된 Shell 반환
        .catch(() => caches.match(SHELL_DOC).then(c => c || Response.error()))
    )
    return
  }

  // ── ② 해시 번들 — cache-first (불변이므로 재검증 불필요) ──
  if (path.startsWith(BASE + '/assets/')) {
    event.respondWith(
      caches.match(request).then(cached => {
        if (cached) return cached
        return fetch(request).then(res => {
          if (res && res.status === 200) {
            const clone = res.clone()
            caches.open(CACHE_VER).then(c => c.put(request, clone)).catch(() => {})
          }
          return res
        })
      })
    )
    return
  }

  // ── ③ 그 외 정적자산 — stale-while-revalidate ───────────
  event.respondWith(
    caches.match(request).then(cached => {
      const network = fetch(request).then(res => {
        if (res && res.status === 200 && res.type !== 'opaque') {
          const clone = res.clone()
          caches.open(CACHE_VER).then(c => c.put(request, clone)).catch(() => {})
        }
        return res
      }).catch(() => cached)
      return cached || network
    })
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
      icon:    icon  || (BASE + '/icon-192.png'),
      badge:   BASE + '/icon-192.png',
      tag:     tag   || 'talk',
      data:    { url: resolveAppUrl(url) },
      vibrate: [100, 50, 100],
      requireInteraction: (tag || '').startsWith('call-'),  // 통화 알림은 클릭 전까지 유지
    })
  )
})

// ── 알림 클릭 ─────────────────────────────────────────────────
self.addEventListener('notificationclick', event => {
  event.notification.close()
  const data = event.notification.data || {}
  const targetUrl = data.url || (APP_URL + '/chat')
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then(list => {
        const existing = list.find(c => c.url.startsWith(APP_URL))
        if (existing) {
          // [FIX 2026-05-10] navigate → postMessage + focus
          //   navigate(targetUrl) 호출 시 React 상태(pendingInvite 등)가 초기화되어
          //   거절/수락 알림창이 사라지는 버그 수정 → postMessage 로 전달 + focus 만.
          existing.postMessage({ type: 'SW_NOTIF_CLICK', url: targetUrl })
          return existing.focus()
        }
        // 열린 창 없음 — 새 창 오픈
        return clients.openWindow(targetUrl)
      })
  )
})
