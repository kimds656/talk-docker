// 경로: client/src/components/ui/UserProfileChip.jsx
// 기능: 사용자 프로필 칩 — 앱 전반의 프로필 표시 일관성 보장
//
// 사양 (스크린샷 기준):
//   [원형 아바타] | [이름 + ERP 배지 inline] / [회사명 작게 회색]
//
// 변형 (variant):
//   'compact'  : 한 줄 — 아바타(작게) + 이름 + (선택) 배지 (좁은 공간용)
//   'default'  : 두 줄 — 아바타 + (이름+배지) / 회사명 (목록 행 / 카드)
//   'card'     : 두 줄 + 부서까지 — 아바타 크게 (프로필 카드 / 모달 헤더)
//
// 사용처 통일 효과:
//   - ContactsPanel · ChatPanel 1:1 타일
//   - GroupSettingsModal 멤버 행
//   - NoteModal 수신자 / 발신자 행
//   - DirectModal · UserPickerScreen 선택 행
//   - ProfileMenuPopup · MoreSubNav 헤더
//   - 향후 추가될 모든 사용자 표시 자리

import Avatar from './Avatar'

/// 모든 ERP 사용자(같은 테넌트 + 협업) → 'ERP' / memberType=2 → 파트너 / memberType=9 → 1회성
/// [FIX 2026-05-08] '사내' 별도 분기 제거 — 사용자 테넌트유형 라벨 전 화면 통일
function MemberBadge({ user }) {
  if (!user) return null
  const mt = Number(user.memberType ?? 1)
  if (mt === 9) return <span className="at-tag p">1회성</span>
  if (mt === 2) return <span className="at-tag g">파트너</span>
  return <span className="at-tag e">ERP</span>
}

export default function UserProfileChip({
  user,
  variant = 'default',     // 'compact' | 'default' | 'card'
  showBadge = true,        // ERP/사내/파트너 배지 표시
  showTenant = true,       // 회사명 표시
  showDepartment = false,  // 부서명 표시 (card 에서만 권장)
  showStatusDot = false,   // 아바타에 온/오프라인 점
  keepColor = false,       // 오프라인이어도 컬러 유지
  rightSlot = null,        // 우측 액션 영역 (예: 버튼 / 칩)
  onClick = null,          // 행 전체 클릭
  className = '',
  style: extraStyle = {},
}) {
  if (!user) return null

  const name       = user.displayName || user.username || user.name || '?'
  const tenantName = user.tenantName || user.tenant_name || ''
  const department = user.department || ''

  // 사이즈 매핑 (Avatar.jsx 의 size 단위 = px*4)
  const avatarSize = variant === 'compact' ? 7
                   : variant === 'card'    ? 14
                   : 10  // default
  const nameFontSize = variant === 'compact' ? 12.5
                     : variant === 'card'    ? 16
                     : 13
  const tenantFontSize = variant === 'card' ? 12 : 10.5

  // ── compact: 한 줄 ─────────────────────────────────────
  if (variant === 'compact') {
    return (
      <div
        className={className}
        onClick={onClick}
        style={{
          display:'flex', alignItems:'center', gap:8,
          cursor: onClick ? 'pointer' : undefined,
          minWidth:0,
          ...extraStyle,
        }}
      >
        <Avatar user={user} size={avatarSize} rounded="circle"
          showStatusDot={showStatusDot} keepColor={keepColor} />
        <span style={{
          fontSize: nameFontSize, fontWeight: 600, color: 'var(--text-1)',
          overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
          flex:1, minWidth:0,
        }}>{name}</span>
        {showBadge && <MemberBadge user={user} />}
        {rightSlot}
      </div>
    )
  }

  // ── default · card: 두 줄 ───────────────────────────────
  return (
    <div
      className={className}
      onClick={onClick}
      style={{
        display:'flex', alignItems:'center', gap:10,
        cursor: onClick ? 'pointer' : undefined,
        minWidth:0,
        ...extraStyle,
      }}
    >
      <Avatar user={user} size={avatarSize} rounded="circle"
        showStatusDot={showStatusDot} keepColor={keepColor} />

      <div style={{ flex:1, minWidth:0 }}>
        {/* 1줄: 이름 + 배지 inline */}
        <div style={{
          display:'flex', alignItems:'center', gap:6,
          marginBottom: 2,
        }}>
          <span style={{
            fontSize: nameFontSize, fontWeight: 600, color: 'var(--text-1, #1a2433)',
            overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
            minWidth:0,
          }}>{name}</span>
          {showBadge && <MemberBadge user={user} />}
        </div>

        {/* 2줄: 회사명 (+ 부서 옵션) */}
        {showTenant && (tenantName || (showDepartment && department)) && (
          <div style={{
            fontSize: tenantFontSize, color: '#6b7280',
            overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
          }}>
            {tenantName}
            {showDepartment && department && ` · ${department}`}
          </div>
        )}
      </div>

      {rightSlot}
    </div>
  )
}
