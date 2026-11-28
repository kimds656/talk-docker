// 경로: client/src/pages/admin/AdminTenants.jsx
// - 회원구분(member_type) 컬럼 표시 및 수정 지원
// - 회원사 신규 등록(POST) 기능
// - 수정 모달: 이름/회원구분/협업노출/활성상태 일괄 편집

import { useEffect, useState } from 'react'
import { Search, RefreshCw, Eye, EyeOff, Plus, X, Check, Save, ChevronRight, Pencil, UserCog } from 'lucide-react'
import { adminAPI } from '../../api/adminApi'
import TenantAdminsModal from './TenantAdminsModal'   // [NEW 2026-11-24] 톡 담당자 지정

// 모달 열림 동안 배경 스크롤 잠금 (다른 영역 비활성 효과)
function useLockScroll() {
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])
}
import { tenantTypeLabel, tenantTypeColor, memberTypeLabel, memberTypeColor } from '../../utils/user'

const S = {
  card: { background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.10)', borderRadius:10, padding:'14px 16px' },
}

// 회원구분 선택 옵션
const TENANT_TYPE_OPTIONS = [
  { value: 0, label: '시스템' },
  { value: 1, label: 'ERP회원사' },
  { value: 2, label: '일반회원사' },
  { value: 3, label: '일반회원' },
  { value: 9, label: '비회원' },
]

function Badge({ active }) {
  return (
    <span style={{ fontSize:9, padding:'2px 7px', borderRadius:5, fontWeight:600,
      background: active ? 'rgba(52,211,153,0.15)' : 'rgba(248,113,113,0.15)',
      color:      active ? '#059669'               : '#dc2626' }}>
      {active ? '활성' : '비활성'}
    </span>
  )
}

function TenantTypeBadge({ value }) {
  const label = tenantTypeLabel(value)
  const c     = tenantTypeColor(value)
  if (!label) return null
  return (
    <span style={{ fontSize:9, padding:'2px 8px', borderRadius:5, fontWeight:700,
      background: c.bg, color: c.color }}>
      {label}
    </span>
  )
}

