// 경로: client/src/pages/admin/AdminMonitor.jsx
// 수정: 2026-03-17 (2차)
// - ERP 동기화 탭에 수동 실행 패널 추가
//   · 전체 / tenant / 사번 / userId 필터 실행
//   · 실행 결과 (running/done/error) 표시
//   · 실행 후 로그 자동 새로고침
// - DB 백업 탭에 수동 실행 패널 추가
//   · 전체 백업 즉시 실행
//   · 실행 결과 표시 및 로그 자동 새로고침

import { useState, useEffect, useCallback } from 'react'
import { RefreshCw, HardDrive, Database, AlertCircle, Play, Filter, Loader } from 'lucide-react'
import { adminAPI } from '../../api/adminApi'

const S = {
  card: { background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.10)', borderRadius:10, padding:'14px 16px' },
  divh: { height:'0.5px', background:'rgba(15,23,42,0.10)', margin:'8px 0' },
  th:   { padding:'8px 12px', textAlign:'left', fontSize:10, fontWeight:500, color:'var(--ad-sub)', whiteSpace:'nowrap' },
  td:   { padding:'8px 12px', fontSize:11, color:'var(--ad-muted)' },
}

function StatusDot({ status }) {
  const c = { ok:'#22c55e', warning:'#f59e0b', error:'#ef4444', done:'#22c55e', running:'#2563eb', unknown:'var(--ad-sub)' }
  return <span style={{ width:7, height:7, borderRadius:'50%', background:c[status]||c.unknown, flexShrink:0, display:'inline-block' }} />
}
function StatusBadge({ status }) {
  const map = {
    ok:      { bg:'rgba(52,211,153,0.15)',  color:'#059669', label:'정상'    },
    done:    { bg:'rgba(52,211,153,0.15)',  color:'#059669', label:'완료'    },
    error:   { bg:'rgba(248,113,113,0.15)', color:'#dc2626', label:'오류'    },
    warning: { bg:'rgba(251,191,36,0.15)',  color:'#d97706', label:'경고'    },
    running: { bg:'rgba(96,165,250,0.15)',  color:'#2563eb', label:'진행중'  },
    unknown: { bg:'rgba(15,23,42,0.10)', color:'var(--ad-muted)', label:'알수없음' },
  }
  const s = map[status] || map.unknown
  return <span style={{ fontSize:9, padding:'2px 7px', borderRadius:5, fontWeight:600, background:s.bg, color:s.color }}>{s.label}</span>
}
function fmtDate(dt) {
  if (!dt) return '—'
  return new Date(dt).toLocaleString('ko-KR', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit' })
}
function fmtBytes(bytes) {
  if (!bytes || bytes === 0) return '—'
  const b = Number(bytes)
  if (b >= 1073741824) return (b/1073741824).toFixed(2) + ' GB'
  if (b >= 1048576)    return (b/1048576).toFixed(1)    + ' MB'
  if (b >= 1024)       return (b/1024).toFixed(0)       + ' KB'
  return b + ' B'
}

const ERROR_TYPE_LABEL = {
  EMAIL_INVALID: '이메일 오류',
  NO_TENANT:     '테넌트 없음',
  DECRYPT_FAIL:  '복호화 실패',
  NO_PASSWORD:   '비밀번호 없음',
  INSERT_FAIL:   'INSERT 오류',
  UPDATE_FAIL:   'UPDATE 오류',
}

// ── postgres 디스크 탭 ────────────────────────────────────────
function DiskTab({ data, loading }) {
  if (loading) return <div style={{ padding:40, textAlign:'center', color:'var(--ad-sub)', fontSize:12 }}>조회 중...</div>
  if (!data)   return <div style={{ padding:40, textAlign:'center', color:'var(--ad-sub)', fontSize:12 }}>데이터 없음</div>
  return (
    <div style={{ padding:'12px 0' }}>
      <div style={{ padding:'0 14px 10px', borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
        <span style={{ fontSize:10, color:'var(--ad-sub)' }}>postgres 전체:</span>
        <span style={{ fontSize:13, fontWeight:600, color:'#2563eb', marginLeft:8 }}>{data.total_pretty || '—'}</span>
        <span style={{ fontSize:10, color:'var(--ad-sub)', marginLeft:6 }}>
          ({new Date(data.updated_at).toLocaleTimeString('ko-KR')} 기준)
        </span>
      </div>

      <div style={{ padding:'10px 14px 6px' }}>
        <div style={{ fontSize:10, fontWeight:600, color:'var(--ad-sub)', marginBottom:6, display:'flex', alignItems:'center', gap:5 }}>
          <Database size={10} /> DB별 크기
        </div>
        <div style={{ display:'flex', flexWrap:'wrap', gap:8 }}>
          {(data.db_list||[]).map(db => (
            <div key={db.db_name} style={{ background:'rgba(15,23,42,0.05)',
              border:'0.5px solid rgba(15,23,42,0.10)', borderRadius:7, padding:'6px 12px' }}>
              <div style={{ fontSize:10, color:'var(--ad-muted)' }}>{db.db_name}</div>
              <div style={{ fontSize:12, fontWeight:600, color:'#2563eb', marginTop:2 }}>{db.size_pretty}</div>
            </div>
          ))}
        </div>
      </div>

      <div style={{ padding:'8px 14px' }}>
        <div style={{ fontSize:10, fontWeight:600, color:'var(--ad-sub)', marginBottom:6, display:'flex', alignItems:'center', gap:5 }}>
          <HardDrive size={10} /> 테이블별 크기 (상위 {(data.table_list||[]).length}개)
        </div>
        <div style={{ overflowX:'auto' }}>
          <table style={{ width:'100%', borderCollapse:'collapse' }}>
            <thead>
              <tr style={{ background:'rgba(15,23,42,0.03)', borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
                {['테이블명','전체','테이블','인덱스','예상 행수'].map(h => <th key={h} style={S.th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {(data.table_list||[]).map((t, i) => {
                const pct = data.total_bytes > 0 ? Math.round(t.total_bytes / data.total_bytes * 100) : 0
                return (
                  <tr key={i} style={{ borderBottom:'0.5px solid rgba(15,23,42,0.06)' }}>
                    <td style={{ ...S.td, color:'var(--ad-text)' }}>{t.table_name}</td>
                    <td style={{ ...S.td, color:'#2563eb' }}>
                      {t.total_pretty}
                      <span style={{ fontSize:9, color:'var(--ad-sub)', marginLeft:4 }}>{pct}%</span>
                    </td>
                    <td style={S.td}>{fmtBytes(t.table_bytes)}</td>
                    <td style={S.td}>{fmtBytes(t.index_bytes)}</td>
                    <td style={{ ...S.td, color:'var(--ad-sub)' }}>
                      {Number(t.row_estimate) > 0 ? Number(t.row_estimate).toLocaleString() : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ── ERP 동기화 탭 (드릴다운 포함) ────────────────────────────
// ── ERP 수동 실행 패널 ───────────────────────────────────────
function ErpRunPanel({ onDone }) {
  const [mode,    setMode]    = useState('all')   // all | tenant | empno | userid
  const [input,   setInput]   = useState('')
  const [running, setRunning] = useState(false)
  const [result,  setResult]  = useState(null)

  const MODE_LABELS = {
    all:    { label: '전체',         placeholder: '' },
    tenant: { label: 'Tenant ID',   placeholder: 'KFS,DEMO (쉼표 구분)' },
    empno:  { label: '사번',         placeholder: '10234,10235 (쉼표 구분)' },
    userid: { label: 'User ID',     placeholder: 'uuid-... (쉼표 구분)' },
  }

  const run = async () => {
    setRunning(true); setResult(null)
    try {
      let res
      if (mode === 'all') {
        res = await adminAPI.erpSyncRun()
      } else {
        const items = input.split(',').map(s => s.trim()).filter(Boolean)
        if (!items.length) { setResult({ ok: false, reason: '값을 입력해주세요' }); setRunning(false); return }
        if (mode === 'tenant') res = await adminAPI.erpSyncRunTenant(items)
        if (mode === 'empno')  res = await adminAPI.erpSyncRunEmpno(items)
        if (mode === 'userid') res = await adminAPI.erpSyncRunUserId(items)
      }
      setResult(res)
      if (res?.ok) setTimeout(() => onDone?.(), 2000)
    } catch(e) {
      setResult({ ok: false, reason: e.message })
    }
    setRunning(false)
  }

  return (
    <div style={{ padding: '12px 14px', borderBottom: '0.5px solid rgba(15,23,42,0.10)',
      background: 'rgba(15,23,42,0.03)' }}>
      <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8 }}>
        <Play size={11} style={{ color:'#2563eb' }} />
        <span style={{ fontSize:11, fontWeight:600, color:'var(--ad-text)' }}>수동 실행</span>
      </div>
      <div style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' }}>
        {/* 모드 선택 */}
        {Object.entries(MODE_LABELS).map(([k, v]) => (
          <button key={k} onClick={() => { setMode(k); setInput(''); setResult(null) }}
            style={{ padding:'4px 10px', fontSize:10, fontWeight:600, borderRadius:6, cursor:'pointer',
              border: `0.5px solid ${mode===k ? '#2563eb' : 'rgba(15,23,42,0.12)'}`,
              background: mode===k ? 'rgba(96,165,250,0.12)' : 'transparent',
              color: mode===k ? '#2563eb' : 'var(--ad-sub)' }}>
            {v.label}
          </button>
        ))}

        {/* 입력창 (전체 모드 제외) */}
        {mode !== 'all' && (
          <input value={input} onChange={e => setInput(e.target.value)}
            placeholder={MODE_LABELS[mode].placeholder}
            style={{ flex:1, minWidth:180, padding:'4px 10px', fontSize:11,
              background:'var(--ad-card)', border:'0.5px solid rgba(15,23,42,0.12)',
              borderRadius:6, color:'var(--ad-text)', outline:'none' }} />
        )}

        {/* 실행 버튼 */}
        <button onClick={run} disabled={running}
          style={{ display:'flex', alignItems:'center', gap:4, padding:'5px 12px',
            fontSize:11, fontWeight:600, borderRadius:6, cursor: running ? 'default' : 'pointer',
            background: running ? 'rgba(96,165,250,0.08)' : 'rgba(96,165,250,0.15)',
            border:'0.5px solid rgba(96,165,250,0.3)', color:'#2563eb',
            opacity: running ? 0.7 : 1 }}>
          {running
            ? <><Loader size={11} style={{ animation:'spin 1s linear infinite' }} /> 실행 중...</>
            : <><Play size={11} /> 실행</>}
        </button>
      </div>

      {/* 결과 */}
      {result && (
        <div style={{ marginTop:6, fontSize:10, padding:'5px 8px', borderRadius:5,
          background: result.ok ? 'rgba(52,211,153,0.1)' : 'rgba(248,113,113,0.1)',
          border: `0.5px solid ${result.ok ? 'rgba(52,211,153,0.25)' : 'rgba(248,113,113,0.25)'}`,
          color: result.ok ? '#059669' : '#dc2626' }}>
          {result.ok ? `✓ ${result.message || '동기화 시작됨 — 로그를 확인해주세요'}` : `✗ ${result.reason || result.error || '실패'}`}
        </div>
      )}
    </div>
  )
}

// ── DB 백업 수동 실행 패널 ───────────────────────────────────
function BackupRunPanel({ onDone }) {
  const [running, setRunning] = useState(false)
  const [result,  setResult]  = useState(null)

  const run = async () => {
    setRunning(true); setResult(null)
    try {
      const res = await adminAPI.backupRun()
      setResult(res)
      if (res?.ok) setTimeout(() => onDone?.(), 3000)
    } catch(e) {
      setResult({ ok: false, reason: e.message })
    }
    setRunning(false)
  }

  return (
    <div style={{ padding: '12px 14px', borderBottom: '0.5px solid rgba(15,23,42,0.10)',
      background: 'rgba(15,23,42,0.03)' }}>
      <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8 }}>
        <Play size={11} style={{ color:'#2563eb' }} />
        <span style={{ fontSize:11, fontWeight:600, color:'var(--ad-text)' }}>수동 실행</span>
      </div>
      <div style={{ display:'flex', alignItems:'center', gap:6 }}>
        <span style={{ fontSize:10, color:'var(--ad-muted)' }}>즉시 전체 백업을 실행합니다.</span>
        <button onClick={run} disabled={running}
          style={{ display:'flex', alignItems:'center', gap:4, padding:'5px 12px',
            fontSize:11, fontWeight:600, borderRadius:6, cursor: running ? 'default' : 'pointer',
            background: running ? 'rgba(96,165,250,0.08)' : 'rgba(96,165,250,0.15)',
            border:'0.5px solid rgba(96,165,250,0.3)', color:'#2563eb',
            opacity: running ? 0.7 : 1 }}>
          {running
            ? <><Loader size={11} style={{ animation:'spin 1s linear infinite' }} /> 실행 중...</>
            : <><Play size={11} /> 실행</>}
        </button>
      </div>
      {result && (
        <div style={{ marginTop:6, fontSize:10, padding:'5px 8px', borderRadius:5,
          background: result.ok ? 'rgba(52,211,153,0.1)' : 'rgba(248,113,113,0.1)',
          border: `0.5px solid ${result.ok ? 'rgba(52,211,153,0.25)' : 'rgba(248,113,113,0.25)'}`,
          color: result.ok ? '#059669' : '#dc2626' }}>
          {result.ok ? `✓ ${result.message || '백업이 시작되었습니다'}` : `✗ ${result.reason || result.error || '실패'}`}
        </div>
      )}
    </div>
  )
}

function SyncTab({ logs, errorDetail, errorDetailLoading, onLoadErrors, onRefresh }) {
  return (
    <div>
      <ErpRunPanel onDone={onRefresh} />
      <div style={{ overflowX:'auto' }}>
      <table style={{ width:'100%', borderCollapse:'collapse' }}>
        <thead>
          <tr style={{ background:'rgba(15,23,42,0.03)', borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
            {['ID','상태','시작일시','처리건수','오류 유저','완료일시'].map(h => <th key={h} style={S.th}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {logs.length === 0 ? (
            <tr><td colSpan={6} style={{ padding:32, textAlign:'center', color:'var(--ad-sub)', fontSize:12 }}>동기화 로그가 없습니다</td></tr>
          ) : logs.map((log, i) => {
            const errUsr    = log.error_user_count || 0
            const isSelected = errorDetail?.syncId === log.id
            return (
              <React.Fragment key={i}>
                <tr onClick={() => errUsr > 0 ? onLoadErrors(log.id) : null}
                  style={{
                    borderBottom:'0.5px solid rgba(15,23,42,0.06)',
                    background: isSelected ? 'rgba(96,165,250,0.06)' : log.status==='error' ? 'rgba(248,113,113,0.04)' : 'transparent',
                    cursor: errUsr > 0 ? 'pointer' : 'default',
                  }}>
                  <td style={{ ...S.td, color:'var(--ad-sub)', fontSize:10 }}>#{log.id}</td>
                  <td style={S.td}><StatusBadge status={log.status} /></td>
                  <td style={{ ...S.td, fontSize:10, color:'var(--ad-sub)', whiteSpace:'nowrap' }}>{fmtDate(log.started_at)}</td>
                  <td style={S.td}>{log.synced_count != null ? `${log.synced_count}건` : '—'}</td>
                  <td style={{ ...S.td, color: errUsr > 0 ? '#dc2626' : 'var(--ad-sub)' }}>
                    {errUsr > 0 ? (
                      <span style={{ display:'flex', alignItems:'center', gap:4 }}>
                        <AlertCircle size={10} />{errUsr}건
                      </span>
                    ) : '—'}
                  </td>
                  <td style={{ ...S.td, fontSize:10, color:'var(--ad-sub)', whiteSpace:'nowrap' }}>{fmtDate(log.finished_at)}</td>
                </tr>

                {isSelected && (
                  <tr>
                    <td colSpan={6} style={{ padding:0 }}>
                      <div style={{ background:'rgba(248,113,113,0.04)',
                        borderTop:'0.5px solid rgba(248,113,113,0.15)',
                        borderBottom:'0.5px solid rgba(248,113,113,0.15)' }}>
                        {errorDetailLoading ? (
                          <div style={{ padding:'12px 16px', fontSize:11, color:'var(--ad-sub)' }}>로딩 중...</div>
                        ) : (
                          <table style={{ width:'100%', borderCollapse:'collapse' }}>
                            <thead>
                              <tr style={{ background:'rgba(248,113,113,0.06)' }}>
                                {['오류유형','사번','이메일','회사','오류 메시지','발생일시'].map(h => (
                                  <th key={h} style={{ ...S.th, fontSize:9, color:'#dc2626' }}>{h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {(errorDetail?.rows || []).length === 0 ? (
                                <tr><td colSpan={6} style={{ padding:'10px 14px', fontSize:11, color:'var(--ad-sub)' }}>오류 데이터 없음</td></tr>
                              ) : (errorDetail?.rows || []).map((e, ei) => (
                                <tr key={ei} style={{ borderBottom:'0.5px solid rgba(15,23,42,0.05)' }}>
                                  <td style={{ ...S.td, padding:'6px 12px' }}>
                                    <span style={{ fontSize:9, padding:'1px 6px', borderRadius:4,
                                      background:'rgba(248,113,113,0.15)', color:'#dc2626' }}>
                                      {ERROR_TYPE_LABEL[e.error_type] || e.error_type}
                                    </span>
                                  </td>
                                  <td style={{ ...S.td, padding:'6px 12px', fontSize:10, color:'var(--ad-sub)' }}>{e.emp_no || '—'}</td>
                                  <td style={{ ...S.td, padding:'6px 12px', fontSize:10 }}>{e.email || '—'}</td>
                                  <td style={{ ...S.td, padding:'6px 12px', fontSize:10, color:'var(--ad-sub)' }}>{e.company_nm || '—'}</td>
                                  <td style={{ ...S.td, padding:'6px 12px', fontSize:10, color:'#dc2626' }}>{e.error_msg || '—'}</td>
                                  <td style={{ ...S.td, padding:'6px 12px', fontSize:9, color:'var(--ad-sub)', whiteSpace:'nowrap' }}>{fmtDate(e.created_at)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            )
          })}
        </tbody>
      </table>
      </div>
    </div>
  )
}

function SummaryCard({ title, dot, badge, rows }) {
  return (
    <div style={S.card}>
      <div style={{ display:'flex', alignItems:'center', gap:5, marginBottom:8 }}>
        <StatusDot status={dot} />
        <span style={{ fontSize:12, fontWeight:500, color:'var(--ad-text)', flex:1 }}>{title}</span>
        {badge}
      </div>
      {rows.map((r, i) => (
        <div key={i} style={{ display:'flex', alignItems:'center', padding:'4px 0',
          borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
          <span style={{ fontSize:10, color:'var(--ad-muted)', flex:1 }}>{r.label}</span>
          <span style={{ fontSize:10, fontWeight:500, color: r.color||'var(--ad-text)' }}>{r.value}</span>
        </div>
      ))}
    </div>
  )
}

import React from 'react'

export default function AdminMonitor() {
  const [syncLogs,   setSyncLogs]   = useState([])
  const [backupLogs, setBackupLogs] = useState([])
  const [errorLogs,  setErrorLogs]  = useState([])
  const [diskData,   setDiskData]   = useState(null)
  const [diskLoading, setDiskLoading] = useState(false)
  const [tab,        setTab]        = useState('sync')
  const [loading,    setLoading]    = useState(false)
  const [lastRefresh, setLastRefresh] = useState(null)
  const [errorDetail,        setErrorDetail]        = useState(null)
  const [errorDetailLoading, setErrorDetailLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [sync, back, err] = await Promise.all([
        adminAPI.erpSyncLogs(30),
        adminAPI.backupLogs(20),
        adminAPI.errorLogs(50),
      ])
      setSyncLogs(Array.isArray(sync) ? sync : [])
      setBackupLogs(Array.isArray(back) ? back : [])
      setErrorLogs(Array.isArray(err)  ? err  : [])
      setLastRefresh(new Date())
    } catch(e) { console.error('[monitor]', e) }
    setLoading(false)
  }, [])

  const loadDisk = useCallback(async () => {
    setDiskLoading(true)
    try {
      const d = await adminAPI.diskStats(15)
      setDiskData(d || null)
    } catch(e) { console.error('[disk]', e) }
    setDiskLoading(false)
  }, [])

  useEffect(() => { load() }, [load])
  useEffect(() => { const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])
  useEffect(() => {
    if (tab === 'disk' && !diskData && !diskLoading) loadDisk()
  }, [tab, diskData, diskLoading, loadDisk])

  const handleLoadErrors = useCallback(async (syncId) => {
    if (errorDetail?.syncId === syncId) { setErrorDetail(null); return }
    setErrorDetailLoading(true)
    try {
      const rows = await adminAPI.erpSyncErrors({ sync_id: syncId, limit: 100 })
      setErrorDetail({ syncId, rows: Array.isArray(rows) ? rows : [] })
    } catch(e) { console.error('[erp-errors]', e) }
    setErrorDetailLoading(false)
  }, [errorDetail])

  const lastSync      = syncLogs[0]
  const lastBackup    = backupLogs[0]
  const errCount      = errorLogs.filter(e => e.status==='error').length
  const warnCount     = errorLogs.filter(e => e.status==='warning').length
  const totalErrUsers = syncLogs.reduce((acc, l) => acc + (l.error_user_count || 0), 0)

  // 조회 그룹 — 알약 칩 (badge 는 오류 건수 등 빨간 뱃지)
  const TAB_BTN = (id, label, badge) => {
    const on = tab === id
    return (
      <button key={id} onClick={() => setTab(id)}
        style={{ height:30, padding:'0 14px', borderRadius:20, cursor:'pointer', fontSize:12, whiteSpace:'nowrap', fontFamily:'inherit',
          display:'flex', alignItems:'center', gap:6,
          background: on ? '#1d4ed8' : '#fff', color: on ? '#fff' : '#111827', border: on ? '1px solid #1d4ed8' : '1px solid #d1d5db', fontWeight: on ? 600 : 400 }}>
        {label}{badge}
      </button>
    )
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:12 }}>

      <div style={{ display:'grid', gridTemplateColumns:'repeat(4,minmax(0,1fr))', gap:10 }}>
        <SummaryCard title="ERP 동기화"
          dot={lastSync?.status==='done'||lastSync?.status==='ok' ? 'ok' : lastSync?.status||'unknown'}
          badge={<StatusBadge status={lastSync?.status==='done'?'ok':lastSync?.status||'unknown'} />}
          rows={[
            { label:'마지막 실행', value: fmtDate(lastSync?.started_at) },
            { label:'처리 건수',   value: lastSync?.synced_count != null ? `${lastSync.synced_count}건` : '—' },
            { label:'오류 유저',   value: `${totalErrUsers}건`, color: totalErrUsers > 0 ? '#dc2626' : undefined },
          ]} />
        <SummaryCard title="DB 백업"
          dot={lastBackup?.status==='ok'?'ok':lastBackup?.status||'unknown'}
          badge={<StatusBadge status={lastBackup?.status||'unknown'} />}
          rows={[
            { label:'마지막 백업', value: fmtDate(lastBackup?.created_at) },
            { label:'파일 크기',   value: lastBackup?.file_size ? `${(lastBackup.file_size/1024/1024).toFixed(1)} MB` : '—' },
            { label:'보관 개수',   value: `${backupLogs.length}개` },
          ]} />
        <SummaryCard title="오류 현황"
          dot={errCount>0?'error':warnCount>0?'warning':'ok'}
          badge={<StatusBadge status={errCount>0?'error':warnCount>0?'warning':'ok'} />}
          rows={[
            { label:'24h 오류', value:`${errCount}건`,  color: errCount>0  ? '#dc2626' : undefined },
            { label:'24h 경고', value:`${warnCount}건`, color: warnCount>0 ? '#d97706' : undefined },
            { label:'7일 누적', value:`${errorLogs.length}건` },
          ]} />
        <SummaryCard title="postgres 디스크"
          dot={diskData ? 'ok' : 'unknown'}
          badge={<StatusBadge status={diskData ? 'ok' : 'unknown'} />}
          rows={[
            { label:'전체 DB 크기', value: diskData?.total_pretty || '—', color:'#2563eb' },
            { label:'테이블 수',    value: diskData ? `${(diskData.table_list||[]).length}개` : '—' },
            { label:'기준 시각',    value: diskData ? new Date(diskData.updated_at).toLocaleTimeString('ko-KR') : '—' },
          ]} />
      </div>

      <div style={{ ...S.card, padding:0, overflow:'hidden' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center',
          borderBottom:'0.5px solid rgba(15,23,42,0.10)',
          background:'rgba(15,23,42,0.03)', padding:'0 8px' }}>
          <div style={{ display:'flex', flexWrap:'wrap', gap:8, padding:'8px 0' }}>
            {TAB_BTN('sync', 'ERP 동기화 로그',
              totalErrUsers > 0 &&
              <span style={{ fontSize:9, padding:'1px 5px', borderRadius:8,
                background:'#dc2626', color:'#fff', fontWeight:700 }}>{totalErrUsers}</span>
            )}
            {TAB_BTN('backup', 'DB 백업 로그')}
            {TAB_BTN('error', '오류 로그',
              errCount > 0 &&
              <span style={{ fontSize:9, padding:'1px 5px', borderRadius:8,
                background:'#dc2626', color:'#fff', fontWeight:700 }}>{errCount}</span>
            )}
            {TAB_BTN('disk', '디스크 상세')}
          </div>
          <div style={{ display:'flex', alignItems:'center', gap:8, paddingRight:8 }}>
            {lastRefresh && (
              <span style={{ fontSize:10, color:'var(--ad-sub)' }}>
                {lastRefresh.toLocaleTimeString('ko-KR')} 기준
              </span>
            )}
            <button onClick={tab === 'disk' ? loadDisk : load}
              disabled={loading || diskLoading}
              style={{ display:'flex', alignItems:'center', gap:4, padding:'5px 10px',
                border:'0.5px solid rgba(15,23,42,0.12)', borderRadius:7,
                background:'var(--ad-card)', color:'var(--ad-muted)', fontSize:10, cursor:'pointer' }}>
              <RefreshCw size={11} style={{ animation: (loading||diskLoading) ? 'spin 1s linear infinite' : 'none' }} />
              새로고침
            </button>
          </div>
        </div>

        {tab === 'sync' && (
          <SyncTab
            logs={syncLogs}
            errorDetail={errorDetail}
            errorDetailLoading={errorDetailLoading}
            onLoadErrors={handleLoadErrors}
            onRefresh={load}
          />
        )}

        {tab === 'backup' && (
          <div style={{ overflowX:'auto' }}>
            <BackupRunPanel onDone={load} />
            <table style={{ width:'100%', borderCollapse:'collapse' }}>
              <thead>
                <tr style={{ background:'rgba(15,23,42,0.03)', borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
                  {['상태','일시','파일명','파일크기'].map(h => <th key={h} style={S.th}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {backupLogs.length === 0 ? (
                  <tr><td colSpan={4} style={{ padding:32, textAlign:'center', color:'var(--ad-sub)', fontSize:12 }}>백업 로그가 없습니다</td></tr>
                ) : backupLogs.map((log, i) => (
                  <tr key={i} style={{ borderBottom:'0.5px solid rgba(15,23,42,0.06)',
                    background: log.status==='error' ? 'rgba(248,113,113,0.04)' : 'transparent' }}>
                    <td style={S.td}><StatusBadge status={log.status} /></td>
                    <td style={{ ...S.td, fontSize:10, color:'var(--ad-sub)', whiteSpace:'nowrap' }}>{fmtDate(log.created_at)}</td>
                    <td style={S.td}>{log.file_name || '—'}</td>
                    <td style={S.td}>{log.file_size ? `${(log.file_size/1024/1024).toFixed(1)} MB` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'error' && (
          <div style={{ overflowX:'auto' }}>
            <table style={{ width:'100%', borderCollapse:'collapse' }}>
              <thead>
                <tr style={{ background:'rgba(15,23,42,0.03)', borderBottom:'0.5px solid rgba(15,23,42,0.10)' }}>
                  {['소스','상태','일시','내용'].map(h => <th key={h} style={S.th}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {errorLogs.length === 0 ? (
                  <tr><td colSpan={4} style={{ padding:32, textAlign:'center', color:'#059669', fontSize:12 }}>✓ 오류 로그가 없습니다</td></tr>
                ) : errorLogs.map((log, i) => (
                  <tr key={i} style={{ borderBottom:'0.5px solid rgba(15,23,42,0.06)',
                    background: log.status==='error' ? 'rgba(248,113,113,0.04)' : 'transparent' }}>
                    <td style={S.td}>
                      <span style={{ fontSize:9, padding:'1px 6px', borderRadius:4,
                        background:'rgba(15,23,42,0.10)', color:'var(--ad-muted)' }}>
                        {log.source === 'erp_sync' ? 'ERP' : 'BACKUP'}
                      </span>
                    </td>
                    <td style={S.td}><StatusBadge status={log.status} /></td>
                    <td style={{ ...S.td, fontSize:10, color:'var(--ad-sub)', whiteSpace:'nowrap' }}>{fmtDate(log.created_at)}</td>
                    <td style={{ ...S.td, color: log.status==='error' ? '#dc2626' : '#d97706' }}>{log.message || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'disk' && (
          <DiskTab data={diskData} loading={diskLoading} />
        )}
      </div>
      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
    </div>
  )
}