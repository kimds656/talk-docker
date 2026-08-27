// 경로: client/src/components/ui/Avatar.jsx
// 기능: 사용자 아바타 컴포넌트
//       - avatarUrl 있으면 이미지
//       - 없으면 사용자 ID 기반 색상 그라데이션 + 한글 초성 (1글자)
//       - 모양: 카카오톡 스타일 라운드 스퀘어(squircle) — 크기의 약 28% 반경
//       - 온라인/오프라인: onlineUsers store 자동 구독 → 오프라인 시 흑백 처리
// [UPDATE 2026-04-27] 사람 실루엣 → 색상 + 초성으로 변경 (시안 적용)

import { useState, useEffect } from 'react'
import useStore from '../../store/useStore'

function resolveUrl(url) {
  if (!url) return null
  if (url.startsWith('/data:')) url = url.slice(1)  // [FIX 2026-06-21] '/data:...' → 'data:...' (잘못된 origin prefix 방지)
  if (url.startsWith('http') || url.startsWith('blob') || url.startsWith('data:')) return url
  return url.startsWith('/') ? url : `/${url}`
}

// size prop → px 환산 (Tailwind rem 기준 1unit=4px)
function sizePx(size) { return size * 4 }

// 카카오톡 스타일 squircle 반경 — 크기의 약 28%
function squircleRadius(px) { return Math.max(4, Math.round(px * 0.28)) }

// ── 사용자별 색상 팔레트 (그라데이션) ──
// [FIX 2026-04-28] 초성 기반 색상 매핑으로 변경
//   기존: user.id 의 charCode 해시 → 8명이 모두 같은 색으로 보이는 문제
//   변경: 이름의 첫 글자 (한글 초성 또는 영문) 로 색상 결정 → 시각적 구분 명확
const AVATAR_GRADIENTS = [
  ['#3d6ecc', '#1a4a8a'],  // 0: 파랑   — ㄱ, ㄲ
  ['#5dcaa5', '#0f6e56'],  // 1: 청록   — ㄴ
  ['#d85a30', '#993c1d'],  // 2: 주황   — ㄷ, ㄸ
  ['#9c5cd8', '#5a3490'],  // 3: 보라   — ㄹ
  ['#ed93b1', '#993556'],  // 4: 분홍   — ㅁ
  ['#5a8aa5', '#2a4a6a'],  // 5: 청회   — ㅂ, ㅃ
  ['#7a9c4a', '#3b6d11'],  // 6: 녹색   — ㅅ, ㅆ
  ['#c08020', '#854f0b'],  // 7: 황갈   — ㅇ
  ['#e25c5c', '#8a2828'],  // 8: 빨강   — ㅈ, ㅉ
  ['#4a8aaa', '#1f5470'],  // 9: 진청   — ㅊ
  ['#b86fc7', '#6a3070'],  // 10: 자주  — ㅋ
  ['#7a7a3a', '#4a4a18'],  // 11: 카키  — ㅌ
  ['#2da9b8', '#106872'],  // 12: 청옥  — ㅍ
  ['#c4577a', '#7a2842'],  // 13: 진분홍— ㅎ
]

// 한글 초성 → 색상 인덱스 매핑 (19개 초성 → 14개 팔레트)
//   초성 순서: ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ
const CHOSUNG_TO_PALETTE = [
  0, 0,    // ㄱ ㄲ
  1,       // ㄴ
  2, 2,    // ㄷ ㄸ
  3,       // ㄹ
  4,       // ㅁ
  5, 5,    // ㅂ ㅃ
  6, 6,    // ㅅ ㅆ
  7,       // ㅇ
  8, 8,    // ㅈ ㅉ
  9,       // ㅊ
  10,      // ㅋ
  11,      // ㅌ
  12,      // ㅍ
  13,      // ㅎ
]

