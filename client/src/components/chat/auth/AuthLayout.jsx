// 경로: client/src/components/auth/AuthLayout.jsx
// 기능: 인증 페이지 공통 레이아웃 (모바일 우선)
// [v3 PATCH 2026-04-28] 모바일 가로 스크롤 방지 + 카드 width 모바일 대응
import { Link } from 'react-router-dom'

function Logo() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
      <img
        src={`${import.meta.env.BASE_URL}app-logo.png`}
        alt="assetTalk"
        style={{ width: 88, height: 88, borderRadius: 20, display: 'block', objectFit: 'cover',
                 boxShadow: '0 6px 18px rgba(15,23,42,0.12)' }}
      />

    </div>
  )
}

export default function AuthLayout({ children, title, subtitle }) {
  return (
    <div
      className="bg-bg-0 flex items-center justify-center"
      style={{
        minHeight: '100dvh',
        // [v3 PATCH] 가로 스크롤 차단 — 블러 데코가 viewport 밖으로 나가 발생
        width: '100%',
        maxWidth: '100vw',
        overflowX: 'hidden',
        overflowY: 'auto',
        padding: '16px',
        paddingTop: 'max(16px, env(safe-area-inset-top, 16px))',
        paddingBottom: 'max(16px, env(safe-area-inset-bottom, 16px))',
        paddingLeft: 'max(16px, env(safe-area-inset-left, 16px))',
        paddingRight: 'max(16px, env(safe-area-inset-right, 16px))',
        position: 'relative',
        boxSizing: 'border-box',
      }}>

      {/* 배경 블러 데코 — 컨테이너 안에 가둠 (viewport 밖 안 나감) */}
      <div style={{
        position: 'absolute', inset: 0,
        pointerEvents: 'none',
        overflow: 'hidden',
      }}>
        <div style={{
          position: 'absolute', top: -180, left: -90,
          width: 'min(600px, 80vw)', height: 'min(600px, 80vw)',
          borderRadius: '50%', filter: 'blur(140px)',
          background: 'rgba(36,85,164,0.12)',
        }}/>
        <div style={{
          position: 'absolute', bottom: -140, right: -90,
          width: 'min(500px, 70vw)', height: 'min(500px, 70vw)',
          borderRadius: '50%', filter: 'blur(140px)',
          background: 'rgba(27,53,87,0.10)',
        }}/>
      </div>

      {/* 중앙 정렬 카드 — 모바일 화면에 꽉 차되 max-width 제한 */}
      <div style={{
        position: 'relative', zIndex: 10,
        width: '100%',
        maxWidth: 420,         // [v3] max-w-md(448) → 420 으로 좁힘
        margin: '0 auto',
      }}>
        <div className="card" style={{
          padding: '24px 22px',
          display: 'flex', flexDirection: 'column',
          width: '100%',
          boxSizing: 'border-box',
        }}>
          {/* 로고 */}
          <div style={{ marginBottom: 24, display: 'flex', justifyContent: 'center' }}>
            <Logo />
          </div>

          {/* 구분선 */}
          <div style={{ borderTop: '0.5px solid rgba(0,0,0,0.06)', marginBottom: 20 }} />

          {/* 타이틀 */}
          {title && (
            <div style={{ marginBottom: 20 }}>
              <h2 style={{ fontSize: 20, fontWeight: 700, color: 'var(--text-1)', margin: 0 }}>
                {title}
              </h2>
              {subtitle && (
                <p style={{ fontSize: 13, color: 'var(--text-3)', marginTop: 4, marginBottom: 0 }}>
                  {subtitle}
                </p>
              )}
            </div>
          )}
          {children}
        </div>
      </div>
    </div>
  )
}
