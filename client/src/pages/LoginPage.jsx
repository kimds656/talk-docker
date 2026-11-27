import { authLog } from '../utils/debug'
import { useState, useEffect } from 'react'
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import { Mail, Lock, LogIn, Eye, EyeOff, X } from 'lucide-react'
import AuthLayout from '../components/chat/auth/AuthLayout'
import { authAPI } from '../api'
import useStore from '../store/useStore'
import { LegalFooter } from '../components/ui/LegalLinks'

const SAVED_KEY = 'at_saved_accounts'

function getSaved() {
  try { return JSON.parse(localStorage.getItem(SAVED_KEY) || '[]') } catch { return [] }
}
function setSaved(list) {
  localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 5)))
}

export default function LoginPage() {
  const location = useLocation()
  const [searchParams] = useSearchParams()  // [NEW] 초대 링크로부터 이메일/토큰 수신
  // [NEW] URL 쿼리로 전달된 이메일 우선, 없으면 location.state
  const prefillEmail = searchParams.get('email') || location.state?.email || ''
  const inviteToken  = searchParams.get('inviteToken') || null
  const [form, setForm]       = useState({ email: prefillEmail, password: '' })
  const [remember, setRemember] = useState(true)
  const [showPw, setShowPw]   = useState(false)
  const [error, setError]     = useState('')
  const [loading, setLoading] = useState(false)
  const [saved, setSavedState] = useState(getSaved)
  const navigate  = useNavigate()
  const setAuth   = useStore(s => s.setAuth)

  const handle = e => setForm(p => ({ ...p, [e.target.name]: e.target.value }))

  const submit = async (e) => {
    e?.preventDefault()
    if (!form.email || !form.password) return setError('이메일과 비밀번호를 입력하세요')
    setLoading(true); setError('')
    try {
      const d = await authAPI.login(form.email, form.password)
      if (remember) {
        const prev = getSaved().filter(s => s.email !== form.email)
        const next = [{ email: form.email, tenantName: d.user?.tenantName || '', savedAt: Date.now() }, ...prev]
        setSaved(next)
        setSavedState(next)
      }
      setAuth(d.token, d.user)
      // [FIX] inviteToken이 있으면 초대방 자동 참여 + 채팅방 입장
      if (inviteToken) {
        try {
          const r = await fetch(`/talk/api/external-invite/${inviteToken}/join`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${d.token}`,
            },
            body: JSON.stringify({
              nickname: d.user?.username || '',
              autoJoin: true,
            }),
          })
          const inv = await r.json()
          if (inv.ok && inv.roomId) {
            navigate(`/chat?openRoom=${inv.roomId}`)
            return
          }
          // [p3 2026-10-01] 다른 계정 로그인 / 같은 회사 → 사유 안내 후 메인으로
          if (!inv.ok && inv.error && (r.status === 403 || r.status === 409)) {
            window.alert(inv.error)
          }
        } catch (_) {}
      }
      navigate('/chat')
    } catch (e) {
      // [NEW 2026-09-13] 소속 회원사 비활성 → 사용 제한 페이지
      if (e.code === 'tenant_inactive') {
        navigate(`/restricted?tenant=${encodeURIComponent(e.tenantName || '')}`)
        return
      }
      if (e.status === 429) {
        setError({ msg: e.message, type: 'rate_limit' })
      } else if (e.message?.includes('자동 해제') || e.message?.includes('autoUnlock')) {
        setError({ msg: e.message, type: 'auto_unlock' })
      } else {
        setError({ msg: e.message, type: 'error' })
      }
      setLoading(false)
    }
  }

  const fillSaved = (s) => {
    setForm(p => ({ ...p, email: s.email }))
  }

  const removeSaved = (email, ev) => {
    ev.stopPropagation()
    const next = getSaved().filter(s => s.email !== email)
    setSaved(next)
    setSavedState(next)
  }

  return (
    <AuthLayout>
      <form onSubmit={submit} name="login" autoComplete="on" className="flex flex-col gap-4" style={{ flex: 1 }}>

        {/* 탭 — 회원가입 탭 비표시 (ERP 인사정보 연동으로 회원가입 불필요) */}

        {/* 이메일 */}
        <div className="flex flex-col gap-1">
          <div className="relative">
            <Mail size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-3" />
            <input
              name="email"
              type="email"
              value={form.email}
              onChange={handle}
              onKeyDown={e => e.key === 'Enter' && submit()}
              placeholder="이메일"
              className="input-base pl-9"
              autoComplete="username"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck="false"
              enterKeyHint="next"
            />
          </div>
        </div>

        {/* 비밀번호 */}
        <div className="flex flex-col gap-1">
          <div className="relative">
            <Lock size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-3" />
            <input
              name="password"
              type={showPw ? 'text' : 'password'}
              value={form.password}
              onChange={handle}
              onKeyDown={e => e.key === 'Enter' && submit()}
              placeholder="비밀번호"
              className="input-base pl-9 pr-10"
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck="false"
              enterKeyHint="go"
            />
            <button type="button" onClick={() => setShowPw(v => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-text-3 hover:text-text-2 transition-colors">
              {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
        </div>

        {/* 로그인 정보 저장 */}
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <div onClick={() => setRemember(v => !v)}
              className="flex items-center justify-center rounded transition-all flex-shrink-0"
              style={{ width:16, height:16, borderRadius:4,
                border: `1.5px solid ${remember ? '#2455a4' : '#dce1e8'}`,
                background: remember ? '#2455a4' : '#fff' }}>
              {remember && (
                <svg width="9" height="7" viewBox="0 0 9 7" fill="none">
                  <path d="M1 3.5L3.5 6L8 1" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              )}
            </div>
            <span className="text-xs text-text-3">로그인 정보 저장</span>
          </label>

        </div>

        {/* 저장된 계정 */}
        {saved.length > 0 && (
          <div style={{ borderTop: '0.5px solid #edf0f4', paddingTop: 8 }}>
            <div className="text-[10px] text-text-3 mb-1.5">저장된 계정</div>
            <div className="flex flex-col gap-1">
              {saved.map(s => (
                <div key={s.email}
                  onClick={() => fillSaved(s)}
                  className="flex items-center gap-2 px-2.5 py-2 rounded-xl cursor-pointer transition-all hover:bg-bg-3">
                  <div className="w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold flex-shrink-0"
                    style={{ background: 'rgba(36,85,164,0.12)', color: '#2455a4' }}>
                    {s.email.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex flex-col flex-1 min-w-0">
                    <span className="text-xs font-semibold text-text-1 truncate">{s.email}</span>
                    {s.tenantName && <span className="text-[10px] text-text-3 truncate">{s.tenantName}</span>}
                  </div>
                  <button type="button" onClick={e => removeSaved(s.email, e)}
                    className="text-text-3 hover:text-red-400 transition-colors flex-shrink-0 p-1">
                    <X size={11} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="px-4 py-3 rounded-xl text-sm"
            style={{
              background: error.type === 'rate_limit'
                ? 'rgba(234,179,8,0.08)' : 'rgba(192,57,43,0.08)',
              border: error.type === 'rate_limit'
                ? '1px solid rgba(234,179,8,0.35)' : '1px solid rgba(192,57,43,0.22)',
              color: error.type === 'rate_limit' ? '#b45309' : '#c0392b',
              display: 'flex', alignItems: 'flex-start', gap: 8,
            }}>
            <span style={{ flexShrink:0, fontSize:15 }}>
              {error.type === 'rate_limit' ? '⏱' : '⚠️'}
            </span>
            <span>{error.msg}</span>
          </div>
        )}

        <button type="submit" disabled={loading} className="btn-primary flex items-center justify-center gap-2 mt-1">
          <LogIn size={16} />
          {loading ? '로그인 중...' : '로그인'}
        </button>

        {/* [v2] ERP 회원사 안내 문구 (아이디/비밀번호 찾기 링크 대체) */}
        <div className="mt-2 px-3 py-3 rounded-xl text-xs text-text-3 text-center"
          style={{
            background: 'rgba(36,85,164,0.06)',
            border: '0.5px solid rgba(36,85,164,0.18)',
            lineHeight: 1.65,
          }}>
          ERP 회원사는 assetERP 시스템과 동일한<br/>이메일·비밀번호로 로그인하세요
        </div>

        {/* [FIX 2026-04-29 v10] 비밀번호 찾기 링크 — 파트너 회원 대상
            (ERP 회원은 클릭 시 위 안내 박스와 동일한 메시지가 표시됨) */}
        <div className="flex items-center justify-center mt-1">
          <Link to="/find-pw"
            className="text-xs text-text-3 hover:text-text-2 transition-colors"
            style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>
            비밀번호 찾기
          </Link>
        </div>

        {/* [추가 2026-04-29] 약관·처리방침 푸터 — 앱스토어 심사 필수 */}
        <LegalFooter />
      </form>
    </AuthLayout>
  )
}
