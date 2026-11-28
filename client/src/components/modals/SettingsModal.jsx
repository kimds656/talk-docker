// 경로: client/src/components/modals/SettingsModal.jsx
// [FEATURE] 조직 관리 탭 추가 — is_primary=TRUE 유저에게만 노출
// [FEATURE] 차단 목록 탭 추가
// 수정: 2026-03-16 02:06
// - 메시지 알림, 쪽지 알림 토글 추가
// - pushOn 토글 시 subscribePush / unsubscribePush 연동

import { useState, useRef, useEffect, useMemo } from 'react'
import { X, User, Lock, Bell, Palette, MessageCircle, MessageSquare, Check, Type, AlignJustify, Camera, Upload, UserX, AlertTriangle, Users, ShieldOff, Trash2 } from 'lucide-react'
import { subscribePush, unsubscribePush, getPushSupport } from '../../api/pushUtils'
import http, { authAPI, userAPI } from '../../api'
import useStore from '../../store/useStore'
import OrgManagementTab from './OrgManagementTab'
import BlockListTab from './BlockListTab'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { appConfirm } from '../ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업


// ── UI 부품 ───────────────────────────────────────────────
function Toggle({ on, onChange }) {
  // [FIX 2026-06-30] 멤버 패널(NotiRow) 스위치와 디자인 통일 — 40x22 pill, accent 색, 18px 흰 knob
  return (
    <div onClick={() => onChange(!on)}
      style={{ width:40, height:22, borderRadius:11, cursor:'pointer',
        background: on ? 'var(--accent)' : 'var(--border)',
        display:'flex', alignItems:'center', padding:'0 2px', transition:'background .2s', flexShrink:0 }}>
      <div style={{ width:18, height:18, borderRadius:'50%', background:'#fff',
        transform: on ? 'translateX(18px)' : 'translateX(0)', transition:'transform .2s', boxShadow:'0 1px 4px rgba(0,0,0,.2)' }}/>
    </div>
  )
}

