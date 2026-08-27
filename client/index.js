// 경로: client/src/api/index.js
// 수정: 2026-04-05 — baseURL /talk/api (URL prefix 구조화)

import { apiLog, authLog } from '../utils/debug'
import axios from 'axios'

// Capacitor 네이티브 앱에서는 절대 URL 사용
// (file:// 프로토콜에서 상대 경로 불가)
export const isCapacitorApp = import.meta.env.VITE_IS_CAPACITOR === 'true'
const TALK_SERVER = 'https://talk.k-fs.co.kr'

const http = axios.create({
  baseURL: isCapacitorApp ? `${TALK_SERVER}/talk/api` : '/talk/api',
  headers: { 'Content-Type': 'application/json' },
})

// 요청 인터셉터 — 토큰 자동 첨부
http.interceptors.request.use(cfg => {
  const token = localStorage.getItem('at_token')
  if (token) cfg.headers.Authorization = `Bearer ${token}`
  return cfg
})

// 응답 인터셉터 — 401 처리
http.interceptors.response.use(
  res => res.data,
  err => {
    const url = err.config?.url || ''
    const isLoginCall = url === '/login' || url === '/admin/login'
    const isDirectRespond = url.includes('/direct-requests/respond')

    if (err.response?.status === 401 && !isLoginCall && !isDirectRespond) {
      authLog.err('🚪 401 감지 → 로그아웃. url:', url)
      const storedUser = JSON.parse(localStorage.getItem('at_user') || 'null')
      const isAdmin = storedUser?.isAdmin || storedUser?.is_admin
      // [FIX] useStore.js의 localStorage.removeItem 인터셉트가
      //       _atLogoutFlag 없이는 auth 키 삭제를 차단 →
      //       토큰이 남은 채로 /login 이동 → PublicRoute가 /chat으로 리다이렉트 → 무한루프
      window._atLogoutFlag = true
      try {
        localStorage.removeItem('at_token')
        localStorage.removeItem('at_user')
        sessionStorage.removeItem('at_token_s')  // sessionStorage 폴백도 제거
      } catch (_) {}
      window._atLogoutFlag = false
      try {
        new BroadcastChannel('talk_sync').postMessage({ type: 'LOGOUT', payload: {} })
      } catch (_) {}
      window.location.href = isAdmin ? '/talk/admin/login' : '/talk/login'
    }
    const status = err.response?.status
    let msg = '서버 오류'
    if (status === 429) {
      const retryAfter = err.response?.headers?.['retry-after']
      const mins = retryAfter ? Math.ceil(Number(retryAfter) / 60) : 15
      msg = `요청이 너무 많습니다. 약 ${mins}분 후 다시 시도해 주세요.`
      const e429 = new Error(msg)
      e429.status = 429
      e429.retryMins = mins
      return Promise.reject(e429)
    } else if (status === 502 || status === 503 || status === 504) {
      msg = '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.'
    } else if (typeof err.response?.data === 'object' && err.response?.data?.error) {
      msg = err.response.data.error
      // OTP 브루트포스 응답 추가 필드 보존 (remaining, invalidated, expired, needOtp)
      const d = err.response.data
      if (d.remaining !== undefined || d.invalidated !== undefined ||
          d.expired   !== undefined || d.needOtp    !== undefined) {
        const enriched = new Error(msg)
        if (d.remaining   !== undefined) enriched.remaining   = d.remaining
        if (d.invalidated !== undefined) enriched.invalidated = d.invalidated
        if (d.expired     !== undefined) enriched.expired     = d.expired
        if (d.needOtp     !== undefined) enriched.needOtp     = d.needOtp
        return Promise.reject(enriched)
      }
    }
    return Promise.reject(new Error(msg))
  }
)

// ── Auth ────────────────────────────────────────────────
export const authAPI = {
  login:        (email, password)                               => http.post('/login', { email, password }),
  register:     (username, email, password, tenantName, memberType, otpCode) =>
                  http.post('/register', { username, email, password, tenantName, memberType, otpCode }),
  applyGeneral: (data) => http.post('/applications', data),
  // ── 이메일 인증 OTP ──
  sendOtp:      (email, purpose = 'register') =>
                  http.post('/auth/send-otp', { email, purpose }),
  verifyOtp:    (email, code, purpose = 'register') =>
                  http.post('/auth/verify-otp', { email, code, purpose }),
  findId:       (email)  => http.post('/find-id', { email }),
  findPw:       (email)  => http.post('/find-pw', { email }),
}

