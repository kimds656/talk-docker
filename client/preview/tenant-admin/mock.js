// 경로: client/preview/tenant-admin/mock.js
// 기능: 미리보기 전용 가짜 API — axios 기본 어댑터를 바꿔 실제 서버 없이 샘플 데이터로 응답한다.
//       · 실제 화면 컴포넌트(TenantAdminPage 등)를 그대로 쓰고 응답만 대체한다.
//       · 변경 요청(스위치·잠금 해제 등)은 메모리 상태만 바꾼다(새로고침하면 초기화).
//       · 모든 인물·회사·대화는 가상의 샘플이다.
import axios from 'axios'

const now = Date.now()
const ago = (d, h = 0) => new Date(now - d * 86400000 - h * 3600000).toISOString()
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const scene = { denied: false }   // 권한 없음 장면 전환용

// ── 상태 ────────────────────────────────────────────────────
const S = {
  tenant: { code: 'SAMPLE', name: '샘플상사(주)', isExternalVisible: true },
  me: { id: uid(1), name: '김담당', email: 'admin@sample.co.kr' },
  settings: { notifyParticipants: false, retentionYears: 3 },
  users: [
    { id: uid(1),  name: '김담당', email: 'admin@sample.co.kr', empNo: '1001', isActive: true,  isLocked: false, last: ago(0, 1),  ext: true,  admin: true,  since: ago(40) },
    { id: uid(2),  name: '이부담', email: 'lee@sample.co.kr',   empNo: '1002', isActive: true,  isLocked: false, last: ago(0, 3),  ext: true,  admin: true,  since: ago(12) },
    { id: uid(3),  name: '박영업', email: 'park@sample.co.kr',  empNo: '1003', isActive: true,  isLocked: true,  last: ago(2),     ext: true,  admin: false, fail: 5 },
    { id: uid(4),  name: '최회계', email: 'choi@sample.co.kr',  empNo: '1004', isActive: true,  isLocked: false, last: ago(45),    ext: false, admin: false },
    { id: uid(5),  name: '정개발', email: 'jung@sample.co.kr',  empNo: '1005', isActive: true,  isLocked: false, last: ago(1),     ext: true,  admin: false },
    { id: uid(6),  name: '한신입', email: 'han@sample.co.kr',   empNo: '1006', isActive: true,  isLocked: false, last: null,       ext: false, admin: false, created: ago(5) },
    { id: uid(7),  name: '오퇴사', email: 'oh@sample.co.kr',    empNo: '0987', isActive: false, isLocked: false, last: ago(60),    ext: false, admin: false, retired: true, deact: ago(55) },
    { id: uid(8),  name: '윤전임', email: 'yoon@sample.co.kr',  empNo: '0812', isActive: false, isLocked: false, last: ago(900),   ext: false, admin: false, retired: true, deact: ago(1200) },
  ],
  partners: [
    { id: uid(51), name: '강협력', email: 'kang@partner-a.com', company: '협력사A(주)', kind: 'partner', isActive: true, lastLoginAt: ago(3), invitedAt: ago(90), inviterName: '박영업',
      linked: true, rooms: 3, employees: 2, restricted: 0, accessExpiresAt: null, expired: false },
    { id: uid(52), name: '서외주', email: 'seo@vendor-b.com',   company: '외주개발B',   kind: 'partner', isActive: true, lastLoginAt: ago(20), invitedAt: ago(200), inviterName: '정개발',
      linked: false, rooms: 1, employees: 1, restricted: 1, accessExpiresAt: null, expired: false },
    { id: uid(53), name: '비회원-12', email: 'guest_1700@oneuse.talk', company: '비회원-12', kind: 'guest', isActive: true, lastLoginAt: ago(0, 5), invitedAt: ago(1), inviterName: '박영업',
      linked: true, rooms: 1, employees: 1, restricted: 0, accessExpiresAt: new Date(now + 5 * 3600000).toISOString(), expired: false },
    { id: uid(54), name: '비회원-9', email: 'guest_1600@oneuse.talk', company: '비회원-9', kind: 'guest', isActive: true, lastLoginAt: ago(9), invitedAt: ago(10), inviterName: '정개발',
      linked: true, rooms: 1, employees: 1, restricted: 0, accessExpiresAt: ago(3), expired: true },
  ],
  logs: [],
  requests: [
    { id: uid(91), status: 'approved', step: 3, reason: '오퇴사 담당 거래처(협력사A) 인수인계 확인', createdAt: ago(1, 5), decidedAt: ago(1, 2), startedAt: ago(1, 1),
      expiresAt: new Date(now + 6 * 86400000).toISOString(), stats: { roomsViewed: 2, searches: 1, downloads: 0 },
      target: { id: uid(7), name: '오퇴사', email: 'oh@sample.co.kr' }, requester: { id: uid(1), name: '김담당' }, approver: { id: uid(2), name: '이부담' },
      isMine: true, canDecide: false, canView: true, canEnd: true },
    { id: uid(92), status: 'pending', step: 1, reason: '2024년 계약 분쟁 관련 대화 확인 필요', createdAt: ago(0, 2), stats: { roomsViewed: 0, searches: 0, downloads: 0 },
      target: { id: uid(8), name: '윤전임', email: 'yoon@sample.co.kr' }, requester: { id: uid(2), name: '이부담' }, approver: null,
      isMine: false, canDecide: true, canView: false, canEnd: false },
    { id: uid(94), status: 'ended', step: 4, endReason: 'manual', reason: '고객 클레임 응대 이력 확인', createdAt: ago(20), decidedAt: ago(20, -2), startedAt: ago(19), endedAt: ago(18),
      expiresAt: ago(13), stats: { roomsViewed: 3, searches: 4, downloads: 1 },
      target: { id: uid(8), name: '윤전임', email: 'yoon@sample.co.kr' }, requester: { id: uid(1), name: '김담당' }, approver: { id: uid(2), name: '이부담' },
      isMine: true, canDecide: false, canView: false, canEnd: false },
    { id: uid(93), status: 'rejected', step: 2, reason: '단순 확인', createdAt: ago(10), decidedAt: ago(9), decisionNote: '열람 사유가 구체적이지 않음', stats: { roomsViewed: 0, searches: 0, downloads: 0 },
      target: { id: uid(8), name: '윤전임', email: 'yoon@sample.co.kr' }, requester: { id: uid(1), name: '김담당' }, approver: { id: uid(2), name: '이부담' },
      isMine: true, canDecide: false, canView: false, canEnd: false },
  ],
  events: {},
  restrictedRooms: {},
  sysAdmins: [
    { id: uid(71), userId: uid(1), name: '김담당', email: 'admin@sample.co.kr', isActive: true, grantedAt: ago(40), grantedBy: '시스템관리자' },
    { id: uid(72), userId: uid(2), name: '이부담', email: 'lee@sample.co.kr',   isActive: true, grantedAt: ago(12), grantedBy: '김담당' },
    { id: uid(73), userId: uid(7), name: '오퇴사', email: 'oh@sample.co.kr',    isActive: false, grantedAt: ago(300), grantedBy: '시스템관리자',
      revokedAt: ago(55), revokedBy: null, revokeNote: '퇴사(비활성) 자동해제' },
  ],
}
const log = (action, target, detail) => S.logs.unshift({ id: S.logs.length + 100, at: new Date().toISOString(), action, actorKind: 'tenant_admin', actor: S.me.name, target, detail, ip: '10.0.0.15' })
;[
  ['history.view_room', null, null, 1], ['history.approve', '오퇴사', null, 1], ['history.request', '오퇴사', { reason: '오퇴사 담당 거래처(협력사A) 인수인계 확인' }, 1],
  ['user.unlock', '정개발', { wasLocked: true }, 3], ['tenant.external_visible', null, { from: false, to: true }, 7],
  ['admin.grant', '이부담', null, 12], ['admin.auto_revoke', '오퇴사', { note: '퇴사(비활성) 자동해제' }, 55],
].forEach(([a, t, d, days], i) => S.logs.push({ id: i + 1, at: ago(days), action: a, actorKind: a === 'admin.auto_revoke' ? 'system' : 'tenant_admin',
  actor: a === 'admin.auto_revoke' ? '시스템' : (a === 'history.approve' ? '이부담' : '김담당'), target: t, detail: d, ip: a === 'admin.auto_revoke' ? null : '10.0.0.15' }))