// 이름의 첫 글자에서 색상 인덱스 추출
//   - 한글: 초성 추출 (가~힣 = 0xAC00~0xD7A3, 초성 = (code-0xAC00) / 588)
//   - 영문: 알파벳 위치 (0~25) → 팔레트 mod
//   - 숫자/기타: charCode 기반
function getColorIndex(firstChar) {
  if (!firstChar) return 0
  const code = firstChar.charCodeAt(0)

  // 한글 음절 (가~힣)
  if (code >= 0xAC00 && code <= 0xD7A3) {
    const chosung = Math.floor((code - 0xAC00) / 588)  // 0~18
    return CHOSUNG_TO_PALETTE[chosung] || 0
  }
  // 한글 자모 (ㄱ~ㅎ) — 직접 입력된 초성
  if (code >= 0x3131 && code <= 0x314E) {
    return CHOSUNG_TO_PALETTE[(code - 0x3131) % CHOSUNG_TO_PALETTE.length] || 0
  }
  // 영문 대문자 A~Z, 소문자 a~z
  if ((code >= 0x41 && code <= 0x5A) || (code >= 0x61 && code <= 0x7A)) {
    const upper = firstChar.toUpperCase().charCodeAt(0) - 0x41  // 0~25
    return upper % AVATAR_GRADIENTS.length
  }
  // 그 외 (숫자, 특수문자 등)
  return code % AVATAR_GRADIENTS.length
}

// [UNIFY 2026-07-05] 안정적 색상 해시 — 전체 문자열 기반(단일 charCode 충돌 방지)
function hashStr(s) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

// 사용자 → 색상 그라데이션
//   [UNIFY 2026-07-05] user.id 가 있으면 id 해시(안정적: 이름 표기가 달라도 동일인=동일색),
//   없으면 이름 첫 글자(초성) 기반으로 폴백.
function pickGradient(user) {
  if (!user) return AVATAR_GRADIENTS[0]
  if (user.id != null && String(user.id) !== '') {
    return AVATAR_GRADIENTS[hashStr(String(user.id)) % AVATAR_GRADIENTS.length]
  }
  const name = user.username || user.name || user.email || ''
  if (!name) return AVATAR_GRADIENTS[0]
  const firstChar = name.includes('@') ? name.charAt(0) : name.charAt(0)
  return AVATAR_GRADIENTS[getColorIndex(firstChar)]
}

// [UNIFY 2026-07-05] 모든 아바타 색 통일용 — '기본(솔리드) 색' 반환.
//   user 객체(권장: id 포함) 또는 이름 문자열을 받는다. 앱 전역에서 이 함수로 색을 맞춘다.
export function avatarBaseColor(userOrName) {
  const user = typeof userOrName === 'string' ? { username: userOrName } : userOrName
  return pickGradient(user)[0]
}

// 한글 이름의 첫 글자 (이니셜) 추출
function getInitial(user) {
  if (!user) return '?'
  const name = user.username || user.name || user.email || ''
  if (!name) return '?'
  // 이메일이면 @ 앞부분 첫 글자
  if (name.includes('@')) {
    return name.charAt(0).toUpperCase()
  }
  // 한글/영문 첫 글자
  return name.charAt(0).toUpperCase()
}

