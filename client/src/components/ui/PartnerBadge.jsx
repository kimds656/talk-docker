// 경로: client/src/components/ui/PartnerBadge.jsx
// 기능: 외부 파트너 / 협업 표시 배지
// 사용 위치: 메시지 발신자 옆, 채팅방 목록, 멤버 패널
//
// Props:
//   variant   string  — 'partner' | 'erp' | 'internal' (기본: partner)
//   size      string  — 'sm' | 'md' (기본: sm)
//
// 작성일: 2026-04-27

import React from 'react'

// [FIX 2026-05-08] 사용자 테넌트 유형 라벨 전면 통일
//   기존: internal='사내'(파랑) / erp='ERP'(민트) / partner='🤝 외부'(베이지)
//   변경: internal/erp 모두 'ERP'(오렌지) 로 통합 — '사내'도 ERP 사용자임
//   파트너/1회성은 별도 색·라벨 유지
const VARIANTS = {
  partner: {
    label:   '🤝 외부',
    bg:      '#fff5e6',
    color:   '#854f0b',
    border:  '#f0e0c0',
  },
  erp: {
    label:   'ERP',
    bg:      '#fff0e8',
    color:   '#c07030',
    border:  '#f3d8c5',
  },
  internal: {
    // [FIX] 사내도 ERP 한 가지 라벨로 — 색상도 ERP 오렌지 톤으로 통일
    label:   'ERP',
    bg:      '#fff0e8',
    color:   '#c07030',
    border:  '#f3d8c5',
  },
  // 메시지에 표시할 외부 파트너 강조 배지
  external_msg: {
    label:   '🤝 외부',
    bg:      '#fff5e6',
    color:   '#854f0b',
    border:  '#f0e0c0',
  },
}

const SIZES = {
  sm: { fontSize: 9,  padding: '1px 4px', borderRadius: 3 },
  md: { fontSize: 10, padding: '2px 6px', borderRadius: 4 },
}

export default function PartnerBadge({
  variant = 'partner',
  size    = 'sm',
  text    = null,  // 커스텀 텍스트 (기본 라벨 덮어쓰기)
}) {
  const v = VARIANTS[variant] || VARIANTS.partner
  const s = SIZES[size] || SIZES.sm

  return (
    <span style={{
      ...s,
      background: v.bg,
      color: v.color,
      fontWeight: 500,
      display: 'inline-flex',
      alignItems: 'center',
      lineHeight: 1.4,
      whiteSpace: 'nowrap',
    }}>
      {text || v.label}
    </span>
  )
}

// ── 사용자 객체로부터 적절한 variant 자동 결정 ──
export function getUserBadgeVariant(user, currentUser) {
  if (!user) return null
  if (Number(user.memberType) === 9) return 'partner'
  if (currentUser && user.tenantId !== currentUser.tenantId) return 'erp'
  return 'internal'
}
