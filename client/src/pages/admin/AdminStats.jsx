import { useEffect, useState } from 'react'
import { BarChart3, TrendingUp, Users, MessageSquare, RefreshCw, ChevronDown } from 'lucide-react'
import { adminAPI } from '../../api/adminApi'

const S = {
  card: { background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.10)', borderRadius:10, padding:'14px 16px' },
  label: { fontSize:10, color:'var(--ad-sub)', marginBottom:4 },
  big:   { fontSize:24, fontWeight:500, color:'var(--ad-text)', lineHeight:1 },
  sub:   { fontSize:11, color:'var(--ad-muted)', marginTop:3 },
  divh:  { height:'0.5px', background:'rgba(15,23,42,0.10)', margin:'8px 0' },
  hdr:   { fontSize:12, fontWeight:500, color:'var(--ad-text)', marginBottom:10 },
}

function MiniBar({ label, value, max, color }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0
  return (
    <div style={{ marginBottom:8 }}>
      <div style={{ display:'flex', justifyContent:'space-between', marginBottom:3 }}>
        <span style={{ fontSize:11, color:'var(--ad-muted)', overflow:'hidden', textOverflow:'ellipsis',
          whiteSpace:'nowrap', maxWidth:'60%' }}>{label}</span>
        <span style={{ fontSize:11, fontWeight:500, color:'var(--ad-text)' }}>
          {Number(value||0).toLocaleString()}
        </span>
      </div>
      <div style={{ height:5, borderRadius:3, background:'rgba(15,23,42,0.10)', overflow:'hidden' }}>
        <div style={{ height:'100%', borderRadius:3, background:color||'#3b82f6',
          width:`${pct}%`, transition:'width .4s' }} />
      </div>
    </div>
  )
}

function Select({ value, onChange, options }) {
  return (
    <div style={{ position:'relative' }}>
      <select value={value} onChange={e => onChange(e.target.value)}
        style={{ padding:'6px 28px 6px 10px', background:'var(--ad-card)',
          border:'0.5px solid rgba(15,23,42,0.14)', borderRadius:8,
          color:'var(--ad-text)', fontSize:11, appearance:'none', cursor:'pointer', outline:'none' }}>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <ChevronDown size={12} style={{ position:'absolute', right:8, top:'50%',
        transform:'translateY(-50%)', color:'var(--ad-sub)', pointerEvents:'none' }} />
    </div>
  )
}

