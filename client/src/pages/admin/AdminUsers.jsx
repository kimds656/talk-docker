// 경로: client/src/pages/admin/AdminUsers.jsx
// [개편 2026-07-02] 목록 = 조회 전용, 모든 관리(승인/잠금해제/오류초기화/PW초기화/협업공개/알림발신자/탈퇴)는 상세 모달로 이동.

import { useEffect, useState, useCallback, useRef } from 'react'
import { Search, Unlock, Check, X, RefreshCw,
  ChevronLeft, ChevronRight, Activity,
  KeyRound, UserCheck, UserX, ShieldAlert, Globe, GlobeLock,
  Eye, EyeOff, Bell, BellOff, ChevronRight as ChevRight, UserPlus, Plus, ImagePlus, Trash2, Pencil, Save } from 'lucide-react'
import { adminAPI } from '../../api/adminApi'
import { appConfirm } from '../../components/ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업

// 모달 열림 동안 배경 스크롤 잠금 (다른 영역 비활성 효과)
function useLockScroll() {
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])
}

const S = {
  CARD: { background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.10)', borderRadius:10, padding:'12px 14px' },
  TH:   { padding:'8px 12px', fontSize:10, fontWeight:600, color:'var(--ad-sub)', textAlign:'left', borderBottom:'0.5px solid rgba(15,23,42,0.10)' },
  TD:   { padding:'10px 12px', fontSize:12, borderBottom:'0.5px solid rgba(15,23,42,0.06)', verticalAlign:'middle' },
}

function StatusBadge({ user }) {
  if (user.is_active === false) return <span style={{ fontSize:9, fontWeight:600, padding:'2px 7px', borderRadius:5, background:'rgba(251,191,36,0.15)', color:'#d97706' }}>비활성</span>
  if (user.withdrawal_requested_at) return <span style={{ fontSize:9, fontWeight:600, padding:'2px 7px', borderRadius:5, background:'rgba(239,68,68,0.15)', color:'#dc2626' }}>탈퇴신청</span>
  if (user.is_locked)           return <span style={{ fontSize:9, fontWeight:600, padding:'2px 7px', borderRadius:5, background:'rgba(248,113,113,0.15)', color:'#dc2626' }}>잠금</span>
  if (!user.is_approved) return <span style={{ fontSize:9, fontWeight:600, padding:'2px 7px', borderRadius:5, background:'rgba(251,191,36,0.15)', color:'#d97706' }}>대기</span>
  return                        <span style={{ fontSize:9, fontWeight:600, padding:'2px 7px', borderRadius:5, background:'rgba(52,211,153,0.15)', color:'#059669' }}>정상</span>
}