/* ── 수정/등록 모달 ── */
function TenantModal({ tenant, onClose, onSaved }) {
  useLockScroll()
  const isNew = !tenant
  const [form, setForm] = useState({
    tenant_id:          isNew ? '' : (tenant.tenant_id || ''),
    tenant_name:        isNew ? '' : (tenant.tenant_name || ''),
    tenant_type:        isNew ? 1  : Number(tenant.tenant_type ?? tenant.member_type ?? 1),
    // [POLICY 2026-07-20] 신규 테넌트 기본값 = 노출(TRUE)
    is_external_visible: isNew ? true : (tenant.is_external_visible === true),
    is_active:          isNew ? true  : (tenant.is_active !== false),
  })
  const [saving, setSaving] = useState(false)
  const [error,  setError]  = useState('')

  const set = (k, v) => setForm(p => ({ ...p, [k]: v }))

  const submit = async () => {
    if (!form.tenant_name.trim()) return setError('회원사명을 입력하세요')
    if (isNew && !form.tenant_id.trim()) return setError('코드를 입력하세요')
    setSaving(true); setError('')
    try {
      let result
      if (isNew) {
        result = await adminAPI.createTenant({
          tenant_id:           form.tenant_id.trim().toUpperCase(),
          tenant_name:         form.tenant_name.trim(),
          member_type:         form.tenant_type,   // 서버에서 tenant_type으로 처리
          is_external_visible: form.is_external_visible,
        })
      } else {
        result = await adminAPI.updateTenant(tenant.id, {
          tenant_name:         form.tenant_name.trim(),
          member_type:         form.tenant_type,   // 서버에서 tenant_type으로 처리
          is_external_visible: form.is_external_visible,
          is_active:           form.is_active,
        })
      }
      onSaved(result, isNew)
    } catch (e) {
      setError(e.message || '저장 실패')
    } finally { setSaving(false) }
  }

  const inputStyle = {
    width:'100%', padding:'9px 12px', background:'var(--ad-card)',
    border:'1px solid rgba(15,23,42,0.14)', borderRadius:8,
    color:'var(--ad-text)', fontSize:13, outline:'none', boxSizing:'border-box',
  }
  const labelStyle = { fontSize:11, color:'var(--ad-muted)', marginBottom:5, display:'block' }

  return (
    <div style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.7)',
      display:'flex', alignItems:'flex-start', justifyContent:'center', paddingTop:'72px' }}
      >
      <div style={{ background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)',
        borderRadius:14, width:'100%', maxWidth:420, overflow:'hidden',
        boxShadow:'0 20px 60px rgba(0,0,0,0.5)' }}>

        {/* 헤더 */}
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
          padding:'14px 18px', borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <div style={{ width:28, height:28, borderRadius:8, background:'rgba(96,165,250,0.15)',
              display:'flex', alignItems:'center', justifyContent:'center' }}>
              <Plus size={14} style={{ color:'#2563eb' }} />
            </div>
            <div>
              <div style={{ fontSize:13, fontWeight:600, color:'var(--ad-text)' }}>
                {isNew ? '회원사 등록' : '회원사 수정'}
              </div>
              {!isNew && (
                <div style={{ fontSize:10, color:'var(--ad-sub)', marginTop:1 }}>{tenant.tenant_name}</div>
              )}
            </div>
          </div>
          <button onClick={onClose}
            style={{ width:26, height:26, borderRadius:6, border:'none', background:'rgba(15,23,42,0.08)',
              color:'var(--ad-muted)', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}>
            <X size={13} />
          </button>
        </div>

        {/* 본문 */}
        <div style={{ padding:'18px', display:'flex', flexDirection:'column', gap:14 }}>

          {/* 코드 — 신규만 */}
          {isNew && (
            <div>
              <label style={labelStyle}>코드 <span style={{ color:'#dc2626' }}>*</span>
                <span style={{ marginLeft:6, color:'var(--ad-sub)', fontSize:10 }}>영문/숫자, 자동 대문자 변환</span>
              </label>
              <input
                value={form.tenant_id}
                onChange={e => {
                  // IME 조합 중(한글 입력 중)에는 필터 건너뜀 → onCompositionEnd에서 처리
                  if (e.nativeEvent.isComposing) return
                  const val = e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '')
                  set('tenant_id', val)
                }}
                onCompositionEnd={e => {
                  // IME 확정 후 한글 등 비허용 문자 제거
                  const val = e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '')
                  set('tenant_id', val)
                }}
                placeholder="예: KFS"
                style={inputStyle}
                autoComplete="off"
              />
            </div>
          )}

          {/* 회원사명 */}
          <div>
            <label style={labelStyle}>회원사명 <span style={{ color:'#dc2626' }}>*</span></label>
            <input value={form.tenant_name}
              onChange={e => set('tenant_name', e.target.value)}
              placeholder="회원사명 입력"
              onKeyDown={e => e.key === 'Enter' && submit()}
              style={inputStyle} />
          </div>

          {/* 회원구분 */}
          <div>
            <label style={labelStyle}>회원구분</label>
            <select value={form.tenant_type}
              onChange={e => set('tenant_type', Number(e.target.value))}
              style={{ ...inputStyle, appearance:'none', cursor:'pointer' }}>
              {TENANT_TYPE_OPTIONS.map(o => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>

          {/* 협업 노출 + 활성 상태 */}
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
            <div>
              <label style={labelStyle}>협업 노출</label>
              <div style={{ display:'flex', gap:6 }}>
                {[{ v:true, l:'노출' }, { v:false, l:'숨김' }].map(({ v, l }) => (
                  <button key={String(v)} type="button"
                    onClick={() => set('is_external_visible', v)}
                    style={{ flex:1, padding:'7px 0', borderRadius:7, border:'0.5px solid', cursor:'pointer',
                      fontSize:11, fontWeight:600, transition:'all .12s',
                      background: form.is_external_visible === v ? 'rgba(52,211,153,0.15)' : 'rgba(15,23,42,0.05)',
                      borderColor: form.is_external_visible === v ? 'rgba(52,211,153,0.4)'  : 'rgba(15,23,42,0.12)',
                      color: form.is_external_visible === v ? '#059669' : 'var(--ad-sub)' }}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label style={labelStyle}>활성 상태</label>
              <div style={{ display:'flex', gap:6 }}>
                {[{ v:true, l:'활성' }, { v:false, l:'비활성' }].map(({ v, l }) => (
                  <button key={String(v)} type="button"
                    onClick={() => set('is_active', v)}
                    style={{ flex:1, padding:'7px 0', borderRadius:7, border:'0.5px solid', cursor:'pointer',
                      fontSize:11, fontWeight:600, transition:'all .12s',
                      background: form.is_active === v ? 'rgba(52,211,153,0.15)' : 'rgba(15,23,42,0.05)',
                      borderColor: form.is_active === v ? 'rgba(52,211,153,0.4)'  : 'rgba(15,23,42,0.12)',
                      color: form.is_active === v ? '#059669' : 'var(--ad-sub)' }}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {error && (
            <div style={{ padding:'8px 12px', borderRadius:8, background:'rgba(248,113,113,0.1)',
              border:'0.5px solid rgba(248,113,113,0.3)', color:'#dc2626', fontSize:12 }}>
              {error}
            </div>
          )}
        </div>

        {/* 버튼 */}
        <div style={{ display:'flex', gap:8, padding:'0 18px 18px' }}>
          <button onClick={submit} disabled={saving}
            style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', gap:6,
              padding:'10px', borderRadius:9, border:'none', cursor:'pointer', fontSize:13, fontWeight:600,
              background: saving ? 'rgba(96,165,250,0.3)' : '#2563eb', color:'#fff', transition:'all .15s' }}>
            <Save size={13} />{saving ? '저장 중...' : '저장'}
          </button>
          <button onClick={onClose}
            style={{ padding:'10px 20px', borderRadius:9, border:'0.5px solid rgba(15,23,42,0.12)',
              background:'rgba(15,23,42,0.05)', color:'var(--ad-muted)', fontSize:13, cursor:'pointer' }}>
            취소
          </button>
        </div>
      </div>
    </div>
  )
}

/* ── 상세/관리 팝업 — 로컬 편집 후 [저장] 버튼으로 일괄 반영 ── */
function TenantDetailModal({ tenant, saving, onClose, onSave }) {
  useLockScroll()
  const initType = tenant.tenant_type ?? tenant.member_type ?? ''
  const [draft, setDraft] = useState({
    tenant_name: tenant.tenant_name || '',
    member_type: initType,
    is_external_visible: tenant.is_external_visible === true,
    is_active: tenant.is_active !== false,
  })
  useEffect(() => {
    setDraft({
      tenant_name: tenant.tenant_name || '',
      member_type: tenant.tenant_type ?? tenant.member_type ?? '',
      is_external_visible: tenant.is_external_visible === true,
      is_active: tenant.is_active !== false,
    })
  }, [tenant.id])
  const set = (k,v) => setDraft(d => ({ ...d, [k]: v }))
  const dirty =
    draft.tenant_name.trim() !== (tenant.tenant_name || '') ||
    Number(draft.member_type) !== Number(initType) ||
    draft.is_external_visible !== (tenant.is_external_visible === true) ||
    draft.is_active !== (tenant.is_active !== false)

  const row = { display:'flex', alignItems:'center', justifyContent:'space-between', padding:'11px 0', borderBottom:'0.5px solid rgba(15,23,42,0.08)' }
  const label = { fontSize:12, color:'var(--ad-muted)' }
  const val = { fontSize:12, color:'var(--ad-text)', fontWeight:500 }
  const seg = (active, color) => ({ padding:'6px 14px', borderRadius:7, fontSize:12, fontWeight:600, cursor:'pointer',
    border:`0.5px solid ${active?color.bd:'rgba(15,23,42,0.12)'}`, background:active?color.bg:'rgba(15,23,42,0.06)', color:active?color.tx:'var(--ad-muted)' })
  return (
    <div style={{ position:'fixed', inset:0, zIndex:10000, background:'rgba(0,0,0,0.7)',
      display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}>
      <div style={{ background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)', borderRadius:14,
        width:'100%', maxWidth:420, maxHeight:'88vh', overflowY:'auto', boxShadow:'0 12px 40px rgba(0,0,0,0.5)' }}>
        {/* 헤더 */}
        <div style={{ display:'flex', alignItems:'center', gap:10, padding:'18px 22px 14px', borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:11, color:'#2563eb', fontFamily:'monospace' }}>{tenant.tenant_id}</div>
            <div style={{ fontSize:11, color:'var(--ad-sub)', marginTop:2 }}>회원사 정보 수정</div>
          </div>
          <button onClick={onClose} style={{ background:'none', border:'none', cursor:'pointer', color:'var(--ad-sub)', padding:4 }}><X size={18} /></button>
        </div>

        {/* 편집 영역 */}
        <div style={{ padding:'14px 22px 6px' }}>
          <div style={{ marginBottom:14 }}>
            <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:5 }}>회원사명 *</label>
            <input value={draft.tenant_name} onChange={e => set('tenant_name', e.target.value)}
              style={{ width:'100%', padding:'9px 12px', background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)',
                borderRadius:8, color:'var(--ad-text)', fontSize:13, fontWeight:600, outline:'none', boxSizing:'border-box' }} />
          </div>
          <div style={{ marginBottom:4 }}>
            <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:5 }}>회원구분</label>
            <select value={draft.member_type} onChange={e => set('member_type', Number(e.target.value))}
              style={{ width:'100%', padding:'9px 12px', background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)',
                borderRadius:8, color:'var(--ad-text)', fontSize:12, fontWeight:600, outline:'none', cursor:'pointer', boxSizing:'border-box' }}>
              {TENANT_TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
        </div>

        {/* 조회 정보 */}
        <div style={{ padding:'6px 22px' }}>
          <div style={row}><span style={label}>회원수</span><span style={val}>{tenant.user_count ?? 0}명</span></div>
          <div style={{ ...row, borderBottom:'none' }}><span style={label}>승인 대기</span><span style={{ ...val, color:Number(tenant.pending_count)>0?'#d97706':'var(--ad-text)' }}>{Number(tenant.pending_count)>0?`${tenant.pending_count}명`:'—'}</span></div>
        </div>

        {/* 토글 (로컬) */}
        <div style={{ padding:'10px 22px' }}>
          <div style={row}>
            <span style={label}>협업 노출</span>
            <div style={{ display:'flex', gap:6 }}>
              <button onClick={() => set('is_external_visible', true)}  style={seg(draft.is_external_visible, { bd:'rgba(52,211,153,0.3)', bg:'rgba(52,211,153,0.12)', tx:'#059669' })}>노출</button>
              <button onClick={() => set('is_external_visible', false)} style={seg(!draft.is_external_visible, { bd:'rgba(148,163,184,0.3)', bg:'rgba(148,163,184,0.12)', tx:'#cbd5e1' })}>숨김</button>
            </div>
          </div>
          <div style={{ ...row, borderBottom:'none' }}>
            <span style={label}>활성 상태</span>
            <div style={{ display:'flex', gap:6 }}>
              <button onClick={() => set('is_active', true)}  style={seg(draft.is_active,  { bd:'rgba(52,211,153,0.3)', bg:'rgba(52,211,153,0.12)', tx:'#059669' })}>활성</button>
              <button onClick={() => set('is_active', false)} style={seg(!draft.is_active, { bd:'rgba(248,113,113,0.3)', bg:'rgba(248,113,113,0.12)', tx:'#dc2626' })}>비활성</button>
            </div>
          </div>
        </div>

        {/* 저장/취소 */}
        <div style={{ display:'flex', gap:8, padding:'14px 22px 22px', borderTop:'0.5px solid rgba(15,23,42,0.10)' }}>
          <button onClick={onClose}
            style={{ padding:'11px 18px', borderRadius:8, border:'0.5px solid rgba(15,23,42,0.12)',
              background:'rgba(15,23,42,0.06)', color:'var(--ad-muted)', fontSize:13, cursor:'pointer', fontFamily:'inherit' }}>
            취소
          </button>
          <button onClick={() => onSave(tenant, draft)} disabled={saving || !dirty || !draft.tenant_name.trim()}
            style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', gap:6, padding:'11px',
              borderRadius:8, border:'none', background: (dirty && draft.tenant_name.trim()) ? '#2563eb' : 'rgba(37,99,235,0.4)',
              color:'#fff', fontSize:13, fontWeight:700, cursor:(saving||!dirty||!draft.tenant_name.trim())?'not-allowed':'pointer', fontFamily:'inherit' }}>
            <Save size={14} /> {saving ? '저장 중...' : '저장'}
          </button>
        </div>
      </div>
    </div>
  )
}