export default function AdminStats() {
  const [data, setData]     = useState(null)
  const [loading, setLoading] = useState(true)
  const [period, setPeriod]   = useState('30')

  useEffect(() => {
    setLoading(true)
    adminAPI.stats().then(d => { setData(d); setLoading(false) }).catch(() => setLoading(false))
  }, [period])

  const COLORS = ['#3b82f6','#8b5cf6','#14b8a6','#f59e0b','#ef4444','#ec4899','#10b981','#f97316']

  const tenants = data || []
  const totalMsg  = tenants.reduce((s,t) => s + Number(t.msg_count||0), 0)
  const totalUsers = tenants.reduce((s,t) => s + Number(t.user_count||0), 0)
  const maxMsg = Math.max(...tenants.map(t => Number(t.msg_count||0)), 1)

  if (loading) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:200, color:'var(--ad-sub)' }}>
      <RefreshCw size={20} style={{ animation:'spin 1s linear infinite' }} />
      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
    </div>
  )

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>

      {/* 필터 */}
      <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
        <Select value={period} onChange={setPeriod} options={[
          { value:'7',   label:'최근 7일'  },
          { value:'30',  label:'최근 30일' },
          { value:'90',  label:'최근 90일' },
        ]} />
      </div>

      {/* 요약 지표 */}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(4,minmax(0,1fr))', gap:10 }}>
        <div style={S.card}>
          <div style={S.label}>전체 회원사</div>
          <div style={S.big}>{tenants.length}</div>
          <div style={S.sub}>활성 {tenants.filter(t=>t.is_active).length}개</div>
        </div>
        <div style={S.card}>
          <div style={S.label}>전체 회원</div>
          <div style={S.big}>{totalUsers.toLocaleString()}</div>
          <div style={S.sub}>대기 {tenants.reduce((s,t)=>s+Number(t.pending_count||0),0)}명</div>
        </div>
        <div style={S.card}>
          <div style={S.label}>전체 메시지</div>
          <div style={S.big}>{totalMsg.toLocaleString()}</div>
        </div>
        <div style={S.card}>
          <div style={S.label}>평균 메시지/사</div>
          <div style={S.big}>{tenants.length > 0 ? Math.round(totalMsg/tenants.length).toLocaleString() : 0}</div>
        </div>
      </div>

      {/* 회원사별 메시지 비중 */}
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12 }}>
        <div style={S.card}>
          <div style={S.hdr}>회원사별 메시지 비중</div>
          {tenants.slice(0,8).map((t, i) => (
            <MiniBar key={t.id} label={t.tenant_name}
              value={Number(t.msg_count||0)} max={maxMsg} color={COLORS[i%8]} />
          ))}
          {!tenants.length && (
            <div style={{ textAlign:'center', color:'var(--ad-sub)', fontSize:12, padding:'16px 0' }}>데이터 없음</div>
          )}
        </div>

        <div style={S.card}>
          <div style={S.hdr}>회원사별 회원 현황</div>
          {tenants.slice(0,8).map((t, i) => (
            <div key={t.id} style={{ display:'flex', alignItems:'center', gap:8, padding:'5px 0',
              borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
              <span style={{ width:7, height:7, borderRadius:'50%', background:COLORS[i%8], flexShrink:0 }} />
              <span style={{ fontSize:11, color:'var(--ad-muted)', flex:1,
                overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{t.tenant_name}</span>
              <span style={{ fontSize:10, padding:'1px 6px', borderRadius:4,
                background:'rgba(15,23,42,0.10)', color:'var(--ad-muted)' }}>
                {t.user_count}명
              </span>
              {Number(t.pending_count) > 0 && (
                <span style={{ fontSize:9, padding:'1px 5px', borderRadius:4,
                  background:'rgba(251,191,36,0.15)', color:'#d97706' }}>
                  대기 {t.pending_count}
                </span>
              )}
              {Number(t.locked_count) > 0 && (
                <span style={{ fontSize:9, padding:'1px 5px', borderRadius:4,
                  background:'rgba(248,113,113,0.15)', color:'#dc2626' }}>
                  잠금 {t.locked_count}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 상세 테이블 */}
      <div style={S.card}>
        <div style={S.hdr}>회원사별 상세</div>
        <div style={{ overflowX:'auto' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
            <thead>
              <tr style={{ borderBottom:'0.5px solid rgba(15,23,42,0.12)' }}>
                {['회원사','회원수','메시지','대기','잠금','최근 활동','상태'].map(h => (
                  <th key={h} style={{ padding:'7px 10px', textAlign:'left', fontSize:10,
                    fontWeight:500, color:'var(--ad-sub)', whiteSpace:'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tenants.map((t, i) => (
                <tr key={t.id} style={{ borderBottom:'0.5px solid rgba(15,23,42,0.06)' }}>
                  <td style={{ padding:'8px 10px' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                      <span style={{ width:6, height:6, borderRadius:'50%', background:COLORS[i%8] }} />
                      <span style={{ color:'var(--ad-text)', fontWeight:500 }}>{t.tenant_name}</span>
                    </div>
                  </td>
                  <td style={{ padding:'8px 10px', color:'var(--ad-muted)' }}>{t.user_count}</td>
                  <td style={{ padding:'8px 10px', color:'var(--ad-text)', fontWeight:500 }}>
                    {Number(t.msg_count||0).toLocaleString()}
                  </td>
                  <td style={{ padding:'8px 10px' }}>
                    {Number(t.pending_count) > 0
                      ? <span style={{ fontSize:10, padding:'1px 6px', borderRadius:4,
                          background:'rgba(251,191,36,0.15)', color:'#d97706' }}>
                          {t.pending_count}
                        </span>
                      : <span style={{ color:'var(--ad-sub)' }}>—</span>}
                  </td>
                  <td style={{ padding:'8px 10px' }}>
                    {Number(t.locked_count) > 0
                      ? <span style={{ fontSize:10, padding:'1px 6px', borderRadius:4,
                          background:'rgba(248,113,113,0.15)', color:'#dc2626' }}>
                          {t.locked_count}
                        </span>
                      : <span style={{ color:'var(--ad-sub)' }}>—</span>}
                  </td>
                  <td style={{ padding:'8px 10px', color:'var(--ad-sub)', fontSize:11 }}>
                    {t.last_activity
                      ? new Date(t.last_activity).toLocaleDateString('ko-KR',{month:'numeric',day:'numeric'})
                      : '—'}
                  </td>
                  <td style={{ padding:'8px 10px' }}>
                    <span style={{ fontSize:9, padding:'2px 7px', borderRadius:5, fontWeight:600,
                      background: t.is_active ? 'rgba(52,211,153,0.15)' : 'rgba(248,113,113,0.15)',
                      color:      t.is_active ? '#059669'               : '#dc2626' }}>
                      {t.is_active ? '활성' : '비활성'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