// ── 비밀번호 초기화 모달 (상세 모달에서 호출) ──
function ResetPwModal({ user, onClose, onDone }) {
  useLockScroll()
  const [pw, setPw]           = useState('')
  const [busy, setBusy]       = useState(false)
  const [err, setErr]         = useState('')
  const [clearFail, setClearFail] = useState(true)

  const submit = async () => {
    if (pw.length < 8) return setErr('8자 이상 입력하세요')
    setBusy(true)
    try {
      await adminAPI.resetPw(user.id, pw)
      if (clearFail && Number(user.login_fail_count) > 0) await adminAPI.clearFail(user.id).catch(() => {})
      onDone(user.id); onClose()
    } catch(e) { setErr(e.message); setBusy(false) }
  }
  return (
    <div style={{ position:'fixed', inset:0, zIndex:10001, background:'rgba(0,0,0,0.7)',
      display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}
      >
      <div style={{ background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)',
        borderRadius:14, padding:24, width:'100%', maxWidth:360, boxShadow:'0 12px 40px rgba(0,0,0,0.5)' }}>
        <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12 }}>
          <KeyRound size={15} style={{ color:'#d97706' }} />
          <span style={{ fontWeight:600, color:'var(--ad-text)' }}>비밀번호 초기화</span>
        </div>
        <p style={{ fontSize:12, color:'var(--ad-muted)', marginBottom:14 }}>
          <span style={{ fontWeight:600, color:'var(--ad-text)' }}>{user.username}</span> ({user.email})
        </p>
        {err && <div style={{ marginBottom:10, padding:'8px 12px', borderRadius:8,
          background:'rgba(248,113,113,0.1)', color:'#dc2626', fontSize:12 }}>{err}</div>}
        <input type="password" value={pw} onChange={e => setPw(e.target.value)}
          onKeyDown={e => e.key==='Enter' && submit()} placeholder="새 비밀번호 (8자 이상)" autoFocus
          style={{ width:'100%', padding:'9px 12px', background:'var(--ad-card)',
            border:'0.5px solid rgba(15,23,42,0.12)', borderRadius:8, color:'var(--ad-text)',
            fontSize:12, outline:'none', marginBottom:14, boxSizing:'border-box' }} />
        {Number(user.login_fail_count) > 0 && (
          <label style={{ display:'flex', alignItems:'center', gap:7, marginBottom:12,
            padding:'7px 10px', borderRadius:7,
            background:'rgba(239,68,68,0.07)', border:'0.5px solid rgba(239,68,68,0.2)',
            cursor:'pointer', userSelect:'none' }}>
            <input type="checkbox" checked={clearFail} onChange={e => setClearFail(e.target.checked)}
              style={{ accentColor:'#dc2626', width:13, height:13 }} />
            <span style={{ fontSize:11, color:'#dc2626' }}>비밀번호 오류횟수 초기화 ({user.login_fail_count}회 → 0회)</span>
          </label>
        )}
        <div style={{ display:'flex', gap:8 }}>
          <button onClick={onClose}
            style={{ padding:'10px 16px', borderRadius:8, border:'0.5px solid rgba(15,23,42,0.12)',
              background:'rgba(15,23,42,0.06)', color:'var(--ad-muted)', fontSize:12, cursor:'pointer', fontFamily:'inherit' }}>
            취소
          </button>
          <button onClick={submit} disabled={busy}
            style={{ flex:1, padding:10, borderRadius:8, border:'none', background:'#d97706',
              color:'#422006', fontSize:12, fontWeight:700, cursor:busy?'not-allowed':'pointer', opacity:busy?0.6:1,
              fontFamily:'inherit', display:'flex', alignItems:'center', justifyContent:'center', gap:5 }}>
            🔑 {busy ? '처리 중...' : '비밀번호 초기화'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── 사용자 등록 모달 ──
function UserCreateModal({ tenants, onClose, onCreated }) {
  useLockScroll()
  const [form, setForm] = useState({ tenant_id:'', username:'', email:'', password:'',
    is_external_visible:false, is_notify_sender:false, is_active:true })
  const [busy, setBusy] = useState(false)
  const [err, setErr]   = useState('')
  const set = (k,v) => setForm(f => ({ ...f, [k]: v }))
  const inputStyle = { width:'100%', padding:'9px 12px', background:'var(--ad-card)',
    border:'0.5px solid rgba(15,23,42,0.12)', borderRadius:8, color:'var(--ad-text)',
    fontSize:12, outline:'none', boxSizing:'border-box' }
  const labelStyle = { fontSize:11, color:'var(--ad-muted)', marginBottom:5, display:'block' }

  const submit = async () => {
    if (!form.tenant_id) return setErr('회원사를 선택하세요')
    if (!form.username.trim()) return setErr('이름을 입력하세요')
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) return setErr('이메일 형식이 올바르지 않습니다')
    if (form.password.length < 8) return setErr('비밀번호는 8자 이상이어야 합니다')
    setBusy(true); setErr('')
    try {
      const res = await adminAPI.createUser({
        tenant_id: form.tenant_id, username: form.username.trim(),
        email: form.email.trim().toLowerCase(), password: form.password,
        is_external_visible: form.is_external_visible,
        is_notify_sender: form.is_notify_sender,
        is_active: form.is_active,
      })
      onCreated(res)
    } catch(e) { setErr(e?.response?.data?.error || e.message || '등록 실패'); setBusy(false) }
  }
  return (
    <div style={{ position:'fixed', inset:0, zIndex:10000, background:'rgba(0,0,0,0.7)',
      display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}
      >
      <div style={{ background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)', borderRadius:14,
        padding:24, width:'100%', maxWidth:400, boxShadow:'0 12px 40px rgba(0,0,0,0.5)' }}>
        <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:16 }}>
          <UserPlus size={16} style={{ color:'#2563eb' }} />
          <span style={{ fontWeight:600, color:'var(--ad-text)', fontSize:15 }}>회원 등록</span>
        </div>
        {err && <div style={{ marginBottom:12, padding:'8px 12px', borderRadius:8,
          background:'rgba(248,113,113,0.1)', color:'#dc2626', fontSize:12 }}>{err}</div>}

        <div style={{ marginBottom:12 }}>
          <label style={labelStyle}>회원사 *</label>
          <select value={form.tenant_id} onChange={e => set('tenant_id', e.target.value)}
            style={{ ...inputStyle, cursor:'pointer' }}>
            <option value="">회원사 선택</option>
            {tenants.map(t => <option key={t.id} value={t.id}>{t.tenant_name}</option>)}
          </select>
          {(() => {
            const t = tenants.find(x => x.id === form.tenant_id)
            const mt = t ? (t.tenant_type ?? t.member_type) : null
            const lbl = mt===0?'시스템':mt===1?'ERP회원사':mt===2?'파트너':mt===3?'일반회원':mt===9?'1회성':null
            return lbl ? <div style={{ fontSize:11, color:'var(--ad-sub)', marginTop:5 }}>회원구분: <span style={{ color:'#2563eb' }}>{lbl}</span> (회원사에 따라 자동)</div> : null
          })()}
        </div>
        <div style={{ marginBottom:12 }}>
          <label style={labelStyle}>이름 *</label>
          <input value={form.username} onChange={e => set('username', e.target.value)}
            placeholder="사용자 이름" style={inputStyle} />
        </div>
        <div style={{ marginBottom:12 }}>
          <label style={labelStyle}>이메일 *</label>
          <input value={form.email} onChange={e => set('email', e.target.value)}
            placeholder="user@k-fs.co.kr" style={inputStyle} />
        </div>
        <div style={{ marginBottom:14 }}>
          <label style={labelStyle}>초기 비밀번호 * (8자 이상)</label>
          <input type="password" value={form.password} onChange={e => set('password', e.target.value)}
            onKeyDown={e => e.key==='Enter' && submit()} placeholder="초기 비밀번호" style={inputStyle} />
        </div>
        {/* 옵션 토글 */}
        <div style={{ display:'flex', flexDirection:'column', gap:8, marginBottom:18 }}>
          {[
            { k:'is_active',           label:'활성 상태',   on:'#059669', onBg:'rgba(52,211,153,0.12)', onBd:'rgba(52,211,153,0.35)' },
            { k:'is_external_visible', label:'외부 공개',   on:'#059669', onBg:'rgba(52,211,153,0.12)', onBd:'rgba(52,211,153,0.35)' },
            { k:'is_notify_sender',    label:'알림 발신자', on:'#2563eb', onBg:'rgba(96,165,250,0.12)', onBd:'rgba(96,165,250,0.35)' },
          ].map(o => (
            <div key={o.k} style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
              <span style={{ fontSize:12, color:'var(--ad-muted)' }}>{o.label}</span>
              <button type="button" onClick={() => set(o.k, !form[o.k])}
                style={{ display:'flex', alignItems:'center', gap:5, padding:'6px 12px', borderRadius:7,
                  border:`0.5px solid ${form[o.k]?o.onBd:'rgba(15,23,42,0.12)'}`,
                  background: form[o.k]?o.onBg:'rgba(15,23,42,0.06)',
                  color: form[o.k]?o.on:'var(--ad-muted)', fontSize:12, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
                {form[o.k] ? 'ON' : 'OFF'}
              </button>
            </div>
          ))}
        </div>

        <div style={{ display:'flex', gap:8 }}>
          <button onClick={onClose}
            style={{ padding:'10px 16px', borderRadius:8, border:'0.5px solid rgba(15,23,42,0.12)',
              background:'rgba(15,23,42,0.06)', color:'var(--ad-muted)', fontSize:12, cursor:'pointer', fontFamily:'inherit' }}>
            취소
          </button>
          <button onClick={submit} disabled={busy}
            style={{ flex:1, padding:10, borderRadius:8, border:'none', background:'#2563eb',
              color:'#fff', fontSize:12, fontWeight:700, cursor:busy?'not-allowed':'pointer', opacity:busy?0.6:1,
              fontFamily:'inherit', display:'flex', alignItems:'center', justifyContent:'center', gap:5 }}>
            <UserPlus size={13} /> {busy ? '등록 중...' : '등록'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── 상세/관리 모달 — 편집 항목은 [저장]으로 일괄, 액션/프로필이미지는 즉시 ──
function UserDetailModal({ user, busy, onClose, onApprove, onUnlock, onClearFail,
  onResetPw, onWithdrawalApprove, onWithdrawalReject,
  onUploadAvatar, onRemoveAvatar, tenants = [], onSaveUser }) {
  useLockScroll()
  const initTid = user.tenant_id || ''
  const [draft, setDraft] = useState({
    username: user.username || '', tenant_id: initTid,
    is_external_visible: user.is_external_visible === true,
    is_active: user.is_active !== false,
    is_notify_sender: user.is_notify_sender === true,
  })
  useEffect(() => {
    setDraft({
      username: user.username || '', tenant_id: user.tenant_id || '',
      is_external_visible: user.is_external_visible === true,
      is_active: user.is_active !== false,
      is_notify_sender: user.is_notify_sender === true,
    })
  }, [user.id])
  const set = (k,v) => setDraft(d => ({ ...d, [k]: v }))
  const row = { display:'flex', alignItems:'center', justifyContent:'space-between', padding:'11px 0', borderBottom:'0.5px solid rgba(15,23,42,0.08)' }
  const label = { fontSize:12, color:'var(--ad-muted)' }
  const val = { fontSize:12, color:'var(--ad-text)', fontWeight:500 }
  const btn = (bg, color, bd) => ({ display:'flex', alignItems:'center', gap:5, padding:'7px 12px',
    borderRadius:7, border:`0.5px solid ${bd}`, background:bg, color, fontSize:12, fontWeight:600,
    cursor: busy ? 'not-allowed':'pointer', opacity: busy?0.6:1, fontFamily:'inherit' })
  const seg = (active, color) => ({ padding:'6px 14px', borderRadius:7, fontSize:12, fontWeight:600, cursor:'pointer',
    border:`0.5px solid ${active?color.bd:'rgba(15,23,42,0.12)'}`, background:active?color.bg:'rgba(15,23,42,0.06)', color:active?color.tx:'var(--ad-muted)' })
  const selT = tenants.find(t => t.id === draft.tenant_id)
  const smt = selT ? (selT.tenant_type ?? selT.member_type) : (user.member_type ?? user.memberType)
  const dirty =
    draft.username.trim() !== (user.username || '') ||
    draft.tenant_id !== initTid ||
    draft.is_external_visible !== (user.is_external_visible === true) ||
    draft.is_active !== (user.is_active !== false) ||
    draft.is_notify_sender !== (user.is_notify_sender === true)
  return (
    <div style={{ position:'fixed', inset:0, zIndex:10000, background:'rgba(0,0,0,0.7)',
      display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}>
      <div style={{ background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)', borderRadius:14,
        width:'100%', maxWidth:440, maxHeight:'88vh', overflowY:'auto', boxShadow:'0 12px 40px rgba(0,0,0,0.5)' }}>

        {/* 헤더 */}
        <div style={{ display:'flex', alignItems:'center', gap:11, padding:'18px 22px 14px', borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
          <div style={{ width:44, height:44, borderRadius:'50%', flexShrink:0, overflow:'hidden', background:'rgba(96,165,250,0.2)',
            display:'flex', alignItems:'center', justifyContent:'center', fontSize:16, fontWeight:700, color:'#2563eb' }}>
            {user.avatar_base64 ? <img src={user.avatar_base64} alt="" style={{ width:44, height:44, objectFit:'cover' }} /> : (user.username?.charAt(0))}
          </div>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:15, fontWeight:600, color:'var(--ad-text)', display:'flex', alignItems:'center', gap:6 }}>
              {user.username}
              {user.is_admin && <span style={{ fontSize:9, padding:'1px 5px', borderRadius:4, background:'rgba(251,191,36,0.15)', color:'#d97706' }}>ADMIN</span>}
              <StatusBadge user={user} />
            </div>
            <div style={{ fontSize:12, color:'var(--ad-muted)', marginTop:2 }}>{user.email}</div>
          </div>
          <button onClick={onClose} style={{ background:'none', border:'none', cursor:'pointer', color:'var(--ad-sub)', padding:4 }}><X size={18} /></button>
        </div>

        {/* 편집 영역 (저장 필요) */}
        <div style={{ padding:'14px 22px 6px' }}>
          <div style={{ marginBottom:14 }}>
            <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:5 }}>이름 *</label>
            <input value={draft.username} onChange={e => set('username', e.target.value)}
              style={{ width:'100%', padding:'9px 12px', background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)',
                borderRadius:8, color:'var(--ad-text)', fontSize:13, fontWeight:600, outline:'none', boxSizing:'border-box' }} />
          </div>
          <div style={{ marginBottom:10 }}>
            <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:5 }}>회원사</label>
            <select value={draft.tenant_id} onChange={e => set('tenant_id', e.target.value)}
              style={{ width:'100%', padding:'9px 12px', background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)',
                borderRadius:8, color:'var(--ad-text)', fontSize:12, fontWeight:500, outline:'none', cursor:'pointer', boxSizing:'border-box' }}>
              {!tenants.some(t => t.id===draft.tenant_id) && <option value={draft.tenant_id||''}>{user.tenant_name || '선택'}</option>}
              {tenants.map(t => <option key={t.id} value={t.id}>{t.tenant_name}</option>)}
            </select>
            <div style={{ fontSize:11, color:'var(--ad-sub)', marginTop:5 }}>회원구분: <span style={{ color:'#2563eb' }}>{smt===0?'시스템':smt===1?'ERP회원사':smt===2?'파트너':smt===3?'일반회원':smt===9?'1회성':'—'}</span> (회원사에 따라 자동)</div>
          </div>
          <div style={row}>
            <span style={label}>외부 공개</span>
            <div style={{ display:'flex', gap:6 }}>
              <button onClick={() => set('is_external_visible', true)}  style={seg(draft.is_external_visible,  { bd:'rgba(52,211,153,0.3)', bg:'rgba(52,211,153,0.12)', tx:'#059669' })}>공개</button>
              <button onClick={() => set('is_external_visible', false)} style={seg(!draft.is_external_visible, { bd:'rgba(148,163,184,0.3)', bg:'rgba(148,163,184,0.12)', tx:'#cbd5e1' })}>비공개</button>
            </div>
          </div>
          <div style={row}>
            <span style={label}>활성 상태</span>
            <div style={{ display:'flex', gap:6 }}>
              <button onClick={() => set('is_active', true)}  style={seg(draft.is_active,  { bd:'rgba(52,211,153,0.3)', bg:'rgba(52,211,153,0.12)', tx:'#059669' })}>활성</button>
              <button onClick={() => set('is_active', false)} style={seg(!draft.is_active, { bd:'rgba(248,113,113,0.3)', bg:'rgba(248,113,113,0.12)', tx:'#dc2626' })}>비활성</button>
            </div>
          </div>
          <div style={{ ...row, borderBottom:'none' }}>
            <span style={label}>알림 발신자<span style={{ display:'block', fontSize:10, color:'var(--ad-sub)', marginTop:2 }}>ERP/엣셋톡 알림 발신 계정</span></span>
            <div style={{ display:'flex', gap:6 }}>
              <button onClick={() => set('is_notify_sender', true)}  style={seg(draft.is_notify_sender,  { bd:'rgba(96,165,250,0.35)', bg:'rgba(96,165,250,0.12)', tx:'#2563eb' })}>ON</button>
              <button onClick={() => set('is_notify_sender', false)} style={seg(!draft.is_notify_sender, { bd:'rgba(148,163,184,0.3)', bg:'rgba(148,163,184,0.12)', tx:'#cbd5e1' })}>OFF</button>
            </div>
          </div>
        </div>

        {/* 저장 버튼 */}
        <div style={{ padding:'6px 22px 12px' }}>
          <button onClick={() => onSaveUser(user, draft)} disabled={busy || !dirty || !draft.username.trim()}
            style={{ width:'100%', display:'flex', alignItems:'center', justifyContent:'center', gap:6, padding:'11px',
              borderRadius:8, border:'none', background:(dirty && draft.username.trim())?'#2563eb':'rgba(37,99,235,0.4)',
              color:'#fff', fontSize:13, fontWeight:700, cursor:(busy||!dirty||!draft.username.trim())?'not-allowed':'pointer', fontFamily:'inherit' }}>
            <Save size={14} /> {busy ? '저장 중...' : '저장'}
          </button>
        </div>

        {/* 프로필 이미지 (즉시) */}
        <div style={{ padding:'4px 22px' }}>
          <div style={{ ...row, borderBottom:'none' }}>
            <span style={label}>프로필 이미지</span>
            <div style={{ display:'flex', alignItems:'center', gap:8 }}>
              {user.avatar_base64 && <img src={user.avatar_base64} alt="" style={{ width:28, height:28, borderRadius:'50%', objectFit:'cover' }} />}
              <label style={{ ...btn('rgba(96,165,250,0.1)','#2563eb','rgba(96,165,250,0.3)'), cursor: busy?'not-allowed':'pointer' }}>
                <input type="file" accept="image/*" style={{ display:'none' }} disabled={busy}
                  onChange={e => { const f=e.target.files?.[0]; if (f) onUploadAvatar(user, f); e.target.value='' }} />
                <ImagePlus size={12} /> 등록
              </label>
              {user.avatar_base64 && (
                <button onClick={() => onRemoveAvatar(user)} disabled={busy} style={btn('rgba(248,113,113,0.1)','#dc2626','rgba(248,113,113,0.3)')}>
                  <Trash2 size={12} /> 삭제
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 조회 정보 */}
        <div style={{ padding:'6px 22px' }}>
          <div style={row}><span style={label}>가입일</span><span style={val}>{user.created_at ? new Date(user.created_at).toLocaleString('ko-KR') : '—'}</span></div>
          <div style={row}><span style={label}>마지막 로그인</span><span style={val}>{user.last_login_at ? new Date(user.last_login_at).toLocaleString('ko-KR') : '—'}</span></div>
          <div style={{ ...row, borderBottom: user.withdrawal_requested_at ? '0.5px solid rgba(15,23,42,0.08)':'none' }}><span style={label}>로그인 실패</span><span style={{ ...val, color: Number(user.login_fail_count)>0?'#dc2626':'var(--ad-text)' }}>{user.login_fail_count || 0}회</span></div>
          {user.withdrawal_requested_at && (
            <div style={{ ...row, borderBottom:'none' }}>
              <span style={label}>탈퇴 신청</span>
              <span style={{ ...val, color:'#dc2626' }}>{new Date(user.withdrawal_requested_at).toLocaleString('ko-KR')}</span>
            </div>
          )}
        </div>

        {/* 액션 버튼 (즉시 실행) */}
        <div style={{ padding:'12px 22px 22px', display:'flex', flexWrap:'wrap', gap:8, borderTop:'0.5px solid rgba(15,23,42,0.10)' }}>
          {!user.is_approved ? (
            <button onClick={() => onApprove(user, true)} disabled={busy} style={btn('rgba(52,211,153,0.1)','#059669','rgba(52,211,153,0.3)')}><UserCheck size={13}/> 승인</button>
          ) : !user.is_admin && (
            <button onClick={() => onApprove(user, false)} disabled={busy} style={btn('rgba(248,113,113,0.1)','#dc2626','rgba(248,113,113,0.3)')}><UserX size={13}/> 승인 취소</button>
          )}
          {user.is_locked && (
            <button onClick={() => onUnlock(user)} disabled={busy} style={btn('rgba(52,211,153,0.1)','#059669','rgba(52,211,153,0.3)')}><Unlock size={13}/> 잠금 해제</button>
          )}
          {Number(user.login_fail_count) > 0 && (
            <button onClick={() => onClearFail(user)} disabled={busy} style={btn('rgba(251,191,36,0.1)','#d97706','rgba(251,191,36,0.3)')}><ShieldAlert size={13}/> 오류횟수 초기화</button>
          )}
          {!user.is_admin && (
            <button onClick={() => onResetPw(user)} disabled={busy} style={btn('rgba(251,191,36,0.1)','#d97706','rgba(251,191,36,0.3)')}><KeyRound size={13}/> 비밀번호 초기화</button>
          )}
          {user.withdrawal_requested_at && (
            <>
              <button onClick={() => onWithdrawalApprove(user)} disabled={busy} style={btn('rgba(248,113,113,0.1)','#dc2626','rgba(248,113,113,0.3)')}><UserX size={13}/> 탈퇴 승인</button>
              <button onClick={() => onWithdrawalReject(user)} disabled={busy} style={btn('rgba(52,211,153,0.1)','#059669','rgba(52,211,153,0.3)')}><UserCheck size={13}/> 탈퇴 반려</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default function AdminUsers() {
  const [users, setUsers]     = useState([])
  const [total, setTotal]     = useState(0)
  const [page,  setPage]      = useState(1)
  const [loading, setLoading] = useState(true)
  const [q, setQ]             = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [tenantFilter, setTenantFilter] = useState('')
  const [tenants, setTenants] = useState([])
  const [memberTypeFilter, setMemberTypeFilter] = useState('')
  const [externalFilter, setExternalFilter] = useState('')
  const [notifyFilter, setNotifyFilter] = useState('')
  const [resetTarget, setResetTarget] = useState(null)
  const [detailUser, setDetailUser]   = useState(null)   // 상세/관리 모달 대상
  const [createOpen, setCreateOpen]   = useState(false)  // 사용자 등록 모달
  const [busy, setBusy]       = useState(null)
  const [toast, setToast]     = useState('')
  const searchTimer           = useRef(null)
  const LIMIT = 20

  const notify = (msg) => { setToast(msg); setTimeout(() => setToast(''), 2500) }

  // 목록 + 상세모달 동시 반영 헬퍼
  const patchUser = (id, patch) => {
    setUsers(prev => prev.map(u => u.id===id ? { ...u, ...patch } : u))
    setDetailUser(prev => prev && prev.id===id ? { ...prev, ...patch } : prev)
  }

  const load = useCallback(async (p=1) => {
    setLoading(true)
    try {
      const params = { page:p, q, tenantId:tenantFilter, memberType:memberTypeFilter }
      if (externalFilter) params.external = externalFilter          // 'true' | 'false'
      if (notifyFilter)   params.notifySender = notifyFilter        // 'true' | 'false'
      if (statusFilter === 'pending')    params.pending    = true
      if (statusFilter === 'locked')     params.locked     = true
      if (statusFilter === 'inactive')   params.inactive   = true
      if (statusFilter === 'withdrawal') params.withdrawal = true
      const res = await adminAPI.users(params)
      setUsers(res.users || [])
      setTotal(res.total || 0)
      setPage(p)
    } catch {} finally { setLoading(false) }
  }, [q, tenantFilter, statusFilter, memberTypeFilter, externalFilter, notifyFilter])

  useEffect(() => {
    clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => load(1), 300)
    return () => clearTimeout(searchTimer.current)
  }, [q, tenantFilter, statusFilter, memberTypeFilter, externalFilter, notifyFilter])

  useEffect(() => { adminAPI.tenants().then(setTenants).catch(()=>{}) }, [])

  // ── 관리 액션 (상세 모달에서 호출) ──
  const withdrawalApprove = async (user) => {
    if (!await appConfirm(`${user.username}님의 탈퇴를 승인하시겠습니까?\n이 작업은 되돌릴 수 없습니다.`)) return
    setBusy(user.id)
    try {
      await adminAPI.withdrawalApprove(user.id)
      setUsers(prev => prev.filter(u => u.id !== user.id))
      setTotal(t => t - 1); setDetailUser(null)
      notify('탈퇴 처리 완료')
    } catch(e) { notify(e.message || '오류 발생') }
    setBusy(null)
  }
  const withdrawalReject = async (user) => {
    setBusy(user.id)
    try {
      await adminAPI.withdrawalReject(user.id)
      patchUser(user.id, { withdrawal_requested_at:null, withdrawal_reason:null })
      notify('탈퇴 신청 반려 완료')
    } catch(e) { notify(e.message || '오류 발생') }
    setBusy(null)
  }
  const approve = async (user, val) => {
    setBusy(user.id)
    try {
      const res = await adminAPI.approve(user.id, val)
      patchUser(user.id, res && typeof res==='object' ? res : { is_approved: val })
      notify(val ? '승인 완료' : '승인 취소')
    } catch {} finally { setBusy(null) }
  }
  const unlock = async (user) => {
    setBusy(user.id)
    try {
      await adminAPI.unlock(user.id)
      patchUser(user.id, { is_locked:false, login_fail_count:0 })
      notify('잠금 해제 완료')
    } catch {} finally { setBusy(null) }
  }
  const clearFail = async (user) => {
    if (!await appConfirm(`${user.username}님의 비밀번호 오류횟수(${user.login_fail_count}회)를 초기화하시겠습니까?`)) return
    setBusy(user.id)
    try {
      await adminAPI.clearFail(user.id)
      patchUser(user.id, { login_fail_count:0, is_locked:false })
      notify('오류횟수가 초기화되었습니다')
    } catch(e) { alert(e.message) } finally { setBusy(null) }
  }
  const toggleVisible = async (user) => {
    const newVal = user.is_external_visible !== true
    setBusy(user.id)
    try {
      const res = await adminAPI.setUserVisible(user.id, newVal)
      patchUser(user.id, { is_external_visible: newVal })
      notify(res.is_external_visible ? '외부 노출 ON' : '외부 노출 OFF')
    } catch(e) { notify('저장 실패: ' + (e?.response?.data?.error || e.message)) }
    finally { setBusy(null) }
  }
  const renameUser = async (user, newName) => {
    setBusy(user.id)
    try {
      const res = await adminAPI.setUserName(user.id, newName)
      patchUser(user.id, { username: res?.username ?? newName })
      notify('이름 수정 완료')
    } catch(e) { notify('저장 실패: ' + (e?.response?.data?.error || e.message)) }
    finally { setBusy(null) }
  }
  const changeTenant = async (user, tenantId) => {
    setBusy(user.id)
    try {
      const res = await adminAPI.setUserTenant(user.id, tenantId)
      patchUser(user.id, {
        tenant_id: res?.tenant_id ?? tenantId,
        tenant_name: res?.tenant_name,
        member_type: res?.member_type,
        tenant_type: res?.tenant_type,
      })
      notify('회원사 변경 완료')
    } catch(e) { notify('저장 실패: ' + (e?.response?.data?.error || e.message)) }
    finally { setBusy(null) }
  }
  const saveUser = async (user, draft) => {
    setBusy(user.id)
    try {
      const patch = {}
      const nm = (draft.username || '').trim()
      if (nm && nm !== user.username) { await adminAPI.setUserName(user.id, nm); patch.username = nm }
      if (draft.tenant_id && draft.tenant_id !== user.tenant_id) {
        const r = await adminAPI.setUserTenant(user.id, draft.tenant_id)
        patch.tenant_id = r?.tenant_id ?? draft.tenant_id
        if (r?.tenant_name !== undefined) patch.tenant_name = r.tenant_name
        if (r?.member_type !== undefined) patch.member_type = r.member_type
        if (r?.tenant_type !== undefined) patch.tenant_type = r.tenant_type
      }
      if (draft.is_external_visible !== (user.is_external_visible === true)) {
        await adminAPI.setUserVisible(user.id, draft.is_external_visible); patch.is_external_visible = draft.is_external_visible
      }
      if (draft.is_active !== (user.is_active !== false)) {
        await adminAPI.setUserActive(user.id, draft.is_active); patch.is_active = draft.is_active
      }
      if (draft.is_notify_sender !== (user.is_notify_sender === true)) {
        await adminAPI.setNotifySender(user.id, draft.is_notify_sender); patch.is_notify_sender = draft.is_notify_sender
      }
      if (Object.keys(patch).length === 0) { setDetailUser(null); return }
      patchUser(user.id, patch)
      notify('저장 완료')
      setDetailUser(null)
    } catch(e) { notify('저장 실패: ' + (e?.response?.data?.error || e.message)) }
    finally { setBusy(null) }
  }
  const uploadAvatar = (user, file) => {
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = async () => {
        const max = 256
        let w = img.width, h = img.height
        if (w > h) { if (w > max) { h = Math.round(h*max/w); w = max } }
        else       { if (h > max) { w = Math.round(w*max/h); h = max } }
        const canvas = document.createElement('canvas')
        canvas.width = w; canvas.height = h
        canvas.getContext('2d').drawImage(img, 0, 0, w, h)
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
        setBusy(user.id)
        try {
          const res = await adminAPI.setUserAvatar(user.id, dataUrl)
          patchUser(user.id, { avatar_base64: res?.avatar_base64 ?? dataUrl })
          notify('프로필 이미지 등록됨')
        } catch(e) { notify('저장 실패: ' + (e?.response?.data?.error || e.message)) }
        finally { setBusy(null) }
      }
      img.src = reader.result
    }
    reader.readAsDataURL(file)
  }
  const removeAvatar = async (user) => {
    setBusy(user.id)
    try {
      await adminAPI.setUserAvatar(user.id, null)
      patchUser(user.id, { avatar_base64: null })
      notify('프로필 이미지 삭제됨')
    } catch(e) { notify('삭제 실패: ' + (e?.response?.data?.error || e.message)) }
    finally { setBusy(null) }
  }
  const toggleActive = async (user) => {
    const newVal = user.is_active === false   // 현재 비활성이면 활성화
    setBusy(user.id)
    try {
      const res = await adminAPI.setUserActive(user.id, newVal)
      patchUser(user.id, { is_active: res?.is_active ?? newVal })
      notify(newVal ? '활성화 완료' : '비활성화 완료')
    } catch(e) { notify('저장 실패: ' + (e?.response?.data?.error || e.message)) }
    finally { setBusy(null) }
  }
  const toggleNotify = async (user) => {
    const newVal = user.is_notify_sender !== true
    setBusy(user.id)
    try {
      const res = await adminAPI.setNotifySender(user.id, newVal)
      patchUser(user.id, { is_notify_sender: res?.is_notify_sender ?? newVal })
      notify(newVal ? '알림 발신자 지정' : '알림 발신자 해제')
    } catch(e) { notify('저장 실패: ' + (e?.response?.data?.error || e.message)) }
    finally { setBusy(null) }
  }

  const totalPages = Math.ceil(total / LIMIT)
  const SEL = { padding:'7px 10px', background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)',
    borderRadius:8, color:'var(--ad-text)', fontSize:12, outline:'none', cursor:'pointer' }

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
      <style>{`@keyframes spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}`}</style>

      {toast && (
        <div style={{ position:'fixed', top:20, right:20, zIndex:10002, padding:'10px 18px',
          background:'#059669', color:'#064e3b', borderRadius:10, fontSize:13, fontWeight:600,
          boxShadow:'0 4px 16px rgba(0,0,0,0.3)' }}>
          {toast}
        </div>
      )}

      {/* 필터 */}
      <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
        <div style={{ position:'relative', flex:1, minWidth:200 }}>
          <Search size={13} style={{ position:'absolute', left:10, top:'50%', transform:'translateY(-50%)', color:'var(--ad-sub)' }} />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="이름 또는 이메일 검색..."
            style={{ width:'100%', padding:'8px 28px 8px 32px', background:'var(--ad-card)',
              border:'0.5px solid rgba(15,23,42,0.12)', borderRadius:8, color:'var(--ad-text)', fontSize:12, outline:'none', boxSizing:'border-box' }} />
          {q && (
            <button onClick={() => setQ('')}
              style={{ position:'absolute', right:8, top:'50%', transform:'translateY(-50%)',
                background:'none', border:'none', cursor:'pointer', color:'var(--ad-sub)', padding:2, lineHeight:1, display:'flex', alignItems:'center' }}>
              <X size={13} />
            </button>
          )}
        </div>
        <select value={tenantFilter} onChange={e => setTenantFilter(e.target.value)} style={SEL}>
          <option value="">전체 회원사</option>
          {tenants.map(t => <option key={t.id} value={t.id}>{t.tenant_name}</option>)}
        </select>
        {/* 조회 그룹은 알림 배너 형태 칩 (아래 BannerFilters 참고) */}
        <button onClick={() => setCreateOpen(true)}
          style={{ display:'flex', alignItems:'center', gap:6, padding:'8px 14px',
            background:'#2563eb', color:'#fff', border:'none', borderRadius:8,
            fontSize:12, fontWeight:600, cursor:'pointer', whiteSpace:'nowrap' }}>
          <UserPlus size={13} /> 회원 등록
        </button>
      </div>

      {/* 조회 그룹 — 알림 배너 형태 (클릭하면 해당 조건으로 조회, 다시 누르면 해제) */}
      <div style={{ display:'flex', flexWrap:'wrap', gap:14 }}>
        {[
          { label:'상태',        value:statusFilter,     set:setStatusFilter,     opts:[['pending','승인 대기','#d97706'],['locked','잠금 계정','#dc2626'],['inactive','비활성(퇴사)','#4b5563'],['withdrawal','탈퇴 신청','#dc2626']] },
          { label:'회원구분',    value:memberTypeFilter, set:setMemberTypeFilter, opts:[['0','시스템','#4b5563'],['1','ERP회원사','#2563eb'],['2','파트너','#7c3aed'],['9','1회성','#ea580c']] },
          { label:'외부공개',    value:externalFilter,   set:setExternalFilter,   opts:[['true','공개','#059669'],['false','비공개','#4b5563']] },
          { label:'알림발신자',  value:notifyFilter,     set:setNotifyFilter,     opts:[['true','발신자','#2563eb'],['false','일반','#4b5563']] },
        ].map(g => (
          <div key={g.label} style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' }}>
            <span style={{ fontSize:11, fontWeight:600, color:'var(--ad-sub)' }}>{g.label}</span>
            {g.opts.map(([v, l, c]) => {
              const on = g.value === v
              return (
                <button key={v} onClick={() => g.set(on ? '' : v)}
                  style={{ height:28, padding:'0 12px', borderRadius:20, fontSize:12, cursor:'pointer', fontFamily:'inherit', whiteSpace:'nowrap',
                    background: on ? '#1d4ed8' : '#fff', color: on ? '#fff' : '#111827', border: on ? '1px solid #1d4ed8' : '1px solid #d1d5db', fontWeight: on ? 600 : 400 }}>{l}</button>
              )
            })}
          </div>
        ))}
        {(statusFilter || memberTypeFilter || externalFilter || notifyFilter) && (
          <button onClick={() => { setStatusFilter(''); setMemberTypeFilter(''); setExternalFilter(''); setNotifyFilter('') }}
            style={{ fontSize:11, color:'var(--ad-sub)', background:'none', border:'none', cursor:'pointer', textDecoration:'underline' }}>조건 해제</button>
        )}
      </div>

      {/* 통계 */}
      <div style={{ display:'flex', alignItems:'center', gap:12, fontSize:12, color:'var(--ad-sub)' }}>
        <span>전체 <b style={{ color:'var(--ad-text)' }}>{total}</b>명</span>
        <span style={{ width:'0.5px', height:12, background:'rgba(15,23,42,0.12)' }} />
        <span>잠금 <b style={{ color:'#dc2626' }}>{users.filter(u=>u.is_locked).length}</b>명</span>
        <span style={{ marginLeft:8 }}>비활성 <b style={{ color:'#d97706' }}>{users.filter(u=>u.is_active===false).length}</b>명</span>
        <span>대기 <b style={{ color:'#d97706' }}>{users.filter(u=>!u.is_approved).length}</b>명</span>
        <span style={{ marginLeft:8 }}>탈퇴신청 <b style={{ color:'#dc2626' }}>{users.filter(u=>u.withdrawal_requested_at).length}</b>명</span>
      </div>

      {/* 테이블 — 조회 전용 (행 클릭 → 상세) */}
      <div className="ad-grid" style={{ background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.10)', borderRadius:10, overflow:'hidden' }}>
        <div style={{ overflowX:'auto' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', minWidth:900 }}>
            <thead>
              <tr style={{ background:'rgba(15,23,42,0.03)' }}>
                {['회원','이메일','회원사','회원구분','가입일','마지막 로그인','외부공개','알림발신자','상태',''].map((h,i) => (
                  <th key={i} style={S.TH}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={10} style={{ ...S.TD, textAlign:'center', padding:48, color:'var(--ad-sub)' }}>
                  <Activity size={18} style={{ animation:'spin 1s linear infinite', display:'inline-block' }} />
                </td></tr>
              ) : users.length === 0 ? (
                <tr><td colSpan={10} style={{ ...S.TD, textAlign:'center', padding:32, color:'var(--ad-sub)' }}>검색 결과가 없습니다</td></tr>
              ) : users.map(u => (
                <tr key={u.id} onClick={() => setDetailUser(u)}
                  style={{ cursor:'pointer' }}
                  onMouseEnter={e => e.currentTarget.style.background='rgba(15,23,42,0.04)'}
                  onMouseLeave={e => e.currentTarget.style.background='transparent'}>

                  {/* 회원 */}
                  <td style={S.TD}>
                    <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                      <div style={{ width:30, height:30, borderRadius:'50%', flexShrink:0,
                        background:'rgba(96,165,250,0.2)', display:'flex', alignItems:'center',
                        justifyContent:'center', fontSize:11, fontWeight:700, color:'#2563eb' }}>
                        {u.username?.charAt(0)}
                      </div>
                      <div>
                        <div style={{ fontSize:12, fontWeight:500, color:'var(--ad-text)' }}>
                          {u.username}
                          {u.is_admin && <span style={{ marginLeft:6, fontSize:9, padding:'1px 5px', borderRadius:4, background:'rgba(251,191,36,0.15)', color:'#d97706' }}>ADMIN</span>}
                        </div>
                        {Number(u.login_fail_count) > 0 && (
                          <div style={{ fontSize:10, color:'#dc2626', marginTop:2, display:'flex', alignItems:'center', gap:3 }}>
                            <ShieldAlert size={9} /> 실패 {u.login_fail_count}회
                          </div>
                        )}
                      </div>
                    </div>
                  </td>

                  <td style={{ ...S.TD, fontSize:11, color:'var(--ad-muted)' }}>{u.email}</td>

                  {/* 회원사 */}
                  <td style={S.TD}>
                    <span style={{ fontSize:10, fontWeight:600, padding:'2px 7px', borderRadius:5,
                      background:'rgba(96,165,250,0.1)', color:'#2563eb' }}>
                      {u.tenant_name}
                    </span>
                  </td>

                  {/* 회원구분 */}
                  <td style={S.TD}>
                    {(() => {
                      const tt = u.tenant_type
                      const mt = u.member_type ?? u.memberType
                      const cfg = tt===0 || mt===0
                        ? { label:'시스템',    bg:'rgba(148,163,184,0.1)', color:'#64748b' }
                        : tt===1 || mt===1 ? { label:'ERP회원사', bg:'rgba(36,85,164,0.15)',  color:'#2563eb' }
                        : tt===2 || mt===2 ? { label:'파트너',    bg:'rgba(167,139,250,0.15)', color:'#7c3aed' }
                        : tt===9 || mt===9 ? { label:'1회성',     bg:'rgba(245,158,11,0.15)', color:'#b45309' }
                        : { label:'—', bg:'transparent', color:'var(--ad-sub)' }
                      return <span style={{ fontSize:9, padding:'2px 7px', borderRadius:5, fontWeight:600, background:cfg.bg, color:cfg.color, whiteSpace:'nowrap' }}>{cfg.label}</span>
                    })()}
                  </td>

                  <td style={{ ...S.TD, fontSize:11, color:'var(--ad-sub)' }}>
                    {new Date(u.created_at).toLocaleDateString('ko-KR',{month:'numeric',day:'numeric'})}
                  </td>
                  <td style={{ ...S.TD, fontSize:11, color:'var(--ad-sub)' }}>
                    {u.last_login_at ? new Date(u.last_login_at).toLocaleDateString('ko-KR',{month:'numeric',day:'numeric'}) : '—'}
                  </td>

                  {/* 협업 공개 (조회 전용) */}
                  <td style={S.TD}>
                    {u.is_external_visible === true
                      ? <span style={{ display:'inline-flex', alignItems:'center', gap:4, fontSize:10, color:'#059669' }}><Eye size={11}/> 공개</span>
                      : <span style={{ display:'inline-flex', alignItems:'center', gap:4, fontSize:10, color:'var(--ad-sub)' }}><EyeOff size={11}/> 비공개</span>}
                  </td>

                  {/* 알림 발신자 (조회 전용) */}
                  <td style={S.TD}>
                    {u.is_notify_sender === true
                      ? <span style={{ display:'inline-flex', alignItems:'center', gap:4, fontSize:9, fontWeight:600, padding:'2px 7px', borderRadius:5, background:'rgba(96,165,250,0.12)', color:'#2563eb' }}><Bell size={10}/> 발신자</span>
                      : <span style={{ fontSize:10, color:'var(--ad-sub)' }}>—</span>}
                  </td>

                  <td style={S.TD}><StatusBadge user={u} /></td>

                  {/* 상세 진입 표시 */}
                  <td style={{ ...S.TD, textAlign:'right', color:'var(--ad-sub)' }}><ChevRight size={14} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 페이지네이션 */}
      {totalPages > 1 && (
        <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:8 }}>
          <button onClick={() => load(page-1)} disabled={page<=1}
            style={{ width:30, height:30, display:'flex', alignItems:'center', justifyContent:'center',
              border:'0.5px solid rgba(15,23,42,0.12)', borderRadius:8, background:'var(--ad-card)', color:'var(--ad-muted)', cursor:'pointer', opacity:page<=1?0.3:1 }}>
            <ChevronLeft size={13} />
          </button>
          <span style={{ fontSize:12, color:'var(--ad-muted)' }}>
            <span style={{ color:'var(--ad-text)', fontWeight:600 }}>{page}</span> / {totalPages}
          </span>
          <button onClick={() => load(page+1)} disabled={page>=totalPages}
            style={{ width:30, height:30, display:'flex', alignItems:'center', justifyContent:'center',
              border:'0.5px solid rgba(15,23,42,0.12)', borderRadius:8, background:'var(--ad-card)', color:'var(--ad-muted)', cursor:'pointer', opacity:page>=totalPages?0.3:1 }}>
            <ChevronRight size={13} />
          </button>
        </div>
      )}

      {/* 사용자 등록 모달 */}
      {createOpen && (
        <UserCreateModal tenants={tenants}
          onClose={() => setCreateOpen(false)}
          onCreated={(u) => {
            setCreateOpen(false)
            notify('사용자가 등록되었습니다')
            load(1)
          }} />
      )}

      {/* 상세/관리 모달 */}
      {detailUser && (
        <UserDetailModal user={detailUser} busy={busy===detailUser.id}
          onClose={() => setDetailUser(null)}
          onApprove={approve} onUnlock={unlock} onClearFail={clearFail}
          onResetPw={(u) => setResetTarget(u)}
          onUploadAvatar={uploadAvatar} onRemoveAvatar={removeAvatar}
          tenants={tenants} onSaveUser={saveUser}
          onWithdrawalApprove={withdrawalApprove} onWithdrawalReject={withdrawalReject} />
      )}

      {/* 비밀번호 초기화 모달 */}
      {resetTarget && (
        <ResetPwModal user={resetTarget} onClose={() => setResetTarget(null)}
          onDone={(uid) => {
            notify('비밀번호가 초기화되었습니다')
            if (uid) patchUser(uid, { login_fail_count:0, is_locked:false })
          }} />
      )}
    </div>
  )
}