const userView = (u) => ({
  id: u.id, name: u.name, email: u.email, empNo: u.empNo, erpRetired: !!u.retired, isActive: u.isActive, isLocked: u.isLocked,
  loginFailCount: u.fail || 0, lastLoginAt: u.last, createdAt: u.created || ago(400), isExternalVisible: u.ext,
  isTenantAdmin: u.admin, adminSince: u.admin ? u.since : null, isMe: u.id === S.me.id,
  roomCounts: u.isActive ? { direct: 3 + (u.empNo.charCodeAt(3) % 4), group: 1 + (u.empNo.charCodeAt(3) % 3), partner: u.name === '박영업' ? 2 : u.name === '정개발' ? 1 : 0 } : { direct: 2, group: 1, partner: 1 },
})
// 사용자별 대화방 샘플 (뱃지 클릭)
const userRooms = (u, kind) => {
  const me = { name: u.name, company: '샘플상사(주)', kind: 'internal', active: true, isMe: true }
  const all = [
    { id: 'ur1', type: 'direct', title: '이부담', hasPartner: false, restriction: null, lastMessageAt: ago(0, 3), members: [me, { name: '이부담', company: '샘플상사(주)', kind: 'internal', active: true }] },
    { id: 'ur2', type: 'direct', title: '강협력', hasPartner: true, restriction: null, lastMessageAt: ago(1), members: [me, { name: '강협력', company: '협력사A(주)', kind: 'partner', active: true }] },
    { id: 'ur3', type: 'group', title: '영업2팀', hasPartner: false, restriction: null, lastMessageAt: ago(0, 6), members: [me, ...['최회계', '정개발', '한신입'].map(n => ({ name: n, company: '샘플상사(주)', kind: 'internal', active: true }))] },
    { id: 'ur4', type: 'group', title: '협력사A 납품 TF', hasPartner: true, restriction: null, lastMessageAt: ago(2), members: [me, { name: '최회계', company: '샘플상사(주)', kind: 'internal', active: true }, { name: '강협력', company: '협력사A(주)', kind: 'partner', active: true }, { name: '비회원-12', company: '비회원-12', kind: 'guest', active: true }] },
    { id: 'ur5', type: 'direct', title: '서외주', hasPartner: true, restriction: 'room', lastMessageAt: ago(30), members: [me, { name: '서외주', company: '외주개발B', kind: 'partner', active: true }] },
  ]
  return all.filter(r => kind === 'all' || (kind === 'partner' ? r.hasPartner : r.type === kind))
}

