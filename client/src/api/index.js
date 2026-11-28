// 경로: client/src/api/index.js
// 수정: 2026-04-26 — Capacitor 앱 호환성 개선
//   1) publicAPI/uploadFile 의 raw fetch → axios http 인스턴스로 통합
//      (file:// 프로토콜 환경에서 상대경로가 동작 안 하는 문제 해결)
//   2) 401 redirect URL 을 Capacitor 앱에서 절대 URL 로 변경
//   3) WS_BASE 의 '/ws' → '/talk/ws' (nginx 301 리다이렉트로 인한 무한 재연결 해결)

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
      // [FIX] Capacitor 앱은 file:// 또는 https://localhost 에서 실행되므로
      //   상대경로 '/talk/login' 점프가 동작 안 함 → 절대 URL 사용
      const loginPath = isAdmin ? '/talk/sysadmin/login' : '/talk/login'
      window.location.href = isCapacitorApp
        ? `${TALK_SERVER}${loginPath}`
        : loginPath
    }
    // [NEW 2026-09-13] 소속 회원사 비활성 → 사용 제한 페이지로 이동.
    //   403 이므로 위 401 로그아웃 분기를 타지 않는다(재로그인 루프 방지).
    //   세션 정리는 여기서 직접 한다.
    if (err.response?.status === 403 && err.response?.data?.code === 'tenant_inactive'
        && !isLoginCall) {
      const tn = encodeURIComponent(err.response.data.tenantName || '')
      window._atLogoutFlag = true
      try {
        localStorage.removeItem('at_token')
        localStorage.removeItem('at_user')
        sessionStorage.removeItem('at_token_s')
      } catch (_) {}
      window._atLogoutFlag = false
      const target = `/talk/restricted?tenant=${tn}`
      window.location.href = isCapacitorApp ? `${TALK_SERVER}${target}` : target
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
      // [FIX 2026-04-29 v10] find-pw 의 'code' 필드도 보존 (erp_member / email_not_found 분기용)
      const d = err.response.data
      if (d.remaining !== undefined || d.invalidated !== undefined ||
          d.expired   !== undefined || d.needOtp    !== undefined ||
          d.code      !== undefined || d.tenantName !== undefined) {
        const enriched = new Error(msg)
        if (d.remaining   !== undefined) enriched.remaining   = d.remaining
        if (d.invalidated !== undefined) enriched.invalidated = d.invalidated
        if (d.expired     !== undefined) enriched.expired     = d.expired
        if (d.needOtp     !== undefined) enriched.needOtp     = d.needOtp
        if (d.code        !== undefined) enriched.code        = d.code
        if (d.username    !== undefined) enriched.username    = d.username
        if (d.tenantName  !== undefined) enriched.tenantName  = d.tenantName  // [NEW 2026-09-13]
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
  // [FIX 2026-06-11 v4] 말풍선 안읽음 카운트 실시간 재조회(서버 권위값). read_sync 시 호출.
  readCounts:   (roomId)                 => http.get(`/rooms/${roomId}/read-counts`),
  createDirect: (targetUserId)           => http.post('/rooms/direct', { targetUserId }),
  createSelf:   ()                       => http.post('/rooms/self'),   // 나와의 채팅 (조회/생성)
  createGroup:  (name, memberIds, scope) => http.post('/rooms/group', { name, memberIds, scope }),
  // [통일] Flutter와 동일 — 멤버 추가는 /members 로 즉시 가입(room_added). /invite(pending)는 미사용.
  addMembers:   (roomId, memberIds)      => http.post(`/rooms/${roomId}/members`, { memberIds }),
  invite:       (roomId, memberIds)      => http.post(`/rooms/${roomId}/invite`, { memberIds }),
  acceptDirect: (roomId)                 => http.post(`/rooms/${roomId}/accept`),
  rejectDirect: (roomId)                 => http.post(`/rooms/${roomId}/reject`),
  leave:        (roomId)                 => http.delete(`/rooms/${roomId}/members/me`),
  // [NEW 2026-07-12] 채팅방 관리 — 즐겨찾기 / 알림 / 일괄 처리
  //   ※ '나가기'는 bulk 미지원(정책 얽힘) → leave 를 순차 호출
  setFavorite:  (roomId, favorite)       => http.patch(`/rooms/${roomId}/favorite`, { favorite }),
  setMuted:     (roomId, muted)          => http.patch(`/rooms/${roomId}/notify`, { muted }),
  markRead:     (roomId)                 => http.put(`/rooms/${roomId}/read`),
  bulk:         (roomIds, action)        => http.post('/rooms/bulk', { roomIds, action }),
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
  // [NEW 2026-07-22] 개선안 #1 — 현재 내 계정 상태(외부공개 포함) 실시간 조회
  me:      () => http.get('/users/me'),
}

// ── Public ─────────────────────────────────────────────
// [FIX 2026-04-26] raw fetch → axios http 인스턴스
//   기존: fetch('/talk/api/...') 상대경로는 Capacitor 앱(https://localhost)에서
//        자기 자신에 요청 → 실패
//   수정: http 인스턴스가 isCapacitorApp 분기로 절대/상대 baseURL 자동 처리
export const publicAPI = {
  tenants:     () => http.get('/tenants/public'),
  checkTenant: (name) => http.get('/tenants/check', { params: { name } }),
}

// ── Upload ──────────────────────────────────────────────
// [FIX 2026-04-26] raw fetch → axios http 인스턴스
//   FormData 의 Content-Type 은 boundary 와 함께 브라우저가 자동 설정해야 하므로
//   기본 'application/json' 헤더를 undefined 로 덮어써서 axios 가 자동 처리하게 함
export const uploadFile = async (file, onProgress) => {
  const form = new FormData()
  form.append('file', file)
  try {
    return await http.post('/upload', form, {
      headers: { 'Content-Type': undefined },
      // [NEW 2026-06-24] 업로드 진행률 콜백 — 낙관적 말풍선 진행 표시용
      onUploadProgress: (e) => {
        if (onProgress && e.total) onProgress(e.loaded / e.total)
      },
    })
  } catch (e) {
    // [NEW 2026-06-24] 413(파일 크기 초과) → 서버 메시지 우선, 없으면 기본 안내
    const status = e?.response?.status
    const serverMsg = e?.response?.data?.error
    if (status === 413) {
      throw new Error(serverMsg || '파일 크기는 50MB 이하만 가능합니다.')
    }
    // axios 에러는 이미 응답 인터셉터에서 message 정제됨
    throw new Error(serverMsg || e.message || '업로드 실패')
  }
}

// ── 통합 검색 ───────────────────────────────────────────
export const searchAPI = {
  search: (q) => http.get('/search', { params: { q } }),
}

// ── 파트너 관리 ─────────────────────────────────────────
export const partnerAPI = {
  // 파트너 해제 — partner_invites 레코드 삭제 (해당 테넌트와의 관계만)
  remove: (partnerId) => http.delete(`/partners/${partnerId}`),
  // [FIX 파트너 강제탈퇴] 파트너 계정 비활성화 + 관계 해제 + 채팅방 퇴장
  forceLeave: (partnerId) => http.post(`/partners/${partnerId}/force-leave`),
}

export default http

// ── Capacitor 앱용 WebSocket URL ──────────────────────────────
// [FIX 2026-04-26] '/ws' → '/talk/ws'
//   nginx 가 /ws 를 /talk/ws 로 301 리다이렉트하는데
//   WebSocket 은 리다이렉트를 따라가지 못해 connection 실패 → 무한 재시도
//   웹과 동일하게 /talk/ws 경로 사용으로 통일
export const WS_BASE = isCapacitorApp
  ? `wss://talk.k-fs.co.kr/talk/ws`
  : '/talk/ws'


// ============================================================
// v2 API (2026-04-27 추가)
// ============================================================

// ── 상태 메시지 ─────────────────────────────────────
export const statusAPI = {
  // statusMessage: string (~80자) | null  (null이면 상태 해제)
  // statusEmoji:   string (~8자)   | null
  // statusUntil:   ISO 시각 string  | null  (null이면 만료 없음)
  update: (statusMessage, statusEmoji, statusUntil) =>
    http.put('/users/me/status', { statusMessage, statusEmoji, statusUntil }),
}

// ── 메시지 이모지 반응 ────────────────────────────
export const reactionAPI = {
  // 토글 — 이미 있으면 제거, 없으면 추가
  toggle: (messageId, emoji) =>
    http.post(`/messages/${messageId}/reactions`, { emoji }),
  // 명시적 제거
  remove: (messageId, emoji) =>
    http.delete(`/messages/${messageId}/reactions/${encodeURIComponent(emoji)}`),
}

// ── 즐겨찾기 (주소록) ─────────────────────────────
export const favoriteAPI = {
  list:   ()             => http.get('/users/me/favorites'),
  add:    (targetUserId) => http.post('/users/me/favorites', { targetUserId }),
  remove: (targetUserId) => http.delete(`/users/me/favorites/${targetUserId}`),
}

// ── 채팅방 고정 ───────────────────────────────────
export const pinAPI = {
  // pinned: true=고정, false=해제
  toggle: (roomId, pinned) => http.post(`/rooms/${roomId}/pin`, { pinned }),
}

// ── 통합 검색 (주소록 5탭) ──────────────────────────
export const contactSearchAPI = {
  // category: 'all' | 'members' | 'rooms' | 'messages' | 'files'
  search: (q, category = 'all', limit = 20) =>
    http.get('/search/contacts', { params: { q, category, limit } }),
}

// ── LiveKit ─────────────────────────────────────────
export const livekitAPI = {
  getToken: (roomId, body) => http.post(`/rooms/${roomId}/livekit-token`, body || {}),
  canRecord: (roomId) => http.get(`/rooms/${roomId}/can-record`),
}