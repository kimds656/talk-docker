/**
 * 사용자 표시 이름 헬퍼
 * alias_seq > 0 이면 "이름(N)", 0 이면 이름만
 */
export function displayName(user) {
  if (!user) return ''
  // [NEW 2026-06-24] 보는 사람이 지정한 개인 별칭(카톡식 rename)이 최우선
  if (user.alias && String(user.alias).trim()) return String(user.alias).trim()
  if (!user.username) return ''
  const seq = Number(user.aliasSeq ?? user.alias_seq ?? 0)
  return seq > 0 ? `${user.username}(${seq})` : user.username
}

// ════════════════════════════════════════════════════════════════
// [v3 2026-04-28] 사용자 계정 유형 — accountType 체계
// ════════════════════════════════════════════════════════════════
//
// member_type 값과 accountType 매핑:
//   0 → 'system'  (시스템 봇, 알림 계정)
//   1 → 'erp'     (ERP 회원, 사내 직원)
//   2 → 'partner' (파트너, 외부 ERP사 멤버)
//   9 → 'guest'   (1회성 게스트)
//
// 사용 예:
//   const account = getAccountType(user)
//   if (isGuest(user))   { /* 1회성 사용자 차단 */ }
//   if (isPartner(user)) { /* 파트너 전용 UI */ }
//   if (isErp(user))     { /* ERP 회원만 가능한 기능 */ }

/**
 * 사용자의 accountType 추출
 * 1순위: 서버가 보낸 user.accountType (server.js v3+)
 * 2순위: user.memberType 으로부터 derive (호환성, server.js v2 또는 누락 시)
 */
export function getAccountType(user) {
  if (!user) return 'unknown'
  if (user.accountType) return user.accountType
  return memberTypeToAccountType(user.memberType)
}

/** member_type 숫자 → accountType 문자열 변환 */
export function memberTypeToAccountType(memberType) {
  const n = Number(memberType)
  if (n === 0) return 'system'
  if (n === 1) return 'erp'
  if (n === 2) return 'partner'
  if (n === 9) return 'guest'
  return 'unknown'
}

/** ERP 회원 여부 (사내 직원) */
export function isErp(user) {
  return getAccountType(user) === 'erp'
}

/** 파트너 여부 (외부 ERP사 멤버) */
export function isPartner(user) {
  return getAccountType(user) === 'partner'
}

/** 1회성 게스트 여부 */
export function isGuest(user) {
  return getAccountType(user) === 'guest'
}

/** 비-ERP 사용자 여부 (파트너 + 1회성) */
export function isExternal(user) {
  const t = getAccountType(user)
  return t === 'partner' || t === 'guest'
}

// ── 권한 체크 헬퍼 ──────────────────────────────────────────────
//
// [v3 2026-04-28] 정책 테이블 기반 권한 체크
//   서버가 로그인 응답 + WebSocket 'permissions_updated' 이벤트로 발송하는
//   user.permissions 객체를 우선 사용. 없으면 fallback 으로 정적 분기.
//
// 서버 응답 형식 (server.js getPermissions()):
//   user.permissions = {
//     matrix: {
//       direct: { 1: true, 2: true, 9: false },   // 자기 → 대상별 1:1 채팅 가능?
//       group:  { 1: true, 2: true, 9: false },   // 자기 → 대상별 그룹 초대 가능?
//       note:   { 1: true, 2: true, 9: false },   // 자기 → 대상별 쪽지 가능?
//       record: { 1: true, 2: false, 9: false },  // 자기 → 대상별 녹취 가능?
//     },
//     canStartDirect:    true,   // 어딘가는 1:1 가능
//     canCreateGroup:    true,   // 그룹 만들기 가능
//     canAddMember:      true,   // 멤버 추가 가능
//     canSendNote:       true,   // 쪽지 발송 가능
//     canRecord:         true,   // 영상통화 녹취 가능
//     canInviteExternal: true,   // 외부 초대 (ERP만)
//   }

/** 외부 초대 가능 여부 (파트너 이메일 초대 + 1회성 링크 생성) — ERP 만 */
export function canInviteExternal(user) {
  if (user?.permissions?.canInviteExternal !== undefined) {
    return !!user.permissions.canInviteExternal
  }
  return isErp(user)  // fallback
}

/** 채팅방 멤버 추가 가능 여부 — 정책 테이블의 allow_group 기반 */
export function canAddMember(user) {
  if (user?.permissions?.canAddMember !== undefined) {
    return !!user.permissions.canAddMember
  }
  return isErp(user) || isPartner(user)  // fallback
}

/** 그룹 채팅 생성 가능 여부 — 정책 테이블의 allow_group 기반 */
export function canCreateGroup(user) {
  if (user?.permissions?.canCreateGroup !== undefined) {
    return !!user.permissions.canCreateGroup
  }
  return isErp(user) || isPartner(user)  // fallback
}