// ── 퇴사자 대화 샘플 ─────────────────────────────────────────
const ROOMS = [
  { id: uid(201), type: 'direct', scope: 'internal', title: '박영업', participants: 2, externalCompanies: null, messageCount: 6, fileCount: 1, lastMessageAt: ago(57) },
  { id: uid(202), type: 'direct', scope: 'external', title: '강협력', participants: 2, externalCompanies: '협력사A(주)', messageCount: 5, fileCount: 1, lastMessageAt: ago(58) },
  { id: uid(203), type: 'group', scope: 'internal', title: '영업2팀', participants: 5, externalCompanies: null, messageCount: 4, fileCount: 0, lastMessageAt: ago(60) },
  { id: uid(204), type: 'group', scope: 'external', title: '협력사A 납품 TF', participants: 4, externalCompanies: '협력사A(주)', messageCount: 3, fileCount: 0, lastMessageAt: ago(70) },
  { id: uid(205), type: 'direct', scope: 'system', title: 'ERP', participants: 2, externalCompanies: null, messageCount: 2, fileCount: 0, lastMessageAt: ago(80) },
]
const MSGS = {
  [uid(201)]: [
    ['오퇴사', true, 'text', '박 대리님, 협력사A 3분기 단가표 최신본 공유드립니다.', 62],
    ['오퇴사', true, 'file', null, 62, '협력사A_단가표_3Q.xlsx', 48213],
    ['박영업', false, 'text', '감사합니다. 지난번 견적과 차이 있는 품목 있나요?', 61],
    ['오퇴사', true, 'text', '부품 B-12만 3% 인상됐습니다. 나머지는 동일해요.', 61],
    ['오퇴사', true, 'deleted', null, 60],
    ['박영업', false, 'text', '확인했습니다. 인수인계 문서에도 반영할게요.', 57],
  ],
  [uid(202)]: [
    ['강협력', false, 'text', '안녕하세요, 10월 납품 일정 확정 부탁드립니다.', 65],
    ['오퇴사', true, 'text', '10/14(월) 오전 입고로 확정하겠습니다.', 65],
    ['오퇴사', true, 'file', null, 64, '납품확인서_양식.pdf', 120334],
    ['강협력', false, 'text', '네 확인했습니다. 서명본 회신드리겠습니다.', 60],
    ['오퇴사', true, 'text', '감사합니다. 이후 담당은 박영업 대리입니다.', 58],
  ],
  [uid(203)]: [
    ['오퇴사', true, 'text', '이번 주 거래처 방문 일정 공유드립니다.', 62],
    ['최회계', false, 'text', '세금계산서 발행은 금요일까지 부탁드려요.', 61],
    ['오퇴사', true, 'text', '네, 목요일에 발행하겠습니다.', 61],
    ['박영업', false, 'text', '오퇴사님 그동안 고생 많으셨습니다!', 60],
  ],
  [uid(204)]: [
    ['강협력', false, 'text', 'TF 회의록 올려두었습니다.', 72],
    ['오퇴사', true, 'text', '확인했습니다. 2번 안건은 내부 검토 후 회신드릴게요.', 71],
    ['강협력', false, 'text', '네 기다리겠습니다.', 70],
  ],
  [uid(205)]: [
    ['ERP', false, 'text', '결재요청\n휴가 신청서가 도착했습니다.', 81],
    ['ERP', false, 'text', '결재완료\n지출결의서가 승인되었습니다.', 80],
  ],
}
const msgView = (roomId) => (MSGS[roomId] || []).map(([sender, isTarget, kind, content, days, fileName, fileSize], i) => ({
  id: `${roomId}-${i}`, senderName: sender, isTarget, type: kind === 'deleted' ? 'text' : kind,
  content: kind === 'deleted' ? null : (kind === 'file' ? fileName : content),
  fileName: fileName || null, fileSize: fileSize || null, hasFile: kind === 'file',
  isDeleted: kind === 'deleted', edited: false, createdAt: ago(days, 8 - i),
}))