export default function Avatar({
  user,
  size = 10,
  // [FIX 2026-04-30 v18] 기본값을 'circle'(원형) 로 통일 — 앱 전체 아바타 모양 일관성
  //   기존: 'full'(squircle, 카톡스타일 라운드 사각형) 기본 → 채팅목록·멤버팝업·메시지 등 위치마다 호출 인자가 달라 모양 혼용
  //   변경: 'circle'(원형, 50%) 기본 → 호출부 prop 명시 안 해도 일관된 원형
  //   squircle 이 필요한 곳(혹시 있으면)만 명시적으로 rounded="full" 지정
  rounded = 'circle',        // 'full'(=squircle) | 'circle'(=50%, 기본) | 'lg' | 'md' | number
  className = '',
  style: extraStyle = {},
  forceOnline,               // 수동 지정 — undefined면 store에서 자동 구독
  showStatusDot = false,     // 온라인 점 표시 여부
  // [FIX 2026-05-08] 오프라인이어도 컬러 유지 — 흑백 필터 + opacity 적용 안 함
  //   기본 false (기존 호출부 영향 없음). true 로 두면 status dot 으로만 온/오프 구분.
  //   사양: 채팅 목록·주소록 카드처럼 시각적으로 다채로워야 하는 자리에서 사용.
  keepColor = false,
}) {
  const [imgError, setImgError] = useState(false)

  // 온라인 상태 자동 구독 — forceOnline이 명시되지 않은 경우에만
  const isOnlineFromStore = useStore(s =>
    user?.id ? !!s.onlineUsers?.has?.(user.id) : true
  )
  const currentUserId = useStore(s => s.user?.id)
  // 본인은 항상 온라인 처리
  const isSelf = user?.id && currentUserId && user.id === currentUserId
  const isOnline = forceOnline !== undefined
    ? forceOnline
    : (isSelf || isOnlineFromStore)

  // [SYNC 2026-06-18] 아바타 전역 동기화 — 중앙 스토어(userId 기준)를 단일 소스로 사용.
  //   호출부가 넘긴 user(채팅방 멤버·메시지 발신자 등 박제본)의 avatarUrl 대신
  //   스토어의 최신 값을 우선. 본인 변경(setUser)·상대 변경(WS user_profile_updated) 모두 즉시 전파.
  //   스토어에 없으면(undefined) prop fallback. 스토어에 있고 null이면 "아바타 없음"으로 그대로 사용.
  const storeAvatarUrl = useStore(s => {
    const uid = user?.id
    if (!uid) return undefined
    if (s.user && String(s.user.id) === String(uid)) return s.user.avatarUrl ?? null
    const found = s.users?.find(u => String(u.id) === String(uid))
    return found ? (found.avatarUrl ?? null) : undefined
  })
  const effectiveAvatarUrl = storeAvatarUrl !== undefined ? storeAvatarUrl : user?.avatarUrl

  useEffect(() => { setImgError(false) }, [effectiveAvatarUrl])

  const px = sizePx(size)

  // 모양 결정
  let rad
  if (rounded === 'full')         rad = `${squircleRadius(px)}px`
  else if (rounded === 'circle')  rad = '50%'
  else if (rounded === 'lg')      rad = '10px'
  else if (rounded === 'md')      rad = '8px'
  else if (typeof rounded === 'number') rad = `${rounded}px`
  else                            rad = String(rounded)

  const src = resolveUrl(effectiveAvatarUrl)

  // 오프라인 필터
  // [FIX 2026-05-08] keepColor=true 면 offline 이어도 컬러 유지 (status dot 으로 구분)
  const offlineFilter = (!isOnline && !keepColor)
    ? { filter: 'grayscale(1)', opacity: 0.55 }
    : {}

  const baseStyle = {
    width:         px,
    height:        px,
    borderRadius:  rad,
    flexShrink:    0,
    display:       'block',
    objectFit:     'cover',
    transition:    'filter .3s, opacity .3s',
    ...offlineFilter,
    ...extraStyle,
  }

  // 온라인 상태 점 (선택)
  const dotSize = Math.max(8, Math.round(px * 0.28))
  const statusDot = showStatusDot ? (
    <span style={{
      position: 'absolute', bottom: -2, right: -2,
      width: dotSize, height: dotSize, borderRadius: '50%',
      background: isOnline ? 'var(--accent, #2563eb)' : '#9ca3af',
      border: '2px solid var(--bg-surface, #fff)',
      transition: 'background .3s',
    }}/>
  ) : null

  // ─── 이미지 있을 때 ───
  if (src && !imgError) {
    const imgEl = (
      <img
        src={src}
        alt={user?.username || 'avatar'}
        className={className}
        style={baseStyle}
        onError={() => setImgError(true)}
      />
    )
    if (!showStatusDot) return imgEl
    return (
      <div style={{ position: 'relative', display: 'inline-block', lineHeight: 0 }}>
        {imgEl}
        {statusDot}
      </div>
    )
  }

  // ─── 이미지 없을 때 — 색상 그라데이션 + 한글 초성 ───
  const [c1, c2] = pickGradient(user)
  const initial = getInitial(user)
  // 폰트 크기: 박스 크기의 약 42% (3rem 박스에 1.25rem)
  const fontSize = Math.max(10, Math.round(px * 0.42))

  const initialEl = (
    <div
      className={className}
      style={{
        ...baseStyle,
        background:     `linear-gradient(135deg, ${c1}, ${c2})`,
        display:        'flex',
        alignItems:     'center',
        justifyContent: 'center',
        color:          '#fff',
        fontWeight:     500,
        fontSize:       `${fontSize}px`,
        userSelect:     'none',
        textAlign:      'center',
        lineHeight:     1,
      }}
    >
      {initial}
    </div>
  )
  if (!showStatusDot) return initialEl
  return (
    <div style={{ position: 'relative', display: 'inline-block', lineHeight: 0 }}>
      {initialEl}
      {statusDot}
    </div>
  )
}