// ── 조직 관리 API ──────────────────────────────────────
export const blockAPI = {
  list:    ()         => http.get('/blocks'),
  block:   (userId)   => http.post('/blocks', { targetUserId: userId }),
  unblock: (userId)   => http.delete(`/blocks/${userId}`),
}

export const orgAPI = {
  getMembers:    ()       => http.get('/org/members'),
  addMember:     (data)   => http.post('/org/members', data),
  removeMember:  (userId) => http.delete(`/org/members/${userId}`),
  cancelRequest: (id)     => http.delete(`/org/requests/${id}`),
}

// ── Auth (관리자) ───────────────────────────────────────
export const adminAuthAPI = {
  login: (email, password) => http.post('/admin/login', { email, password }),
}

// ── Direct ──────────────────────────────────────────────
export const directAPI = {
  request: (targetId) => http.post('/direct/request', { targetId, action: 'request' }),
  accept:  (targetId) => http.post('/direct/request', { targetId, action: 'accept'  }),
  reject:  (targetId) => http.post('/direct/request', { targetId, action: 'reject'  }),
}

export const directRequestAPI = {
  send:     (targetUserId)        => http.post('/direct-requests', { targetUserId }),
  respond:  (requesterId, action) => http.put('/direct-requests/respond', { requesterId, action }),
  pending:  ()                    => http.get('/direct-requests/pending'),
  withUser: (targetUserId)        => http.get(`/direct-requests/with/${targetUserId}`),
}

// ── Rooms ───────────────────────────────────────────────
export const roomAPI = {
  list:         ()                       => http.get('/rooms'),
  messages:     (roomId)                 => http.get(`/rooms/${roomId}/messages`),
  createDirect: (targetUserId)           => http.post('/rooms/direct', { targetUserId }),
  createGroup:  (name, memberIds, scope) => http.post('/rooms/group', { name, memberIds, scope }),
  invite:       (roomId, memberIds)      => http.post(`/rooms/${roomId}/invite`, { memberIds }),
  acceptDirect: (roomId)                 => http.post(`/rooms/${roomId}/accept`),
  rejectDirect: (roomId)                 => http.post(`/rooms/${roomId}/reject`),
  leave:        (roomId)                 => http.delete(`/rooms/${roomId}/members/me`),
}

// ── Invitations ─────────────────────────────────────────
export const invitationAPI = {
  pending: ()   => http.get('/invitations/pending'),
  accept:  (id) => http.post(`/invitations/${id}/accept`),
  reject:  (id) => http.post(`/invitations/${id}/reject`),
}

// ── Users ───────────────────────────────────────────────
export const userAPI = {
  list:    (scope = 'tenant', tenantIds, purpose = 'view') =>
             http.get('/users', { params: { scope, tenantIds, purpose } }),
  tenants: () => http.get('/tenants'),
}

// ── Public ─────────────────────────────────────────────
export const publicAPI = {
  tenants:     () => fetch('/talk/api/tenants/public').then(r => r.json()),
  checkTenant: (name) => fetch(`/talk/api/tenants/check?name=${encodeURIComponent(name)}`).then(r => r.json()),
}

// ── Upload ──────────────────────────────────────────────
export const uploadFile = async (file) => {
  const form = new FormData()
  form.append('file', file)
  const token = localStorage.getItem('at_token')
  const res = await fetch('/talk/api/upload', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  })
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch {
    throw new Error(`업로드 실패 (${res.status}): 서버 응답 오류`)
  }
  if (!res.ok) throw new Error(data?.error || `업로드 실패 (${res.status})`)
  return data
}

// ── 통합 검색 ───────────────────────────────────────────
export const searchAPI = {
  search: (q) => http.get('/search', { params: { q } }),
}

// ── 파트너 관리 ─────────────────────────────────────────
export const partnerAPI = {
  // 파트너 해제 — partner_invites 레코드 삭제 (해당 테넌트와의 관계만)
  remove: (partnerId) => http.delete(`/partners/${partnerId}`),
}

export default http

// ── Capacitor 앱용 WebSocket URL ──────────────────────────────
export const WS_BASE = isCapacitorApp
  ? `wss://talk.k-fs.co.kr/ws`
  : '/talk/ws'