/** 1:1 채팅 시작 가능 여부 — 정책 테이블의 allow_direct 기반 */
export function canStartDirect(user) {
  if (user?.permissions?.canStartDirect !== undefined) {
    return !!user.permissions.canStartDirect
  }
  return isErp(user) || isPartner(user)  // fallback
}

/** 쪽지 발송 가능 여부 — 정책 테이블의 allow_note 기반 */
export function canSendNote(user) {
  if (user?.permissions?.canSendNote !== undefined) {
    return !!user.permissions.canSendNote
  }
  return isErp(user) || isPartner(user)  // fallback
}

/** 영상통화 녹취 가능 여부 — 정책 테이블의 allow_record 기반 */
export function canRecord(user) {
  if (user?.permissions?.canRecord !== undefined) {
    return !!user.permissions.canRecord
  }
  return isErp(user)  // fallback
}

/** 주소록 조회 가능 여부 — 1회성은 주소록 자체가 없음 */
export function canViewContacts(user) {
  return !isGuest(user)
}

// ── 대상별 정책 체크 헬퍼 ───────────────────────────────────────
//
// 자기 user 가 특정 대상 사용자 (target) 와 어떤 작업이 가능한지 체크.
// matrix[action][target.memberType] 값 기반.
//
// 예: canStartDirectWith(user, target) → user.permissions.matrix.direct[target.memberType]

/** 특정 대상에게 1:1 채팅 시작 가능 여부 */
export function canStartDirectWith(user, target) {
  const mt = Number(target?.memberType)
  const m  = user?.permissions?.matrix?.direct
  if (m && (mt === 1 || mt === 2 || mt === 9)) return !!m[mt]
  // fallback: 정적 분기
  return canStartDirect(user)
}

/** 특정 대상을 그룹에 추가 가능 여부 */
export function canAddMemberOf(user, target) {
  const mt = Number(target?.memberType)
  const m  = user?.permissions?.matrix?.group
  if (m && (mt === 1 || mt === 2 || mt === 9)) return !!m[mt]
  return canAddMember(user)
}

/** 특정 대상에게 쪽지 발송 가능 여부 */
export function canSendNoteTo(user, target) {
  const mt = Number(target?.memberType)
  const m  = user?.permissions?.matrix?.note
  if (m && (mt === 1 || mt === 2 || mt === 9)) return !!m[mt]
  return canSendNote(user)
}

// ════════════════════════════════════════════════════════════════
// 한글 레이블 / 색상 (v3 체계)
// ════════════════════════════════════════════════════════════════

/**
 * tenants.tenant_type → 한글 레이블 (v3)
 * 0=시스템  1=ERP회원사  2=파트너회원사  9=1회성게스트
 */
export function tenantTypeLabel(tenantType) {
  switch (Number(tenantType)) {
    case 0:  return '시스템'
    case 1:  return 'ERP회원사'
    case 2:  return '파트너'
    case 9:  return '1회성'
    default: return ''
  }
}

/**
 * member_type → 한글 레이블 (v3)
 * 0=시스템  1=ERP  2=파트너  9=1회성
 */
export function memberTypeLabel(memberType) {
  switch (Number(memberType)) {
    case 0:  return '시스템'
    case 1:  return 'ERP회원'
    case 2:  return '파트너'
    case 9:  return '1회성'
    default: return ''
  }
}

/** accountType → 한글 레이블 */
export function accountTypeLabel(accountType) {
  switch (accountType) {
    case 'system':  return '시스템'
    case 'erp':     return 'ERP회원'
    case 'partner': return '파트너'
    case 'guest':   return '1회성'
    default: return ''
  }
}

/**
 * tenant_type → 색상 (v3, tenants 테이블 기준)
 */
export function tenantTypeColor(tenantType) {
  switch (Number(tenantType)) {
    case 0:  return { bg: 'rgba(148,163,184,0.15)', color: '#94a3b8' }  // 시스템
    case 1:  return { bg: 'rgba(96,165,250,0.15)',  color: '#60a5fa' }  // ERP회원사
    case 2:  return { bg: 'rgba(167,139,250,0.15)', color: '#a78bfa' }  // 파트너
    case 9:  return { bg: 'rgba(251,191,36,0.15)',  color: '#fbbf24' }  // 1회성
    default: return { bg: 'rgba(255,255,255,0.05)', color: '#4a5a7a' }
  }
}

/**
 * member_type → 색상 (v3)
 */
export function memberTypeColor(memberType) {
  switch (Number(memberType)) {
    case 0:  return { bg: 'rgba(148,163,184,0.15)', color: '#94a3b8' }
    case 1:  return { bg: 'rgba(96,165,250,0.15)',  color: '#60a5fa' }
    case 2:  return { bg: 'rgba(167,139,250,0.15)', color: '#a78bfa' }
    case 9:  return { bg: 'rgba(251,191,36,0.15)',  color: '#fbbf24' }
    default: return { bg: 'rgba(255,255,255,0.05)', color: '#4a5a7a' }
  }
}
