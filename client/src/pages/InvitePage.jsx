// 경로: client/src/pages/InvitePage.jsx
// 수정: 
//   1. 이미 로그인된 회원 → 자동 join + 채팅방 입장
//   2. 로그인 후 inviteToken → 채팅방 자동 입장 처리

import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import useStore from '../store/useStore'
import { authAPI } from '../api'
import { ConsentNotice } from '../components/ui/LegalLinks'

const API = (path) => `/talk/api${path}`

/* ── [p5 2026-10-01] 모바일 브라우저 → 설치된 앱으로 열기 ───────────────
   Android: intent:// (App Link 검증·포트 무관, 미설치 시 플레이스토어)
   iOS    : assettalk:// 커스텀 스킴 (1.5초 내 앱 전환 없으면 앱스토어)
   ※ iOS 는 스킴이 포함된 앱 버전 심사 통과 후 IOS_SCHEME_READY=true 로 변경 */
const IOS_SCHEME_READY = false
const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.kfs.assettalk.app'
const APP_STORE_URL  = 'https://apps.apple.com/app/id6777901864'

function AppOpenBar({ token }) {
  const [hidden, setHidden] = useState(false)
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const isAndroid = /Android/i.test(ua)
  const isIOS     = /iPhone|iPad|iPod/i.test(ua)
  const inApp     = /AssetTalk\//i.test(ua)
  if (hidden || inApp || !token) return null
  if (!isAndroid && !(isIOS && IOS_SCHEME_READY)) return null

  const openApp = () => {
    if (isAndroid) {
      window.location.href =
        `intent://${window.location.host}/talk/invite/${token}` +
        `#Intent;scheme=https;package=com.kfs.assettalk.app;` +
        `S.browser_fallback_url=${encodeURIComponent(PLAY_STORE_URL)};end`
      return
    }
    window.location.href = `assettalk://invite/${token}`
    setTimeout(() => { if (!document.hidden) window.location.href = APP_STORE_URL }, 1500)
  }

  return (
    <div style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 10,
      background: '#f5f5ff', border: '0.5px solid #d9d8f5', display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{ flex: 1, fontSize: 12, color: '#3c3489', lineHeight: 1.4 }}>엣셋톡 앱이 설치돼 있나요?</span>
      <button type="button" onClick={() => setHidden(true)}
        style={{ border: 'none', background: 'none', fontSize: 12, color: '#8e8e93',
          cursor: 'pointer', fontFamily: 'inherit', padding: '4px 6px' }}>브라우저에서 계속</button>
      <button type="button" onClick={openApp}
        style={{ border: 'none', borderRadius: 8, background: '#5856d6', color: '#fff', fontSize: 12,
          fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: '6px 10px' }}>앱에서 열기</button>
    </div>
  )
}