function RadioGroup({ options, value, onChange }) {
  return (
    <div className="flex gap-2 flex-wrap">
      {options.map(o => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all
            ${value === o.value
              ? 'bg-brand-blue/15 border-brand-blue/40 text-blue-300'
              : 'bg-bg-3 border-white/10 text-text-2 hover:bg-bg-4'}`}>
          {value === o.value && <Check size={11} />}{o.label}
        </button>
      ))}
    </div>
  )
}

function Section({ icon: Icon, title, children }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 pb-2 border-b border-white/5">
        <Icon size={14} className="text-brand-blue" />
        <span className="text-xs font-bold text-text-3 uppercase tracking-wider">{title}</span>
      </div>
      <div className="flex flex-col gap-3">{children}</div>
    </div>
  )
}

function Row({ label, sub, children }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-text-1">{label}</div>
        {sub && <div className="text-xs text-text-3 mt-0.5">{sub}</div>}
      </div>
      <div className="flex-shrink-0">{children}</div>
    </div>
  )
}

const TABS = [
  { id: 'profile',  icon: User,          label: '프로필' },
  { id: 'security', icon: Lock,          label: '보안'   },
  { id: 'display',  icon: Palette,       label: '화면'   },
  { id: 'chat',     icon: MessageCircle, label: '채팅'   },
  { id: 'notify',   icon: Bell,          label: '알림'   },
  { id: 'org',      icon: Users,         label: '조직 관리', primaryOnly: true },
  { id: 'blocks',   icon: ShieldOff,     label: '차단 목록' },
  { id: 'account',  icon: UserX,         label: '계정탈퇴' },
]

// ── 아바타 색상 (서버 없이 fallback) ─────────────────────
const COLORS = ['from-blue-500 to-brand-purple','from-emerald-500 to-brand-green','from-orange-500 to-rose-500','from-teal-500 to-cyan-400','from-purple-500 to-pink-500']
function colorOf(id) {
  if (!id) return COLORS[0]
  return COLORS[(id.charCodeAt(0) + id.charCodeAt(id.length-1)) % COLORS.length]
}

// ══════════════════════════════════════════════════════════
// ── 계정 탭 (탈퇴 신청) ─────────────────────────────────────────
function AccountTab({ user, onClose }) {
  const [step, setStep] = useState('info')   // info | confirm
  const [password, setPassword] = useState('')
  const [reason, setReason] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')

  const memberType = Number(user?.memberType || 1)
  const tenantType = Number(user?.tenantType ?? user?.tenant_type ?? memberType)
  const isErp = tenantType === 1 || memberType === 1

  const submit = async () => {
    if (!agreed) return setErr('동의 확인란을 체크해 주세요')
    if (!password) return setErr('비밀번호를 입력해 주세요')
    setLoading(true); setErr('')
    try {
      const res = await http.post('/users/me/withdrawal', { password, reason })
      if (res.immediate) {
        // 비회원 즉시 탈퇴
        useStore.getState().logout()
      } else {
        setStep('done')
      }
    } catch(e) {
      setErr(e.message || '오류가 발생했습니다')
    }
    setLoading(false)
  }

  if (isErp) return (
    <Section icon={UserX} title="계정">
      <div className="px-4 py-3 rounded-xl text-xs leading-relaxed"
        style={{ background:'rgba(255,255,255,0.04)', border:'0.5px solid rgba(255,255,255,0.08)', color:'#7a8aaa' }}>
        <div className="flex items-center gap-2 mb-2">
          <span style={{ fontSize:10, fontWeight:600, padding:'2px 7px', borderRadius:5,
            background:'rgba(59,130,246,0.15)', color:'#60a5fa' }}>ERP 연동 계정</span>
        </div>
        ERP 연동 계정은 자체 탈퇴가 불가합니다.<br />
        퇴사 처리는 인사팀에 문의하세요.
      </div>
    </Section>
  )

  if (step === 'done') return (
    <Section icon={UserX} title="계정">
      <div className="px-4 py-4 rounded-xl text-center text-xs leading-relaxed"
        style={{ background:'rgba(34,197,94,0.08)', border:'0.5px solid rgba(34,197,94,0.2)', color:'#4ade80' }}>
        계정 삭제 신청이 접수되었습니다.<br />
        최대 30일 이내 회원 정보가 영구 삭제됩니다.
      </div>
    </Section>
  )

  if (step === 'confirm') return (
    <Section icon={UserX} title="계정 삭제 확인">
      <div className="px-4 py-3 rounded-xl text-xs leading-relaxed mb-3"
        style={{ background:'rgba(239,68,68,0.08)', border:'0.5px solid rgba(239,68,68,0.2)', color:'#f87171' }}>
        · 회원 정보(이메일·닉네임·프로필)가 영구 삭제됩니다<br />
        · 진행 중인 단체방에서 자동 퇴장됩니다<br />
        · <strong>최대 30일 이내 모든 데이터가 영구 삭제됩니다</strong><br />
        · 「자본시장과 금융투자업에 관한 법률」 제60조에 따라<br />
        &nbsp;&nbsp;채팅·통화 기록은 10년간 별도 보관됩니다<br />
        · 삭제된 데이터는 복구할 수 없습니다
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label className="text-xs text-[#7a8aaa] font-semibold">탈퇴 사유 (선택)</label>
          <textarea value={reason} onChange={e => setReason(e.target.value)}
            placeholder="탈퇴 사유를 입력해 주세요" rows={3}
            className="w-full px-3 py-2 rounded-xl text-xs outline-none resize-none"
            style={{ background:'#0b1424', border:'0.5px solid rgba(255,255,255,0.1)', color:'#e2e8f4' }} />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs text-[#7a8aaa] font-semibold">비밀번호 확인</label>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)}
            placeholder="현재 비밀번호 입력"
            className="w-full px-3 py-2 rounded-xl text-xs outline-none"
            style={{ background:'#0b1424', border:'0.5px solid rgba(255,255,255,0.1)', color:'#e2e8f4' }} />
        </div>
        <label className="flex items-start gap-2 cursor-pointer">
          <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)}
            className="mt-0.5 flex-shrink-0" />
          <span className="text-xs text-[#7a8aaa] leading-relaxed">
            위 내용을 모두 확인했으며, 탈퇴에 동의합니다
          </span>
        </label>
        {err && <div className="text-xs text-red-400">{err}</div>}
      </div>
      <div className="flex gap-2 mt-2">
        <button onClick={() => { setStep('info'); setErr('') }}
          className="flex-1 py-2 rounded-xl text-xs font-semibold transition-all"
          style={{ background:'rgba(255,255,255,0.05)', border:'0.5px solid rgba(255,255,255,0.1)', color:'#7a8aaa' }}>
          취소
        </button>
        <button onClick={submit} disabled={loading}
          className="flex-1 py-2 rounded-xl text-xs font-semibold transition-all disabled:opacity-50"
          style={{ background:'rgba(239,68,68,0.15)', border:'0.5px solid rgba(239,68,68,0.3)', color:'#f87171' }}>
          {loading ? '처리 중...' : '계정 삭제 요청'}
        </button>
      </div>
    </Section>
  )

  return (
    <Section icon={UserX} title="계정">
      <div className="flex items-center gap-3 mb-4 pb-4" style={{ borderBottom:'0.5px solid rgba(255,255,255,0.07)' }}>
        <div style={{ width:36, height:36, borderRadius:'50%', background:'rgba(255,255,255,0.08)',
          display:'flex', alignItems:'center', justifyContent:'center', fontSize:14, fontWeight:600, color:'#e2e8f4' }}>
          {user?.username?.charAt(0) || '?'}
        </div>
        <div>
          <div className="text-sm font-semibold text-[#e2e8f4]">{user?.username}</div>
          <div className="text-xs text-[#4a5a7a] mt-0.5">{user?.email}</div>
        </div>
      </div>
      <div className="px-4 py-3 rounded-xl text-xs leading-relaxed mb-4"
        style={{ background:'rgba(239,68,68,0.06)', border:'0.5px solid rgba(239,68,68,0.15)', color:'#f87171' }}>
        계정 삭제 신청 후 최대 30일 이내 회원 정보가 영구 삭제됩니다.<br />
        단, 자본시장법에 따라 채팅·통화 기록은 10년간 별도 보관됩니다.
      </div>
      <button onClick={() => setStep('confirm')}
        className="w-full py-2.5 rounded-xl text-sm font-semibold transition-all"
        style={{ background:'rgba(239,68,68,0.12)', border:'0.5px solid rgba(239,68,68,0.25)', color:'#f87171' }}>
        계정 삭제 요청
      </button>
      <p className="text-center text-[10px] text-[#2a3a5a] mt-2">
        {memberType === 9 ? '비회원은 즉시 처리됩니다' : '계정 삭제는 관리자 검토 후 처리됩니다'}
      </p>
    </Section>
  )
}


// ── 알림 환경 자체점검 컴포넌트 ──────────────────────────────
function NotifyDiagnostic() {
  const [open,  setOpen]  = useState(false)
  const [state, setState] = useState(null)

  const check = async () => {
    const sw = 'serviceWorker' in navigator
    let swReg = false, swActive = false, pushSub = false

    if (sw) {
      try {
        const reg = await navigator.serviceWorker.getRegistration()
        swReg    = !!reg
        swActive = !!reg?.active
        if (reg) {
          const sub = await reg.pushManager?.getSubscription()
          pushSub = !!sub
        }
      } catch {}
    }

    setState({
      permission:  typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
      swSupported: sw,
      swReg,
      swActive,
      pushSub,
      isBackground: document.hidden || !document.hasFocus?.(),
      isElectron:   !!window.talkDesktop?.isElectron,
      hasNativeBridge: !!window.talkDesktop?.showNotification,
      pushOn:       (() => { try { return JSON.parse(localStorage.getItem('at_settings')||'{}').pushOn !== false } catch { return true } })(),
    })
  }

  useEffect(() => { if (open) check() }, [open])

  const Row2 = ({ label, ok, note }) => (
    <div className="flex items-center gap-2 py-1.5 border-b border-white/5 last:border-0">
      <span className={`text-base leading-none ${ok === true ? 'text-green-400' : ok === false ? 'text-red-400' : 'text-yellow-400'}`}>
        {ok === true ? '✅' : ok === false ? '❌' : '⚠️'}
      </span>
      <span className="text-xs text-text-2 flex-1">{label}</span>
      {note && <span className="text-xs text-text-3">{note}</span>}
    </div>
  )

  const permLabel = { granted: '허용됨', denied: '차단됨', default: '미결정', unsupported: '미지원' }
  const permOk    = state?.permission === 'granted' ? true : state?.permission === 'denied' ? false : null

  const reason = state ? (() => {
    // [FIX] 데스크톱(Electron): Web Push 항목은 항상 미구독이라 무의미 → 네이티브 기준으로 안내
    if (state.isElectron) {
      if (!state.hasNativeBridge)        return '데스크톱 알림 브리지 미연결 → 앱 재시작 후 재확인'
      if (state.permission === 'denied') return 'Windows 알림이 차단됨 → 설정 > 시스템 > 알림에서 assetTalk 허용'
      if (!state.pushOn)                 return '"브라우저 푸시 알림" 토글이 꺼져 있음 → ON 으로 변경'
      if (!state.isBackground)           return '현재 창이 활성 상태 → OS 알림 대신 인앱 토스트 표시'
      return '데스크톱 네이티브 알림 정상 ✓'
    }
    if (state.permission === 'denied')   return '브라우저 설정에서 알림 차단됨 → 주소창 🔒 → 알림 허용'
    if (state.permission === 'default')  return '알림 권한 미허용 → 다음 메시지 수신 시 자동 요청됨'
    if (!state.swReg)                    return 'Service Worker 미등록 → 페이지 새로고침 후 재확인'
    if (!state.pushSub)                  return 'Push 미구독 → 설정에서 브라우저 푸시 알림 재토글'
    if (!state.pushOn)                   return '설정에서 브라우저 푸시 알림이 꺼져 있음'
    if (!state.isBackground)             return '현재 탭이 포그라운드 → OS 알림 대신 인앱 토스트 표시'
    return '모든 조건 정상 ✓'
  })() : null

  return (
    <div className="rounded-xl border border-white/10 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-4 py-3 text-xs font-semibold text-text-2 hover:bg-white/5 transition-colors"
      >
        <span>🔍 알림 환경 자체점검</span>
        <span className="text-text-4">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="px-4 pb-4 flex flex-col gap-1 bg-bg-2/30">
          {!state ? (
            <div className="text-xs text-text-3 py-2">점검 중...</div>
          ) : (
            <>
              <Row2 label="알림 권한"
                ok={permOk}
                note={permLabel[state.permission] || state.permission} />
              {state.isElectron ? (
                <Row2 label="데스크톱 알림 브리지"
                  ok={state.hasNativeBridge}
                  note={state.hasNativeBridge ? '연결됨' : '미연결'} />
              ) : (
                <>
                  <Row2 label="Service Worker 등록"
                    ok={state.swReg}
                    note={state.swReg ? (state.swActive ? '활성' : '대기') : '미등록'} />
                  <Row2 label="Push 구독"
                    ok={state.pushSub}
                    note={state.pushSub ? '구독됨' : '미구독'} />
                </>
              )}
              <Row2 label="푸시 알림 설정"
                ok={state.pushOn}
                note={state.pushOn ? 'ON' : 'OFF'} />
              <Row2 label="현재 탭 상태"
                ok={null}
                note={state.isBackground ? '백그라운드' : '포그라운드'} />
              {reason && (
                <div className="mt-2 px-3 py-2 rounded-lg bg-blue-500/10 border border-blue-500/20 text-xs text-blue-300">
                  {reason}
                </div>
              )}
              <button
                type="button"
                onClick={check}
                className="mt-2 text-xs text-text-3 underline self-start"
              >
                다시 점검
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

// ── 외부 공개 여부 (ERP 회원 전용, 프로필 탭 내) ──────────
//   ON: 타사/파트너가 협업 주소록에서 본인을 조회 가능 (is_external_visible=TRUE)
//   회사(테넌트)가 외부 비공개면 개인 토글은 자동 비활성(수정 불가)
function ExternalVisibilitySection() {
  const user      = useStore(s => s.user)
  const setUser   = useStore(s => s.setUser)
  const isPartner = Number(user?.memberType) === 2  // [NEW 2026-06-30] 파트너: 회사공개=사용자공개 동일
  const tenantPolicyVisible = user?.tenantExternalVisible !== false   // 회사 외부공개 정책(읽기전용)
  const [on, setOn]       = useState(user?.isExternalVisible !== false)
  const [saving, setSaving] = useState(false)

  // [NEW 2026-07-22] 개선안 #1 — 마운트 시 서버에서 최신 외부공개 상태를 받아 동기화.
  //   관리자가 회원관리에서 DB 를 직접 바꿔도 이 토글/회사공개 표시가 최신값으로 갱신된다.
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const me = await userAPI.me()
        if (!alive || !me) return
        const iev = (me.isExternalVisible ?? me.is_external_visible) !== false
        const tev = (me.tenantExternalVisible ?? me.tenant_external_visible) !== false
        setOn(iev)
        try { setUser?.({ isExternalVisible: iev, tenantExternalVisible: tev }) } catch {}
      } catch { /* 무시 — 로그인 시점 값 유지 */ }
    })()
    return () => { alive = false }
  }, [])

  // [FIX 2026-06-30] 파트너는 토글 항상 가능. 일반(ERP)은 회사가 공개일 때만 가능.
  const canToggle = isPartner || tenantPolicyVisible
  // 파트너는 '회사 외부 공개' 표시값을 본인 토글과 연동(동일 허용값).
  const companyVisible = isPartner ? on : tenantPolicyVisible

  const toggle = async (v) => {
    if (saving || !canToggle) return
    setOn(v); setSaving(true)
    try {
      const r = await fetch('/talk/api/users/me/external-visible', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('at_token') || ''}` },
        body: JSON.stringify({ visible: v }),
      })
      if (!r.ok) throw new Error('save failed')
      // [FIX 2026-06-30] 파트너는 회사 외부공개도 함께 갱신(서버에서 테넌트도 동기화).
      const patch = { isExternalVisible: v }
      if (isPartner) patch.tenantExternalVisible = v
      try { setUser?.(patch) } catch {}
    } catch {
      setOn(!v)  // 실패 시 롤백
    } finally {
      setSaving(false)
    }
  }

  const effectiveOn = canToggle ? on : false

  return (
    <>
      {/* 회사(테넌트) 외부공개 상태 — 파트너는 본인 토글과 연동 */}
      <Row
        label="회사 외부 공개"
        sub={companyVisible
          ? `${user?.tenantName || '소속 회사'}은(는) 외부 공개 상태입니다`
          : `${user?.tenantName || '소속 회사'}은(는) 외부 비공개로 설정되어 있습니다`}>
        <span style={{ fontSize:12, fontWeight:600, padding:'3px 10px', borderRadius:20,
          color: companyVisible ? 'var(--accent)' : 'var(--text-3)',
          background: companyVisible ? 'var(--accent-light)' : 'var(--bg-page)',
          border: `.5px solid ${companyVisible ? 'var(--accent-border, rgba(37,99,235,0.25))' : 'var(--border-s)'}` }}>
          {companyVisible ? '공개' : '비공개'}
        </span>
      </Row>
      {/* 회사 외부공개 읽기전용 안내 — 파트너는 토글로 변경되므로 숨김 */}
      {!isPartner && (
      <div style={{ display:'flex', alignItems:'flex-start', gap:6, padding:'8px 10px',
        background:'var(--bg-page)', border:'.5px solid var(--border-s)', borderRadius:8,
        fontSize:11.5, color:'var(--text-3)', lineHeight:1.6, marginTop:-4 }}>
        <span style={{ flexShrink:0, marginTop:1 }}>ℹ️</span>
        <span>회사 외부 공개 설정은 변경하실 수 없습니다. 변경이 필요하시면 업무담당자{' '}
          <a href="mailto:info@k-fs.co.kr" style={{ color:'var(--accent)', fontWeight:600, textDecoration:'none' }}>info@k-fs.co.kr</a>
          {' '}로 연락해 주세요.
        </span>
      </div>
      )}

      {/* 개인 외부 공개 토글 — 파트너는 항상 활성, ERP는 회사가 비공개면 disable */}
      <div style={{ opacity: canToggle ? 1 : 0.45, pointerEvents: canToggle ? 'auto' : 'none' }}>
        <Row
          label="내 정보 외부 공개"
          sub={canToggle
            ? (isPartner
                ? '공개 시 회사 외부 공개도 함께 설정됩니다 · 타사·파트너가 협업 주소록에서 나를 찾을 수 있습니다'
                : '타사·파트너가 협업 주소록에서 나를 찾고 대화를 시작할 수 있습니다')
            : '회사가 외부 비공개 상태라 변경할 수 없습니다'}>
          <Toggle on={effectiveOn} onChange={toggle} />
        </Row>
      </div>
    </>
  )
}