/* ── 메인 ── */
export default function AdminTenants() {
  const [tenants, setTenants] = useState([])
  const [loading, setLoading] = useState(true)
  const [q, setQ]             = useState('')
  const [modal, setModal]     = useState(null)  // null | 'new' | tenant object (등록/수정 팝업)
  const [detail, setDetail]   = useState(null)  // 상세/관리 팝업 대상
  const [saving, setSaving]   = useState(null)
  const [toast, setToast]     = useState('')
  const [adminCounts, setAdminCounts] = useState({})     // [NEW 2026-11-24] { tenantUUID: 담당자 수 }
  const [adminsFor, setAdminsFor]     = useState(null)   // 담당자 지정 팝업 대상

  const notify = msg => { setToast(msg); setTimeout(() => setToast(''), 2500) }

  const loadAdminCounts = () => adminAPI.tenantAdminCounts().then(setAdminCounts).catch(() => {})
  const load = () => {
    setLoading(true)
    adminAPI.tenants().then(setTenants).finally(() => setLoading(false))
    loadAdminCounts()
  }
  useEffect(() => { load() }, [])

  const filtered = tenants.filter(t =>
    t.tenant_name.toLowerCase().includes(q.toLowerCase()) ||
    t.tenant_id.toLowerCase().includes(q.toLowerCase())
  )

  const handleSaved = (result, isNew) => {
    if (isNew) {
      setTenants(prev => [...prev, result])
      notify('회원사가 등록되었습니다')
    } else {
      setTenants(prev => prev.map(x => x.id === result.id ? { ...x, ...result } : x))
      setDetail(prev => prev && prev.id===result.id ? { ...prev, ...result } : prev)
      notify('수정 완료')
    }
    setModal(null)
  }

  const saveTenant = async (t, draft) => {
    const payload = {}
    const nm = (draft.tenant_name || '').trim()
    if (nm && nm !== t.tenant_name) payload.tenant_name = nm
    const curType = t.tenant_type ?? t.member_type
    if (draft.member_type !== '' && Number(draft.member_type) !== Number(curType)) payload.member_type = Number(draft.member_type)
    if (draft.is_external_visible !== (t.is_external_visible === true)) payload.is_external_visible = draft.is_external_visible
    if (draft.is_active !== (t.is_active !== false)) payload.is_active = draft.is_active
    if (Object.keys(payload).length === 0) { setDetail(null); return }
    setSaving(t.id)
    try {
      const updated = await adminAPI.updateTenant(t.id, payload)
      setTenants(prev => prev.map(x => x.id===t.id ? { ...x, ...(updated || payload) } : x))
      notify('저장 완료')
      setDetail(null)
    } catch(e) { notify('저장 실패: ' + (e?.response?.data?.error || e.message)) }
    finally { setSaving(null) }
  }
  const renameTenant = async (t, newName) => {
    setSaving(t.id)
    try {
      const updated = await adminAPI.updateTenant(t.id, { tenant_name: newName })
      const nm = updated?.tenant_name ?? newName
      setTenants(prev => prev.map(x => x.id===t.id ? { ...x, tenant_name: nm } : x))
      setDetail(prev => prev && prev.id===t.id ? { ...prev, tenant_name: nm } : prev)
      notify('회원사명 수정 완료')
    } catch(e) { notify('저장 실패: ' + (e?.response?.data?.error || e.message)) }
    finally { setSaving(null) }
  }
  const changeType = async (t, memberType) => {
    setSaving(t.id)
    try {
      const updated = await adminAPI.updateTenant(t.id, { member_type: memberType })
      const tt = updated?.tenant_type ?? memberType
      setTenants(prev => prev.map(x => x.id===t.id ? { ...x, tenant_type: tt, member_type: tt } : x))
      setDetail(prev => prev && prev.id===t.id ? { ...prev, tenant_type: tt, member_type: tt } : prev)
      notify('회원구분 변경 완료')
    } catch(e) { notify('저장 실패: ' + (e?.response?.data?.error || e.message)) }
    finally { setSaving(null) }
  }
  const toggleVisible = async (t) => {
    setSaving(t.id)
    try {
      const updated = await adminAPI.updateTenant(t.id, { is_external_visible: !t.is_external_visible })
      setTenants(prev => prev.map(x => x.id===t.id ? { ...x, is_external_visible:updated.is_external_visible } : x))
      setDetail(prev => prev && prev.id===t.id ? { ...prev, is_external_visible:updated.is_external_visible } : prev)
      notify(updated.is_external_visible ? '협업 노출 ON' : '협업 노출 OFF')
    } catch {} finally { setSaving(null) }
  }

  const toggleActive = async (t) => {
    setSaving(t.id)
    try {
      const updated = await adminAPI.toggleTenant(t.id)
      setTenants(prev => prev.map(x => x.id===t.id ? { ...x, is_active: updated.is_active } : x))
      setDetail(prev => prev && prev.id===t.id ? { ...prev, is_active: updated.is_active } : prev)
      notify(updated.is_active ? '활성화 완료' : '비활성화 완료')
    } catch {} finally { setSaving(null) }
  }

  if (loading) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:200, color:'var(--ad-sub)' }}>
      <RefreshCw size={20} style={{ animation:'spin 1s linear infinite' }} />
      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
    </div>
  )

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
      {toast && (
        <div style={{ position:'fixed', top:20, right:24, zIndex:9999,
          padding:'10px 18px', background:'#22c55e', color:'#fff',
          fontSize:13, fontWeight:600, borderRadius:10, boxShadow:'0 4px 16px rgba(0,0,0,0.3)' }}>
          {toast}
        </div>
      )}

      {/* 요약 카드 */}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:10 }}>
        {[
          { label:'전체 회원사', value:tenants.length, color:'#2563eb' },
          { label:'활성',        value:tenants.filter(t=>t.is_active).length,  color:'#059669' },
          { label:'비활성',      value:tenants.filter(t=>!t.is_active).length, color:'#dc2626' },
        ].map(c => (
          <div key={c.label} style={S.card}>
            <div style={{ fontSize:10, color:'var(--ad-sub)', marginBottom:4 }}>{c.label}</div>
            <div style={{ fontSize:22, fontWeight:500, color:c.color }}>{c.value}</div>
          </div>
        ))}
      </div>

      {/* 검색 + 등록 버튼 */}
      <div style={{ display:'flex', gap:10 }}>
        <div style={{ position:'relative', flex:1 }}>
          <Search size={13} style={{ position:'absolute', left:10, top:'50%', transform:'translateY(-50%)', color:'var(--ad-sub)' }} />
          <input value={q} onChange={e => setQ(e.target.value)}
            placeholder="회원사명 또는 코드 검색..."
            style={{ width:'100%', padding:'8px 10px 8px 32px', background:'var(--ad-card)',
              border:'0.5px solid rgba(15,23,42,0.12)', borderRadius:8, color:'var(--ad-text)',
              fontSize:12, outline:'none', boxSizing:'border-box' }} />
        </div>
        <button onClick={() => setModal('new')}
          style={{ display:'flex', alignItems:'center', gap:6, padding:'8px 14px',
            background:'#2563eb', color:'#fff', border:'none', borderRadius:8,
            fontSize:12, fontWeight:600, cursor:'pointer', whiteSpace:'nowrap' }}>
          <Plus size={13} /> 회원사 등록
        </button>
      </div>

      {/* 테이블 */}
      <div className="ad-grid" style={{ ...S.card, padding:0, overflow:'hidden' }}>
        <div style={{ overflowX:'auto' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
            <thead>
              <tr style={{ background:'rgba(15,23,42,0.04)', borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
                {['코드','회원사명','회원구분','회원수','대기','협업 노출','톡 담당자','상태',''].map((h,i) => (
                  <th key={i} style={{ padding:'10px 14px', textAlign:'left',
                    fontSize:10, fontWeight:500, color:'var(--ad-sub)', whiteSpace:'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map(t => (
                <tr key={t.id} onClick={() => setDetail(t)}
                  style={{ borderBottom:'0.5px solid rgba(15,23,42,0.06)', cursor:'pointer' }}
                  onMouseEnter={e => e.currentTarget.style.background='rgba(15,23,42,0.04)'}
                  onMouseLeave={e => e.currentTarget.style.background='transparent'}>

                  {/* 코드 */}
                  <td style={{ padding:'10px 14px' }}>
                    <span style={{ fontSize:10, padding:'2px 7px', borderRadius:5,
                      background:'rgba(96,165,250,0.1)', color:'#2563eb', fontFamily:'monospace' }}>
                      {t.tenant_id}
                    </span>
                  </td>

                  {/* 이름 */}
                  <td style={{ padding:'10px 14px' }}>
                    <span style={{ color:'var(--ad-text)', fontWeight:500 }}>{t.tenant_name}</span>
                  </td>

                  {/* 회원구분 — member_type 레이블 */}
                  <td style={{ padding:'10px 14px' }}>
                    <TenantTypeBadge value={t.tenant_type ?? t.member_type} />
                  </td>

                  <td style={{ padding:'10px 14px', color:'var(--ad-muted)' }}>{t.user_count}</td>
                  <td style={{ padding:'10px 14px' }}>
                    {Number(t.pending_count) > 0
                      ? <span style={{ fontSize:9, padding:'1px 6px', borderRadius:4,
                          background:'rgba(251,191,36,0.15)', color:'#d97706' }}>
                          {t.pending_count}명
                        </span>
                      : <span style={{ color:'var(--ad-sub)' }}>—</span>}
                  </td>

                  {/* 협업 노출 (조회 전용) */}
                  <td style={{ padding:'10px 14px' }}>
                    {t.is_external_visible === true
                      ? <span style={{ display:'inline-flex', alignItems:'center', gap:4, fontSize:10, color:'#059669' }}><Eye size={11}/> 노출</span>
                      : <span style={{ display:'inline-flex', alignItems:'center', gap:4, fontSize:10, color:'var(--ad-sub)' }}><EyeOff size={11}/> 숨김</span>}
                  </td>

                  {/* [NEW 2026-11-24] 톡 담당자 — ERP 회원사만 지정 가능 */}
                  <td style={{ padding:'10px 14px' }}>
                    {Number(t.tenant_type ?? t.member_type) === 1 ? (
                      <button onClick={e => { e.stopPropagation(); setAdminsFor(t) }}
                        style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'3px 8px', borderRadius:6,
                          border:'0.5px solid rgba(96,165,250,0.3)', background:'rgba(96,165,250,0.08)',
                          color: adminCounts[t.id] ? '#2563eb' : '#d97706', fontSize:10, fontWeight:600, cursor:'pointer' }}>
                        <UserCog size={11} /> {adminCounts[t.id] ? `${adminCounts[t.id]}명` : '미지정'}
                      </button>
                    ) : <span style={{ color:'var(--ad-sub)' }}>—</span>}
                  </td>

                  {/* 상태 */}
                  <td style={{ padding:'10px 14px' }}><Badge active={t.is_active} /></td>

                  {/* 상세 진입 표시 */}
                  <td style={{ padding:'10px 14px', textAlign:'right', color:'var(--ad-sub)' }}>
                    <ChevronRight size={14} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div style={{ padding:32, textAlign:'center', color:'var(--ad-sub)', fontSize:12 }}>
              검색 결과가 없습니다
            </div>
          )}
        </div>
      </div>

      {/* 상세/관리 팝업 */}
      {detail && (
        <TenantDetailModal tenant={detail} saving={saving===detail.id}
          onClose={() => setDetail(null)}
          onSave={saveTenant} />
      )}

      {/* [NEW 2026-11-24] 톡 담당자 지정 팝업 */}
      {adminsFor && (
        <TenantAdminsModal tenant={adminsFor}
          onClose={() => setAdminsFor(null)}
          onChanged={loadAdminCounts} />
      )}

      {/* 수정/등록 모달 (등록 팝업 재활용) */}
      {modal && (
        <TenantModal
          tenant={modal === 'new' ? null : modal}
          onClose={() => setModal(null)}
          onSaved={handleSaved}
        />
      )}
    </div>
  )
}