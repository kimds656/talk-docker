// 경로: client/src/pages/admin/AdminDashboard.jsx
// 수정: 2026-03-16 04:09
// - DiskCard: postgres DB 크기 병행 표시 + 상세 링크
// - diskStats API 연동
// - locked_users 뱃지 유지 / inactive_users(퇴사) 뱃지 추가

import { useEffect, useState, useCallback } from 'react'
import {
  Building2, Users, MessageSquare, Mail,
  Clock, Activity, Cpu, HardDrive,
  ArrowRightLeft, Database, AlertTriangle, RefreshCw
} from 'lucide-react'
import { adminAPI } from '../../api/adminApi'

// ── 공통 컴포넌트 ─────────────────────────────────────────
function StatusDot({ status }) {
  const c = { ok:'#22c55e', warning:'#f59e0b', error:'#ef4444', unknown:'#94a3b8' }
  return (
    <span style={{ width:7, height:7, borderRadius:'50%', flexShrink:0, display:'inline-block',
      background: c[status] || c.unknown }} />
  )
}

function Badge({ status, label }) {
  const map = {
    ok:      { bg:'rgba(52,211,153,0.15)', color:'#059669' },
    warning: { bg:'rgba(251,191,36,0.15)', color:'#d97706' },
    error:   { bg:'rgba(248,113,113,0.15)', color:'#dc2626'  },
    info:    { bg:'rgba(96,165,250,0.15)', color:'#2563eb'    },
  }
  const s = map[status] || map.info
  return (
    <span style={{ fontSize:9, fontWeight:600, padding:'2px 7px', borderRadius:5,
      background:s.bg, color:s.color, whiteSpace:'nowrap' }}>
      {label}
    </span>
  )
}

function Card({ children, onClick, style }) {
  return (
    <div onClick={onClick}
      style={{ background:'var(--ad-card)',
        border:'0.5px solid rgba(15,23,42,0.10)',
        borderRadius:10, padding:'12px 14px',
        cursor: onClick ? 'pointer' : 'default',
        transition:'border-color .15s', ...style }}
      onMouseEnter={e => onClick && (e.currentTarget.style.borderColor='rgba(255,255,255,0.18)')}
      onMouseLeave={e => onClick && (e.currentTarget.style.borderColor='rgba(15,23,42,0.10)')}>
      {children}
    </div>
  )
}

function CardHeader({ title, dot, badge }) {
  return (
    <div style={{ display:'flex', alignItems:'center', gap:5, marginBottom:6 }}>
      {dot && <StatusDot status={dot} />}
      <span style={{ fontSize:11, fontWeight:500, color:'var(--ad-text)', flex:1 }}>{title}</span>
      {badge}
    </div>
  )
}

