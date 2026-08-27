// 경로: client/src/pages/FindPwPage.jsx
// 기능: 비밀번호 찾기
//       - 이메일 입력 → POST /api/find-pw 호출
//       - 서버에서 임시 비밀번호(8자리) 생성 후 bcrypt 해시 저장
//       - MAIL_USER 설정 시 (운영 환경):
//         · 임시 PW를 이메일로 발송 → 화면에 PW 미노출 (보안)
//         · 발송 완료 안내 + 스팸함 확인 안내 표시
//       - MAIL_USER 미설정 시 (개발/테스트 환경):
//         · 응답 JSON에 tempPw 포함 → 화면에 직접 표시 (기존 동작 유지)
//         · 운영 배포 전 반드시 .env MAIL_USER 설정 필요
// 수정: 2026-03-18
//       - 이메일 발송 모드 UI 추가 (Send 아이콘 + 발송 완료 안내)
//       - 발송 완료 시 입력창 비활성화 + 버튼 숨김

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Mail, KeyRound, ArrowLeft, Copy, Check, Send, Info } from 'lucide-react'
import AuthLayout from '../components/chat/auth/AuthLayout'
import { authAPI } from '../api'

export default function FindPwPage() {
  const [email, setEmail]     = useState('')
  const [result, setResult]   = useState(null)   // { message, tempPw? }
  const [error, setError]     = useState('')
  // [FIX 2026-04-29 v10] ERP 회원 안내 — 일반 에러와 다른 정보성 박스로 표시
  const [erpInfo, setErpInfo] = useState(null)   // { username }
  const [loading, setLoading] = useState(false)
  const [copied, setCopied]   = useState(false)

  const submit = async (e) => {
    e?.preventDefault()
    if (!email) return setError('이메일을 입력하세요')
    setLoading(true); setError(''); setErpInfo(null); setResult(null)
    try {
      const d = await authAPI.findPw(email)
      setResult(d)
    } catch (e) {
      // [FIX 2026-04-29 v10] member_type 분기 응답 처리
      //   - code 'erp_member'      → ERP 회원 안내 박스 (정보성)
      //   - code 'email_not_found' → 등록되지 않은 이메일 (오류)
      //   - 그 외                  → 기존 에러 메시지 처리
      if (e?.code === 'erp_member') {
        setErpInfo({ username: e.username || '' })
      } else {
        setError(e.message)
      }
    } finally {
      setLoading(false)
    }
  }

  const copyPw = () => {
    navigator.clipboard.writeText(result.tempPw)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  // 메일 발송 성공 (tempPw 없음)
  const isMailSent = result && !result.tempPw

  // 개발 환경 — 임시 PW 화면 표시
  const isDevMode = result?.tempPw

  return (
    <AuthLayout title="비밀번호 찾기" subtitle="등록된 이메일로 임시 비밀번호를 발송합니다">
      <form onSubmit={submit} className="flex flex-col gap-4">

        <div className="flex flex-col gap-1">
          <label className="label">이메일</label>
          <div className="relative">
            <Mail size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-3" />
            <input type="email" value={email} onChange={e => setEmail(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && submit()}
              placeholder="name@company.com" className="input-base pl-9"
              disabled={!!isMailSent || !!erpInfo} />
          </div>
        </div>

        {error && (
          <div className="px-4 py-3 rounded-xl text-sm"
            style={{ background: 'rgba(192,57,43,0.08)', border: '1px solid rgba(192,57,43,0.22)', color: '#c0392b' }}>
            {error}
          </div>
        )}

        {/* [FIX 2026-04-29 v10] ERP 회원 안내 — assetERP 시스템 PW 사용 가이드 (정보성, 파란색 톤) */}
        {erpInfo && (
          <div className="px-4 py-4 rounded-xl flex flex-col gap-2"
            style={{ background: 'rgba(36,85,164,0.07)', border: '1px solid rgba(36,85,164,0.22)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: '#2455a4' }}>
              <Info size={14} />
              ERP 회원 계정입니다
            </div>
            <p className="text-xs" style={{ color: '#1b3557', lineHeight: 1.65 }}>
              <b>{email}</b> 은(는) ERP 회원사 계정입니다.<br/>
              ERP 회원의 비밀번호는 <b>assetERP 시스템</b>에서 관리됩니다.<br/>
              assetERP 에 등록된 비밀번호로 로그인하거나, assetERP 시스템에서<br/>
              비밀번호를 변경 후 다시 로그인해 주세요.
            </p>
            <p className="text-[11px]" style={{ color: '#8d9baa' }}>
              ※ assetTalk 에서는 ERP 회원의 비밀번호를 변경할 수 없습니다.
            </p>
          </div>
        )}

        {/* 이메일 발송 완료 (운영 환경) */}
        {isMailSent && (
          <div className="px-4 py-4 rounded-xl flex flex-col gap-2"
            style={{ background: 'rgba(36,85,164,0.07)', border: '1px solid rgba(36,85,164,0.22)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: '#2455a4' }}>
              <Send size={14} />
              이메일이 발송되었습니다
            </div>
            <p className="text-xs" style={{ color: '#1b3557' }}>
              <b>{email}</b> 로 임시 비밀번호를 발송했습니다.<br />
              메일을 확인하고 로그인 후 비밀번호를 변경해 주세요.
            </p>
            <p className="text-[11px]" style={{ color: '#8d9baa' }}>
              메일이 도착하지 않으면 스팸함을 확인하거나 관리자에게 문의하세요.
            </p>
          </div>
        )}

        {/* 임시 PW 화면 표시 (개발/메일 미설정 환경) */}
        {isDevMode && (
          <div className="px-4 py-4 rounded-xl flex flex-col gap-3"
            style={{ background: 'rgba(180,83,9,0.07)', border: '1px solid rgba(180,83,9,0.22)' }}>
            <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: '#92400e' }}>
              <KeyRound size={14} />
              임시 비밀번호 (개발 모드 — 메일 설정 전 임시 표시)
            </div>
            <div className="flex items-center justify-between rounded-lg px-4 py-3"
              style={{ background: '#f4f5f7' }}>
              <span className="font-mono font-bold text-text-1 text-base tracking-widest">
                {result.tempPw}
              </span>
              <button type="button" onClick={copyPw}
                className="text-text-3 hover:text-text-1 transition-colors ml-3">
                {copied
                  ? <Check size={16} style={{ color: '#1e7d4a' }} />
                  : <Copy size={16} />}
              </button>
            </div>
            <p className="text-text-3 text-xs">로그인 후 반드시 비밀번호를 변경하세요</p>
          </div>
        )}

        {!isMailSent && !erpInfo && (
          <button type="submit" disabled={loading} className="btn-primary flex items-center justify-center gap-2">
            <Send size={16} />
            {loading ? '처리 중...' : '임시 비밀번호 발송'}
          </button>
        )}

        <Link to="/login" className="flex items-center justify-center gap-2 text-sm text-text-3 hover:text-text-2 transition-colors">
          <ArrowLeft size={14} /> 로그인으로 돌아가기
        </Link>
      </form>
    </AuthLayout>
  )
}
