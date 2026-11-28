// 경로: client/src/api/adminApi.js
// 수정: 2026-04-05 — baseURL /talk/api (URL prefix 구조화)

import axios from 'axios'

const adminHttp = axios.create({
  baseURL: '/talk/api',
  headers: { 'Content-Type': 'application/json' },
})

// 요청 인터셉터 — at_admin_token 첨부
adminHttp.interceptors.request.use(cfg => {
  console.log('[adminHttp 요청]', cfg.method?.toUpperCase(), cfg.url, cfg.data)
  const token = localStorage.getItem('at_admin_token')
  if (token) cfg.headers.Authorization = `Bearer ${token}`
  return cfg
})

// 응답 인터셉터 — 401 시 관리자 로그인으로 이동
adminHttp.interceptors.response.use(
  res => {
    console.log('[adminHttp 응답]', res.config?.method?.toUpperCase(), res.config?.url, res.status, res.data)
    return res.data
  },
  err => {
    const url    = err.config?.url || ''
    const status = err.response?.status
    if (status === 401 && url !== '/admin/login') {
      localStorage.removeItem('at_admin_token')
      localStorage.removeItem('at_admin_user')
      window.location.href = '/talk/sysadmin/login'
    }
    let msg = '서버 오류'
    if (status === 502 || status === 503 || status === 504) {
      msg = '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.'
    } else if (status === 403) {
      const raw = err.response?.data?.error || ''
      msg = raw === 'forbidden' || raw === 'Forbidden'
        ? '내부 서비스 인증 오류입니다. 서버 설정(INTERNAL_SECRET)을 확인해주세요.'
        : raw || '권한이 없습니다.'
    } else if (typeof err.response?.data === 'object' && err.response?.data?.error) {
      msg = err.response.data.error
    }
    return Promise.reject(new Error(msg))
  }
)

// ── 관리자 인증 ─────────────────────────────────────────
export const adminAuthAPI = {
  login: (email, password) => adminHttp.post('/admin/login', { email, password }),
}

