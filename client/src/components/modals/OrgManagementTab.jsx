// 경로: client/src/components/modals/OrgManagementTab.jsx
// [UPDATE]  구성원 목록 + 신청 현황 통합, 상단 합계 수치 추가, 새로고침 버튼

import { useState, useEffect } from 'react'
import { Plus, Trash2, User, Mail, RefreshCw, AlertTriangle, Check, ChevronUp, X } from 'lucide-react'
import { orgAPI } from '../../api'
import useStore from '../../store/useStore'
import ConfirmDialog from '../ui/ConfirmDialog'

const fmtDate = (iso) => {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('ko-KR', { year:'numeric', month:'2-digit', day:'2-digit' })
    .replace(/\. /g, '.').replace(/\.$/, '')
}

export default function OrgManagementTab() {
  const [confirmState, setConfirmState] = useState(null)
  const { user } = useStore()
  const [data,       setData]       = useState(null)
  const [loading,    setLoading]    = useState(true)
  const [error,      setError]      = useState('')
  const [showForm,   setShowForm]   = useState(false)
  const [rows,       setRows]       = useState([{ username: '', email: '' }])
  const [submitting, setSubmitting] = useState(false)
  const [alert,      setAlert]      = useState({ type: '', text: '' })

  useEffect(() => { load() }, [])

  async function load() {
    setLoading(true); setError('')
    try { setData(await orgAPI.getMembers()) }
    catch (e) { setError(e.message || '조직 정보를 불러오지 못했습니다') }
    finally { setLoading(false) }
  }

  const addRow    = () => setRows(p => [...p, { username: '', email: '' }])
  const removeRow = (i) => setRows(p => p.filter((_, idx) => idx !== i))
  const updateRow = (i, field, val) =>
    setRows(p => p.map((r, idx) => idx === i ? { ...r, [field]: val } : r))

  async function handleSubmit(e) {
    e.preventDefault()
    const valid = rows.filter(r => r.username.trim() && r.email.trim() && r.email.includes('@'))
    if (valid.length === 0) return setAlert({ type: 'error', text: '이름과 이메일을 입력하세요' })
    setSubmitting(true); setAlert({ type: '', text: '' })
    let successCount = 0; const errors = []
    for (const r of valid) {
      try {
        await orgAPI.addMember({ username: r.username.trim(), email: r.email.trim() })
        successCount++
      } catch (e) { errors.push(`${r.email}: ${e.message}`) }
    }
    if (successCount > 0)
      setAlert({ type: 'success', text: `${successCount}명 추가 신청이 접수되었습니다. 관리자 승인 후 안내드립니다.` })
    if (errors.length > 0)
      setAlert({ type: 'error', text: errors.join('\n') })
    setRows([{ username: '', email: '' }])
    setShowForm(false)
    load()
    setSubmitting(false)
  }

  function handleRemove(memberId, memberName) {
    setConfirmState({
      message: `${memberName}님을 탈퇴 처리하시겠습니까?`,
      confirmLabel: '탈퇴 처리', danger: true,
      onConfirm: async () => {
        try {
          const res = await orgAPI.removeMember(memberId)
          setAlert({ type: 'success', text: res.message || '탈퇴 처리되었습니다' })
          load()
        } catch (e) { setAlert({ type: 'error', text: e.message || '탈퇴 처리 실패' }) }
      },
    })
  }

  function handleCancelRequest(reqId, name) {
    setConfirmState({
      message: `${name}님의 추가 신청을 취소하시겠습니까?`,
      confirmLabel: '취소', danger: true,
      onConfirm: async () => {
        try {
          const res = await orgAPI.cancelRequest(reqId)
          setAlert({ type: 'success', text: res.message || '신청이 취소되었습니다' })
          load()
        } catch (e) { setAlert({ type: 'error', text: e.message || '신청 취소 실패' }) }
      },
    })
  }

  if (loading) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', padding:40, color:'#8d9baa', fontSize:13 }}>
      <RefreshCw size={16} style={{ marginRight:8, animation:'spin 1s linear infinite' }} />로딩 중...
    </div>
  )
  if (error) return (
    <div style={{ display:'flex', alignItems:'center', gap:8, padding:'12px 14px', borderRadius:9,
      background:'rgba(220,38,38,0.07)', border:'0.5px solid rgba(220,38,38,0.20)', color:'#dc2626', fontSize:13 }}>
      <AlertTriangle size={14} />{error}
    </div>
  )

  const { tenant, members = [], pendingRequests = [] } = data || {}
  // tenant_type 우선, fallback member_type
  const tenantTypeLabel = { 0:'시스템', 1:'ERP회원사', 2:'일반회원사', 3:'일반회원', 9:'비회원' }
  const memberTypeLabel = { 0:'시스템', 1:'ERP회원사', 2:'일반회원', 9:'비회원' }
  const getTenantLabel  = (t) =>
    tenantTypeLabel[t?.tenant_type] ?? memberTypeLabel[t?.member_type] ?? '일반회원'

  const pendingList   = pendingRequests.filter(r => r.status === 'pending')
  const totalCount    = members.length + pendingList.length
  const approvedCount = members.length
  const pendingCount  = pendingList.length

  const INP = {
    width:'100%', height:32, borderRadius:7, background:'#fff',
    border:'1.5px solid #dce1e8', fontSize:12, color:'#1a2433',
    outline:'none', fontFamily:'inherit', paddingLeft:28, paddingRight:8,
    boxSizing:'border-box',
  }

  return (
    <>
    <div style={{ display:'flex', flexDirection:'column', gap:16 }}>

      {/* 알림 */}
      {alert.text && (
        <div style={{ display:'flex', alignItems:'flex-start', gap:8, padding:'9px 12px', borderRadius:9, fontSize:12,
          background: alert.type==='success'?'rgba(30,125,74,0.08)':'rgba(220,38,38,0.07)',
          border: `0.5px solid ${alert.type==='success'?'rgba(30,125,74,0.25)':'rgba(220,38,38,0.20)'}`,
          color: alert.type==='success'?'#1e7d4a':'#dc2626', whiteSpace:'pre-line' }}>
          {alert.type==='success'?<Check size={13}/>:<AlertTriangle size={13}/>}
          {alert.text}
        </div>
      )}

      {/* 조직 정보 */}
      <div>
        <div style={{ fontSize:11, fontWeight:600, color:'#8d9baa', textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:8 }}>조직 정보</div>
        <div style={{ background:'#f7f9fc', borderRadius:10, border:'0.5px solid #dce1e8', overflow:'hidden' }}>
          {[
            { label:'조직명',      value: tenant?.tenant_name },
            { label:'테넌트 코드', value: tenant?.tenant_id, mono: true },
            { label:'가입 유형',   value: getTenantLabel(tenant), badge: true },
          ].map((row, i, arr) => (
            <div key={row.label} style={{ display:'flex', justifyContent:'space-between', alignItems:'center',
              padding:'9px 14px', borderBottom: i < arr.length-1 ? '0.5px solid #edf0f4' : 'none' }}>
              <span style={{ fontSize:12, color:'#8d9baa' }}>{row.label}</span>
              {row.badge
                ? <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:20,
                    background:'rgba(36,85,164,0.10)', color:'#2455a4' }}>{row.value}</span>
                : <span style={{ fontSize:13, fontWeight:500, color:'#1a2433',
                    fontFamily:row.mono?'monospace':undefined }}>{row.value}</span>}
            </div>
          ))}
        </div>
      </div>

      {/* 구성원 섹션 */}
      <div>

        {/* 섹션 헤더 */}
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:10 }}>
          <div style={{ fontSize:11, fontWeight:600, color:'#8d9baa', textTransform:'uppercase', letterSpacing:'0.05em' }}>
            구성원
          </div>
          <div style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' }}>
            <button onClick={load} disabled={loading}
              style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, color:'#8d9baa',
                background:'none', border:'0.5px solid #dce1e8', borderRadius:7,
                padding:'4px 8px', cursor:'pointer' }}>
              <RefreshCw size={11} style={{ animation: loading ? 'spin 1s linear infinite' : '' }} />
              새로고침
            </button>
            <button
              disabled
              style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, fontWeight:600,
                color: '#b0bec5',
                background: 'rgba(220,225,232,0.35)',
                border: '0.5px solid rgba(220,225,232,0.6)',
                borderRadius:7, padding:'4px 10px', cursor:'not-allowed', opacity: 0.6 }}>
              <Plus size={11}/>사용자 추가 신청
            </button>
          </div>
        </div>

        {/* 합계 수치 카드 — sticky 고정 */}
        <div style={{ position:'sticky', top:'-24px', zIndex:10,
          background:'#fff', paddingTop:6, paddingBottom:8, marginBottom:4 }}>
        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:8 }}>
          {[
            { label:'총 인원',   value: totalCount,    color:'#2455a4', bg:'rgba(36,85,164,0.07)',  border:'rgba(36,85,164,0.18)' },
            { label:'승인 완료', value: approvedCount, color:'#1e7d4a', bg:'rgba(30,125,74,0.07)', border:'rgba(30,125,74,0.20)' },
            { label:'승인 대기', value: pendingCount,
              color:  pendingCount > 0 ? '#a16207' : '#8d9baa',
              bg:     pendingCount > 0 ? 'rgba(251,191,36,0.08)' : 'rgba(0,0,0,0.03)',
              border: pendingCount > 0 ? 'rgba(251,191,36,0.30)' : '#edf0f4' },
          ].map(s => (
            <div key={s.label} style={{ textAlign:'center', padding:'10px 6px', borderRadius:9,
              background:s.bg, border:`0.5px solid ${s.border}` }}>
              <div style={{ fontSize:22, fontWeight:700, color:s.color, lineHeight:1 }}>{s.value}</div>
              <div style={{ fontSize:10, color:'#8d9baa', marginTop:5 }}>{s.label}</div>
            </div>
          ))}
        </div>
        </div>

        {/* 통합 목록 — 승인된 구성원 */}
        <div style={{ display:'flex', flexDirection:'column', gap:5 }}>
          {members.map(m => {
            const isMe = m.id === user?.id
            return (
              <div key={`m-${m.id}`} style={{ display:'flex', alignItems:'center', gap:10, padding:'9px 12px',
                borderRadius:9, border:`0.5px solid ${isMe?'rgba(36,85,164,0.25)':'#dce1e8'}`,
                background: isMe?'rgba(36,85,164,0.04)':'#fff' }}>
                <div style={{ width:32, height:32, borderRadius:'50%', flexShrink:0,
                  background: isMe?'#e8f0fb':'#f4f5f7', color: isMe?'#2455a4':'#4e5f72',
                  display:'flex', alignItems:'center', justifyContent:'center', fontSize:13, fontWeight:600 }}>
                  {(m.username||'?').charAt(0)}
                </div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ display:'flex', alignItems:'center', gap:5, marginBottom:2 }}>
                    <span style={{ fontSize:13, fontWeight:500, color:'#1a2433' }}>{m.username}</span>
                    {m.is_primary && <span style={{ fontSize:9, fontWeight:700, padding:'1px 6px', borderRadius:20,
                      background:'rgba(36,85,164,0.12)', color:'#2455a4' }}>신청자</span>}
                    {isMe && <span style={{ fontSize:9, color:'#8d9baa' }}>본인</span>}
                  </div>
                  <div style={{ fontSize:11, color:'#8d9baa', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                    {m.email}
                  </div>
                  <div style={{ fontSize:10, color:'#b0bac4', marginTop:2, display:'flex', gap:10, flexWrap:'wrap' }}>
                    {m.created_at && (
                      <span>신청일 <span style={{color:'#4e5f72'}}>{fmtDate(m.created_at)}</span></span>
                    )}
                    {m.approved_at && (
                      <span style={{color:'#8d9baa'}}>승인일 <span style={{color:'#1e7d4a', fontWeight:500}}>{fmtDate(m.approved_at)}</span></span>
                    )}
                  </div>
                </div>
                <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:5, flexShrink:0 }}>
                  <span style={{ fontSize:10, fontWeight:600, padding:'2px 8px', borderRadius:20,
                    background:'rgba(30,125,74,0.10)', color:'#1e7d4a',
                    border:'0.5px solid rgba(30,125,74,0.25)' }}>승인 완료</span>
                  {!isMe && !m.is_primary && (
                    <button onClick={() => handleRemove(m.id, m.username)}
                      style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, fontWeight:600,
                        color:'#dc2626', background:'rgba(220,38,38,0.07)', border:'0.5px solid rgba(220,38,38,0.20)',
                        borderRadius:7, padding:'4px 9px', cursor:'pointer' }}>
                      <Trash2 size={11}/>탈퇴 처리
                    </button>
                  )}
                </div>
              </div>
            )
          })}

          {/* 통합 목록 — 승인 대기 신청 */}
          {pendingList.map(r => (
            <div key={`r-${r.id}`} style={{ display:'flex', alignItems:'center', gap:10,
              padding:'9px 12px', borderRadius:9,
              border:'0.5px solid #fde68a', background:'#fffbeb' }}>
              <div style={{ width:32, height:32, borderRadius:'50%', flexShrink:0,
                background:'rgba(251,191,36,0.15)', color:'#a16207',
                display:'flex', alignItems:'center', justifyContent:'center', fontSize:13, fontWeight:600 }}>
                {(r.username||'?').charAt(0)}
              </div>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontSize:13, fontWeight:500, color:'#1a2433', marginBottom:2 }}>{r.username}</div>
                <div style={{ fontSize:11, color:'#8d9baa', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {r.email}
                </div>
                <div style={{ fontSize:10, color:'#b0965a', marginTop:2 }}>
                  신청일 {fmtDate(r.created_at)}
                </div>
              </div>
              <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:5, flexShrink:0 }}>
                <span style={{ fontSize:10, fontWeight:600, padding:'2px 8px', borderRadius:20,
                  background:'#fff', color:'#a16207', border:'0.5px solid #fde68a' }}>승인 대기</span>
                <button onClick={() => handleCancelRequest(r.id, r.username)}
                  style={{ display:'flex', alignItems:'center', gap:3, fontSize:11, fontWeight:600,
                    color:'#dc2626', background:'rgba(220,38,38,0.07)',
                    border:'0.5px solid rgba(220,38,38,0.20)',
                    borderRadius:7, padding:'4px 9px', cursor:'pointer' }}>
                  <X size={10}/>신청 취소
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* 사용자 추가 신청 폼 */}
        {showForm && (
          <form onSubmit={handleSubmit} style={{ marginTop:12, background:'#f7f9fc',
            borderRadius:10, border:'0.5px solid #dce1e8', padding:14 }}>
            <div style={{ fontSize:12, fontWeight:600, color:'#1a2433', marginBottom:10 }}>
              + 사용자 추가 신청
            </div>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 28px', gap:6, marginBottom:4 }}>
              <div style={{ fontSize:11, fontWeight:600, color:'#5a6a7a' }}>이름 <span style={{color:'#c0392b'}}>*</span></div>
              <div style={{ fontSize:11, fontWeight:600, color:'#5a6a7a' }}>이메일 <span style={{color:'#c0392b'}}>*</span></div>
              <div/>
            </div>
            {rows.map((row, i) => (
              <div key={i} style={{ display:'grid', gridTemplateColumns:'1fr 1fr 28px', gap:6, marginBottom:6, alignItems:'center' }}>
                <div style={{ position:'relative' }}>
                  <User size={12} style={{ position:'absolute', left:8, top:'50%', transform:'translateY(-50%)', color:'#9aabb8', pointerEvents:'none' }} />
                  <input type="text" value={row.username} placeholder="홍길동"
                    onChange={e => updateRow(i, 'username', e.target.value)} style={INP} />
                </div>
                <div style={{ position:'relative' }}>
                  <Mail size={12} style={{ position:'absolute', left:8, top:'50%', transform:'translateY(-50%)', color:'#9aabb8', pointerEvents:'none' }} />
                  <input type="email" value={row.email} placeholder="user@company.com"
                    onChange={e => updateRow(i, 'email', e.target.value)} style={INP} />
                </div>
                <button type="button" onClick={() => rows.length > 1 && removeRow(i)}
                  disabled={rows.length === 1}
                  style={{ width:28, height:28, borderRadius:7, border:'0.5px solid #dce1e8',
                    background: rows.length===1?'#f4f5f7':'#fff',
                    color: rows.length===1?'#c8d0da':'#8d9baa',
                    display:'flex', alignItems:'center', justifyContent:'center',
                    cursor: rows.length===1?'not-allowed':'pointer', flexShrink:0 }}>
                  <Trash2 size={11}/>
                </button>
              </div>
            ))}
            <button type="button" onClick={addRow}
              style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, fontWeight:600,
                color:'#2455a4', background:'rgba(36,85,164,0.06)', border:'0.5px dashed rgba(36,85,164,0.30)',
                borderRadius:7, padding:'5px 10px', cursor:'pointer', marginBottom:10, width:'100%',
                justifyContent:'center' }}>
              <Plus size={11}/>행 추가
            </button>
            <button type="submit" disabled={submitting}
              style={{ width:'100%', height:36, borderRadius:8, border:'none',
                background: submitting?'#b0bac8':'#2455a4', color:'#fff',
                fontSize:12, fontWeight:600, cursor: submitting?'not-allowed':'pointer',
                display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}>
              <Mail size={13}/>
              {submitting ? '신청 중...' : `승인 요청 전송 (${rows.filter(r=>r.username.trim()&&r.email.trim()).length}명)`}
            </button>
            <p style={{ fontSize:10, color:'#9aabb8', textAlign:'center', marginTop:6 }}>
              관리자 승인 후 해당 이메일로 가입 안내가 발송됩니다
            </p>
          </form>
        )}
      </div>

      <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
    </div>
      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
    </>
  )
}