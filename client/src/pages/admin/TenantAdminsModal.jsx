// 경로: client/src/pages/admin/TenantAdminsModal.jsx
// [NEW 2026-11-24] 시스템 관리자 — 고객사(ERP 회원사) 톡 담당자 지정/해제
//   · 최초 담당자는 여기서 지정. 이후엔 고객사 담당자가 '담당자 관리' 스위치로 직접 추가/해제.
//   · 시스템 관리자는 마지막 담당자도 해제할 수 있다(고객사 화면에서는 불가).
import { useEffect, useState } from 'react'
import { X, Search, UserPlus, UserMinus, RefreshCw } from 'lucide-react'
import { adminAPI } from '../../api/adminApi'
import { appConfirm } from '../../components/ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업

const fmt = (v) => v ? new Date(v).toLocaleString('ko-KR', { year:'2-digit', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '—'

// ── [NEW 2026-11-24] 협력사 · 사용 제한 탭 — 허용(제한 해제 + 연결 복원) / 다시 제한 / 비회원 기한 연장 ──
function PartnerPane({ tenant }) {
  const [list, setList] = useState(null)
  const [busy, setBusy] = useState(null)
  const [err, setErr]   = useState('')
  const [msg, setMsg]   = useState('')
  const load = () => adminAPI.tenantPartners(tenant.id).then(setList).catch(e => setErr(e.message))
  useEffect(() => { load() }, [tenant.id])

  const run = async (key, fn, okText) => {
    setBusy(key); setErr(''); setMsg('')
    try { const r = await fn(); setMsg(typeof okText === 'function' ? okText(r) : okText); await load() }
    catch (e) { setErr(e.message) } finally { setBusy(null) }
  }
  const allow = async (p) => {
    if (!(await appConfirm({ title: '협력 허용 (제한 해제)', confirmLabel: '허용',
      message: `${p.name} (${p.company}) 의 사용 제한을 해제할까요?\n\n· 제한된 대화방 ${p.activeRestrictions}개에서 다시 메시지를 보낼 수 있습니다.\n· 원래 초대한 직원이 재직 중이면 협력 관계도 복원됩니다.`
        + (p.kind === 'guest' && p.expired ? '\n· 만료된 비회원은 7일 연장됩니다.' : '') }))) return
    run(p.id, () => adminAPI.allowPartner(tenant.id, p.id), r => `허용했습니다 (대화방 ${r?.rooms ?? 0}개 제한 해제${r?.restored ? ' · 연결 복원' : ''})`)
  }
  const restrict = async (p) => {
    if (!(await appConfirm({ title: '다시 제한', danger: true, confirmLabel: '제한',
      message: `${p.name} (${p.company}) 와 이 회사의 협력 관계를 해제하고 함께 있는 대화방을 다시 사용 제한할까요?`
        + (p.kind === 'guest' ? '\n· 비회원은 즉시 접속이 종료됩니다.' : '') }))) return
    run(p.id, () => adminAPI.restrictPartner(tenant.id, p.id), r => `제한했습니다 (대화방 ${r?.restrictedRooms ?? 0}개)`)
  }
  const extend = async (p) => {
    if (!(await appConfirm({ title: '비회원 사용 기한 연장', confirmLabel: '7일 연장',
      message: `${p.name} 의 사용 기한을 7일 연장할까요?\n현재: ${p.accessExpiresAt ? fmt(p.accessExpiresAt) : '기록 없음'}` }))) return
    run(p.id, () => adminAPI.extendGuest(tenant.id, p.id, 7), '7일 연장했습니다')
  }

  const box  = { background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.10)', borderRadius:10 }
  const pill = (c, t) => <span style={{ fontSize:10, fontWeight:700, padding:'2px 7px', borderRadius:5, background:`${c}22`, color:c, whiteSpace:'nowrap' }}>{t}</span>
  const btn  = (color) => ({ display:'inline-flex', alignItems:'center', gap:4, padding:'4px 9px', borderRadius:7,
    border:`0.5px solid ${color}55`, background:`${color}1a`, color, fontSize:11, fontWeight:600, cursor:'pointer', fontFamily:'inherit' })
  return (
    <div style={{ padding:'16px 22px 22px', display:'flex', flexDirection:'column', gap:12 }}>
      <div style={{ ...box, padding:'10px 12px', fontSize:11, color:'var(--ad-muted)', lineHeight:1.7 }}>
        고객사 담당자가 연결을 해제하면 함께 있는 대화방이 사용 제한됩니다(1:1 방 전체 / 그룹방은 해당 외부인만).
        <b style={{ color:'var(--ad-text)' }}> 허용</b>은 제한 해제 + 연결 복원, <b style={{ color:'var(--ad-text)' }}>다시 제한</b>은 연결 해제와 같은 처리입니다. 모든 처리는 고객사 작업 이력에 남습니다.
      </div>
      {err && <div style={{ ...box, padding:10, fontSize:12, color:'#dc2626' }}>{err}</div>}
      {msg && <div style={{ ...box, padding:10, fontSize:12, color:'#059669' }}>{msg}</div>}
      <div style={box}>
        {!list && <div style={{ padding:16, fontSize:12, color:'var(--ad-sub)' }}><RefreshCw size={12} /> 불러오는 중…</div>}
        {list && list.length === 0 && <div style={{ padding:16, fontSize:12, color:'var(--ad-sub)' }}>협력사·파트너·비회원이 없습니다</div>}
        {(list || []).map(p => (
          <div key={p.id} style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 12px', borderBottom:'0.5px solid rgba(15,23,42,0.06)', flexWrap:'wrap' }}>
            <div style={{ flex:1, minWidth:200 }}>
              <div style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' }}>
                <span style={{ fontSize:12, color:'var(--ad-text)', fontWeight:600 }}>{p.name}</span>
                {p.kind === 'guest' ? pill('#dc2626', '비회원') : pill('#d97706', '파트너')}
                {p.status === 'restricted' ? pill('#dc2626', `사용 제한 ${p.activeRestrictions}`) : p.status === 'linked' ? pill('#059669', '연결됨') : pill('#94a3b8', '연결 해제')}
                {p.kind === 'guest' && p.expired && pill('#dc2626', '기한 만료')}
              </div>
              <div style={{ fontSize:10, color:'var(--ad-sub)', marginTop:3 }}>
                {p.company} · {p.email}
                {p.kind === 'guest' && ` · 사용 기한 ${p.accessExpiresAt ? fmt(p.accessExpiresAt) : '기록 없음'}`}
                {p.lastRestrictedAt && ` · 최근 제한 ${fmt(p.lastRestrictedAt)}`}
              </div>
            </div>
            <div style={{ display:'flex', gap:6 }}>
              {(p.status === 'restricted' || (p.kind === 'guest' && p.expired)) &&
                <button disabled={busy === p.id} onClick={() => allow(p)} style={btn('#059669')}>허용</button>}
              {p.status !== 'restricted' &&
                <button disabled={busy === p.id} onClick={() => restrict(p)} style={btn('#dc2626')}>다시 제한</button>}
              {p.kind === 'guest' &&
                <button disabled={busy === p.id} onClick={() => extend(p)} style={btn('#2563eb')}>7일 연장</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function TenantAdminsModal({ tenant, onClose, onChanged }) {
  const [tab, setTab]         = useState('admins')   // admins | partners
  const [data, setData]       = useState(null)
  const [q, setQ]             = useState('')
  const [cands, setCands]     = useState([])
  const [busy, setBusy]       = useState(null)
  const [err, setErr]         = useState('')
  const [showHistory, setShowHistory] = useState(false)

  const load = () => adminAPI.tenantAdmins(tenant.id).then(setData).catch(e => setErr(e.message))
  useEffect(() => { load() }, [tenant.id])

  // 후보 검색 (입력 300ms 디바운스)
  useEffect(() => {
    const t = setTimeout(() => {
      adminAPI.tenantAdminCandidates(tenant.id, q).then(setCands).catch(() => setCands([]))
    }, 300)
    return () => clearTimeout(t)
  }, [q, tenant.id])

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])

  const run = async (key, fn) => {
    setBusy(key); setErr('')
    try {
      await fn()
      await load()
      adminAPI.tenantAdminCandidates(tenant.id, q).then(setCands).catch(() => {})
      onChanged?.()
    } catch (e) { setErr(e.message) }
    finally { setBusy(null) }
  }
  const grant  = (u) => run(u.id, () => adminAPI.grantTenantAdmin(tenant.id, u.id))
  const revoke = async (a) => {
    if (!(await appConfirm({ title: '톡 담당자 해제', danger: true, confirmLabel: '해제',
      message: `${a.name} 님의 톡 담당자 지정을 해제할까요?\n해제 즉시 고객사 관리자 화면 접근이 차단됩니다.` }))) return
    run(a.userId, () => adminAPI.revokeTenantAdmin(tenant.id, a.userId))
  }

  const active  = (data?.admins || []).filter(a => !a.revokedAt)
  const history = (data?.admins || []).filter(a => a.revokedAt)
  const isErp   = Number(tenant.tenant_type ?? tenant.member_type) === 1

  const box   = { background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.10)', borderRadius:10 }
  const small = { fontSize:10, color:'var(--ad-sub)' }
  const btn   = (color) => ({ display:'inline-flex', alignItems:'center', gap:4, padding:'5px 10px', borderRadius:7,
    border:`0.5px solid ${color}55`, background:`${color}1a`, color, fontSize:11, fontWeight:600, cursor:'pointer', fontFamily:'inherit' })

  return (
    <div style={{ position:'fixed', inset:0, zIndex:10000, background:'rgba(0,0,0,0.7)',
      display:'flex', alignItems:'center', justifyContent:'center', padding:16 }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()}
        style={{ background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)', borderRadius:14,
          width:'100%', maxWidth: tab === 'partners' ? 720 : 520, maxHeight:'88vh', overflowY:'auto', boxShadow:'0 12px 40px rgba(0,0,0,0.5)' }}>
        <div style={{ display:'flex', alignItems:'center', gap:10, padding:'18px 22px 14px', borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:14, fontWeight:700, color:'var(--ad-text)' }}>{tenant.tenant_name}</div>
            <div style={{ fontSize:11, color:'var(--ad-sub)', marginTop:2 }}>톡 담당자 지정 · 협력사 사용 제한 관리</div>
          </div>
          <button onClick={onClose} style={{ background:'none', border:'none', cursor:'pointer', color:'var(--ad-sub)', padding:4 }}><X size={18} /></button>
        </div>
        {/* [NEW 2026-11-24] 탭 — 톡 담당자 / 협력사 · 사용 제한 */}
        <div style={{ display:'flex', flexWrap:'wrap', gap:8, padding:'10px 22px', borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
          {[['admins', '톡 담당자'], ['partners', '협력사 · 사용 제한']].map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)}
              style={{ height:30, padding:'0 14px', borderRadius:20, cursor:'pointer', fontSize:12, whiteSpace:'nowrap', fontFamily:'inherit',
                background: tab === k ? '#1d4ed8' : '#fff', color: tab === k ? '#fff' : '#111827', border: tab === k ? '1px solid #1d4ed8' : '1px solid #d1d5db', fontWeight: tab === k ? 600 : 400 }}>{l}</button>
          ))}
        </div>

        {tab === 'partners' && <PartnerPane tenant={tenant} />}
        <div style={{ padding:'16px 22px 22px', display: tab === 'admins' ? 'flex' : 'none', flexDirection:'column', gap:14 }}>
          {!isErp && (
            <div style={{ ...box, padding:12, fontSize:12, color:'#d97706' }}>
              ERP 고객사만 담당자를 지정할 수 있습니다. (인사정보를 ERP에서 받는 회사 전용)
            </div>
          )}
          {err && <div style={{ ...box, padding:10, fontSize:12, color:'#dc2626' }}>{err}</div>}

          {/* 현재 담당자 */}
          <div>
            <div style={{ fontSize:11, fontWeight:700, color:'var(--ad-muted)', marginBottom:6 }}>현재 담당자 {active.length}명</div>
            <div style={box}>
              {!data && <div style={{ padding:16, ...small }}><RefreshCw size={12} /> 불러오는 중…</div>}
              {data && active.length === 0 && <div style={{ padding:16, fontSize:12, color:'var(--ad-sub)' }}>지정된 담당자가 없습니다</div>}
              {active.map(a => (
                <div key={a.id} style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 12px', borderBottom:'0.5px solid rgba(15,23,42,0.06)' }}>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:12, color:'var(--ad-text)', fontWeight:600 }}>{a.name}</div>
                    <div style={small}>{a.email} · {fmt(a.grantedAt)} 지정{a.grantedBy ? ` (${a.grantedBy})` : ''}</div>
                  </div>
                  <button disabled={busy === a.userId} onClick={() => revoke(a)} style={btn('#dc2626')}>
                    <UserMinus size={12} /> 해제
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* 지정 */}
          {isErp && (
            <div>
              <div style={{ fontSize:11, fontWeight:700, color:'var(--ad-muted)', marginBottom:6 }}>담당자 추가 (재직자)</div>
              <div style={{ position:'relative', marginBottom:6 }}>
                <Search size={13} style={{ position:'absolute', left:10, top:'50%', transform:'translateY(-50%)', color:'var(--ad-sub)' }} />
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="이름 또는 이메일 검색"
                  style={{ width:'100%', padding:'8px 10px 8px 32px', background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)',
                    borderRadius:8, color:'var(--ad-text)', fontSize:12, outline:'none', boxSizing:'border-box' }} />
              </div>
              <div style={{ ...box, maxHeight:220, overflowY:'auto' }}>
                {cands.length === 0 && <div style={{ padding:14, fontSize:12, color:'var(--ad-sub)' }}>검색 결과가 없습니다</div>}
                {cands.map(u => (
                  <div key={u.id} style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 12px', borderBottom:'0.5px solid rgba(15,23,42,0.06)' }}>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:12, color:'var(--ad-text)' }}>{u.name}</div>
                      <div style={small}>{u.email}</div>
                    </div>
                    {u.isTenantAdmin
                      ? <span style={{ fontSize:10, color:'#059669' }}>담당자</span>
                      : <button disabled={busy === u.id} onClick={() => grant(u)} style={btn('#2563eb')}>
                          <UserPlus size={12} /> 지정
                        </button>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 이력 */}
          {history.length > 0 && (
            <div>
              <button onClick={() => setShowHistory(v => !v)}
                style={{ background:'none', border:'none', color:'var(--ad-muted)', fontSize:11, fontWeight:700, cursor:'pointer', padding:0 }}>
                해제 이력 {history.length}건 {showHistory ? '▲' : '▼'}
              </button>
              {showHistory && (
                <div style={{ ...box, marginTop:6 }}>
                  {history.map(a => (
                    <div key={a.id} style={{ padding:'8px 12px', borderBottom:'0.5px solid rgba(15,23,42,0.06)' }}>
                      <div style={{ fontSize:12, color:'#4b5563' }}>{a.name} <span style={small}>{a.email}</span></div>
                      <div style={small}>
                        {fmt(a.grantedAt)} 지정 → {fmt(a.revokedAt)} 해제
                        {a.revokedBy ? ` (${a.revokedBy})` : ''}{a.revokeNote ? ` · ${a.revokeNote}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
