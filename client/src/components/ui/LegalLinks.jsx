// 경로: client/src/components/ui/LegalLinks.jsx
// 작성: 2026-04-29
// 역할: 이용약관·개인정보 처리방침 링크 — 앱스토어 심사 필수 요건
//
// 사용처:
//   1. InvitePage     — 참여 버튼 위 (consent 문구)
//   2. LoginPage      — 푸터
//   3. SettingsModal  — "약관 및 정책" 섹션
//
// URL 변경 시 이 파일만 수정하면 전체에 반영됨.

import React from 'react'
import { APP_VERSION_FULL } from '../../version'

// 실제 서빙 경로 — talk-client 가 /public/ 하위로 제공 (/usr/share/nginx/html/public/)
//   /talk/public/... 사용: proxy 의 기존 location ^~ /talk/ 가 /talk prefix 를 strip →
//   talk-client 에 /public/... 로 도달 (proxy.conf 추가 수정 불필요)
//   루트 상대경로라 접속 포트(:443 / :50443)·도메인에 무관하게 현재 origin 기준으로 열림
//   절대경로 예: https://talk.k-fs.co.kr:50443/talk/public/legal/terms.html
export const TERMS_URL   = '/talk/public/legal/terms.html'
export const PRIVACY_URL = '/talk/public/legal/privacy.html'

// ── 변형 1: InvitePage 참여 동의 문구 ────────────────────────
export function ConsentNotice({ actionLabel = '참여' }) {
  return (
    <p style={{
      fontSize: 11, color: '#9ca3af', textAlign: 'center',
      marginBottom: 10, lineHeight: 1.6,
    }}>
      '{actionLabel}' 버튼을 누르면{' '}
      <a href={TERMS_URL} target="_blank" rel="noopener noreferrer"
         style={{ color: '#5856d6', textDecoration: 'underline' }}>
        이용약관
      </a>
      {' '}및{' '}
      <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer"
         style={{ color: '#5856d6', textDecoration: 'underline' }}>
        개인정보 처리방침
      </a>
      에<br/>동의하는 것으로 간주됩니다.
    </p>
  )
}

// ── 변형 2: 로그인 페이지 푸터 ───────────────────────────────
export function LegalFooter() {
  return (
    <div style={{
      marginTop: 24, paddingTop: 16,
      borderTop: '0.5px solid #eef2f7',
      textAlign: 'center', fontSize: 11, color: '#94a3b8',
    }}>
      <a href={TERMS_URL} target="_blank" rel="noopener noreferrer"
         style={{ color: '#94a3b8', marginRight: 16, textDecoration: 'none' }}>
        이용약관
      </a>
      <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer"
         style={{ color: '#94a3b8', textDecoration: 'none' }}>
        개인정보 처리방침
      </a>
    </div>
  )
}

// ── 변형 3: SettingsModal 메뉴 항목 ──────────────────────────
// 다크 테마 기준 (SettingsModal 디자인과 동일)
export function LegalMenuItems({ appVersion = APP_VERSION_FULL }) {
  const itemStyle = {
    display: 'block',
    padding: '12px 4px',
    fontSize: 13,
    color: '#e2e8f4',
    textDecoration: 'none',
    borderBottom: '0.5px solid rgba(255,255,255,0.05)',
  }
  return (
    <>
      <a href={TERMS_URL} target="_blank" rel="noopener noreferrer" style={itemStyle}>
        이용약관
      </a>
      <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" style={itemStyle}>
        개인정보 처리방침
      </a>
      <div style={{ ...itemStyle, color: '#7a8aaa', fontSize: 12, borderBottom: 'none' }}>
        앱 버전 v{appVersion}
      </div>
    </>
  )
}