// ── 관리자 API ──────────────────────────────────────────
export const adminAPI = {
  dashboard:        ()                   => adminHttp.get('/admin/dashboard'),
  tenants:          ()                   => adminHttp.get('/admin/tenants'),
  createTenant:     (data)               => adminHttp.post('/admin/tenants', data),
  toggleTenant:     (id)                 => adminHttp.put(`/admin/tenants/${id}/toggle`),
  updateTenant:     (id, data)           => adminHttp.put(`/admin/tenants/${id}`, data),
  users:            (params)             => adminHttp.get('/admin/users', { params }),
  createUser:       (data)               => adminHttp.post('/admin/users', data),
  approve:          (id, approve)        => adminHttp.put(`/admin/users/${id}/approve`, { approve }),
  unlock:           (id)                 => adminHttp.put(`/admin/users/${id}/unlock`),
  clearFail:        (id)                 => adminHttp.put(`/admin/users/${id}/clear-fail`),
  resetPw:          (id, newPassword)    => adminHttp.put(`/admin/users/${id}/reset-pw`, { newPassword }),
  stats:            ()                   => adminHttp.get('/admin/stats'),
  applications:     (params)             => adminHttp.get('/admin/applications', { params }),
  approveApp:       (id)                 => adminHttp.put(`/admin/applications/${id}/approve`),
  rejectApp:        (id, rejectReason)   => adminHttp.put(`/admin/applications/${id}/reject`, { rejectReason }),
  orgRequests:      ()                   => adminHttp.get('/admin/org-requests'),
  approveOrgReq:    (id)                 => adminHttp.put(`/admin/org-requests/${id}/approve`),
  sysResources:     ()                   => adminHttp.get('/admin/system-resources'),
  erpSyncLogs:      (limit=7)            => adminHttp.get(`/admin/erp-sync-logs?limit=${limit}`),
  backupLogs:       (limit=30)           => adminHttp.get(`/admin/backup-logs?limit=${limit}`),
  errorLogs:        (limit=50)           => adminHttp.get(`/admin/error-logs?limit=${limit}`),
  erpStatus:        ()                   => adminHttp.get('/admin/erp-status'),
  setTenantVisible: (id, val)            => adminHttp.put(`/admin/tenants/${id}`, { is_external_visible: val }),
  // [NEW 2026-11-24] 고객사(ERP 회원사) 톡 담당자 지정
  tenantAdminCounts:     ()                    => adminHttp.get('/admin/tenant-admins'),
  tenantAdmins:          (tenantId)            => adminHttp.get(`/admin/tenant-admins/${tenantId}`),
  tenantAdminCandidates: (tenantId, q = '')    => adminHttp.get(`/admin/tenant-admins/${tenantId}/candidates`, { params: { q } }),
  grantTenantAdmin:      (tenantId, userId)    => adminHttp.post(`/admin/tenant-admins/${tenantId}`, { userId }),
  revokeTenantAdmin:     (tenantId, userId)    => adminHttp.delete(`/admin/tenant-admins/${tenantId}/${userId}`),
  // [NEW 2026-11-24] 협력사(파트너·비회원) 연결 · 대화방 사용 제한 — 허용 / 다시 제한 / 비회원 기한 연장
  tenantPartners:        (tenantId)            => adminHttp.get(`/admin/tenant-partners/${tenantId}`),
  allowPartner:          (tenantId, userId)    => adminHttp.post(`/admin/tenant-partners/${tenantId}/${userId}/allow`, {}),
  restrictPartner:       (tenantId, userId)    => adminHttp.post(`/admin/tenant-partners/${tenantId}/${userId}/restrict`, {}),
  extendGuest:           (tenantId, userId, days) => adminHttp.post(`/admin/tenant-partners/${tenantId}/${userId}/extend`, { days }),
  setUserVisible:   (id, val)            => adminHttp.put(`/admin/users/${id}/visible`, { is_external_visible: val }),
  toggleExternal:   (id, visible)        => adminHttp.put(`/admin/users/${id}/visible`, { is_external_visible: visible }),
  setNotifySender:  (id, val)            => adminHttp.put(`/admin/users/${id}/notify-sender`, { is_notify_sender: val }),
  setUserActive:    (id, val)            => adminHttp.put(`/admin/users/${id}/active`, { is_active: val }),
  setUserAvatar:    (id, avatar_base64)  => adminHttp.put(`/admin/users/${id}/avatar`, { avatar_base64 }),
  setUserTenant:    (id, tenant_id)      => adminHttp.put(`/admin/users/${id}/tenant`, { tenant_id }),
  setUserName:      (id, username)       => adminHttp.put(`/admin/users/${id}/name`, { username }),
  // [NEW] 개발환경 — Docker 서비스 링크 / 테이블 구조
  devServices:      ()                   => adminHttp.get('/admin/dev/services'),
  devTables:        ()                   => adminHttp.get('/admin/dev/tables'),
  diskStats:        (limit=15)           => adminHttp.get(`/admin/disk-stats?limit=${limit}`),
  monitorLive:      ()                   => adminHttp.get('/admin/monitor/live'),
  erpSyncErrors:    (params={})          => adminHttp.get('/admin/erp-sync-errors', { params }),
  normalMembers:    ()                   => adminHttp.get('/admin/users', { params: { tenantType: 2, pending: 'true', page: 1, limit: 200 } }),
  generalMembers:   ()                   => adminHttp.get('/admin/users', { params: { tenantType: 3, pending: 'true', page: 1, limit: 200 } }),
  withdrawalApprove:(id)                 => adminHttp.delete(`/admin/users/${id}`),
  withdrawalReject: (id)                 => adminHttp.put(`/admin/users/${id}/withdrawal/reject`),
  erpSyncRun:       ()                   => adminHttp.post('/admin/erp-sync/run'),
  erpSyncRunTenant: (tenantIds)          => adminHttp.post('/admin/erp-sync/run/tenant', { tenantIds }),
  erpSyncRunEmpno:  (empNos)             => adminHttp.post('/admin/erp-sync/run/empno',  { empNos }),
  erpSyncRunUserId: (userIds)            => adminHttp.post('/admin/erp-sync/run/userid', { userIds }),
  backupRun:        ()                   => adminHttp.post('/admin/backup/run'),
  clearErpLogs:     ()                   => adminHttp.delete('/admin/erp-sync-logs'),
  clearBackupLogs:  ()                   => adminHttp.delete('/admin/backup-logs'),
  accessPolicies:      ()                => adminHttp.get('/admin/access-policies'),
  saveAccessPolicies:  (policies)        => adminHttp.put('/admin/access-policies', { policies }),
  alimtalkTemplates:   ()                => adminHttp.get('/admin/alimtalk/templates'),
  updateAlimtalkTpl:   (id, data)        => adminHttp.put(`/admin/alimtalk/templates/${id}`, data),
  alimtalkTplStatus:   (id, status)      => adminHttp.patch(`/admin/alimtalk/templates/${id}/status`, { status }),
  alimtalkLogs:        (limit=50)        => adminHttp.get(`/admin/alimtalk/logs?limit=${limit}`),
  alimtalkSend:        (templateId, targets, variables) =>
                         adminHttp.post('/admin/alimtalk/send', { templateId, targets, variables }),
  alimtalkSchedule:    (templateId, targets, variables, scheduledAt) =>
                         adminHttp.post('/admin/alimtalk/schedule', { templateId, targets, variables, scheduledAt }),
  alimtalkSchedules:   ()                => adminHttp.get('/admin/alimtalk/schedules'),
  alimtalkScheduleCancel: (id)           => adminHttp.delete(`/admin/alimtalk/schedules/${id}`),
  alimtalkBotProfile:     ()             => adminHttp.get('/admin/alimtalk/bot-profile'),
  alimtalkBotProfileSave: (data)         => adminHttp.put('/admin/alimtalk/bot-profile', data),

  // ── [v2 PATCH 2026-04-27] 공지사항 관리 ─────────────────
  notices:           ()                 => adminHttp.get('/admin/notices'),
  createNotice:      (data)             => adminHttp.post('/admin/notices', data),
  updateNotice:      (id, data)         => adminHttp.put(`/admin/notices/${id}`, data),
  toggleNotice:      (id)               => adminHttp.patch(`/admin/notices/${id}/toggle`),
  deleteNotice:      (id)               => adminHttp.delete(`/admin/notices/${id}`),
}