export default function InvitePage() {
  const { token }   = useParams()
  const navigate    = useNavigate()
  const setAuth     = useStore(s => s.setAuth)

  // [NEW] 이미 로그인된 회원 감지
  const authToken   = useStore(s => s.token)
  const currentUser = useStore(s => s.user)

  const [status,    setStatus]    = useState('loading')
  const [info,      setInfo]      = useState(null)
  const [nickname,  setNickname]  = useState('')
  const [company,   setCompany]   = useState('')
  const [password,  setPassword]  = useState('')
  const [pwConfirm, setPwConfirm] = useState('')
  const [showPw,    setShowPw]    = useState(false)
  const [joining,   setJoining]   = useState(false)
  const [errMsg,    setErrMsg]    = useState('')
  const [forgotPw,      setForgotPw]      = useState(false)
  const [forgotEmail,   setForgotEmail]   = useState('')
  const [forgotStatus,  setForgotStatus]  = useState('idle')
  const [forgotErrMsg,  setForgotErrMsg]  = useState('')
  const [reloadKey,     setReloadKey]     = useState(0)  // [FIX 2026-07-06] 재시도용
  // [p3 2026-10-01] 회원 초대 — 같은 화면 로그인(비밀번호만) 후 자동 승인
  const [memberPw,      setMemberPw]      = useState('')
  const [memberErr,     setMemberErr]     = useState('')
  const [memberBusy,    setMemberBusy]    = useState(false)

  // [FIX] 모바일 세로 스크롤 불가 — 전역 CSS 가 html/body/#root 에
  //   height:100dvh + overflow:hidden 을 걸어 화면이 잠긴다. 기존에는 래퍼에
  //   중첩 스크롤러(height:100dvh + overflowY:auto)를 두어 우회했으나,
  //   메일 앱 인앱 브라우저(Gmail/Outlook WebView)·iOS Safari 에서 중첩 스크롤러가
  //   터치를 먹지 않는 사례가 있었다. → 이 라우트에서만 전역 잠금을 풀고
  //   문서(body) 스크롤을 그대로 쓴다. 언마운트 시 원복.
  useEffect(() => {
    const targets = [document.documentElement, document.body, document.getElementById('root')].filter(Boolean)
    const prev = targets.map(el => ({
      el,
      height:   el.style.height,
      minHeight:el.style.minHeight,
      overflow: el.style.overflow,
      overflowY:el.style.overflowY,
      position: el.style.position,
    }))
    targets.forEach(el => {
      el.style.setProperty('height', 'auto', 'important')
      el.style.setProperty('min-height', '100dvh', 'important')
      el.style.setProperty('overflow', 'visible', 'important')
      el.style.setProperty('overflow-y', 'auto', 'important')
      el.style.setProperty('position', 'static', 'important')
    })
    document.body.style.setProperty('-webkit-overflow-scrolling', 'touch')
    return () => {
      prev.forEach(p => {
        p.el.style.height    = p.height
        p.el.style.minHeight = p.minHeight
        p.el.style.overflow  = p.overflow
        p.el.style.overflowY = p.overflowY
        p.el.style.position  = p.position
      })
    }
  }, [])

  useEffect(() => {
    // [FIX 2026-07-06] 무한 로딩('초대 정보 확인 중...') 방지 — 12초 타임아웃 + 재시도 가능.
    setStatus('loading'); setErrMsg('')
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 8000)
    fetch(API(`/external-invite/${token}`), { signal: ctrl.signal })
      .then(r => r.json())
      .then(data => {
        if (data.ok) { setInfo(data); setStatus('ok') }
        else {
          if (data.inviteType || data.inviterName || data.email) {
            setInfo({ inviteType: data.inviteType, inviterName: data.inviterName,
              inviterTenant: data.inviterTenant, email: data.email,
              registeredUsername: data.registeredUsername })
          }
          setStatus(data.status || 'error')
          setErrMsg(data.error || '오류가 발생했습니다.')
        }
      })
      .catch((e) => {
        setStatus('error')
        setErrMsg(e?.name === 'AbortError'
          ? '초대 정보를 불러오지 못했습니다. 네트워크 상태를 확인한 뒤 다시 시도해 주세요.'
          : '네트워크 오류가 발생했습니다.')
      })
      .finally(() => clearTimeout(timer))
    return () => { clearTimeout(timer); ctrl.abort() }
  }, [token, reloadKey])

  // [FIX 2026-07-07] 최후 안전장치 — fetch/abort 가 어떤 환경(Electron 등)에서 응답/거부되지 않아도
  //   로딩이 무한정 지속되지 않도록, 9초 뒤에도 여전히 loading 이면 강제로 오류 화면을 띄운다.
  useEffect(() => {
    if (status !== 'loading') return
    const t = setTimeout(() => {
      setStatus(s => (s === 'loading' ? 'error' : s))
      setErrMsg(m => m || '초대 정보를 불러오지 못했습니다. 네트워크 상태를 확인한 뒤 다시 시도해 주세요.')
    }, 9000)
    return () => clearTimeout(t)
  }, [status, reloadKey])

  // [FIX 2026-06-05] 로그인 세션이 있으면 본인 계정으로 초대된 방에 입장한다.
  //   서버 join 은 Authorization 헤더가 있으면 게스트를 만들지 않고 실제 회원을
  //   방 멤버로 추가한 뒤 roomId 를 돌려준다 → "동일 이름 중복" 없이 해당 방으로 입장.
  //   쿠키/스토리지(기존 세션)는 건드리지 않는다.
  useEffect(() => {
    if (status !== 'ok' || !authToken || !currentUser) return
    let cancelled = false
    const ctrl = new AbortController()
    // [FIX 2026-07-06] 자동입장('대화방으로 입장 중...') 무한 대기 방지 — 12초 후 메인으로 폴백.
    const timer = setTimeout(() => ctrl.abort(), 12000)
    ;(async () => {
      try {
        const r = await fetch(API(`/external-invite/${token}/join`), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${authToken}`,
          },
          body: JSON.stringify({ autoJoin: true }),
          signal: ctrl.signal,
        })
        const data = await r.json().catch(() => ({}))
        if (cancelled) return
        if (data?.ok && data.roomId) {
          window.location.replace(`/talk/chat?openRoom=${data.roomId}`)
        } else if (r.status === 403 || r.status === 409) {
          // [p3 2026-10-01] 다른 계정 로그인(INVITE_EMAIL_MISMATCH) / 같은 회사(SAME_TENANT) → 안내 화면
          setErrMsg(data?.error || '이 계정으로는 초대를 사용할 수 없습니다.')
          setStatus('error')
        } else {
          window.location.replace('/talk/chat')
        }
      } catch {
        if (!cancelled) window.location.replace('/talk/chat')
      } finally {
        clearTimeout(timer)
      }
    })()
    return () => { cancelled = true; clearTimeout(timer); ctrl.abort() }
  }, [status, authToken, currentUser, token])

  const isPartner = info?.inviteType !== 'guest'
  const isLogin = isPartner && !!info?.alreadyRegistered

  const handleForgotPw = async () => {
    const email = forgotEmail.trim() || info?.email || ''
    if (!email) { setForgotErrMsg('이메일을 확인해 주세요.'); return }
    setForgotStatus('sending'); setForgotErrMsg('')
    try {
      const res = await fetch(API('/find-pw'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const data = await res.json()
      if (!res.ok) {
        setForgotErrMsg(data.error || '발송에 실패했습니다.')
        setForgotStatus('error')
      } else {
        setForgotStatus('done')
      }
    } catch (e) {
      setForgotErrMsg('네트워크 오류가 발생했습니다.')
      setForgotStatus('error')
    }
  }

  const validate = () => {
    if (isLogin) {
      // [FIX 2026-06-09] 기존 파트너 계정 — 비번 없이 초대 토큰으로 자동로그인(검증 없음)
      return null
    }
    if (!nickname.trim()) return '이름(닉네임)을 입력해 주세요.'
    if (isPartner) {
      if (password.length < 8) return '비밀번호는 8자 이상이어야 합니다.'
      if (password !== pwConfirm) return '비밀번호가 일치하지 않습니다.'
    }
    return null
  }

  const handleJoin = async () => {
    const err = validate()
    if (err) { setErrMsg(err); return }
    setJoining(true); setErrMsg('')
    try {
      const body = { nickname: nickname.trim() || info?.registeredUsername || '' }
      // [FIX 2026-06-09] 신규 파트너 가입 시에만 비번 전송. 기존 파트너(isLogin)는
      //   비번 없이 초대 토큰으로 자동로그인(서버가 기존 계정 재사용).
      if (isPartner && !isLogin) body.password = password
      if (isPartner && !isLogin) body.company  = company.trim()
      const r    = await fetch(API(`/external-invite/${token}/join`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await r.json()
      if (!data.ok) {
        // [FIX 2026-06-09] 이미 가입된 이메일(서버 409 alreadyRegistered) → 로그인 페이지로 자동 전환.
        //   이메일·초대토큰을 보존해 이동 → 로그인 성공 시 초대된 방에 자동 참여(기존 세션 자동 join 플로우).
        //   (인페이지 비밀번호 로그인은 비회원/파트너만 가능하므로, 정회원 등 모든 계정을 처리하려면 /login 사용)
        if (data.alreadyRegistered || r.status === 409) {
          const params = new URLSearchParams({
            email: info?.email || data.email || '',
            inviteToken: token,
          })
          navigate(`/login?${params.toString()}`)
          return
        }
        setErrMsg(data.error || '참여에 실패했습니다.'); setJoining(false); return
      }
      const newUser = {
        id:               data.userId,
        username:         data.username,
        displayName:      data.displayName || data.username,
        email:            data.email,
        tenantId:         data.tenantId,
        tenantName:       data.tenantName || '',
        memberType:       data.memberType || 9,
        accountType:      data.accountType || 'guest',
        isPartnerAccount: data.isPartnerAccount,
      }
      setAuth(data.token, newUser)
      if (data.roomId) {
        window.location.replace(`/talk/chat?openRoom=${data.roomId}`)
      } else {
        window.location.replace('/talk/chat')
      }
    } catch {
      setErrMsg('네트워크 오류가 발생했습니다.')
      setJoining(false)
    }
  }

  const wrap = {
    minHeight: '100dvh',
    display: 'flex', justifyContent: 'center', alignItems: 'flex-start',
    background: '#f1f3f6',
    padding: '20px 20px calc(20px + env(safe-area-inset-bottom, 0px))',
  }
  const card = {
    background: '#fff', borderRadius: 16, border: '0.5px solid #d8dae0',
    padding: '28px 24px', width: '100%', maxWidth: 400,
    display: 'flex', flexDirection: 'column', gap: 0,
    margin: 'auto', flexShrink: 0,
  }
  // [FIX 2026-07-24] 모바일 브라우저 다크/야간모드에서 입력 글자색이 흐리게 보이는 문제
  //   → 색상을 검정으로 고정하고 -webkit-text-fill-color 로 강제 (자동반전 방지)
  const fieldStyle = {
    width: '100%', padding: '10px 12px', borderRadius: 9,
    border: '1px solid #d8dae0', fontSize: 15, color: '#111111',
    outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box',
    background: '#fff',
  }
  const labelStyle = {
    fontSize: 11, color: '#6b7280', fontWeight: 500,
    display: 'block', marginBottom: 4,
  }
  const Logo = () => (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center',
      gap: 8, margin: '0 auto 20px' }}>
      <img
        src={`${import.meta.env.BASE_URL}app-logo.png`}
        alt="assetTalk"
        style={{ width: 56, height: 56, borderRadius: 14, objectFit: 'cover',
          display: 'block', boxShadow: '0 4px 12px rgba(15,23,42,0.12)' }}
      />
      <span style={{ fontSize: 15, fontWeight: 700, color: '#1c1c2e', letterSpacing: '-0.2px' }}>
        엣셋톡 <span style={{ color: '#8e8e93', fontWeight: 600, fontSize: 13 }}>(assetTalk)</span>
      </span>
    </div>
  )

  // 로딩
  if (status === 'loading') return (
    <div style={wrap}>
      <div style={{ ...card, alignItems: 'center', gap: 12 }}>
        <Logo />
        <div style={{ display: 'flex', gap: 5 }}>
          {[0,1,2].map(i => (
            <div key={i} style={{ width: 8, height: 8, borderRadius: '50%', background: '#5856d6',
              animation: 'pulse 1.2s ease-in-out infinite', animationDelay: `${i * 0.2}s` }}/>
          ))}
        </div>
        <p style={{ fontSize: 13, color: '#8e8e93' }}>초대 정보 확인 중...</p>
        <style>{`@keyframes pulse{0%,80%,100%{opacity:.3;transform:scale(.7)}40%{opacity:1;transform:scale(1)}}`}</style>
      </div>
    </div>
  )

  // [FIX 2026-06-05] 로그인 세션 감지 — join 없이 assetTalk 로 이동 중 화면 (게스트 폼 깜빡임 방지)
  if (status === 'ok' && authToken && currentUser) return (
    <div style={wrap}>
      <div style={{ ...card, alignItems: 'center', gap: 12 }}>
        <Logo />
        <div style={{ display: 'flex', gap: 5 }}>
          {[0,1,2].map(i => (
            <div key={i} style={{ width: 8, height: 8, borderRadius: '50%', background: '#5856d6',
              animation: 'pulse 1.2s ease-in-out infinite', animationDelay: `${i * 0.2}s` }}/>
          ))}
        </div>
        <p style={{ fontSize: 13, color: '#8e8e93' }}>대화방으로 입장 중...</p>
        <p style={{ fontSize: 11, color: '#c7c7cc' }}>{currentUser?.username || ''}</p>
        <style>{`@keyframes pulse{0%,80%,100%{opacity:.3;transform:scale(.7)}40%{opacity:1;transform:scale(1)}}`}</style>
      </div>
    </div>
  )

  // 오류 화면
  if (status !== 'ok') {
    const isGuest   = info?.inviteType === 'guest'
    const isPartner = info?.inviteType === 'partner' || (!info?.inviteType && status !== 'error')
    const inviter   = info?.inviterName   || ''
    const company   = info?.inviterTenant || ''

    const cfg = {
      expired: { icon: '⏰', color: '#f59e0b', bg: '#fffbeb' },
      used:    { icon: isGuest ? '🔗' : '✓', color: isGuest ? '#7c3aed' : '#22c55e', bg: isGuest ? '#f3e8ff' : '#f0fdf4' },
      error:   { icon: '✕',  color: '#ef4444', bg: '#fef2f2' },
    }[status] || { icon: '✕', color: '#ef4444', bg: '#fef2f2' }

    const guideMsg = () => {
      if (status === 'used' && isGuest) return (
        <>
          <p style={{ fontSize: 13, fontWeight: 500, color: '#1c1c1e', textAlign: 'center', margin: '0 0 8px' }}>
            이미 사용된 1회용 링크입니다
          </p>
          <p style={{ fontSize: 12, color: '#8e8e93', textAlign: 'center', lineHeight: 1.7, margin: 0 }}>
            1회용 링크는 한 번만 사용할 수 있습니다.<br/>
            재참여가 필요하시면{inviter ? ` ${inviter}님(${company})께` : ''} 새 링크를 요청하세요.
          </p>
          <div style={{ marginTop: 14, padding: '10px 14px', borderRadius: 10, background: '#fffbeb',
            border: '0.5px solid #fde68a', fontSize: 11.5, color: '#92400e', lineHeight: 1.7 }}>
            <strong style={{ display: 'block', marginBottom: 4 }}>파트너 계정으로 재초대 요청하기</strong>
            초대자에게 <strong>파트너 초대</strong>를 요청하면 닉네임·비밀번호를<br/>
            설정해 언제든 재로그인할 수 있는 계정이 만들어집니다.
          </div>
        </>
      )
      if (status === 'used' && isPartner) return (
        <>
          <p style={{ fontSize: 13, fontWeight: 500, color: '#1c1c1e', textAlign: 'center', margin: '0 0 8px' }}>
            이미 참여된 초대 링크입니다
          </p>
          <p style={{ fontSize: 12, color: '#8e8e93', textAlign: 'center', lineHeight: 1.7, margin: 0 }}>
            이미 파트너 계정이 생성되었습니다.
          </p>
          {info?.email && (
            <div style={{ marginTop: 12, padding: '10px 14px', borderRadius: 10, background: '#f8f9fa',
              border: '0.5px solid #e5e7eb', textAlign: 'center' }}>
              <div style={{ fontSize: 10.5, color: '#9ca3af', marginBottom: 3 }}>가입된 이메일</div>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#1c1c1e' }}>
                {info.email}
                {info?.registeredUsername && (
                  <span style={{ fontSize: 11.5, fontWeight: 400, color: '#8e8e93' }}> ({info.registeredUsername})</span>
                )}
              </div>
            </div>
          )}
          <p style={{ fontSize: 12, color: '#8e8e93', textAlign: 'center', lineHeight: 1.7, margin: '12px 0 0' }}>
            <button type="button"
              onClick={() => navigate(`/login${info?.email ? `?email=${encodeURIComponent(info.email)}` : ''}`)}
              style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 0,
                color: '#5856d6', fontWeight: 500, fontSize: 12, fontFamily: 'inherit' }}>
              이 이메일로 로그인 →
            </button>
          </p>
        </>
      )
      if (status === 'expired') return (
        <>
          <p style={{ fontSize: 13, fontWeight: 500, color: '#1c1c1e', textAlign: 'center', margin: '0 0 8px' }}>
            초대 링크가 만료되었습니다
          </p>
          <p style={{ fontSize: 12, color: '#8e8e93', textAlign: 'center', lineHeight: 1.7, margin: 0 }}>
            링크 유효기간(72시간)이 지났습니다.<br/>
            {inviter ? `${inviter}님(${company})께 ` : '초대를 보낸 담당자에게 '}
            재초대를 요청하세요.
          </p>
        </>
      )
      return (
        <p style={{ fontSize: 12, color: '#8e8e93', textAlign: 'center', lineHeight: 1.6, margin: 0 }}>
          {errMsg || '유효하지 않은 초대 링크입니다.'}<br/>
          초대를 보낸 담당자에게 재초대를 요청하세요.
        </p>
      )
    }

    return (
      <div style={wrap}>
        <div style={{ ...card, alignItems: 'center', gap: 12 }}>
          <Logo />
          <div style={{ width: 52, height: 52, borderRadius: '50%', background: cfg.bg,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 22, border: `0.5px solid ${cfg.color}33` }}>{cfg.icon}</div>
          {guideMsg()}
          {/* [FIX 2026-07-06] 무한 로딩/네트워크 오류 시 빠져나올 수 있도록 재시도 */}
          {status === 'error' && (
            <button type="button"
              onClick={() => setReloadKey(k => k + 1)}
              style={{ marginTop: 8, padding: '9px 20px', borderRadius: 10, border: 'none',
                background: '#5856d6', color: '#fff', fontSize: 13, fontWeight: 600,
                cursor: 'pointer', fontFamily: 'inherit' }}>
              다시 시도
            </button>
          )}
        </div>
      </div>
    )
  }

  // [p3 2026-10-01] 수신자가 이미 가입 회원 → 로그인 후 초대자와 1:1 자동 연결
  if (info?.inviteeIsMember) return (
    <div style={wrap}>
      <div style={{ ...card, alignItems: 'center', gap: 12 }}>
        <Logo />
        <AppOpenBar token={token} />
        <p style={{ fontSize: 14, fontWeight: 600, color: '#1c1c1e', textAlign: 'center', margin: 0 }}>
          엣셋톡 회원이시네요
        </p>
        <p style={{ fontSize: 12.5, color: '#636366', textAlign: 'center', lineHeight: 1.7, margin: 0 }}>
          <strong>{info.inviterName}</strong>님{info.inviterTenant ? ` (${info.inviterTenant})` : ''}이 대화에 초대했습니다.<br/>
          비밀번호를 입력하면 초대를 승인하고 1:1 대화가 연결됩니다.
        </p>
        <form style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}
          onSubmit={async e => {
            e.preventDefault()
            if (!memberPw) { setMemberErr('비밀번호를 입력하세요.'); return }
            setMemberBusy(true); setMemberErr('')
            try {
              const d = await authAPI.login(info.email, memberPw)
              setAuth(d.token, d.user)   // → 위 자동참여 effect 가 /join 호출 → 대화방 이동
            } catch (err) {
              setMemberErr(err?.message || '로그인에 실패했습니다.')
              setMemberBusy(false)
            }
          }}>
          <input value={info.email || ''} readOnly
            style={{ padding: '10px 12px', borderRadius: 10, border: '0.5px solid #e5e7eb',
              background: '#f8f9fa', color: '#636366', fontSize: 13, fontFamily: 'inherit' }} />
          <input type="password" autoFocus placeholder="비밀번호" value={memberPw}
            onChange={e => { setMemberPw(e.target.value); setMemberErr('') }}
            style={{ padding: '10px 12px', borderRadius: 10, border: '0.5px solid #d1d5db',
              fontSize: 13, fontFamily: 'inherit' }} />
          {memberErr && <p style={{ fontSize: 12, color: '#ef4444', margin: 0 }}>{memberErr}</p>}
          <button type="submit" disabled={memberBusy}
            style={{ marginTop: 2, width: '100%', padding: '11px 20px', borderRadius: 10, border: 'none',
              background: '#5856d6', color: '#fff', fontSize: 14, fontWeight: 600,
              cursor: memberBusy ? 'default' : 'pointer', opacity: memberBusy ? 0.7 : 1, fontFamily: 'inherit' }}>
            {memberBusy ? '연결 중...' : '로그인하고 승인'}
          </button>
        </form>
        <p style={{ fontSize: 11, color: '#aeaeb2', textAlign: 'center', margin: 0 }}>
          이메일은 초대받은 계정으로 고정됩니다 ·{' '}
          <button type="button" onClick={() => navigate(`/find-pw?email=${encodeURIComponent(info.email || '')}`)}
            style={{ border: 'none', background: 'none', padding: 0, color: '#5856d6', fontSize: 11,
              cursor: 'pointer', fontFamily: 'inherit' }}>비밀번호 찾기</button>
        </p>
      </div>
    </div>
  )

  return (
    <div style={wrap}>
      <div style={card}>
        <Logo />
        {/* [p5] 신규 가입이 필요한 파트너(미가입)는 앱에서 가입 불가 → 버튼 미표시 */}
        {(info?.alreadyRegistered || info?.inviteType === 'guest') && (
          <div style={{ marginBottom: 12 }}><AppOpenBar token={token} /></div>
        )}

        <div style={{ background: '#f8f9fa', borderRadius: 10, padding: '10px 14px',
          display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <div style={{ width: 34, height: 34, borderRadius: '50%', background: '#5856d6', flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 13, fontWeight: 700, color: '#fff' }}>
            {(info.inviterName || '?')[0]}
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#1c1c1e' }}>{info.inviterName}</div>
            <div style={{ fontSize: 11, color: '#8e8e93' }}>{info.inviterTenant}</div>
          </div>
          <span style={{ fontSize: 10, padding: '3px 8px', borderRadius: 6, fontWeight: 500,
            background: isPartner ? '#eff6ff' : '#f3e8ff',
            color: isPartner ? '#1e40af' : '#6b21a8',
            border: `0.5px solid ${isPartner ? '#bfdbfe' : '#e9d5ff'}` }}>
            {isPartner ? '파트너 초대' : '1회 참여 초대'}
          </span>
        </div>

        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <p style={{ fontSize: 15, fontWeight: 600, color: '#1c1c1e', lineHeight: 1.5, margin: 0 }}>
            <strong style={{ color: '#5856d6' }}>{info.inviterName}</strong>님이
            "엣셋톡"에 초대했습니다
          </p>
          <p style={{ fontSize: 12, color: '#8e8e93', marginTop: 6, lineHeight: 1.6 }}>
            {isLogin
              ? (info?.sameTenant
                  ? `${info?.inviterTenantName || '이 회사'}에 이미 파트너로 가입된 계정입니다. 바로 참여합니다.`
                  : `이미 가입된 파트너 계정입니다. 바로 ${info?.inviterTenantName || '이 회사'} 채팅에 참여합니다.`)
              : isPartner
                ? '비밀번호를 설정하면 이 계정으로 언제든 재로그인할 수 있습니다.'
                : '닉네임만 입력하고 바로 참여합니다. 이 기기에서만 접속 가능합니다.'}
          </p>
        </div>

        {isLogin && !info?.sameTenant && (
          <div style={{
            padding: '10px 12px', borderRadius: 8, marginBottom: 14,
            background: '#eff6ff', border: '0.5px solid #bfdbfe',
            fontSize: 11.5, color: '#1e40af', lineHeight: 1.6,
          }}>
            <strong style={{ display: 'block', marginBottom: 3 }}>
              ℹ️ 이미 가입된 파트너 계정
            </strong>
            기존 계정으로 <strong>{info?.inviterTenantName || '이 회사'}</strong> 채팅방에 바로 참여합니다.
            (한 계정으로 여러 회사와 대화 가능)
          </div>
        )}

        {isPartner && (
          <div style={{ marginBottom: 12 }}>
            <label style={labelStyle}>이메일</label>
            <div style={{ ...fieldStyle, background: '#f8f9fa', color: '#6b7280' }}>
              {info.email}
            </div>
          </div>
        )}

        {isLogin ? (
          <div style={{ marginBottom: 12 }}>
            <label style={labelStyle}>이름(닉네임)</label>
            <div style={{ ...fieldStyle, background: '#f8f9fa', color: '#6b7280' }}>
              {info?.registeredUsername || nickname || '(기존 닉네임 유지)'}
            </div>
          </div>
        ) : (
          <div style={{ marginBottom: 12 }}>
            <label style={labelStyle}>
              이름(닉네임) <span style={{ color: '#ef4444' }}>*</span>
            </label>
            <input
              type="text"
              value={nickname}
              onChange={e => { setNickname(e.target.value); setErrMsg('') }}
              onKeyDown={e => !isPartner && e.key === 'Enter' && handleJoin()}
              placeholder="채팅에서 표시될 이름"
              maxLength={20}
              autoFocus
              autoComplete="username"
              style={{
                ...fieldStyle,
                borderColor: errMsg && !nickname.trim() ? '#ef4444' : '#d8dae0',
              }}
            />
          </div>
        )}

        {isPartner && !isLogin && (
          <div style={{ marginBottom: 12 }}>
            <label style={labelStyle}>
              소속(회사명) <span style={{ fontWeight: 400, color: '#9ca3af' }}>(선택)</span>
            </label>
            <input
              type="text"
              value={company}
              onChange={e => { setCompany(e.target.value); setErrMsg('') }}
              placeholder="예: 레드자산운용 · 없으면 비워두세요"
              maxLength={30}
              autoComplete="organization"
              style={fieldStyle}
            />
            <p style={{ fontSize: 10.5, color: '#9ca3af', margin: '4px 0 0', lineHeight: 1.5 }}>
              채팅에서 이름과 함께 표시됩니다. 미입력 시 '개인'으로 표시됩니다.
            </p>
          </div>
        )}

        {isPartner && !isLogin && (
          <>
            <div style={{ marginBottom: 12 }}>
              <label style={labelStyle}>
                비밀번호 <span style={{ color: '#ef4444' }}>*</span>
                {!isLogin && (
                  <span style={{ fontWeight: 400, marginLeft: 4, color: '#9ca3af' }}>(8자 이상)</span>
                )}
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={e => { setPassword(e.target.value); setErrMsg('') }}
                  onKeyDown={e => isLogin && e.key === 'Enter' && handleJoin()}
                  placeholder={isLogin ? '비밀번호 입력' : '로그인에 사용할 비밀번호'}
                  autoComplete={isLogin ? 'current-password' : 'new-password'}
                  autoFocus={isLogin}
                  style={{
                    ...fieldStyle,
                    paddingRight: 52,
                    borderColor: errMsg && password.length < 1 ? '#ef4444' : '#d8dae0',
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPw(v => !v)}
                  style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
                    border: 'none', background: 'none', cursor: 'pointer',
                    color: '#9ca3af', fontSize: 11, padding: 0 }}>
                  {showPw ? '숨김' : '표시'}
                </button>
              </div>
              {isLogin && (
                <div style={{ textAlign: 'right', marginTop: 4 }}>
                  <button type="button"
                    onClick={() => { setForgotPw(true); setForgotEmail(info?.email || ''); setForgotStatus('idle'); setForgotErrMsg('') }}
                    style={{ border: 'none', background: 'none', cursor: 'pointer',
                      fontSize: 11.5, color: '#6366f1', textDecoration: 'underline', padding: 0 }}>
                    비밀번호를 잊으셨나요?
                  </button>
                </div>
              )}

              {!isLogin && password.length > 0 && (
                <div style={{ marginTop: 5, display: 'flex', gap: 3, alignItems: 'center' }}>
                  {[1,2,3].map(i => (
                    <div key={i} style={{ flex: 1, height: 3, borderRadius: 2,
                      background: password.length >= i * 4
                        ? (i === 3 ? '#22c55e' : i === 2 ? '#f59e0b' : '#ef4444')
                        : '#e5e7eb' }}/>
                  ))}
                  <span style={{ fontSize: 9.5, color: '#9ca3af', marginLeft: 4, whiteSpace: 'nowrap' }}>
                    {password.length < 4 ? '약함' : password.length < 8 ? '보통' : '강함'}
                  </span>
                </div>
              )}
            </div>

            {!isLogin && (
              <div style={{ marginBottom: 14 }}>
                <label style={labelStyle}>
                  비밀번호 확인 <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <input
                  type={showPw ? 'text' : 'password'}
                  value={pwConfirm}
                  onChange={e => { setPwConfirm(e.target.value); setErrMsg('') }}
                  onKeyDown={e => e.key === 'Enter' && handleJoin()}
                  placeholder="비밀번호를 다시 입력하세요"
                  autoComplete="new-password"
                  style={{
                    ...fieldStyle,
                    borderColor: pwConfirm && pwConfirm !== password ? '#ef4444' : '#d8dae0',
                  }}
                />
                {pwConfirm && pwConfirm !== password && (
                  <p style={{ fontSize: 11, color: '#ef4444', margin: '3px 0 0' }}>
                    비밀번호가 일치하지 않습니다.
                  </p>
                )}
              </div>
            )}
          </>
        )}

        {forgotPw && (
          <div style={{ marginBottom: 14, padding: '14px 16px', borderRadius: 10,
            background: '#f0f4ff', border: '0.5px solid #c7d2fe' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: '#3730a3' }}>비밀번호 찾기</span>
              <button type="button" onClick={() => setForgotPw(false)}
                style={{ border: 'none', background: 'none', cursor: 'pointer',
                  fontSize: 16, color: '#9ca3af', lineHeight: 1, padding: 0 }}>×</button>
            </div>
            {forgotStatus === 'done' ? (
              <div style={{ textAlign: 'center', padding: '8px 0' }}>
                <div style={{ fontSize: 22, marginBottom: 6 }}>✉️</div>
                <p style={{ fontSize: 12.5, color: '#3730a3', fontWeight: 600, margin: '0 0 4px' }}>
                  임시 비밀번호를 발송했습니다
                </p>
                <p style={{ fontSize: 11.5, color: '#6b7280', margin: 0 }}>
                  {info?.email || forgotEmail} 로 발송된 이메일을 확인하세요.
                </p>
                <button type="button" onClick={() => setForgotPw(false)}
                  style={{ marginTop: 12, padding: '7px 20px', borderRadius: 7,
                    border: 'none', background: '#6366f1', color: '#fff',
                    fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                  확인
                </button>
              </div>
            ) : (
              <>
                <p style={{ fontSize: 12, color: '#4b5563', margin: '0 0 10px', lineHeight: 1.5 }}>
                  가입 시 사용한 이메일로 임시 비밀번호를 발송합니다.
                </p>
                <div style={{ background: '#fff', borderRadius: 7, padding: '9px 12px',
                  border: '0.5px solid #c7d2fe', fontSize: 13, color: '#374151', marginBottom: 8 }}>
                  {info?.email || forgotEmail || '이메일'}
                </div>
                {forgotErrMsg && (
                  <p style={{ fontSize: 11.5, color: '#dc2626', margin: '0 0 8px' }}>{forgotErrMsg}</p>
                )}
                <button type="button" onClick={handleForgotPw}
                  disabled={forgotStatus === 'sending'}
                  style={{ width: '100%', padding: '9px 0', borderRadius: 7,
                    border: 'none', background: '#6366f1', color: '#fff',
                    fontSize: 13, fontWeight: 600, cursor: forgotStatus === 'sending' ? 'wait' : 'pointer' }}>
                  {forgotStatus === 'sending' ? '발송 중...' : '임시 비밀번호 발송'}
                </button>
              </>
            )}
          </div>
        )}

        {errMsg && (
          <div style={{ padding: '8px 10px', borderRadius: 8, marginBottom: 10,
            background: '#fef2f2', border: '0.5px solid #fecaca',
            fontSize: 11.5, color: '#dc2626' }}>
            {errMsg}
          </div>
        )}

        <ConsentNotice actionLabel={isLogin ? '바로 참여하기' : isPartner ? '파트너 계정 만들고 참여하기' : '바로 참여하기'} />

        <button
          type="button"
          onClick={handleJoin}
          disabled={joining}
          style={{ width: '100%', padding: '12px 0', borderRadius: 10, border: 'none',
            background: joining ? '#e5e7eb' : '#5856d6',
            color: joining ? '#9ca3af' : '#fff',
            fontSize: 14, fontWeight: 600, cursor: joining ? 'not-allowed' : 'pointer',
            fontFamily: 'inherit', transition: 'background .15s',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7 }}>
          {joining ? (
            <>
              <div style={{ width: 14, height: 14, border: '2px solid #9ca3af',
                borderTop: '2px solid transparent', borderRadius: '50%',
                animation: 'spin .7s linear infinite' }}/>
              처리 중...
            </>
          ) : (isLogin ? '바로 참여하기 →' : isPartner ? '파트너 계정 만들고 참여하기 →' : '바로 참여하기 →')}
        </button>

        {isPartner && !isLogin && (
          <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 9,
            background: '#f8f9fa', border: '0.5px solid #e5e7eb',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 11.5, color: '#6b7280', lineHeight: 1.5 }}>
              이미 계정이 있으신가요?
            </span>
            <button
              type="button"
              onClick={() => {
                const params = new URLSearchParams({
                  email: info?.email || '',
                  inviteToken: token,
                })
                navigate(`/login?${params.toString()}`)
              }}
              style={{ padding: '6px 14px', borderRadius: 7, border: '0.5px solid #5856d6',
                background: '#fff', color: '#5856d6', fontSize: 12, fontWeight: 500,
                cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
              로그인 →
            </button>
          </div>
        )}

        {isPartner && (
          <p style={{ fontSize: 10.5, color: '#9ca3af', textAlign: 'center',
            marginTop: 12, lineHeight: 1.6 }}>
            참여 시 닉네임·소속이{' '}
            <strong style={{ color: '#6b7280' }}>{info.inviterTenant}</strong>{' '}
            직원 전체에게 공개됩니다.<br/>타 기업에는 노출되지 않습니다.
          </p>
        )}

        <p style={{ fontSize: 11, color: '#d1d5db', textAlign: 'center', marginTop: 8 }}>
          초대 링크 유효기간: 72시간
        </p>
      </div>

      <style>{`
        @keyframes spin { to { transform: rotate(360deg) } }
        @keyframes pulse { 0%,80%,100%{opacity:.3;transform:scale(.7)} 40%{opacity:1;transform:scale(1)} }
        input:focus { border-color: #5856d6 !important; box-shadow: 0 0 0 3px rgba(88,86,214,.12) !important; }
        /* [FIX 2026-07-24] 모바일 브라우저 자동 다크모드에서 입력 글자가 흐려지는 문제 */
        :root { color-scheme: light; }
        input, textarea {
          color: #111111 !important;
          -webkit-text-fill-color: #111111 !important;
          opacity: 1 !important;
          background: #fff !important;
          caret-color: #5856d6;
        }
        input::placeholder, textarea::placeholder {
          color: #9ca3af !important;
          -webkit-text-fill-color: #9ca3af !important;
          opacity: 1 !important;
        }
        input:-webkit-autofill {
          -webkit-text-fill-color: #111111 !important;
          -webkit-box-shadow: 0 0 0 1000px #fff inset !important;
        }
      `}</style>
    </div>
  )
}