// ── 라우팅 ──────────────────────────────────────────────────
// 오류 응답은 표식 객체로 — 배열 응답(목록)을 [status, data] 로 오인하지 않도록
const fail = (status, data) => ({ __fail: true, status, data })
function route(method, url, params, body) {
  const p = url.replace(/^.*\/talk\/api/, '').replace(/\?.*$/, '')
  const m = (re) => p.match(re)
  const ok = { ok: true }

  // 일반 토큰 영역
  if (p === '/tenant-admin/me') return scene.denied ? { isTenantAdmin: false } : { isTenantAdmin: true, tenantName: S.tenant.name }
  if (p === '/tenant-admin/session') {
    if (body?.password !== 'preview') return fail(400, { error: '비밀번호가 올바르지 않습니다. (4회 남음) — 미리보기 비밀번호: preview' })
    return { token: 'preview-token', expiresIn: 1800, tenant: { id: 't', code: S.tenant.code, name: S.tenant.name }, user: S.me }
  }

  // 대시보드
  if (p === '/tenant-admin/dashboard') {
    const a = S.users.filter(u => u.isActive)
    return {
      tenant: S.tenant,
      members: { total: S.users.length, active: a.length, inactive: S.users.length - a.length, locked: a.filter(u => u.isLocked).length,
                 today_login: 3, week_login: 5, dormant30: a.filter(u => !u.last || new Date(u.last) < new Date(now - 30 * 86400000)).length,
                 external_visible: a.filter(u => u.ext).length },
      partners: S.partners.length, admins: S.users.filter(u => u.admin && u.isActive).length, newHires30: 1,
      lastSync: { started_at: ago(0, 2), finished_at: ago(0, 2), status: 'success' },
    }
  }
  // 구성원
  if (p === '/tenant-admin/users' && method === 'get') {
    const q = String(params?.q || '').toLowerCase(), st = params?.status || 'all'
    let list = S.users.filter(u => !q || u.name.includes(q) || u.email.includes(q) || u.empNo.includes(q))
    if (st === 'active') list = list.filter(u => u.isActive)
    if (st === 'inactive') list = list.filter(u => !u.isActive)
    if (st === 'locked') list = list.filter(u => u.isActive && u.isLocked)
    if (st === 'dormant') list = list.filter(u => u.isActive && (!u.last || new Date(u.last) < new Date(now - 30 * 86400000)))
    if (st === 'admin') list = list.filter(u => u.admin)
    return { total: list.length, page: 1, limit: 50, users: list.map(userView) }
  }
  if ((m(/^\/tenant-admin\/users\/([^/]+)\/unlock$/))) { const u = S.users.find(x => x.id === m(/users\/([^/]+)\//)[1]); u.isLocked = false; u.fail = 0; log('user.unlock', u.name, { wasLocked: true }); return ok }
  if ((m(/^\/tenant-admin\/users\/([^/]+)\/revoke-tokens$/))) { const u = S.users.find(x => x.id === m(/users\/([^/]+)\//)[1]); log('user.revoke_tokens', u.name); return ok }
  if ((m(/^\/tenant-admin\/users\/([^/]+)\/external-visible$/))) { const u = S.users.find(x => x.id === m(/users\/([^/]+)\//)[1]); log('user.external_visible', u.name, { from: u.ext, to: body.visible }); u.ext = body.visible; return { ok: true, isExternalVisible: u.ext } }
  // 담당자
  if ((m(/^\/tenant-admin\/admins\/([^/]+)$/))) {
    const u = S.users.find(x => x.id === m(/admins\/([^/]+)$/)[1])
    if (!body.enabled && u.id === S.me.id) return fail(400, { error: '본인은 해제할 수 없습니다. 다른 담당자에게 요청하세요.' })
    if (!body.enabled && S.users.filter(x => x.admin && x.isActive).length <= 1) return fail(400, { error: '마지막 담당자는 해제할 수 없습니다' })
    u.admin = body.enabled; u.since = new Date().toISOString(); log(body.enabled ? 'admin.grant' : 'admin.revoke', u.name)
    return { ok: true, isTenantAdmin: u.admin }
  }
  // 회사
  if (p === '/tenant-admin/tenant' && method === 'get') return S.tenant
  if (p === '/tenant-admin/tenant/external-visible') { log('tenant.external_visible', null, { from: S.tenant.isExternalVisible, to: body.visible }); S.tenant.isExternalVisible = body.visible; return { ok: true, isExternalVisible: body.visible } }
  // 인사 반영
  if (p === '/tenant-admin/hr-sync') return {
    syncs: [0, 1, 2, 3].map(d => ({ started_at: ago(d, 2), finished_at: ago(d, 2), status: d === 2 ? 'failed' : 'success' })),
    erp: { total: 9, employed: 7, retired: 2 },
    newHires: [{ id: uid(6), name: '한신입', email: 'han@sample.co.kr', createdAt: ago(5) }],
    mismatches: [{ empNo: '1009', name: '문입사', email: null, erpRetired: false, talkActive: null, issue: 'no_account' }],
    errors: [{ at: ago(2, 2), empNo: '1009', email: null, type: 'EMAIL_MISSING', message: 'ERP 이메일 주소가 비어 있어 계정을 만들 수 없습니다' }],
  }
  // 사용자별 대화방
  if ((m(/^\/tenant-admin\/users\/([^/]+)\/rooms$/))) {
    const u = S.users.find(x => x.id === m(/users\/([^/]+)\/rooms$/)[1])
    return { user: { id: u.id, name: u.name }, rooms: userRooms(u, params?.kind || 'all') }
  }
  // 협력사 · 파트너 · 비회원
  if (p === '/tenant-admin/partners' && method === 'get') return S.partners
  if ((m(/^\/tenant-admin\/partners\/([^/]+)\/contacts$/))) {
    const x = S.partners.find(q => q.id === m(/partners\/([^/]+)\/contacts$/)[1])
    const emp = (n, e) => ({ id: 'e-' + n, name: n, email: e, active: true })
    return { rooms: [
      { id: 'c1', type: 'direct', title: '1:1 대화', participants: 2, lastMessageAt: ago(1), restriction: x.restricted ? 'room' : null, employees: [emp('박영업', 'park@sample.co.kr')] },
      ...(x.employees > 1 ? [{ id: 'c2', type: 'group', title: '협력사A 납품 TF', participants: 4, lastMessageAt: ago(2), restriction: null, employees: [emp('박영업', 'park@sample.co.kr'), emp('최회계', 'choi@sample.co.kr')] }] : []),
    ] }
  }
  if ((m(/^\/tenant-admin\/partners\/([^/]+)$/)) && method === 'delete') {
    const x = S.partners.find(q => q.id === m(/partners\/([^/]+)$/)[1])
    x.linked = false; x.restricted = x.rooms
    if (x.kind === 'guest') { x.accessExpiresAt = new Date().toISOString(); x.expired = true }
    log('partner.unlink', x.name, { rooms: x.rooms, kind: x.kind }); return { ok: true, restrictedRooms: x.rooms }
  }
  // 작업 이력
  if (p === '/tenant-admin/audit-logs') return { total: S.logs.length, page: 1, limit: 50, logs: S.logs }

  // 퇴사자 이력
  if (p === '/tenant-admin/history/candidates') return S.users.filter(u => !u.isActive).map(u => ({ id: u.id, name: u.name, email: u.email, empNo: u.empNo, deactivatedAt: u.deact, lastLoginAt: u.last }))
  if (p === '/tenant-admin/history/requests' && method === 'get') return { adminCount: S.users.filter(u => u.admin && u.isActive).length, requests: S.requests }
  if (p === '/tenant-admin/history/requests' && method === 'post') {
    const t = S.users.find(u => u.id === body.targetUserId)
    S.requests.unshift({ id: uid(900 + S.requests.length), status: 'pending', step: 1, reason: body.reason, createdAt: new Date().toISOString(),
      stats: { roomsViewed: 0, searches: 0, downloads: 0 },
      target: { id: t.id, name: t.name, email: t.email }, requester: { id: S.me.id, name: S.me.name }, approver: null, isMine: true, canDecide: false, canView: false, canEnd: false })
    log('history.request', t.name, { reason: body.reason }); return { ok: true }
  }
  if ((m(/^\/tenant-admin\/history\/requests\/([^/]+)\/(approve|reject|cancel)$/))) {
    const [, id, kind] = m(/requests\/([^/]+)\/(approve|reject|cancel)$/)
    const r = S.requests.find(x => x.id === id)
    r.status = kind === 'approve' ? 'approved' : kind === 'reject' ? 'rejected' : 'cancelled'
    r.step = 2; r.decidedAt = new Date().toISOString(); r.canDecide = false
    r.canView = kind === 'approve' && r.isMine; r.canEnd = r.canView
    if (kind !== 'cancel') r.approver = { id: S.me.id, name: S.me.name }
    if (kind === 'reject') r.decisionNote = body.note
    if (kind === 'approve') r.expiresAt = new Date(now + 7 * 86400000).toISOString()
    log(`history.${kind}`, r.target.name, kind === 'reject' ? { note: body.note } : null); return ok
  }
  if ((m(/^\/tenant-admin\/history\/requests\/([^/]+)\/end$/))) {
    const r = S.requests.find(x => x.id === m(/requests\/([^/]+)\/end$/)[1])
    Object.assign(r, { status: 'ended', step: 4, endReason: 'manual', endedAt: new Date().toISOString(), canView: false, canEnd: false })
    log('history.end', r.target.name); return ok
  }
  if ((m(/^\/tenant-admin\/history\/requests\/([^/]+)\/events$/))) {
    const r = S.requests.find(x => x.id === m(/requests\/([^/]+)\/events$/)[1])
    const E = (ev, at, actor, extra) => ({ id: ev + at, event: ev, at, actor, ip: '10.0.0.15', ...extra })
    const base = [E('request', r.createdAt, r.requester.name, { detail: { reason: r.reason } })]
    if (r.decidedAt) base.push(E(r.status === 'rejected' ? 'reject' : 'approve', r.decidedAt, r.approver?.name || '—', { detail: r.status === 'rejected' ? { note: r.decisionNote } : { days: 7 } }))
    if (r.startedAt) base.push(E('view_start', r.startedAt, r.requester.name), E('room_open', r.startedAt, r.requester.name, { room: '박영업', detail: { messages: 6 } }),
      E('search', r.startedAt, r.requester.name, { keyword: '단가표', detail: { results: 2 } }), E('room_open', r.startedAt, r.requester.name, { room: '강협력', detail: { messages: 5 } }))
    if (r.status === 'ended' && r.stats.downloads) base.push(E('download', r.startedAt, r.requester.name, { room: '박영업', detail: { fileName: '협력사A_단가표_3Q.xlsx' } }))
    base.push(...(S.events[r.id] || []))
    if (r.endedAt) base.push(E(r.endReason === 'expired' ? 'expire' : 'end', r.endedAt, r.endReason === 'expired' ? '시스템' : r.requester.name))
    return { request: { ...r }, events: base.sort((a, b) => new Date(a.at) - new Date(b.at)) }
  }
  if ((m(/^\/tenant-admin\/history\/requests\/([^/]+)\/search$/))) {
    const id = m(/requests\/([^/]+)\/search$/)[1]; const q = String(params?.q || '')
    const results = []
    for (const room of ROOMS) for (const msg of msgView(room.id)) {
      const t = msg.content || msg.fileName || ''
      if (!msg.isDeleted && t.includes(q)) results.push({ roomId: room.id, roomTitle: room.title, scope: room.scope, type: room.type, messageId: msg.id, senderName: msg.senderName, isTarget: msg.isTarget, text: t, createdAt: msg.createdAt })
    }
    ;(S.events[id] = S.events[id] || []).push({ id: 'ev' + Date.now(), event: 'search', at: new Date().toISOString(), actor: S.me.name, keyword: q, detail: { results: results.length }, ip: '10.0.0.15' })
    const r = S.requests.find(x => x.id === id); if (r) r.stats.searches++
    return { keyword: q, total: results.length, results }
  }
  if ((m(/^\/tenant-admin\/history\/requests\/([^/]+)\/rooms$/))) {
    const scope = params?.scope || 'all', type = params?.type || 'all'
    const c = (f) => ROOMS.filter(f).length
    return {
      target: { id: uid(7), name: '오퇴사', email: 'oh@sample.co.kr', deactivatedAt: ago(55) }, expiresAt: S.requests[0].expiresAt,
      counts: { all: ROOMS.length, internal: c(r => r.scope === 'internal'), external: c(r => r.scope === 'external'), system: c(r => r.scope === 'system'),
                direct: c(r => r.type === 'direct'), group: c(r => r.type === 'group') },
      rooms: ROOMS.filter(r => (scope === 'all' || r.scope === scope) && (type === 'all' || r.type === type)),
    }
  }
  if ((m(/^\/tenant-admin\/history\/requests\/[^/]+\/rooms\/([^/]+)\/messages$/))) {
    const roomId = m(/rooms\/([^/]+)\/messages$/)[1]
    if (!S.logs.some(l => l.action === 'history.view_room' && l.target === roomId)) log('history.view_room', null)
    return { messages: msgView(roomId), hasMore: false, window: { from: null, to: ago(55) } }
  }
  if ((m(/^\/tenant-admin\/history\/requests\/[^/]+\/files\/(.+)$/))) {
    log('history.download', null, { fileName: '샘플 첨부' })
    return new Blob(['미리보기용 샘플 첨부파일입니다.'], { type: 'text/plain' })
  }
  if (p === '/tenant-admin/settings' && method === 'get') return S.settings
  if (p === '/tenant-admin/settings' && method === 'put') { const from = { ...S.settings }; Object.assign(S.settings, body); log('settings.update', null, { from, to: { ...S.settings } }); return S.settings }
  if (p === '/tenant-admin/retention/preview') return {
    retentionYears: S.settings.retentionYears, unknownDateCount: 1,
    due: S.settings.retentionYears && S.settings.retentionYears <= 3 ? [{ id: uid(8), name: '윤전임', email: 'yoon@sample.co.kr', deactivatedAt: ago(1200), sentMessages: 1820 }] : [],
  }

  // 시스템 관리자 — 협력사 · 사용 제한
  if ((m(/^\/admin\/tenant-partners\/[^/]+$/))) return S.partners.map(x => ({
    id: x.id, name: x.name, email: x.email, company: x.company, kind: x.kind, linked: x.linked, activeRestrictions: x.restricted,
    status: x.restricted > 0 ? 'restricted' : x.linked ? 'linked' : 'unlinked', lastRestrictedAt: x.restricted ? ago(4) : null,
    accessExpiresAt: x.accessExpiresAt, expired: x.expired }))
  if ((m(/^\/admin\/tenant-partners\/[^/]+\/([^/]+)\/(allow|restrict|extend)$/))) {
    const [, uidv, act] = m(/\/([^/]+)\/(allow|restrict|extend)$/)
    const x = S.partners.find(q => q.id === uidv)
    if (act === 'allow') { const n = x.restricted; x.restricted = 0; x.linked = true; if (x.expired) { x.expired = false; x.accessExpiresAt = new Date(now + 7 * 86400000).toISOString() } return { ok: true, rooms: n, restored: true } }
    if (act === 'restrict') { x.linked = false; x.restricted = x.rooms; if (x.kind === 'guest') { x.expired = true; x.accessExpiresAt = new Date().toISOString() } return { ok: true, restrictedRooms: x.rooms } }
    x.expired = false; x.accessExpiresAt = new Date(Math.max(Date.now(), new Date(x.accessExpiresAt || 0).getTime()) + 7 * 86400000).toISOString()
    return { ok: true, accessExpiresAt: x.accessExpiresAt }
  }
  // 시스템 관리자 — 톡 담당자 지정
  if (p === '/admin/tenant-admins' && method === 'get') return { 't-sample': S.sysAdmins.filter(a => !a.revokedAt).length }
  if ((m(/^\/admin\/tenant-admins\/[^/]+\/candidates$/))) {
    const q = String(params?.q || '')
    return S.users.filter(u => u.isActive && (!q || u.name.includes(q) || u.email.includes(q)))
      .map(u => ({ id: u.id, name: u.name, email: u.email, isTenantAdmin: S.sysAdmins.some(a => a.userId === u.id && !a.revokedAt) }))
  }
  if ((m(/^\/admin\/tenant-admins\/[^/]+\/([^/]+)$/)) && method === 'delete') {
    const a = S.sysAdmins.find(x => x.userId === m(/\/([^/]+)$/)[1] && !x.revokedAt)
    Object.assign(a, { revokedAt: new Date().toISOString(), revokedBy: '시스템관리자', revokeNote: '시스템 관리자 해제' }); return ok
  }
  if ((m(/^\/admin\/tenant-admins\/[^/]+$/)) && method === 'post') {
    const u = S.users.find(x => x.id === body.userId)
    S.sysAdmins.unshift({ id: uid(800 + S.sysAdmins.length), userId: u.id, name: u.name, email: u.email, isActive: true, grantedAt: new Date().toISOString(), grantedBy: '시스템관리자' }); return ok
  }
  if ((m(/^\/admin\/tenant-admins\/[^/]+$/))) return { tenant: { id: 't-sample', code: S.tenant.code, name: S.tenant.name, isErp: true }, admins: S.sysAdmins }

  return fail(404, { error: `미리보기에 없는 API: ${method.toUpperCase()} ${p}` })
}

// ── axios 어댑터 교체 (화면 모듈보다 먼저 import 되어야 함) ──────────
axios.defaults.adapter = (config) => new Promise((resolve, reject) => {
  const url = (config.baseURL || '') + (config.url || '')
  let body = config.data
  try { if (typeof body === 'string') body = JSON.parse(body) } catch {}
  const out = route((config.method || 'get').toLowerCase(), url, config.params, body)
  const [status, data] = out && out.__fail ? [out.status, out.data] : [200, out]
  setTimeout(() => {
    const res = { data, status, statusText: String(status), headers: {}, config, request: {} }
    if (status >= 400) {
      const err = new Error(data?.error || 'error'); err.config = config; err.response = res
      reject(err)
    } else resolve(res)
  }, 120)
})