// ─────────────────────────────────────────────────────────

export default function SettingsModal({ user, settings, onUpdate, onClose, onProfileSaved, initialTab }) {
  const [tab, setTab]     = useState(initialTab || 'profile')
  const [alert, setAlert] = useState({ type: '', text: '' })
  const [busy, setBusy]   = useState(false)
  const isPrimary = user?.isPrimary === true

  const [username, setUsername]   = useState(user?.username || '')
  // [UPDATE] previewUrl 초기값 정규화 — 빈 문자열은 null로, 상대경로는 절대화
  const _initialAvatar = (() => {
    const av = user?.avatarUrl
    if (!av || av === '') return null
    if (av.startsWith('http') || av.startsWith('blob') || av.startsWith('data:')) return av
    return av.startsWith('/') ? av : `/${av}`
  })()
  const [previewUrl, setPreviewUrl] = useState(_initialAvatar)
  const [avatarFile, setAvatarFile] = useState(null)
  const [imgError, setImgError]     = useState(false)
  const avatarRef = useRef(null)

  const memberType = Number(user?.memberType || 1)
  const tenantType = Number(user?.tenantType ?? user?.tenant_type ?? memberType)
  const isErpUser  = tenantType === 1 || memberType === 1  // ERP 연동 회원
  const isPartnerUser = memberType === 2  // [NEW 2026-06-30] 파트너 — 외부 공개 섹션 노출 대상

  const [pw, setPw] = useState({ cur: '', next: '', confirm: '' })
  // [NEW] 아바타 하단 안내 문구용 — 'changed' | 'reset' | null
  const [avatarStatus, setAvatarStatus] = useState(null)
  useEffect(() => {
    if (!avatarStatus) return
    const t = setTimeout(() => setAvatarStatus(null), 3500)
    return () => clearTimeout(t)
  }, [avatarStatus])

  const notify = (text, type = 'ok') => {
    setAlert({ type, text })
    setTimeout(() => setAlert({ type: '', text: '' }), 3500)
  }

  // ── 아바타 선택 → 즉시 업로드 저장 ─────────────────────
  const onAvatarChange = async (e) => {
    const file = e.target.files[0]
    if (!file) return
    if (!file.type.startsWith('image/')) return notify('이미지 파일만 선택하세요', 'err')
    if (file.size > 5 * 1024 * 1024) return notify('5MB 이하 파일만 가능합니다', 'err')
    setImgError(false)
    setPreviewUrl(URL.createObjectURL(file))
    setAvatarFile(file)
    // 즉시 서버 저장
    setBusy(true)
    try {
      const form = new FormData()
      form.append('avatar', file)
      const r = await fetch('/talk/api/users/me/avatar', {
        method: 'POST',
        headers: { Authorization: `Bearer ${localStorage.getItem('at_token')}` },
        body: form,
      })
      if (!r.ok) throw new Error((await r.json()).error || '사진 업로드 실패')
      const d = await r.json()
      setAvatarFile(null)
      onProfileSaved?.({ username: username.trim() || user?.username, avatarUrl: d.avatarUrl })
      setAvatarStatus('changed')
    } catch (err) { notify(err.message || '업로드 실패', 'err') }
    finally { setBusy(false) }
  }

  // ── 아바타 초기화 → 기본 아이콘(사람 실루엣)으로 되돌리기 ─────────
  const onAvatarReset = async () => {
    if (!previewUrl && !user?.avatarUrl) return notify('이미 기본 아이콘입니다', 'err')
    if (!await appConfirm('프로필 사진을 기본 아이콘으로 초기화하시겠습니까?')) return
    setBusy(true)
    try {
      const r = await fetch('/talk/api/users/me/avatar', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${localStorage.getItem('at_token')}` },
      })
      if (!r.ok) throw new Error((await r.json()).error || '초기화 실패')
      setPreviewUrl(null)
      setAvatarFile(null)
      setImgError(false)
      // 파일 input 초기화 (같은 파일 재업로드 대비)
      if (avatarRef.current) avatarRef.current.value = ''
      onProfileSaved?.({ username: username.trim() || user?.username, avatarUrl: null })
      setAvatarStatus('reset')
    } catch (err) { notify(err.message || '초기화 실패', 'err') }
    finally { setBusy(false) }
  }

  // ── 이름 자동저장 (blur / Enter) ────────────────────────
  const saveProfile = async () => {
    if (!username.trim()) return
    if (username.trim() === user?.username) return  // 변경 없으면 스킵
    setBusy(true)
    try {
      const d = await http.put('/users/me/profile', { username: username.trim() })
      onProfileSaved?.({ username: d.username, avatarUrl: user?.avatarUrl })
      notify('이름이 저장되었습니다 ✓')
    } catch (e) { notify(e.message || '저장 실패', 'err') }
    finally { setBusy(false) }
  }

  // ── 비밀번호 변경 ─────────────────────────────────────
  const savePw = async () => {
    if (!pw.cur || !pw.next)       return notify('모든 항목을 입력하세요', 'err')
    if (pw.next.length < 8)        return notify('새 비밀번호는 8자 이상이어야 합니다', 'err')
    if (pw.next !== pw.confirm)    return notify('새 비밀번호가 일치하지 않습니다', 'err')
    setBusy(true)
    try {
      await authAPI.changePw(pw.cur, pw.next)
      setPw({ cur: '', next: '', confirm: '' })
      notify('비밀번호가 변경되었습니다')
    } catch (e) { notify(e.message || '변경 실패', 'err') }
    finally { setBusy(false) }
  }

  // ── 푸시 알림 권한 ────────────────────────────────────
  const togglePush = async (v) => {
    // [FIX] 데스크톱(Electron): Web Push 구독 불필요 — 네이티브 IPC 알림(main.js)을 사용.
    //   Electron 기본 세션엔 FCM/GCM 푸시 전달 채널이 없어 subscribePush()가 실패하므로,
    //   기존 로직에선 pushOn 이 ON 으로 저장되지 못해(=데드락) 네이티브 알림까지 차단됐음.
    //   → 데스크톱에선 구독 단계를 건너뛰고 설정값만 영속화한다.
    if (window.talkDesktop?.isElectron) {
      onUpdate({ pushOn: v })
      return
    }

    if (v) {
      // 플랫폼 지원 여부 확인
      const support = getPushSupport()
      if (!support.canPush) {
        if (support.guideMessage) notify(support.guideMessage, 'err')
        else notify('이 브라우저는 Web Push를 지원하지 않습니다', 'err')
        return
      }
      // 권한 요청
      if (Notification?.permission === 'default') {
        const p = await Notification.requestPermission()
        if (p !== 'granted') return notify('브라우저에서 알림 권한을 허용해주세요', 'err')
      }
      // Web Push 구독 등록
      const result = await subscribePush()
      if (!result.ok) {
        notify(result.guide || 'Web Push 구독 실패', 'err')
        return
      }
    } else {
      await unsubscribePush()
    }
    onUpdate({ pushOn: v })
  }

  const { isMobile } = useBreakpoint()

  return (
    <div className="w-full bg-bg-2 flex flex-col overflow-hidden" style={{ minWidth:0, height:'100%', alignSelf:'stretch' }}>
      <div className="flex flex-1 overflow-hidden">
      {/* 탭 사이드바 — PC전용 (아이콘+텍스트) */}
      <nav className="hidden sm:flex flex-shrink-0 bg-bg-1 border-r border-white/5 flex-col overflow-y-auto scrollbar-none" style={{ width:148 }}>
        <div className="px-4 py-3 border-b border-white/5 flex-shrink-0">
          <span className="text-xs font-bold text-text-3 tracking-wide">설정</span>
        </div>
        <div className="flex-1 flex flex-col gap-0.5 pt-2 pb-3 overflow-y-auto scrollbar-none">
          {TABS.filter(t => !t.primaryOnly || isPrimary).map(t => (
            <button key={t.id} onClick={() => { setTab(t.id); setAlert({ type: '', text: '' }) }}
              className={`flex items-center gap-2.5 px-4 py-2.5 text-sm font-medium transition-all text-left
                ${tab === t.id
                  ? 'bg-bg-3 text-text-1 border-r-2 border-brand-blue'
                  : 'text-text-3 hover:text-text-2 hover:bg-bg-2/60'}`}>
              <t.icon size={15} /><span>{t.label}</span>
            </button>
          ))}
        </div>
      </nav>

        {/* 콘텐츠 */}
        <div className="flex-1 flex flex-col overflow-hidden" style={{ minWidth:0, width:0 }}>
          {/* [v3 모바일] 콘텐츠 헤더 — 데스크톱만 표시 */}
          <div className="hidden sm:flex items-center px-5 py-3 border-b border-white/5 flex-shrink-0">
            <h2 className="font-bold text-sm">{TABS.find(t => t.id === tab)?.label}</h2>
          </div>

          {/* [v3 모바일] 상단 탭 칩 — 가로 스크롤 (사용자 요구: 하단 → 상단 이동) */}
          <nav className="flex sm:hidden border-b border-white/5 bg-bg-1 flex-shrink-0 overflow-x-auto scrollbar-none"
            style={{ gap: 4, padding: '8px 10px' }}>
            {TABS.filter(t => !t.primaryOnly || isPrimary).map(t => (
              <button key={t.id}
                onClick={() => { setTab(t.id); setAlert({ type: '', text: '' }) }}
                className="flex-shrink-0 flex items-center gap-1.5 transition-all rounded-2xl"
                style={{
                  padding: '7px 14px',
                  fontSize: 12,
                  fontWeight: tab === t.id ? 600 : 400,
                  background: tab === t.id
                    ? 'rgba(55,138,221,0.18)'
                    : 'rgba(255,255,255,0.04)',
                  color: tab === t.id ? '#7cb3ff' : '#8fa0b8',
                  border: tab === t.id
                    ? '0.5px solid rgba(55,138,221,0.35)'
                    : '0.5px solid rgba(255,255,255,0.06)',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  minHeight: 34,
                }}>
                <t.icon size={13} strokeWidth={tab === t.id ? 2.4 : 1.8} />
                <span>{t.label}</span>
              </button>
            ))}
          </nav>

          {/* 알림 배너 */}
          {alert.text && (
            <div className={`mx-6 mt-4 px-4 py-2.5 rounded-xl text-sm flex-shrink-0 border
              ${alert.type === 'err'
                ? 'bg-red-500/10 border-red-500/25 text-red-400'
                : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'}`}>
              {alert.text}
            </div>
          )}

          <div className="flex-1 overflow-y-auto scrollbar-none px-3 sm:px-5 py-2 sm:py-3 flex flex-col gap-3 sm:gap-4">

            {/* ─── 프로필 ─── */}
            {tab === 'profile' && (<>
              <Section icon={User} title="기본 정보">

                {/* 아바타 편집 */}
                <div className="flex items-center gap-3 p-2.5 bg-bg-3 rounded-xl border border-white/5">
                  <div className="relative flex-shrink-0 group" style={{ width:48, height:48 }}>
                    {/* 아바타 이미지 or 사람 실루엣 (squircle) */}
                    {previewUrl && !imgError ? (
                      <img src={previewUrl} alt="avatar"
                        onError={() => { setImgError(true) }}
                        style={{ width:48, height:48, borderRadius:14, objectFit:'cover',
                          display:'block' }} />
                    ) : (
                      <div style={{ width:48, height:48, borderRadius:14,
                        background:'var(--accent, #2563eb)',
                        display:'flex', alignItems:'center', justifyContent:'center' }}>
                        <svg width="28" height="28" viewBox="0 0 24 24" fill="#fff">
                          <circle cx="12" cy="8" r="4.2"/>
                          <path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>
                        </svg>
                      </div>
                    )}

                    {/* 카메라 오버레이 버튼 */}
                    <button
                      onClick={() => avatarRef.current?.click()}
                      style={{ position:'absolute', inset:0, borderRadius:14,
                        background:'rgba(0,0,0,0.5)', display:'flex',
                        alignItems:'center', justifyContent:'center',
                        opacity:0, transition:'opacity .15s', cursor:'pointer',
                        border:'none' }}
                      onMouseEnter={e=>e.currentTarget.style.opacity=1}
                      onMouseLeave={e=>e.currentTarget.style.opacity=0}>
                      <Camera size={20} className="text-white" />
                    </button>
                    <input ref={avatarRef} type="file" accept="image/*" className="hidden" onChange={onAvatarChange} />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-text-1 truncate">{username || user?.username}</div>
                    <div className="text-xs text-text-3 mt-0.5">{user?.email}</div>
                    {/* 회원구분 배지 */}
                    {(() => {
                      const mt = user?.memberType || 1
                      const cfg = {
                        1: { label:'ERP회원',  bg:'rgba(36,85,164,0.18)',  color:'#265DA6' },
                        2: { label:'일반회원', bg:'rgba(124,58,237,0.18)', color:'#7c3aed' },
                        3: { label:'비회원',   bg:'rgba(15,118,110,0.18)', color:'#0f766e' },
                      }
                      const c = cfg[mt] || cfg[1]
                      return (
                        <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold"
                          style={{ background: c.bg, color: c.color }}>{c.label}</span>
                      )
                    })()}
                    <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                      <div className="text-[9.5px]" style={{
                        color: avatarStatus ? '#22c55e' : 'var(--text-4)',
                        fontWeight: avatarStatus ? 500 : 400,
                        transition: 'color .2s',
                      }}>
                        {avatarStatus === 'changed'
                          ? '✓ 프로필 사진이 변경되었습니다'
                          : avatarStatus === 'reset'
                          ? '✓ 프로필 사진이 초기화되었습니다'
                          : '아바타 클릭 → 사진 즉시 변경'}
                      </div>
                      {/* [NEW] 사진 초기화 버튼 — 현재 사진이 있고 에러가 아닐 때만 표시 */}
                      {previewUrl && !imgError && (
                        <button
                          onClick={onAvatarReset}
                          disabled={busy}
                          style={{
                            fontSize:10, padding:'3px 10px', borderRadius:6,
                            border:'1px solid rgba(239,68,68,0.5)',
                            background:'rgba(239,68,68,0.1)',
                            color:'#fca5a5',
                            cursor: busy ? 'not-allowed' : 'pointer',
                            fontFamily:'inherit',
                            fontWeight:500,
                            display:'inline-flex', alignItems:'center', gap:4,
                            opacity: busy ? 0.5 : 1,
                            transition:'background .15s, border-color .15s',
                          }}
                          onMouseEnter={e => { if (!busy) { e.currentTarget.style.background='rgba(239,68,68,0.2)'; e.currentTarget.style.borderColor='rgba(239,68,68,0.7)' } }}
                          onMouseLeave={e => { e.currentTarget.style.background='rgba(239,68,68,0.1)'; e.currentTarget.style.borderColor='rgba(239,68,68,0.5)' }}
                          title="프로필 사진을 기본 아이콘으로 되돌립니다">
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M3 6h18"/>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>
                            <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                          </svg>
                          사진 초기화
                        </button>
                      )}
                    </div>
                    {avatarFile && (
                      <div className="text-[10px] text-emerald-400 mt-1 flex items-center gap-1">
                        <span>●</span> {avatarFile.name} — 업로드 중...
                      </div>
                    )}
                  </div>
                </div>

                {/* 이름 */}
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-semibold text-text-3">표시 이름</label>
                  <input value={username} onChange={e => setUsername(e.target.value)}
                    onBlur={saveProfile}
                    onKeyDown={e => e.key === 'Enter' && (e.currentTarget.blur())}
                    placeholder="채팅에서 표시될 이름"
                    className="input-base" />
                </div>
                {/* 별칭순번 — 동명이인 자동 부여, 수정 불가 */}
                {(user?.aliasSeq > 0) && (
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-semibold text-text-3">
                      채팅 표시명
                      <span className="ml-1 font-normal opacity-40">(별칭순번 포함, 수정 불가)</span>
                    </label>
                    <input
                      value={`${username || user?.username}(${user.aliasSeq})`}
                      disabled
                      className="input-base opacity-50 cursor-not-allowed"
                    />
                    <p className="text-[10px] pl-1 text-text-3">
                      같은 조직에 동명이인이 있어 자동 부여된 순번입니다.
                    </p>
                  </div>
                )}
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-semibold text-text-3">이메일 <span className="font-normal opacity-40">(변경 불가)</span></label>
                  <input value={user?.email || ''} disabled className="input-base opacity-40 cursor-not-allowed" />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-semibold text-text-3">소속 조직 <span className="font-normal opacity-40">(변경 불가)</span></label>
                  <input value={user?.tenantName || ''} disabled className="input-base opacity-40 cursor-not-allowed" />
                </div>
              </Section>

              {/* ─── 외부 공개 (ERP 회원 + 파트너) ─── */}
              {(isErpUser || isPartnerUser) && (
                <Section icon={Users} title="외부 공개">
                  <ExternalVisibilitySection />
                </Section>
              )}

              {/* 자동저장 안내 */}
              <div className="flex items-center gap-1.5 text-[10.5px] text-emerald-400/80 pt-1">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                이름은 Enter 또는 포커스 이동 시 자동 저장됩니다
              </div>
            </>)}

            {/* ─── 보안 ─── */}
            {tab === 'security' && (<>
              <Section icon={Lock} title="비밀번호 변경">
                {isErpUser ? (
                  /* ERP 연동 회원 → 변경 불가 안내 */
                  <div style={{
                    display: 'flex', alignItems: 'flex-start', gap: 10,
                    padding: '14px 16px',
                    background: 'rgba(234,179,8,0.08)',
                    border: '0.5px solid rgba(234,179,8,0.3)',
                    borderRadius: 10,
                  }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0, marginTop: 1 }}>
                      <circle cx="12" cy="12" r="10" stroke="rgba(234,179,8,0.8)" strokeWidth="1.5"/>
                      <line x1="12" y1="8" x2="12" y2="13" stroke="rgba(234,179,8,0.8)" strokeWidth="1.8" strokeLinecap="round"/>
                      <circle cx="12" cy="16" r="0.8" fill="rgba(234,179,8,0.8)"/>
                    </svg>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 500, color: 'rgba(234,179,8,0.9)', marginBottom: 4 }}>
                        ERP 연동 계정은 비밀번호 변경이 불가합니다
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--color-text-secondary, rgba(255,255,255,0.5))', lineHeight: 1.6 }}>
                        비밀번호 변경은 ERP 시스템에서 진행해 주세요.
                      </div>
                    </div>
                  </div>
                ) : (
                  /* 파트너(ERP 비연동) → 변경 가능 */
                  <>
                    {[
                      { k: 'cur',     label: '현재 비밀번호',    ph: '현재 비밀번호 입력' },
                      { k: 'next',    label: '새 비밀번호',      ph: '8자 이상' },
                      { k: 'confirm', label: '새 비밀번호 확인', ph: '비밀번호 재입력' },
                    ].map(f => (
                      <div key={f.k} className="flex flex-col gap-1">
                        <label className="text-xs font-semibold text-text-3">{f.label}</label>
                        <input type="password" value={pw[f.k]}
                          onChange={e => setPw(p => ({ ...p, [f.k]: e.target.value }))}
                          placeholder={f.ph} className="input-base" />
                      </div>
                    ))}
                  </>
                )}
              </Section>
              {!isErpUser && (
                <button onClick={savePw} disabled={busy}
                  className="btn-primary self-start px-8 disabled:opacity-50">
                  {busy ? '변경 중...' : '비밀번호 변경'}
                </button>
              )}
            </>)}

            {/* ─── 화면 ─── */}
            {tab === 'display' && (<>
              <Section icon={Palette} title="UI 테마">
                <div style={{ padding:'4px 0 8px' }}>
                  <div style={{ fontSize:11, color:'rgba(255,255,255,.4)', marginBottom:10 }}>색상 테마를 선택하면 사이드바·헤더·말풍선이 모두 변경됩니다</div>
                  {/* [THEME 2026-07-05] 테마 3종: 네이비 / 초록 / 황토 */}
                  <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:10 }}>
                    {[
                      {
                        value: 'navy',
                        label: '블루 네이비',
                        desc: '블루 네이비 + 블루 액센트',
                        rail: '#0E1729', sl: '#19274A',
                        acc: '#4F78FF', accLight: 'rgba(79,120,255,.25)',
                        iconOn: '#7CB3FF', bub: '#4F78FF',
                      },
                      {
                        value: 'forest',
                        label: '포레스트 그린',
                        desc: '딥 그린 + 에메랄드',
                        rail: '#0C1F18', sl: '#123027',
                        acc: '#1D9E75', accLight: 'rgba(29,158,117,.25)',
                        iconOn: '#6FE3BE', bub: '#1D9E75',
                      },
                      {
                        value: 'ochre',
                        label: '황토 (어스)',
                        desc: '딥 브라운 + 앰버',
                        rail: '#211710', sl: '#332516',
                        acc: '#BA7517', accLight: 'rgba(186,117,23,.25)',
                        iconOn: '#F0B860', bub: '#BA7517',
                      },
                    ].map(t => {
                      const isOn = (settings.colorTheme || 'navy') === t.value
                      return (
                        <div key={t.value}
                          onClick={() => onUpdate({ colorTheme: t.value })}
                          style={{
                            borderRadius: 11,
                            overflow: 'hidden',
                            border: isOn ? `2px solid ${t.acc}` : '1.5px solid rgba(255,255,255,.1)',
                            cursor: 'pointer',
                            transition: 'border-color .15s',
                            boxShadow: isOn ? `0 0 0 3px ${t.acc}33` : 'none',
                          }}>
                          {/* 미리보기 썸네일 */}
                          <div style={{ height: 80, display: 'flex', overflow: 'hidden' }}>
                            {/* 메인 네비 레일 */}
                            <div style={{ width: 22, background: t.rail, display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '7px 0', gap: 5 }}>
                              <div style={{ width: 14, height: 14, borderRadius: 4, background: t.acc }}></div>
                              <div style={{ width: 14, height: 14, borderRadius: 4, background: t.accLight, outline: `1.5px solid ${t.acc}`, outlineOffset: -1 }}></div>
                              <div style={{ width: 14, height: 14, borderRadius: 4, background: 'rgba(255,255,255,.08)' }}></div>
                              <div style={{ width: 14, height: 14, borderRadius: 4, background: 'rgba(255,255,255,.08)' }}></div>
                            </div>
                            {/* 사이드 목록 */}
                            <div style={{ width: 34, background: t.sl, display: 'flex', flexDirection: 'column', padding: '7px 4px', gap: 4 }}>
                              <div style={{ height: 6, borderRadius: 2, background: t.iconOn, opacity: .7 }}></div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 3, padding: '3px 2px', borderRadius: 4, background: t.accLight }}>
                                <div style={{ width: 10, height: 10, borderRadius: '50%', background: t.acc, flexShrink: 0 }}></div>
                                <div style={{ flex: 1, height: 5, borderRadius: 2, background: t.iconOn, opacity: .7 }}></div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 3, padding: '2px' }}>
                                <div style={{ width: 10, height: 10, borderRadius: '50%', background: '#F59E0B', flexShrink: 0 }}></div>
                                <div style={{ flex: 1, height: 5, borderRadius: 2, background: 'rgba(255,255,255,.2)' }}></div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 3, padding: '2px' }}>
                                <div style={{ width: 10, height: 10, borderRadius: '50%', background: '#10B981', flexShrink: 0 }}></div>
                                <div style={{ flex: 1, height: 5, borderRadius: 2, background: 'rgba(255,255,255,.2)' }}></div>
                              </div>
                            </div>
                            {/* 대화창 */}
                            <div style={{ flex: 1, background: '#F4F6FB', display: 'flex', flexDirection: 'column', padding: '7px 6px 5px', gap: 5 }}>
                              <div style={{ height: 7, borderRadius: 3, background: '#E4E9F5' }}></div>
                              <div style={{ display: 'flex', gap: 4, alignItems: 'flex-end' }}>
                                <div style={{ width: 12, height: 12, borderRadius: '50%', background: t.acc, flexShrink: 0 }}></div>
                                <div style={{ height: 16, flex: 1, borderRadius: '8px 8px 8px 2px', background: '#fff', border: '.5px solid #E4E9F5' }}></div>
                              </div>
                              <div style={{ alignSelf: 'flex-end', height: 16, width: 36, borderRadius: '8px 8px 2px 8px', background: t.bub }}></div>
                            </div>
                          </div>
                          {/* 레이블 */}
                          <div style={{ padding: '7px 9px', background: 'rgba(255,255,255,.05)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <div>
                              <div style={{ fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,.92)' }}>{t.label}</div>
                              <div style={{ fontSize: 9, color: 'rgba(255,255,255,.38)', marginTop: 1 }}>{t.desc}</div>
                            </div>
                            {isOn ? (
                              <div style={{ width: 16, height: 16, borderRadius: '50%', background: t.acc, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3"><polyline points="20 6 9 17 4 12"/></svg>
                              </div>
                            ) : (
                              <div style={{ width: 16, height: 16, borderRadius: '50%', border: '1.5px solid rgba(255,255,255,.2)', flexShrink: 0 }}></div>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </Section>
              <Section icon={Type} title="폰트">
                <Row label="글꼴 크기" sub="채팅 메시지·헤더·목록에 적용됩니다">
                  {/* [CHANGED 2026-05-17] 3단계 → 4단계 (모바일 앱과 동일) */}
                  <RadioGroup value={settings.fontSize} onChange={v => onUpdate({ fontSize: v })}
                    options={[
                      { value: 'small',  label: '작게'  },
                      { value: 'normal', label: '보통'  },
                      { value: 'large',  label: '크게'  },
                      { value: 'xlarge', label: '아주크게' },
                    ]} />
                </Row>
              </Section>
              <Section icon={AlignJustify} title="밀도">
                <Row label="채팅 간격" sub="메시지 사이 여백을 조정합니다">
                  <RadioGroup value={settings.density} onChange={v => onUpdate({ density: v })}
                    options={[
                      { value: 'compact', label: '촘촘' },
                      { value: 'normal', label: '기본' },
                      { value: 'comfortable', label: '여유' },
                    ]} />
                </Row>
              </Section>
            </>)}

            {/* ─── 채팅 ─── */}
            {tab === 'chat' && (
              <Section icon={MessageCircle} title="입력 동작">
                <Row label="Enter 키로 전송"
                  sub={settings.enterSend
                    ? 'Enter: 전송 · Shift+Enter: 줄바꿈'
                    : 'Enter: 줄바꿈 · Ctrl+Enter: 전송'}>
                  <Toggle on={settings.enterSend} onChange={v => onUpdate({ enterSend: v })} />
                </Row>
                <div className="border-t border-white/5" />
                <Row label="이미지 자동 미리보기" sub="채팅창에 이미지를 바로 표시합니다">
                  <Toggle on={settings.imgPreview} onChange={v => onUpdate({ imgPreview: v })} />
                </Row>
              </Section>
            )}

            {/* ─── 알림 ─── */}
            {tab === 'notify' && (
              <Section icon={Bell} title="알림">
                <Row label="메시지 수신음" sub={settings.soundOn ? '새 메시지 수신 시 소리 재생' : '무음'}>
                  <Toggle on={settings.soundOn} onChange={v => onUpdate({ soundOn: v })} />
                </Row>
                <div className="border-t border-white/5" />
                <Row label="브라우저 푸시 알림" sub="창이 비활성 상태일 때도 알림을 받습니다">
                  <Toggle on={settings.pushOn} onChange={togglePush} />
                </Row>
                {settings.pushOn && typeof Notification !== 'undefined' && Notification.permission !== 'granted' && (
                  <div className="px-4 py-3 bg-yellow-500/10 border border-yellow-500/20 rounded-xl text-xs text-yellow-300">
                    브라우저에서 알림 권한을 허용해주세요.
                  </div>
                )}
                {(() => {
                  const s = getPushSupport()
                  if (!s.isIOS) return null
                  if (!s.isPWA) return (
                    <div className="px-4 py-3 bg-blue-500/10 border border-blue-500/20 rounded-xl text-xs text-blue-300">
                      📱 iPhone 알림: Safari → 공유(□↑) → 홈 화면에 추가 후 앱으로 실행하세요.
                    </div>
                  )
                  if (s.iosVersion < 16.4) return (
                    <div className="px-4 py-3 bg-red-500/10 border border-red-500/20 rounded-xl text-xs text-red-300">
                      iOS 16.4 이상에서만 알림을 지원합니다. (현재 {s.iosVersion})
                    </div>
                  )
                  return null
                })()}
                <div className="border-t border-white/5" />
                <Row label="메시지 알림" sub="다른 채팅방 메시지 수신 시 알림">
                  <Toggle on={settings.messageNotify !== false} onChange={v => onUpdate({ messageNotify: v })} />
                </Row>
                <div className="border-t border-white/5" />
                <Row label="쪽지 알림" sub="쪽지 수신 시 알림">
                  <Toggle on={settings.noteNotify !== false} onChange={v => onUpdate({ noteNotify: v })} />
                </Row>
                <div className="border-t border-white/5" />
                <Row label="협업 초대 알림" sub="다른 회사 직원으로부터 채팅 초대 시 알림">
                  <Toggle on={settings.inviteNotify !== false} onChange={v => onUpdate({ inviteNotify: v })} />
                </Row>
                <div className="border-t border-white/5" />
                <Row label="협업 승인/거절 알림" sub="내가 보낸 초대의 수락·거절 결과를 알림">
                  <Toggle on={settings.approvalNotify !== false} onChange={v => onUpdate({ approvalNotify: v })} />
                </Row>
                <div className="border-t border-white/5" />
                <div className="flex flex-col gap-2">
                  <div className="text-sm font-medium text-text-1">토스트 알림 표시</div>
                  <div className="text-xs text-text-3">인앱 알림 팝업이 뜨는 조건</div>
                  <RadioGroup
                    value={settings.toastMode || 'no-window'}
                    onChange={v => onUpdate({ toastMode: v })}
                    options={[
                      { value: 'always',     label: '항상' },
                      { value: 'no-window',  label: '채팅창 닫혀있을 때' },
                      { value: 'background', label: '백그라운드일 때만' },
                    ]}
                  />
                </div>
                <div className="border-t border-white/5" />
                <NotifyDiagnostic />
              </Section>
            )}

            {/* ─── 계정 ─── */}
            {tab === 'org' && isPrimary && (
              <OrgManagementTab />
            )}
            {tab === 'blocks' && (
              <BlockListTab />
            )}
            {tab === 'account' && (
              <AccountTab user={user} onClose={onClose} />
            )}

          </div>
        </div>
      </div>


    </div>
  )
}