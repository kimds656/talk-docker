// 경로: client/src/pages/FindIdPage.jsx
// 변경: 이름+회사명 → 이메일 입력, 서버가 아이디+소속+가입일 이메일 발송

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Mail, Send, ArrowLeft } from 'lucide-react'
import AuthLayout from '../components/chat/auth/AuthLayout'
import { authAPI } from '../api'

export default function FindIdPage() {
  const [email,   setEmail]   = useState('')
  const [sent,    setSent]    = useState(false)
  const [error,   setError]   = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (e) => {
    e?.preventDefault()
    if (!email) return setError('이메일을 입력하세요')
    setLoading(true); setError('')
    try {
      await authAPI.findId(email)
      setSent(true)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthLayout title="아이디 찾기" subtitle="등록된 이메일로 아이디를 안내해 드립니다">
      <form onSubmit={submit} className="flex flex-col gap-4">

        <div className="flex flex-col gap-1">
          <label className="label">이메일</label>
          <div className="relative">
            <Mail size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-3" />
            <input type="email" value={email} onChange={e => setEmail(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && submit()}
              placeholder="name@company.com" className="input-base pl-9"
              disabled={sent} autoFocus />
          </div>
        </div>

        {error && (
          <div className="px-4 py-3 rounded-xl text-sm"
            style={{ background: 'rgba(192,57,43,0.08)', border: '1px solid rgba(192,57,43,0.22)', color: '#c0392b' }}>
            {error}
          </div>
        )}

        {sent && (
          <div className="px-4 py-4 rounded-xl flex flex-col gap-2"
            style={{ background: 'rgba(36,85,164,0.07)', border: '1px solid rgba(36,85,164,0.22)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: '#2455a4' }}>
              <Send size={14} />
              이메일이 발송되었습니다
            </div>
            <p className="text-xs" style={{ color: '#1b3557' }}>
              <b>{email}</b> 로 아이디 안내 메일을 발송했습니다.<br />
              메일함을 확인해 주세요.
            </p>
            <p className="text-[11px]" style={{ color: '#8d9baa' }}>
              메일이 도착하지 않으면 스팸함을 확인하거나 관리자에게 문의하세요.
            </p>
          </div>
        )}

        {!sent && (
          <button type="submit" disabled={loading} className="btn-primary flex items-center justify-center gap-2">
            <Send size={16} />
            {loading ? '처리 중...' : '아이디 찾기'}
          </button>
        )}

        <Link to="/login" className="flex items-center justify-center gap-2 text-sm text-text-3 hover:text-text-2 transition-colors">
          <ArrowLeft size={14} /> 로그인으로 돌아가기
        </Link>
      </form>
    </AuthLayout>
  )
}
