// 경로: client/src/pages/RestrictedPage.jsx
// 신규: 2026-09-13 — 소속 회원사(테넌트) 비활성 시 사용 제한 안내
//
// 진입 경로 3가지가 모두 이 화면으로 모인다.
//   ① SSO 런처            : login_launcher.html 이 403 tenant_inactive 수신 → ?from=sso
//   ② 로그인 화면         : LoginPage 가 403 tenant_inactive 수신
//   ③ 이용 중 차단        : auth() 403 → api/index.js 인터셉터가 여기로 보냄
//
// 버튼이 경로에 따라 갈린다.
//   · from=sso : ERP 링크가 window.open 으로 띄운 전용 창 → '닫기' (close 가 실제로 먹는다)
//   · 그 외    : 사용자가 직접 연 탭 → close 가 막히므로 '다른 계정으로 로그인'
//     (같은 계정으로 재시도해도 동일하게 차단되므로 '로그인 화면으로' 는 부정확하다)
//
// ※ 이 라우트는 PublicRoute 로 감싸면 안 된다. 토큰이 남아 있으면 /chat 으로 튕긴다.

import { useState } from 'react'

const isCapacitorApp = import.meta.env.VITE_IS_CAPACITOR === 'true'
const TALK_SERVER    = 'https://talk.k-fs.co.kr'

export default function RestrictedPage() {
  const params     = new URLSearchParams(window.location.search)
  const fromSso    = params.get('from') === 'sso'
  const tenantName = params.get('tenant') || ''
  const contact    = import.meta.env.VITE_SUPPORT_EMAIL || 'admin@k-fs.co.kr'

  const [closeFailed, setCloseFailed] = useState(false)

  // 전용 창 닫기 — 런처의 dismissThisWindow() 와 동일한 폴백 정책
  const handleClose = () => {
    try { window.close() } catch (_) {}
    setTimeout(() => {
      if (!window.closed) setCloseFailed(true)
    }, 250)
  }

  const goLogin = () => {
    try {
      window._atLogoutFlag = true
      localStorage.removeItem('at_token')
      localStorage.removeItem('at_user')
      sessionStorage.removeItem('at_token_s')
      window._atLogoutFlag = false
    } catch (_) {}
    window.location.href = isCapacitorApp ? `${TALK_SERVER}/talk/login` : '/talk/login'
  }

  return (
    <div style={S.page}>
      <div style={S.card}>
        <div style={S.iconWrap}>
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none"
               stroke="#854f0b" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="10.5" width="16" height="10" rx="2.5" />
            <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
            <circle cx="12" cy="15.5" r="1.2" fill="#854f0b" stroke="none" />
          </svg>
        </div>

        <div style={S.title}>서비스 이용이 제한되었습니다</div>
        <div style={S.sub}>
          소속 회원사가 현재 비활성 상태입니다.<br />
          자세한 내용은 담당자에게 문의해 주세요.
        </div>

        <div style={S.info}>
          {tenantName && (
            <div style={S.row}>
              <span style={S.rowKey}>회원사</span>
              <span style={S.rowVal}>{tenantName}</span>
            </div>
          )}
          <div style={S.row}>
            <span style={S.rowKey}>문의</span>
            <a href={`mailto:${contact}`} style={{ ...S.rowVal, color: '#2455a4', textDecoration: 'none' }}>
              {contact}
            </a>
          </div>
        </div>

        {closeFailed ? (
          <div style={S.closeHint}>이 창은 닫으셔도 됩니다.</div>
        ) : fromSso ? (
          <button style={S.btn} onClick={handleClose}>닫기</button>
        ) : (
          <button style={S.btn} onClick={goLogin}>다른 계정으로 로그인</button>
        )}
      </div>
    </div>
  )
}

const S = {
  page: {
    position: 'fixed', inset: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    padding: 20,
    background: 'linear-gradient(135deg, #f0f4fb 0%, #e6edf7 100%)',
    fontFamily: "'Segoe UI','Malgun Gothic',sans-serif",
  },
  card: {
    background: '#fff', borderRadius: 14, padding: '36px 32px',
    width: '100%', maxWidth: 380, textAlign: 'center',
    border: '0.5px solid rgba(21,45,74,0.08)',
    boxShadow: '0 2px 16px rgba(21,45,74,0.06)',
  },
  iconWrap: {
    width: 64, height: 64, borderRadius: '50%', background: '#fcefd0',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    margin: '0 auto 20px',
  },
  title:  { fontSize: 18, fontWeight: 600, color: '#152d4a', marginBottom: 8 },
  sub:    { fontSize: 13, lineHeight: 1.75, color: '#6b7a99', marginBottom: 20 },
  info:   { background: '#f5f7fb', borderRadius: 10, padding: '12px 14px', marginBottom: 24 },
  row:    { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 0' },
  rowKey: { fontSize: 13, color: '#8b97ad' },
  rowVal: { fontSize: 13, color: '#152d4a' },
  btn: {
    width: '100%', padding: '11px 0', border: 'none', borderRadius: 10,
    background: '#2455a4', color: '#fff', fontSize: 13.5, fontWeight: 600,
    fontFamily: 'inherit', cursor: 'pointer',
  },
  closeHint: { fontSize: 13, color: '#6b7a99', lineHeight: 1.7, padding: '11px 0' },
}
