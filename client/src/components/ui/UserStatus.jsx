// 경로: client/src/components/ui/UserStatus.jsx
// 기능: 사용자 실시간 상태 표시 (통화중 / 강의중 / 온라인 / 오프라인)
// 우선순위: 통화중 > 강의중 > 온라인 > 오프라인
//
// Props:
//   userId        - 사용자 ID (필수)
//   showLabel     - true면 "온라인" 등 문구 표시 (기본 true)
//   showDot       - true면 ● 색 점 표시 (기본 true)
//   size          - 'xs' | 'sm' | 'md' (기본 'sm')
//   hideOffline   - true면 오프라인 상태는 렌더링 안함
//   style         - 추가 스타일
//   inactive      - true면 회색 처리 (비활성화 표시용)

import useStore from '../../store/useStore'

const STATUS_META = {
  in_call:    { label: '통화중',   color: '#f59e0b' },  // 주황
  in_lecture: { label: '강의중',   color: '#7c3aed' },  // 보라
  online:     { label: '온라인',   color: '#265DA6' },  // 파랑
  offline:    { label: '오프라인', color: '#9ca3af' },  // 회색
}

export default function UserStatus({
  userId, showLabel = true, showDot = true, size = 'sm',
  hideOffline = false, style: sx, inactive = false,
}) {
  const status = useStore(s => {
    const k = String(userId)
    const explicit = s.userStatuses?.get?.(k)
    // [FIX 2026-06-03] 통화중/강의중은 채팅목록 문구 배너로 이미 표시하므로
    //   상태 점에서는 중복 표시하지 않음 → online 으로 정규화 (점은 온라인/오프라인만).
    if (explicit && explicit !== 'in_call' && explicit !== 'in_lecture') return explicit
    return (s.onlineUsers?.has?.(k) || s.onlineUsers?.has?.(userId)) ? 'online' : 'offline'
  })

  if (hideOffline && status === 'offline') return null
  const meta = STATUS_META[status] || STATUS_META.offline

  // 사이즈별 치수
  const dim =
    size === 'xs' ? { dot: 5,  fs: 9.5,  gap: 3 }
    : size === 'md' ? { dot: 7,  fs: 12,   gap: 5 }
    : { dot: 6,  fs: 10.5, gap: 4 }  // sm 기본

  const color = inactive ? '#b0bac4' : meta.color

  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: dim.gap,
      color, fontSize: dim.fs, fontWeight: 500, whiteSpace: 'nowrap',
      ...sx,
    }}>
      {showDot && (
        <span style={{
          width: dim.dot, height: dim.dot, borderRadius: '50%',
          background: color, flexShrink: 0,
        }}/>
      )}
      {showLabel && <span>{meta.label}</span>}
    </span>
  )
}