function RowItem({ label, value, valueColor }) {
  return (
    <div style={{ display:'flex', alignItems:'center', padding:'4px 0',
      borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
      <span style={{ fontSize:10, color:'var(--ad-muted)', flex:1 }}>{label}</span>
      <span style={{ fontSize:10, fontWeight:500, color: valueColor || 'var(--ad-text)' }}>{value}</span>
    </div>
  )
}

function Divider() {
  return <div style={{ height:'0.5px', background:'rgba(15,23,42,0.10)', margin:'6px 0' }} />
}

function GaugeBar({ pct, color }) {
  return (
    <div style={{ height:5, borderRadius:3, background:'var(--ad-track)', overflow:'hidden', marginTop:3 }}>
      <div style={{ height:'100%', borderRadius:3, background:color, width:`${Math.min(pct,100)}%`, transition:'width .4s' }} />
    </div>
  )
}

function SectionLabel({ children }) {
  return (
    <div style={{ fontSize:10, color:'var(--ad-sub)', fontWeight:500, letterSpacing:'.04em' }}>
      {children}
    </div>
  )
}

function DetailLink({ onClick }) {
  return (
    <div style={{ fontSize:10, color:'#2563eb', textAlign:'right', cursor:'pointer' }}
      onClick={e => { e.stopPropagation(); onClick?.() }}>
      상세 →
    </div>
  )
}

function fmtShort(dt) {
  if (!dt) return '—'
  const d = new Date(dt)
  const now = new Date()
  const isToday = d.toDateString() === now.toDateString()
  const isYesterday = new Date(now - 86400000).toDateString() === d.toDateString()
  const time = d.toLocaleTimeString('ko-KR', { hour:'2-digit', minute:'2-digit' })
  if (isToday) return `오늘 ${time}`
  if (isYesterday) return `어제 ${time}`
  return d.toLocaleDateString('ko-KR', { month:'numeric', day:'numeric' }) + ` ${time}`
}

// ── 시스템 카드들 ──────────────────────────────────────────
function CpuCard({ data }) {
  if (!data) return <Card><div style={{ fontSize:11, color:'var(--ad-sub)', textAlign:'center', padding:'16px 0' }}>데이터 없음</div></Card>
  const pct = data.pct ?? 0
  return (
    <Card>
      <CardHeader title="CPU" dot={data.status||'unknown'}
        badge={<Badge status={data.status} label={data.status==='ok'?'정상':data.status==='warning'?'주의':'오류'} />} />
      <div style={{ fontSize:22, fontWeight:500, color:'var(--ad-text)', lineHeight:1 }}>
        {pct}<span style={{ fontSize:11, color:'var(--ad-muted)' }}>%</span>
      </div>
      <div style={{ fontSize:10, color:'var(--ad-sub)', margin:'2px 0 5px' }}>
        {data.cores}코어 · load {data.load1}
      </div>
      <GaugeBar pct={pct} color="#3b82f6" />
      {data.uptime != null && (
        <div style={{ fontSize:10, color:'var(--ad-sub)', marginTop:4 }}>
          uptime {data.uptime}h
        </div>
      )}
    </Card>
  )
}

function DiskCard({ data, dbData, onDetail }) {
  const pct   = data?.pct ?? 0
  const color = pct >= 90 ? '#ef4444' : pct >= 70 ? '#f59e0b' : '#22c55e'
  const status = data?.status || 'unknown'
  return (
    <Card>
      <CardHeader title="디스크" dot={status}
        badge={<Badge status={status} label={status==='ok'?'정상':status==='warning'?'주의':'경고'} />} />
      {data ? (
        <>
          <div style={{ fontSize:22, fontWeight:500, color, lineHeight:1 }}>
            {pct}<span style={{ fontSize:11, color:'var(--ad-muted)' }}>%</span>
          </div>
          <div style={{ fontSize:10, color:'var(--ad-sub)', margin:'2px 0 5px' }}>
            {data.usedGB} / {data.totalGB} GB
          </div>
          <GaugeBar pct={pct} color={color} />
          <div style={{ fontSize:10, color:'var(--ad-sub)', marginTop:4 }}>
            여유 {data.availGB} GB
          </div>
        </>
      ) : (
        <div style={{ fontSize:11, color:'var(--ad-sub)', padding:'8px 0' }}>OS 데이터 없음</div>
      )}
      {/* postgres DB 크기 */}
      <div style={{ marginTop:6, paddingTop:6, borderTop:'0.5px solid rgba(15,23,42,0.10)' }}>
        <div style={{ display:'flex', alignItems:'center', gap:4, marginBottom:3 }}>
          <Database size={10} style={{ color:'var(--ad-sub)' }} />
          <span style={{ fontSize:10, color:'var(--ad-sub)' }}>postgres</span>
        </div>
        {dbData ? (
          <div style={{ fontSize:11, fontWeight:500, color:'#2563eb' }}>{dbData.total_pretty}</div>
        ) : (
          <div style={{ fontSize:10, color:'var(--ad-sub)' }}>—</div>
        )}
      </div>
      {onDetail && (
        <DetailLink onClick={onDetail} />
      )}
    </Card>
  )
}

function SyncCard({ logs, onDetail }) {
  const last   = logs?.[0]
  const status = last?.status || 'unknown'
  const errCnt = (logs||[]).filter(l => l.status === 'error').length
  return (
    <Card>
      <CardHeader title="ERP 동기화" dot={status}
        badge={<Badge status={status} label={status==='ok'?'정상':status==='error'?'오류':'알수없음'} />} />
      <div style={{ display:'flex', flexDirection:'column' }}>
        <RowItem label="마지막" value={fmtShort(last?.started_at||last?.created_at)} />
        <RowItem label="처리" value={last?.synced_count != null ? `${last.synced_count}건` : '—'} />
        {errCnt > 0 && <RowItem label="7일 오류" value={`${errCnt}건`} valueColor="#dc2626" />}
      </div>
      <Divider />
      <DetailLink onClick={onDetail} />
    </Card>
  )
}

function BackupCard({ logs, onDetail }) {
  const last   = logs?.[0]
  const status = last?.status || 'unknown'
  return (
    <Card>
      <CardHeader title="DB 백업" dot={status}
        badge={<Badge status={status} label={status==='ok'?'정상':status==='error'?'오류':'알수없음'} />} />
      <div style={{ display:'flex', flexDirection:'column' }}>
        <RowItem label="마지막" value={fmtShort(last?.created_at)} />
        <RowItem label="크기" value={last?.file_size ? `${(last.file_size/1024/1024).toFixed(1)} MB` : '—'} />
        <RowItem label="보관" value={`${(logs||[]).length}개`} />
      </div>
      <Divider />
      <DetailLink onClick={onDetail} />
    </Card>
  )
}

function ErrorCard({ logs, onDetail }) {
  const errCnt  = (logs||[]).filter(e => e.status==='error').length
  const warnCnt = (logs||[]).filter(e => e.status==='warning').length
  const status  = errCnt > 0 ? 'error' : warnCnt > 0 ? 'warning' : 'ok'
  const lastErr = (logs||[]).find(e => e.status==='error')
  return (
    <Card>
      <CardHeader title="오류 로그" dot={status}
        badge={<Badge status={status} label={errCnt>0?`오류 ${errCnt}`:warnCnt>0?`경고 ${warnCnt}`:'정상'} />} />
      <div style={{ display:'flex', flexDirection:'column' }}>
        <RowItem label="24h 오류" value={`${errCnt}건`}
          valueColor={errCnt>0?'#dc2626':undefined} />
        <RowItem label="24h 경고" value={`${warnCnt}건`}
          valueColor={warnCnt>0?'#d97706':undefined} />
        <RowItem label="7일 누적" value={`${(logs||[]).length}건`} />
      </div>
      <Divider />
      {lastErr ? (
        <div style={{ fontSize:10, color:'#dc2626', cursor:'pointer',
          overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}
          onClick={onDetail}>
          {lastErr.message || '오류 발생'} →
        </div>
      ) : <DetailLink onClick={onDetail} />}
    </Card>
  )
}

function ActivityBar({ data }) {
  if (!data?.length) return (
    <div style={{ textAlign:'center', color:'var(--ad-sub)', fontSize:11, padding:'12px 0' }}>
      데이터 없음
    </div>
  )
  const max = Math.max(...data.map(d => Number(d.cnt)), 1)
  return (
    <div style={{ display:'flex', alignItems:'flex-end', gap:3, height:40 }}>
      {data.map((d, i) => {
        const pct     = (Number(d.cnt) / max) * 100
        const isToday = i === data.length - 1
        return (
          <div key={i} style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', gap:2 }}>
            <div style={{ width:'100%', borderRadius:'2px 2px 0 0', minHeight:3,
              background: isToday ? 'rgba(52,211,153,0.5)' : 'rgba(96,165,250,0.3)',
              height:`${Math.max(pct,8)}%` }} />
          </div>
        )
      })}
    </div>
  )
}

// ── 메인 ──────────────────────────────────────────────────
export default function AdminDashboard({ onNavigate, onOpenMonitor }) {
  const [dash,    setDash]    = useState(null)
  const [sysRes,  setSysRes]  = useState(null)
  const [diskDb,  setDiskDb]  = useState(null)
  const [syncLog, setSyncLog] = useState([])
  const [backLog, setBackLog] = useState([])
  const [errLog,  setErrLog]  = useState([])
  const [loading, setLoading] = useState(true)
  const [lastRefresh, setLastRefresh] = useState(null)

  const load = useCallback(async () => {
    try {
      const [d, sys, dbDisk, sync, back, err] = await Promise.all([
        adminAPI.dashboard(),
        adminAPI.sysResources(),
        adminAPI.diskStats(5),
        adminAPI.erpSyncLogs(7),
        adminAPI.backupLogs(30),
        adminAPI.errorLogs(50),
      ])
      setDash(d)
      setSysRes(sys)
      setDiskDb(dbDisk || null)
      setSyncLog(Array.isArray(sync) ? sync : [])
      setBackLog(Array.isArray(back) ? back : [])
      setErrLog(Array.isArray(err)  ? err  : [])
      setLastRefresh(new Date())
    } catch(e) { console.error('[dashboard]', e) }
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])
  useEffect(() => { const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])

  const s    = dash?.system || {}
  const GRID = { display:'grid', gap:8 }

  if (loading) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:200,
      color:'var(--ad-sub)' }}>
      <Activity size={20} style={{ animation:'spin 1s linear infinite' }} />
      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
    </div>
  )

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>

      {/* 헤더 */}
      <div style={{ display:'flex', justifyContent:'flex-end', alignItems:'center', gap:8 }}>
        {lastRefresh && (
          <span style={{ fontSize:10, color:'var(--ad-sub)' }}>
            {lastRefresh.toLocaleTimeString('ko-KR')} 기준
          </span>
        )}
        <button onClick={load}
          style={{ display:'flex', alignItems:'center', gap:4, padding:'4px 10px',
            border:'0.5px solid rgba(15,23,42,0.10)', borderRadius:7,
            background:'var(--ad-card)', fontSize:10,
            color:'var(--ad-muted)', cursor:'pointer' }}>
          <RefreshCw size={10} /> 새로고침
        </button>
      </div>

      {/* ── 1행: 시스템 모니터링 (최상단) ── */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
        <SectionLabel>시스템 모니터링</SectionLabel>
        <button onClick={() => onOpenMonitor?.()}
          style={{ display:'flex', alignItems:'center', gap:5, padding:'5px 11px',
            border:'0.5px solid rgba(96,165,250,0.4)', borderRadius:7,
            background:'rgba(96,165,250,0.10)', fontSize:11, fontWeight:600,
            color:'#2563eb', cursor:'pointer' }}>
          <Activity size={12} /> 실시간 통합 모니터링
        </button>
      </div>
      <div style={{ ...GRID, gridTemplateColumns:'repeat(5,minmax(0,1fr))' }}>
        <CpuCard  data={sysRes?.cpu  ? { ...sysRes.cpu,  uptime: sysRes.uptime } : null} />
        <DiskCard data={sysRes?.disk || null} dbData={diskDb} onDetail={() => onNavigate?.('monitor')} />
        <SyncCard  logs={syncLog} onDetail={() => onNavigate?.('monitor')} />
        <BackupCard logs={backLog} onDetail={() => onNavigate?.('monitor')} />
        <ErrorCard  logs={errLog}  onDetail={() => onNavigate?.('monitor')} />
      </div>

      {/* ── 2행: 핵심 지표 ── */}
      <SectionLabel>핵심 지표</SectionLabel>
      <div style={{ ...GRID, gridTemplateColumns:'repeat(4,minmax(0,1fr))' }}>
        {/* 회원사 */}
        <Card onClick={() => onNavigate?.('tenants')}>
          <div style={{ fontSize:10, color:'var(--ad-sub)', marginBottom:4 }}>회원사</div>
          <div style={{ fontSize:22, fontWeight:500, color:'var(--ad-text)' }}>{s.active_tenants ?? '—'}</div>
          <div style={{ fontSize:10, color:'var(--ad-muted)', marginTop:2 }}>
            활성 · 비활성 {s.inactive_tenants||0}
          </div>
        </Card>
        {/* 회원 */}
        <Card onClick={() => onNavigate?.('users')}>
          <div style={{ fontSize:10, color:'var(--ad-sub)', marginBottom:4 }}>회원</div>
          <div style={{ fontSize:22, fontWeight:500, color:'var(--ad-text)' }}>{s.total_users ?? '—'}</div>
          <div style={{ display:'flex', gap:4, marginTop:5 }}>
            {Number(s.pending_users)>0 && <Badge status="warning" label={`대기 ${s.pending_users}`} />}
            {Number(s.locked_users)>0    && <Badge status="error"   label={`잠금 ${s.locked_users}`}    />}
            {Number(s.inactive_users)>0 && <Badge status="warning" label={`비활성 ${s.inactive_users}`} />}
          </div>
        </Card>
        {/* 메시지 */}
        <Card>
          <div style={{ fontSize:10, color:'var(--ad-sub)', marginBottom:4 }}>메시지</div>
          <div style={{ fontSize:22, fontWeight:500, color:'var(--ad-text)' }}>
            {Number(s.total_messages||0).toLocaleString()}
          </div>
          <div style={{ fontSize:10, color:'var(--ad-muted)', marginTop:2 }}>오늘 {s.messages_24h||0}건</div>
        </Card>
        {/* 쪽지 */}
        <Card>
          <div style={{ fontSize:10, color:'var(--ad-sub)', marginBottom:4 }}>쪽지</div>
          <div style={{ fontSize:22, fontWeight:500, color:'var(--ad-text)' }}>
            {Number(s.total_notes||0).toLocaleString()}
          </div>
          <div style={{ fontSize:10, color:'var(--ad-muted)', marginTop:2 }}>신규 {s.new_users_7d||0}명 (7일)</div>
        </Card>
      </div>

      {/* ── 3행: 회원사 현황 + 트렌드 ── */}
      <div style={{ ...GRID, gridTemplateColumns:'1fr 1fr' }}>
        {/* 회원사 현황 */}
        <Card>
          <div style={{ display:'flex', alignItems:'center', marginBottom:8 }}>
            <span style={{ fontSize:12, fontWeight:500, color:'var(--ad-text)' }}>회원사별 현황</span>
            <span style={{ fontSize:10, color:'#2563eb', marginLeft:'auto', cursor:'pointer' }}
              onClick={() => onNavigate?.('tenants')}>전체 →</span>
          </div>
          {(dash?.tenantStats||[]).slice(0,5).map((t, i) => {
            const COLORS = ['#3b82f6','#8b5cf6','#14b8a6','#f59e0b','#ef4444']
            return (
              <div key={t.id} style={{ display:'flex', alignItems:'center', gap:7, padding:'4px 0',
                borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
                <span style={{ width:6, height:6, borderRadius:'50%', background:COLORS[i%5], flexShrink:0 }} />
                <span style={{ fontSize:11, color:'var(--ad-muted)', flex:1,
                  overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {t.tenant_name}
                </span>
                <span style={{ fontSize:9, padding:'1px 5px', borderRadius:4,
                  background:'var(--ad-track)', color:'var(--ad-muted)' }}>
                  {t.user_count}명
                </span>
                <span style={{ fontSize:11, fontWeight:500, color:'var(--ad-text)', minWidth:32, textAlign:'right' }}>
                  {Number(t.msg_count||0).toLocaleString()}
                </span>
              </div>
            )
          })}
          {!dash?.tenantStats?.length && (
            <div style={{ fontSize:11, color:'var(--ad-sub)', padding:'12px 0', textAlign:'center' }}>
              데이터 없음
            </div>
          )}
        </Card>

        {/* 7일 트렌드 */}
        <Card>
          <div style={{ display:'flex', alignItems:'center', marginBottom:8 }}>
            <span style={{ fontSize:12, fontWeight:500, color:'var(--ad-text)' }}>7일 메시지 트렌드</span>
            <span style={{ fontSize:10, color:'var(--ad-sub)', marginLeft:'auto', cursor:'pointer' }}
              onClick={() => onNavigate?.('stats')}>통계 →</span>
          </div>
          <ActivityBar data={dash?.activity} />
          {dash?.activity?.length > 0 && (
            <div style={{ display:'flex', justifyContent:'space-between', marginTop:6, fontSize:10, color:'var(--ad-sub)' }}>
              <span>일평균 {Math.round(dash.activity.reduce((a,d)=>a+Number(d.cnt),0)/dash.activity.length).toLocaleString()}건</span>
            </div>
          )}
        </Card>
      </div>

      {/* ── 4행: 최근 가입 회원 ── */}
      <Card>
        <div style={{ display:'flex', alignItems:'center', marginBottom:8 }}>
          <Clock size={12} style={{ color:'var(--ad-sub)', marginRight:5 }} />
          <span style={{ fontSize:12, fontWeight:500, color:'var(--ad-text)' }}>최근 가입 회원</span>
          <span style={{ fontSize:10, color:'#2563eb', marginLeft:'auto', cursor:'pointer' }}
            onClick={() => onNavigate?.('users')}>전체 →</span>
        </div>
        {/* 헤더 */}
        <div style={{ display:'grid', gridTemplateColumns:'1.2fr 1.8fr 1.4fr 80px 70px', gap:8,
          fontSize:10, color:'var(--ad-sub)', paddingBottom:5,
          borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
          {['이름','이메일','회원사','가입일','상태'].map(h => <span key={h}>{h}</span>)}
        </div>
        {/* 행 */}
        {(dash?.recentUsers||[]).map(u => (
          <div key={u.id} style={{ display:'grid', gridTemplateColumns:'1.2fr 1.8fr 1.4fr 80px 70px', gap:8,
            fontSize:11, padding:'6px 0', borderBottom:'0.5px solid rgba(15,23,42,0.10)', alignItems:'center' }}>
            <span style={{ fontWeight:500, color:'var(--ad-text)',
              overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{u.username}</span>
            <span style={{ color:'var(--ad-muted)', overflow:'hidden',
              textOverflow:'ellipsis', whiteSpace:'nowrap', fontSize:10 }}>{u.email}</span>
            <span style={{ color:'var(--ad-muted)', overflow:'hidden',
              textOverflow:'ellipsis', whiteSpace:'nowrap', fontSize:10 }}>{u.tenant_name}</span>
            <span style={{ color:'var(--ad-sub)', fontSize:10 }}>
              {new Date(u.created_at).toLocaleDateString('ko-KR',{month:'numeric',day:'numeric'})}
            </span>
            <Badge status={u.is_approved?'ok':'warning'} label={u.is_approved?'승인':'대기'} />
          </div>
        ))}
        {!dash?.recentUsers?.length && (
          <div style={{ padding:'12px 0', textAlign:'center', fontSize:11,
            color:'var(--ad-sub)' }}>데이터 없음</div>
        )}
      </Card>
    </div>
  )
}