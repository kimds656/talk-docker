// 경로: client/src/pages/AdminLoginPage.jsx
// 수정: 2026-03-17
// - adminAuthAPI 를 adminApi.js 에서 import (index.js 혼용 제거)
// - 로그인 성공 시 at_admin_token / at_admin_user 에 저장 (at_token 과 완전 분리)

import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Mail, Lock, Shield, AlertCircle, Eye, EyeOff } from 'lucide-react'
import { adminAuthAPI } from '../api/adminApi'

export default function AdminLoginPage() {
  const [email, setEmail]       = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw]     = useState(false)
  const [remember, setRemember] = useState(false)
  const [error, setError]       = useState('')
  const [loading, setLoading]   = useState(false)
  const navigate = useNavigate()

  const submit = async (e) => {
    e?.preventDefault()
    if (!email || !password) return setError('이메일과 비밀번호를 입력하세요')
    setLoading(true); setError('')
    try {
      const d = await adminAuthAPI.login(email, password)
      const user = { ...d.user, isAdmin: d.user?.isAdmin ?? d.user?.is_admin ?? false }
      // 관리자 전용 키에 저장 (일반 at_token 과 완전 분리)
      localStorage.setItem('at_admin_token', d.token)
      localStorage.setItem('at_admin_user',  JSON.stringify(user))
      navigate('/sysadmin', { replace: true })
    } catch (e) {
      setError(e.message || '로그인 실패')
      setLoading(false)
    }
  }

  return (
    <div className="min-h-[100dvh] flex items-center justify-center p-4 relative overflow-hidden"
      style={{ background: '#070d1a' }}>

      {/* 배경 글로우 */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2
          w-[600px] h-[600px] rounded-full opacity-20"
          style={{ background: 'radial-gradient(circle, #f59e0b 0%, transparent 70%)' }} />
        <div className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage: 'linear-gradient(rgba(255,255,255,1) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,1) 1px, transparent 1px)',
            backgroundSize: '50px 50px'
          }} />
      </div>

      <div className="relative z-10 w-full max-w-sm">

        {/* 로고 */}
        <div className="flex flex-col items-center mb-8">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500
            flex items-center justify-center mb-4 shadow-2xl shadow-amber-500/30">
            <Shield size={26} className="text-white" />
          </div>
          <h1 className="text-xl font-bold text-white">관리자 로그인</h1>
          <p className="text-xs text-[#4a5a7a] mt-1">talk Admin Console</p>
        </div>

        {/* 카드 */}
        <div className="bg-[#0d1829] border border-white/8 rounded-2xl p-7 shadow-2xl">

          {/* 에러 */}
          {error && (
            <div className="flex items-center gap-2.5 mb-5 px-4 py-3
              bg-red-500/10 border border-red-500/20 rounded-xl">
              <AlertCircle size={14} className="text-red-400 flex-shrink-0" />
              <span className="text-sm text-red-400">{error}</span>
            </div>
          )}

          <form onSubmit={submit} className="flex flex-col gap-4">

            {/* 이메일 */}
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-[#7a8aaa]">이메일</label>
              <div className="relative">
                <Mail size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#4a5a7a]" />
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="admin@talk.com"
                  autoFocus
                  className="w-full pl-9 pr-4 py-3 border border-white/8 rounded-xl
                    text-sm placeholder:text-[#3a4a6a] outline-none
                    focus:border-amber-500/50 transition-colors"
                  style={{ background: '#0b1424', color: '#e2e8f4' }}
                  onFocus={e => { e.target.style.background='#0b1424'; e.target.style.color='#e2e8f4' }}
                  onBlur={e  => { e.target.style.background='#0b1424'; e.target.style.color='#e2e8f4' }} />
              </div>
            </div>

            {/* 비밀번호 */}
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-[#7a8aaa]">비밀번호</label>
              <div className="relative">
                <Lock size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#4a5a7a]" />
                <input
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && submit()}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-10 py-3 border border-white/8 rounded-xl
                    text-sm placeholder:text-[#3a4a6a] outline-none
                    focus:border-amber-500/50 transition-colors"
                  style={{ background: '#0b1424', color: '#e2e8f4' }}
                  onFocus={e => { e.target.style.background='#0b1424'; e.target.style.color='#e2e8f4' }}
                  onBlur={e  => { e.target.style.background='#0b1424'; e.target.style.color='#e2e8f4' }} />
                <button type="button" onClick={() => setShowPw(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#4a5a7a] hover:text-[#7a8aaa] transition-colors">
                  {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            {/* 로그인 정보 저장 */}
            <div className="flex items-center gap-2">
              <div onClick={() => setRemember(v => !v)}
                className="flex items-center justify-center rounded cursor-pointer transition-all flex-shrink-0"
                style={{ width:16, height:16, borderRadius:4,
                  border: `1.5px solid ${remember ? '#f59e0b' : 'rgba(255,255,255,0.15)'}`,
                  background: remember ? '#f59e0b' : 'transparent',
                  cursor: 'pointer' }}>
                {remember && (
                  <svg width="9" height="7" viewBox="0 0 9 7" fill="none">
                    <path d="M1 3.5L3.5 6L8 1" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                )}
              </div>
              <span className="text-xs cursor-pointer select-none" style={{ color: '#7a8aaa' }}
                onClick={() => setRemember(v => !v)}>
                로그인 정보 저장
              </span>
            </div>

            {/* 로그인 버튼 */}
            <button type="submit" disabled={loading}
              className="w-full mt-2 py-3 rounded-xl font-bold text-sm text-black
                bg-gradient-to-r from-amber-400 to-orange-400
                hover:from-amber-300 hover:to-orange-300
                disabled:opacity-50 disabled:cursor-not-allowed
                transition-all active:scale-[0.98] shadow-lg shadow-amber-500/20
                flex items-center justify-center gap-2">
              {loading ? (
                <>
                  <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                  </svg>
                  로그인 중...
                </>
              ) : (
                <><Shield size={15} /> 관리자 로그인</>
              )}
            </button>
          </form>

          {/* 일반 로그인 링크 */}
          <div className="mt-5 pt-4 border-t border-white/5 text-center">
            <a href="/login" className="text-xs text-[#4a5a7a] hover:text-[#7a8aaa] transition-colors">
              ← 일반 로그인으로 돌아가기
            </a>
          </div>
        </div>

        {/* 하단 경고 */}
        <p className="text-center text-[10px] text-[#2a3a5a] mt-5">
          관리자 전용 접근 · 무단 접근 시 법적 책임
        </p>
      </div>
    </div>
  )
}