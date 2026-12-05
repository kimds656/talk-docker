// 경로: client/src/api/tenantAdminApi.js
// [NEW 2026-11-24] 고객사(ERP 회원사) 관리자 화면 API
//   · 진입/세션 발급은 일반 로그인 토큰(http) 사용.
//   · 관리 API 는 관리자 세션 토큰(at_ta_token, sessionStorage — 탭을 닫으면 종료) 사용.
//   · 관리자 세션 만료(401)는 채팅 로그아웃이 아니라 '비밀번호 재확인' 화면으로만 보낸다.
//   · 서버가 응답 헤더 X-TA-Token 으로 새 토큰을 주면 교체(30분 슬라이딩).
import axios from 'axios'
import http, { isCapacitorApp } from './index'

const KEY = 'at_ta_token'
export const taSession = {
  get:   () => { try { return sessionStorage.getItem(KEY) } catch { return null } },
  set:   (t) => { try { sessionStorage.setItem(KEY, t) } catch {} },
  clear: () => { try { sessionStorage.removeItem(KEY) } catch {} },
}
export const TA_SESSION_EVENT = 'ta-session-expired'

const taHttp = axios.create({
  baseURL: isCapacitorApp ? 'https://talk.k-fs.co.kr/talk/api' : '/talk/api',
  headers: { 'Content-Type': 'application/json' },
})
taHttp.interceptors.request.use(cfg => {
  const t = taSession.get()
  if (t) cfg.headers.Authorization = `Bearer ${t}`
  return cfg
})
taHttp.interceptors.response.use(
  res => {
    const renewed = res.headers?.['x-ta-token']
    if (renewed) taSession.set(renewed)
    return res.data
  },
  err => {
    const status = err.response?.status
    const code   = err.response?.data?.code
    if (status === 401 || code === 'ta_forbidden') {
      taSession.clear()
      window.dispatchEvent(new CustomEvent(TA_SESSION_EVENT, { detail: { code: code || 'ta_session_required' } }))
    }
    const e = new Error(err.response?.data?.error || (status >= 502 ? '서버에 연결할 수 없습니다.' : '서버 오류'))
    e.status = status; e.code = code
    return Promise.reject(e)
  }
)

export const tenantAdminAPI = {
  // 일반 토큰
  me:          ()          => http.get('/tenant-admin/me'),
  openSession: (password)  => http.post('/tenant-admin/session', { password }),
  // 관리자 세션 토큰
  dashboard:   ()                      => taHttp.get('/tenant-admin/dashboard'),
  users:       (params)                => taHttp.get('/tenant-admin/users', { params }),
  unlock:      (id)                    => taHttp.put(`/tenant-admin/users/${id}/unlock`),
  setUserVisible: (id, visible)        => taHttp.put(`/tenant-admin/users/${id}/external-visible`, { visible }),
  tenant:      ()                      => taHttp.get('/tenant-admin/tenant'),
  setTenantVisible: (visible)          => taHttp.put('/tenant-admin/tenant/external-visible', { visible }),
  hrSync:      ()                      => taHttp.get('/tenant-admin/hr-sync'),
  partners:    ()                      => taHttp.get('/tenant-admin/partners'),
  partnerContacts: (id)                => taHttp.get(`/tenant-admin/partners/${id}/contacts`),
  userRooms:   (id, kind = 'all')      => taHttp.get(`/tenant-admin/users/${id}/rooms`, { params: { kind } }),
  unlinkPartner: (id)                  => taHttp.delete(`/tenant-admin/partners/${id}`),
  setAdmin:    (userId, enabled)       => taHttp.put(`/tenant-admin/admins/${userId}`, { enabled }),
  auditLogs:   (params)                => taHttp.get('/tenant-admin/audit-logs', { params }),

  // [NEW 2026-11-24] 퇴사자 업무 이력 — 신청 → 다른 담당자 승인 → 7일간 신청자 열람
  historyCandidates: (q = '')                 => taHttp.get('/tenant-admin/history/candidates', { params: { q } }),
  historyRequests:   ()                       => taHttp.get('/tenant-admin/history/requests'),
  createHistory:     (targetUserId, reason)   => taHttp.post('/tenant-admin/history/requests', { targetUserId, reason }),
  approveHistory:    (id, note = '')          => taHttp.put(`/tenant-admin/history/requests/${id}/approve`, { note }),
  rejectHistory:     (id, note)               => taHttp.put(`/tenant-admin/history/requests/${id}/reject`, { note }),
  cancelHistory:     (id)                     => taHttp.put(`/tenant-admin/history/requests/${id}/cancel`),
  historyRooms:      (id, params)             => taHttp.get(`/tenant-admin/history/requests/${id}/rooms`, { params }),
  historyMessages:   (id, roomId, params)     => taHttp.get(`/tenant-admin/history/requests/${id}/rooms/${roomId}/messages`, { params }),
  historyFile:       (id, messageId, opts)    => taHttp.get(`/tenant-admin/history/requests/${id}/files/${messageId}`,
                                                   { responseType: 'blob', params: opts?.preview ? { preview: 1 } : undefined }),   // preview: 화면 안 미리보기(이력 'preview')
  historySearch:     (id, q)                  => taHttp.get(`/tenant-admin/history/requests/${id}/search`, { params: { q } }),
  historyEnd:        (id)                     => taHttp.put(`/tenant-admin/history/requests/${id}/end`),
  historyEvents:     (id)                     => taHttp.get(`/tenant-admin/history/requests/${id}/events`),
  // 회사별 옵션
  settings:          ()                       => taHttp.get('/tenant-admin/settings'),
  saveSettings:      (body)                   => taHttp.put('/tenant-admin/settings', body),
  retentionPreview:  ()                       => taHttp.get('/tenant-admin/retention/preview'),
}
