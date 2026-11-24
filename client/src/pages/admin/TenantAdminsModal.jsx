// 경로: client/src/pages/admin/TenantAdminsModal.jsx
// [NEW 2026-11-24] 시스템 관리자 — 고객사(ERP 회원사) 톡 담당자 지정/해제
//   · 최초 담당자는 여기서 지정. 이후엔 고객사 담당자가 '담당자 관리' 스위치로 직접 추가/해제.
//   · 시스템 관리자는 마지막 담당자도 해제할 수 있다(고객사 화면에서는 불가).
import { useEffect, useState } from 'react'
import { X, Search, UserPlus, UserMinus, RefreshCw } from 'lucide-react'
import { adminAPI } from '../../api/adminApi'

const fmt = (v) => v ? new Date(v).toLocaleString('ko-KR', { year:'2-digit', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '—'

export default function TenantAdminsModal({ tenant, onClose, onChanged }) {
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
  const revoke = (a) => {
    if (!window.confirm(`${a.name} 님의 톡 담당자 지정을 해제할까요?`)) return
    run(a.userId, () => adminAPI.revokeTenantAdmin(tenant.id, a.userId))
  }

  const active  = (data?.admins || []).filter(a => !a.revokedAt)
  const history = (data?.admins || []).filter(a => a.revokedAt)
  const isErp   = Number(tenant.tenant_type ?? tenant.member_type) === 1

  const box   = { background:'#0b1424', border:'0.5px solid rgba(255,255,255,0.08)', borderRadius:10 }
  const small = { fontSize:10, color:'#4a5a7a' }
  const btn   = (color) => ({ display:'inline-flex', alignItems:'center', gap:4, padding:'5px 10px', borderRadius:7,
    border:`0.5px solid ${color}55`, background:`${color}1a`, color, fontSize:11, fontWeight:600, cursor:'pointer', fontFamily:'inherit' })

  return (
    <div style={{ position:'fixed', inset:0, zIndex:10000, background:'rgba(0,0,0,0.7)',
      display:'flex', alignItems:'center', justifyContent:'center', padding:16 }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()}
        style={{ background:'#0d1829', border:'0.5px solid rgba(255,255,255,0.1)', borderRadius:14,
          width:'100%', maxWidth:520, maxHeight:'88vh', overflowY:'auto', boxShadow:'0 12px 40px rgba(0,0,0,0.5)' }}>
        <div style={{ display:'flex', alignItems:'center', gap:10, padding:'18px 22px 14px', borderBottom:'0.5px solid rgba(255,255,255,0.08)' }}>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:14, fontWeight:700, color:'#e2e8f4' }}>{tenant.tenant_name}</div>
            <div style={{ fontSize:11, color:'#4a5a7a', marginTop:2 }}>톡 담당자 지정 · 고객사 관리자 화면 접근 권한</div>
          </div>
          <button onClick={onClose} style={{ background:'none', border:'none', cursor:'pointer', color:'#4a5a7a', padding:4 }}><X size={18} /></button>
        </div>

        <div style={{ padding:'16px 22px 22px', display:'flex', flexDirection:'column', gap:14 }}>
          {!isErp && (
            <div style={{ ...box, padding:12, fontSize:12, color:'#fbbf24' }}>
              ERP 고객사만 담당자를 지정할 수 있습니다. (인사정보를 ERP에서 받는 회사 전용)
            </div>
          )}
          {err && <div style={{ ...box, padding:10, fontSize:12, color:'#f87171' }}>{err}</div>}

          {/* 현재 담당자 */}
          <div>
            <div style={{ fontSize:11, fontWeight:700, color:'#7a8aaa', marginBottom:6 }}>현재 담당자 {active.length}명</div>
            <div style={box}>
              {!data && <div style={{ padding:16, ...small }}><RefreshCw size={12} /> 불러오는 중…</div>}
              {data && active.length === 0 && <div style={{ padding:16, fontSize:12, color:'#4a5a7a' }}>지정된 담당자가 없습니다</div>}
              {active.map(a => (
                <div key={a.id} style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 12px', borderBottom:'0.5px solid rgba(255,255,255,0.05)' }}>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:12, color:'#e2e8f4', fontWeight:600 }}>{a.name}</div>
                    <div style={small}>{a.email} · {fmt(a.grantedAt)} 지정{a.grantedBy ? ` (${a.grantedBy})` : ''}</div>
                  </div>
                  <button disabled={busy === a.userId} onClick={() => revoke(a)} style={btn('#f87171')}>
                    <UserMinus size={12} /> 해제
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* 지정 */}
          {isErp && (
            <div>
              <div style={{ fontSize:11, fontWeight:700, color:'#7a8aaa', marginBottom:6 }}>담당자 추가 (재직자)</div>
              <div style={{ position:'relative', marginBottom:6 }}>
                <Search size={13} style={{ position:'absolute', left:10, top:'50%', transform:'translateY(-50%)', color:'#4a5a7a' }} />
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="이름 또는 이메일 검색"
                  style={{ width:'100%', padding:'8px 10px 8px 32px', background:'#0b1424', border:'0.5px solid rgba(255,255,255,0.1)',
                    borderRadius:8, color:'#e2e8f4', fontSize:12, outline:'none', boxSizing:'border-box' }} />
              </div>
              <div style={{ ...box, maxHeight:220, overflowY:'auto' }}>
                {cands.length === 0 && <div style={{ padding:14, fontSize:12, color:'#4a5a7a' }}>검색 결과가 없습니다</div>}
                {cands.map(u => (
                  <div key={u.id} style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 12px', borderBottom:'0.5px solid rgba(255,255,255,0.05)' }}>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:12, color:'#e2e8f4' }}>{u.name}</div>
                      <div style={small}>{u.email}</div>
                    </div>
                    {u.isTenantAdmin
                      ? <span style={{ fontSize:10, color:'#34d399' }}>담당자</span>
                      : <button disabled={busy === u.id} onClick={() => grant(u)} style={btn('#60a5fa')}>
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
                style={{ background:'none', border:'none', color:'#7a8aaa', fontSize:11, fontWeight:700, cursor:'pointer', padding:0 }}>
                해제 이력 {history.length}건 {showHistory ? '▲' : '▼'}
              </button>
              {showHistory && (
                <div style={{ ...box, marginTop:6 }}>
                  {history.map(a => (
                    <div key={a.id} style={{ padding:'8px 12px', borderBottom:'0.5px solid rgba(255,255,255,0.05)' }}>
                      <div style={{ fontSize:12, color:'#a0b0cc' }}>{a.name} <span style={small}>{a.email}</span></div>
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
