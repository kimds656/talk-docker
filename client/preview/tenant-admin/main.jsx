// 경로: client/preview/tenant-admin/main.jsx
// 기능: 고객사 관리자 화면 미리보기 진입점 — 실제 화면 컴포넌트 + 샘플 데이터(mock.js)
//   [중요] './mock' 을 가장 먼저 import 해야 한다. 화면 모듈이 axios 인스턴스를 만들기 전에
//          기본 어댑터를 교체해야 모든 요청이 샘플 데이터로 응답된다.
import { scene } from './mock'
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import '../../src/index.css'
import TenantAdminPage from '../../src/pages/TenantAdminPage'
import TenantAdminsModal from '../../src/pages/admin/TenantAdminsModal'
import { taSession } from '../../src/api/tenantAdminApi'
import { AppDialogHost } from '../../src/components/ui/AppDialog'   // 앱 확인/입력 팝업 (실제 App 처럼 전역 1개)

const SCENES = [
  { id: 'console', label: '① 고객사 관리자 화면' },
  { id: 'gate',    label: '② 비밀번호 재확인' },
  { id: 'denied',  label: '③ 권한 없음' },
  { id: 'system',  label: '④ 시스템 관리자: 톡 담당자 지정' },
]

function prepare(id) {
  scene.denied = id === 'denied'
  try {
    if (id === 'console') {
      taSession.set('preview-token')
      sessionStorage.setItem('at_ta_user', JSON.stringify({ id: 'me', name: '김담당', email: 'admin@sample.co.kr' }))
    } else {
      taSession.clear(); sessionStorage.removeItem('at_ta_user')
    }
  } catch {}
}

function Preview() {
  // 시작 장면: 주소 뒤 ?scene=console|gate|denied|system (기본 console)
  const [cur, setCur] = useState(() => {
    let s = 'console'
    try { s = new URLSearchParams(location.search).get('scene') || 'console' } catch {}
    if (!SCENES.some(x => x.id === s)) s = 'console'
    prepare(s); return s
  })
  const [nonce, setNonce] = useState(0)
  const go = (id) => { prepare(id); setCur(id); setNonce(n => n + 1) }

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: '#f3f6fb' }}>
      <AppDialogHost />
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: '#fbbf24', color: '#1a1a1a',
        fontSize: 12, fontFamily: "'Noto Sans KR', system-ui, sans-serif", flexWrap: 'wrap', flexShrink: 0,
        position: 'relative', zIndex: 20001 /* 팝업 오버레이(10000)보다 위 — 장면 전환 버튼 항상 사용 가능 */ }}>
        <b>미리보기</b>
        <span>샘플 데이터 · 저장되지 않음 · 새로고침하면 초기화</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {SCENES.map(s => (
            <button key={s.id} onClick={() => go(s.id)}
              style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #1a1a1a', cursor: 'pointer', fontSize: 12,
                background: cur === s.id ? '#1a1a1a' : 'transparent', color: cur === s.id ? '#fbbf24' : '#1a1a1a', fontFamily: 'inherit' }}>
              {s.label}
            </button>
          ))}
        </span>
      </div>
      <div style={{ flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden' }} key={nonce}>
        {cur === 'system' ? (
          <div style={{ height: '100%', background: '#070d1a', color: '#aebad3', padding: 24, fontSize: 12, fontFamily: "'Noto Sans KR', system-ui, sans-serif" }}>
            시스템 관리자 화면 → 회원사 관리 → '톡 담당자' 열 클릭 시 열리는 팝업입니다.
            <TenantAdminsModal tenant={{ id: 't-sample', tenant_name: '샘플상사(주)', tenant_type: 1 }} onClose={() => {}} />
          </div>
        ) : (
          <div style={{ height: '100%' }} className="preview-frame">
            <MemoryRouter initialEntries={['/tenant-admin']}>
              <TenantAdminPage />
            </MemoryRouter>
          </div>
        )}
      </div>
      {cur === 'gate' && (
        <div style={{ position: 'fixed', bottom: 12, left: '50%', transform: 'translateX(-50%)', background: '#1a1a1a', color: '#fbbf24',
          padding: '6px 12px', borderRadius: 8, fontSize: 12, fontFamily: 'system-ui', zIndex: 99999 }}>
          미리보기 비밀번호: <b>preview</b>
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')).render(<Preview />)
