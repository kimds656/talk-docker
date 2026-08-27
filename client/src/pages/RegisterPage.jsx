// 경로: client/src/pages/RegisterPage.jsx
// 기능: [v3 2026-04-28] 자가가입 폐지 안내 페이지
//
// v3 변경 배경:
//   - 사용자 유형 단순화: 1=ERP / 2=파트너 / 9=1회성
//   - 외부 사용자(파트너/1회성)는 ERP 직원의 초대(/api/external-invite)로만 가입
//   - 기존 일반회원/일반회원사 자가가입 폐지
//   - server.js 의 /api/register 는 410 Gone 응답
//
// 호환성:
//   - 기존 라우팅(/register) 유지 → 안내 페이지 표시
//   - v2 코드는 RegisterPage_v2_archive.jsx 로 보존

import React from 'react'
import { useNavigate } from 'react-router-dom'

export default function RegisterPage() {
  const navigate = useNavigate()

  return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(135deg, #1a2c47 0%, #0f1a2e 100%)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 20,
      fontFamily: 'inherit',
    }}>
      <div style={{
        maxWidth: 460,
        width: '100%',
        background: '#ffffff',
        borderRadius: 16,
        padding: '36px 32px',
        boxShadow: '0 20px 60px rgba(0,0,0,0.3)',
      }}>
        {/* 로고 */}
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 64,
            height: 64,
            background: '#185fa5',
            borderRadius: 14,
            color: '#fff',
            fontSize: 24,
            fontWeight: 700,
            letterSpacing: -0.5,
            marginBottom: 14,
          }}>
            AT
          </div>
          <h1 style={{
            fontSize: 22,
            color: '#1a2a3a',
            margin: 0,
            fontWeight: 600,
          }}>
            assetTalk
          </h1>
        </div>

        {/* 안내 메시지 */}
        <div style={{
          background: '#fff7e6',
          border: '0.5px solid #f5d491',
          padding: '14px 16px',
          borderRadius: 10,
          marginBottom: 22,
          display: 'flex',
          gap: 11,
          alignItems: 'flex-start',
        }}>
          <span style={{ fontSize: 22, lineHeight: 1, flexShrink: 0, marginTop: -1 }}>📨</span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: '#854f0b', marginBottom: 5 }}>
              자가 가입은 더 이상 지원되지 않습니다
            </div>
            <div style={{ fontSize: 13, color: '#7a5210', lineHeight: 1.55 }}>
              회원사 직원이 보내드린 초대 이메일을 통해 가입해주세요.
            </div>
          </div>
        </div>

        {/* 가입 방법 안내 */}
        <div style={{
          fontSize: 13,
          color: '#5a7a9a',
          marginBottom: 22,
          lineHeight: 1.7,
        }}>
          <div style={{ fontWeight: 500, color: '#1a2a3a', marginBottom: 9 }}>
            가입 방법
          </div>
          <div style={{ paddingLeft: 4 }}>
            <div style={{ marginBottom: 6, display: 'flex', gap: 8 }}>
              <span style={{ color: '#185fa5', fontWeight: 500 }}>1.</span>
              <span>회원사 담당 직원에게 초대 요청</span>
            </div>
            <div style={{ marginBottom: 6, display: 'flex', gap: 8 }}>
              <span style={{ color: '#185fa5', fontWeight: 500 }}>2.</span>
              <span>받은 이메일의 초대 링크 클릭</span>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <span style={{ color: '#185fa5', fontWeight: 500 }}>3.</span>
              <span>닉네임 (또는 비밀번호) 입력 후 즉시 이용</span>
            </div>
          </div>
        </div>

        {/* 사용자 유형별 설명 */}
        <details style={{
          marginBottom: 22,
          fontSize: 12,
          color: '#5a7a9a',
        }}>
          <summary style={{
            cursor: 'pointer',
            color: '#185fa5',
            fontWeight: 500,
            marginBottom: 8,
          }}>
            사용자 유형별 차이 보기
          </summary>
          <div style={{ marginTop: 10, paddingLeft: 4 }}>
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontWeight: 500, color: '#1a2a3a', marginBottom: 3 }}>
                🤝 파트너 (외부 회원사 멤버)
              </div>
              <div style={{ lineHeight: 1.55 }}>
                초대 이메일 + 비밀번호 설정으로 가입.
                회원사 직원과 자유롭게 대화 가능.
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 500, color: '#1a2a3a', marginBottom: 3 }}>
                👤 1회성 게스트
              </div>
              <div style={{ lineHeight: 1.55 }}>
                초대 링크로 닉네임만 입력하고 즉시 입장.
                초대받은 채팅방에서만 대화 가능, 링크 만료 시 접속 불가.
              </div>
            </div>
          </div>
        </details>

        {/* 액션 버튼 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          <button
            type="button"
            onClick={() => navigate('/login')}
            style={{
              width: '100%',
              padding: '12px 16px',
              background: '#185fa5',
              color: '#fff',
              border: 'none',
              borderRadius: 9,
              fontSize: 14,
              fontWeight: 500,
              fontFamily: 'inherit',
              cursor: 'pointer',
            }}>
            로그인 페이지로 →
          </button>
          <button
            type="button"
            onClick={() => navigate(-1)}
            style={{
              width: '100%',
              padding: '11px 16px',
              background: 'transparent',
              color: '#5a7a9a',
              border: '0.5px solid #d0daea',
              borderRadius: 9,
              fontSize: 13,
              fontFamily: 'inherit',
              cursor: 'pointer',
            }}>
            이전 화면으로
          </button>
        </div>

        {/* 푸터 */}
        <div style={{
          marginTop: 26,
          paddingTop: 18,
          borderTop: '0.5px solid #eef2f7',
          fontSize: 11,
          color: '#94a3b8',
          textAlign: 'center',
          lineHeight: 1.6,
        }}>
          문의: <a href="mailto:support@k-fs.co.kr" style={{ color: '#185fa5', textDecoration: 'none' }}>support@k-fs.co.kr</a>
        </div>
      </div>
    </div>
  )
}
