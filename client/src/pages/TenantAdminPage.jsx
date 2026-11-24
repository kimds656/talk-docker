// 경로: client/src/pages/TenantAdminPage.jsx
// [NEW 2026-11-24] 고객사(ERP 회원사) 관리자 화면
//   진입: 일반 로그인 → 채팅 화면 '관리자 화면' 링크 → 비밀번호 재확인 → 이 화면
//   원칙: 인사정보(입사/퇴사/이름/이메일/비밀번호)는 ERP 기준 — 조회만.
//         톡 사용 설정(잠금 해제, 강제 로그아웃, 외부공개, 파트너 연결, 담당자)만 변경.
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  LayoutDashboard, Users, RefreshCcw, Handshake, Building2, UserCog,
  Menu, X, ChevronRight, Shield, LogOut, Search, Lock, Unlock, Power, ArrowLeft, Archive,
} from 'lucide-react'
import { tenantAdminAPI, taSession, TA_SESSION_EVENT } from '../api/tenantAdminApi'
import HistoryView, { HistoryOptions } from './tenantAdmin/HistoryView'   // [NEW 2026-11-24] 퇴사자 이력

// 관리자 세션 사용자(워터마크·하단 표시) — 새로고침 후에도 유지 (탭 단위)
const TA_USER_KEY = 'at_ta_user'
const readTaUser = () => { try { return JSON.parse(sessionStorage.getItem(TA_USER_KEY) || 'null') } catch { return null } }

// ── 공통 ────────────────────────────────────────────────────────
const C = {
  bg: '#070d1a', side: '#0b1424', card: '#0d1829', line: 'rgba(255,255,255,0.07)',
  text: '#e2e8f4', sub: '#7a8aaa', dim: '#4a5a7a', accent: '#60a5fa',
  green: '#34d399', red: '#f87171', amber: '#fbbf24',
}
const card = { background: C.card, border: `0.5px solid ${C.line}`, borderRadius: 10 }
const fmt  = (v) => v ? new Date(v).toLocaleString('ko-KR', { year:'2-digit', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '—'
const fmtD = (v) => v ? new Date(v).toLocaleDateString('ko-KR', { year:'2-digit', month:'2-digit', day:'2-digit' }) : '—'

function Switch({ on, disabled, onChange, title }) {
  return (
    <button type="button" role="switch" aria-checked={on} title={title} disabled={disabled}
      onClick={() => !disabled && onChange(!on)}
      style={{ width: 36, height: 20, borderRadius: 10, border: 'none', padding: 2, position: 'relative',
        background: on ? '#2563eb' : 'rgba(255,255,255,0.12)', cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1, transition: 'background .15s', flexShrink: 0 }}>
      <span style={{ display: 'block', width: 16, height: 16, borderRadius: 8, background: '#fff',
        transform: `translateX(${on ? 16 : 0}px)`, transition: 'transform .15s' }} />
    </button>
  )
}
function Pill({ color, children }) {
  return <span style={{ fontSize: 10, padding: '2px 7px', borderRadius: 5, fontWeight: 600,
    background: `${color}22`, color, whiteSpace: 'nowrap' }}>{children}</span>
}
function Btn({ color = C.accent, onClick, disabled, children, title }) {
  return (
    <button onClick={onClick} disabled={disabled} title={title}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 9px', borderRadius: 7,
        border: `0.5px solid ${color}55`, background: `${color}14`, color, fontSize: 11, fontWeight: 600,
        cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1, fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
      {children}
    </button>
  )
}
function Notice({ children, color = C.sub }) {
  return <div style={{ ...card, padding: '10px 14px', fontSize: 12, color, lineHeight: 1.6 }}>{children}</div>
}
function Table({ head, children, empty }) {
  return (
    <div style={{ ...card, overflow: 'hidden' }}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr style={{ background: 'rgba(255,255,255,0.03)', borderBottom: `0.5px solid ${C.line}` }}>
              {head.map((h, i) => <th key={i} style={{ padding: '9px 12px', textAlign: 'left', fontSize: 10, fontWeight: 500, color: C.dim, whiteSpace: 'nowrap' }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
        {empty && <div style={{ padding: 28, textAlign: 'center', color: C.dim, fontSize: 12 }}>{empty}</div>}
      </div>
    </div>
  )
}
const td = { padding: '9px 12px', borderBottom: '0.5px solid rgba(255,255,255,0.05)', color: C.text, verticalAlign: 'middle' }

function Pager({ page, limit, total, onPage }) {
  const last = Math.max(Math.ceil(total / limit), 1)
  if (last <= 1) return null
  return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10, fontSize: 12, color: C.sub }}>
      <Btn disabled={page <= 1} onClick={() => onPage(page - 1)}>이전</Btn>
      {page} / {last}
      <Btn disabled={page >= last} onClick={() => onPage(page + 1)}>다음</Btn>
    </div>
  )
}

// ── 1. 대시보드 ────────────────────────────────────────────────
function Dashboard({ go }) {
  const [d, setD] = useState(null)
  useEffect(() => { tenantAdminAPI.dashboard().then(setD).catch(() => {}) }, [])
  if (!d) return <div style={{ color: C.dim, fontSize: 12 }}>불러오는 중…</div>
  const m = d.members
  const tiles = [
    { label: '전체 구성원', v: m.total, c: C.accent, to: ['members', 'all'] },
    { label: '재직(사용 중)', v: m.active, c: C.green, to: ['members', 'active'] },
    { label: '퇴사(비활성)', v: m.inactive, c: C.dim, to: ['members', 'inactive'] },
    { label: '잠긴 계정', v: m.locked, c: m.locked ? C.red : C.dim, to: ['members', 'locked'] },
    { label: '오늘 접속', v: m.today_login, c: C.accent },
    { label: '최근 7일 접속', v: m.week_login, c: C.accent },
    { label: '30일 이상 미접속', v: m.dormant30, c: m.dormant30 ? C.amber : C.dim, to: ['members', 'dormant'] },
    { label: '최근 30일 입사 반영', v: d.newHires30, c: C.accent, to: ['hr'] },
  ]
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 10 }}>
        {tiles.map(t => (
          <button key={t.label} onClick={() => t.to && go(...t.to)} disabled={!t.to}
            style={{ ...card, padding: '12px 14px', textAlign: 'left', cursor: t.to ? 'pointer' : 'default', fontFamily: 'inherit' }}>
            <div style={{ fontSize: 10, color: C.dim, marginBottom: 4 }}>{t.label}</div>
            <div style={{ fontSize: 22, fontWeight: 600, color: t.c }}>{t.v}</div>
          </button>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
        <div style={{ ...card, padding: 14 }}>
          <div style={{ fontSize: 11, color: C.sub, marginBottom: 8, fontWeight: 700 }}>회사 설정</div>
          <div style={{ fontSize: 12, color: C.text, display: 'flex', justifyContent: 'space-between' }}>
            외부공개 {d.tenant.isExternalVisible ? <Pill color={C.green}>공개</Pill> : <Pill color={C.dim}>비공개</Pill>}
          </div>
          <div style={{ fontSize: 12, color: C.text, display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
            외부공개 구성원 <span>{m.external_visible}명</span>
          </div>
        </div>
        <div style={{ ...card, padding: 14 }}>
          <div style={{ fontSize: 11, color: C.sub, marginBottom: 8, fontWeight: 700 }}>ERP 인사 동기화</div>
          <div style={{ fontSize: 12, color: C.text, display: 'flex', justifyContent: 'space-between' }}>
            마지막 동기화 <span>{fmt(d.lastSync?.finished_at || d.lastSync?.started_at)}</span>
          </div>
          <div style={{ fontSize: 12, color: C.text, display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
            상태 <span>{d.lastSync?.status || '—'}</span>
          </div>
        </div>
        <div style={{ ...card, padding: 14 }}>
          <div style={{ fontSize: 11, color: C.sub, marginBottom: 8, fontWeight: 700 }}>협업 / 관리</div>
          <div style={{ fontSize: 12, color: C.text, display: 'flex', justifyContent: 'space-between' }}>
            초대한 협력사 <span>{d.partners}명</span>
          </div>
          <div style={{ fontSize: 12, color: C.text, display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
            톡 담당자 <span>{d.admins}명</span>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── 2. 구성원 ──────────────────────────────────────────────────
const STATUS_TABS = [
  ['all', '전체'], ['active', '재직'], ['inactive', '퇴사(비활성)'], ['locked', '잠김'], ['dormant', '30일 미접속'],
]
function Members({ initialStatus, toast }) {
  const [status, setStatus] = useState(initialStatus || 'all')
  const [q, setQ] = useState(''), [qApplied, setQApplied] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(null)

  const load = useCallback(() => {
    tenantAdminAPI.users({ status, q: qApplied, page, limit: 50 }).then(setData).catch(e => toast(e.message, true))
  }, [status, qApplied, page])
  useEffect(() => { load() }, [load])
  useEffect(() => { setStatus(initialStatus || 'all'); setPage(1) }, [initialStatus])

  const act = async (key, fn, okMsg) => {
    setBusy(key)
    try { await fn(); toast(okMsg); load() } catch (e) { toast(e.message, true) } finally { setBusy(null) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Notice>입사·퇴사·이름·이메일·비밀번호는 <b style={{ color: C.text }}>ERP 인사정보 기준</b>으로 자동 반영되며 여기서는 변경할 수 없습니다.
        비밀번호는 ERP에서 변경하면 다음 동기화 때 반영됩니다.</Notice>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {STATUS_TABS.map(([k, l]) => (
          <button key={k} onClick={() => { setStatus(k); setPage(1) }}
            style={{ padding: '5px 11px', borderRadius: 7, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
              border: `0.5px solid ${status === k ? '#2563eb' : C.line}`,
              background: status === k ? 'rgba(37,99,235,0.18)' : 'transparent', color: status === k ? '#93c5fd' : C.sub }}>{l}</button>
        ))}
        <form onSubmit={e => { e.preventDefault(); setQApplied(q.trim()); setPage(1) }} style={{ position: 'relative', marginLeft: 'auto', minWidth: 220, flex: '0 1 280px' }}>
          <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: C.dim }} />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="이름·이메일·사번 검색 후 Enter"
            style={{ width: '100%', padding: '7px 10px 7px 30px', background: C.card, border: `0.5px solid ${C.line}`,
              borderRadius: 8, color: C.text, fontSize: 12, outline: 'none', boxSizing: 'border-box' }} />
        </form>
      </div>
      <div style={{ fontSize: 11, color: C.dim }}>총 {data?.total ?? 0}명</div>
      <Table head={['이름', '사번', '이메일', '상태', '마지막 로그인', '외부공개', '조치']}
        empty={data && data.users.length === 0 ? '해당하는 구성원이 없습니다' : null}>
        {(data?.users || []).map(u => (
          <tr key={u.id}>
            <td style={td}>
              <span style={{ fontWeight: 600 }}>{u.name}</span>
              {u.isTenantAdmin && <span style={{ marginLeft: 6 }}><Pill color={C.accent}>담당자</Pill></span>}
              {u.isMe && <span style={{ marginLeft: 4 }}><Pill color={C.dim}>나</Pill></span>}
            </td>
            <td style={{ ...td, color: C.sub, fontFamily: 'monospace' }}>{u.empNo || '—'}</td>
            <td style={{ ...td, color: C.sub }}>{u.email}</td>
            <td style={td}>
              {!u.isActive ? <Pill color={C.dim}>{u.erpRetired ? '퇴사' : '비활성'}</Pill>
                : u.isLocked ? <Pill color={C.red}>잠김</Pill> : <Pill color={C.green}>재직</Pill>}
            </td>
            <td style={{ ...td, color: C.sub }}>{fmt(u.lastLoginAt)}</td>
            <td style={td}>
              <Switch on={u.isExternalVisible} disabled={!u.isActive || busy === 'v' + u.id}
                title="다른 회사·협력사의 주소록 검색에 노출"
                onChange={(v) => act('v' + u.id, () => tenantAdminAPI.setUserVisible(u.id, v), v ? '외부공개로 변경했습니다' : '비공개로 변경했습니다')} />
            </td>
            <td style={td}>
              <div style={{ display: 'flex', gap: 6 }}>
                {u.isActive && u.isLocked && (
                  <Btn color={C.green} disabled={busy === 'u' + u.id}
                    onClick={() => act('u' + u.id, () => tenantAdminAPI.unlock(u.id), '잠금을 해제했습니다')}>
                    <Unlock size={11} /> 잠금 해제
                  </Btn>
                )}
                {u.isActive && !u.isMe && (
                  <Btn color={C.amber} disabled={busy === 'r' + u.id}
                    onClick={() => window.confirm(`${u.name} 님을 모든 기기에서 로그아웃시킬까요?\n(분실·보안 사고 대응용)`) &&
                      act('r' + u.id, () => tenantAdminAPI.revokeTokens(u.id), '모든 기기에서 로그아웃했습니다')}>
                    <Power size={11} /> 강제 로그아웃
                  </Btn>
                )}
              </div>
            </td>
          </tr>
        ))}
      </Table>
      {data && <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />}
    </div>
  )
}

// ── 3. 인사 반영 현황 ───────────────────────────────────────────
const ISSUE = {
  no_account:            ['톡 계정 없음', C.amber, 'ERP 이메일 누락·중복 등으로 계정이 만들어지지 않았습니다. ERP 인사정보를 확인하세요.'],
  employed_but_inactive: ['재직인데 비활성', C.red, 'ERP 재직자인데 톡 계정이 비활성입니다. 시스템 관리자에게 문의하세요.'],
  retired_but_active:    ['퇴사인데 사용 중', C.red, '다음 동기화에서 비활성 처리됩니다.'],
}
function HrSync() {
  const [d, setD] = useState(null)
  useEffect(() => { tenantAdminAPI.hrSync().then(setD).catch(() => {}) }, [])
  if (!d) return <div style={{ color: C.dim, fontSize: 12 }}>불러오는 중…</div>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Notice>ERP 인사정보가 톡 계정에 자동 반영된 현황입니다. <b style={{ color: C.text }}>조회 전용</b>이며, 수정이 필요하면 ERP에서 변경하세요.</Notice>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px,1fr))', gap: 10 }}>
        {[['ERP 등록 인원', d.erp.total, C.accent], ['재직', d.erp.employed, C.green], ['퇴사', d.erp.retired, C.dim],
          ['확인 필요', d.mismatches.length, d.mismatches.length ? C.amber : C.dim]].map(([l, v, c]) => (
          <div key={l} style={{ ...card, padding: '12px 14px' }}>
            <div style={{ fontSize: 10, color: C.dim, marginBottom: 4 }}>{l}</div>
            <div style={{ fontSize: 22, fontWeight: 600, color: c }}>{v}</div>
          </div>
        ))}
      </div>

      <div style={{ fontSize: 12, fontWeight: 700, color: C.sub }}>확인 필요</div>
      <Table head={['이름', '사번', '이메일', '구분', '안내']} empty={d.mismatches.length ? null : 'ERP와 톡 계정 상태가 모두 일치합니다'}>
        {d.mismatches.map((m, i) => {
          const [label, color, help] = ISSUE[m.issue] || [m.issue, C.sub, '']
          return (
            <tr key={i}>
              <td style={td}>{m.name}</td>
              <td style={{ ...td, color: C.sub, fontFamily: 'monospace' }}>{m.empNo || '—'}</td>
              <td style={{ ...td, color: C.sub }}>{m.email || '—'}</td>
              <td style={td}><Pill color={color}>{label}</Pill></td>
              <td style={{ ...td, color: C.sub, fontSize: 11 }}>{help}</td>
            </tr>
          )
        })}
      </Table>

      <div style={{ fontSize: 12, fontWeight: 700, color: C.sub }}>최근 30일 입사 반영</div>
      <Table head={['이름', '이메일', '반영일']} empty={d.newHires.length ? null : '최근 30일 신규 반영 없음'}>
        {d.newHires.map(h => (
          <tr key={h.id}><td style={td}>{h.name}</td><td style={{ ...td, color: C.sub }}>{h.email}</td><td style={{ ...td, color: C.sub }}>{fmt(h.createdAt)}</td></tr>
        ))}
      </Table>

      <div style={{ fontSize: 12, fontWeight: 700, color: C.sub }}>동기화 오류 (최근 14일)</div>
      <Table head={['시각', '사번', '이메일', '유형', '내용']} empty={d.errors.length ? null : '오류 없음'}>
        {d.errors.map((e, i) => (
          <tr key={i}>
            <td style={{ ...td, color: C.sub }}>{fmt(e.at)}</td>
            <td style={{ ...td, fontFamily: 'monospace' }}>{e.empNo || '—'}</td>
            <td style={{ ...td, color: C.sub }}>{e.email || '—'}</td>
            <td style={td}><Pill color={C.red}>{e.type}</Pill></td>
            <td style={{ ...td, color: C.sub, fontSize: 11 }}>{e.message}</td>
          </tr>
        ))}
      </Table>

      <div style={{ fontSize: 12, fontWeight: 700, color: C.sub }}>동기화 실행 이력</div>
      <Table head={['시작', '종료', '상태']} empty={d.syncs.length ? null : '이력 없음'}>
        {d.syncs.map((s, i) => (
          <tr key={i}><td style={{ ...td, color: C.sub }}>{fmt(s.started_at)}</td><td style={{ ...td, color: C.sub }}>{fmt(s.finished_at)}</td>
            <td style={td}><Pill color={s.status === 'success' ? C.green : s.status === 'running' ? C.accent : C.red}>{s.status}</Pill></td></tr>
        ))}
      </Table>
    </div>
  )
}

// ── 4. 협력사 ──────────────────────────────────────────────────
function Partners({ toast }) {
  const [list, setList] = useState(null)
  const [busy, setBusy] = useState(null)
  const load = () => tenantAdminAPI.partners().then(setList).catch(e => toast(e.message, true))
  useEffect(() => { load() }, [])
  const unlink = async (p) => {
    if (!window.confirm(`${p.name} (${p.company}) 와의 협력 관계를 해제할까요?\n\n· 우리 회사와의 연결만 해제됩니다.\n· 파트너 계정과 다른 회사와의 관계는 유지됩니다.`)) return
    setBusy(p.id)
    try { await tenantAdminAPI.unlinkPartner(p.id); toast('협력 관계를 해제했습니다'); load() }
    catch (e) { toast(e.message, true) } finally { setBusy(null) }
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Notice>우리 회사 직원이 초대한 외부 협력사(파트너) 목록입니다.</Notice>
      <Table head={['이름', '소속', '이메일', '초대한 직원', '초대일', '마지막 로그인', '']}
        empty={list && list.length === 0 ? '초대한 협력사가 없습니다' : null}>
        {(list || []).map(p => (
          <tr key={p.id}>
            <td style={td}>{p.name} {!p.isActive && <Pill color={C.dim}>비활성</Pill>}</td>
            <td style={{ ...td, color: C.sub }}>{p.company}</td>
            <td style={{ ...td, color: C.sub }}>{p.email}</td>
            <td style={{ ...td, color: C.sub }}>{p.inviterName || '—'}</td>
            <td style={{ ...td, color: C.sub }}>{fmtD(p.invitedAt)}</td>
            <td style={{ ...td, color: C.sub }}>{fmt(p.lastLoginAt)}</td>
            <td style={td}><Btn color={C.red} disabled={busy === p.id} onClick={() => unlink(p)}>연결 해제</Btn></td>
          </tr>
        ))}
      </Table>
    </div>
  )
}

// ── 5. 회사 설정 ───────────────────────────────────────────────
function Company({ toast }) {
  const [t, setT] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { tenantAdminAPI.tenant().then(setT).catch(e => toast(e.message, true)) }, [])
  const change = async (v) => {
    const msg = v
      ? '회사 외부공개를 켤까요?\n\n다른 회사·협력사가 협업 상대를 찾을 때 우리 회사가 검색됩니다.\n(개인별 외부공개가 켜진 직원만 노출)'
      : '회사 외부공개를 끌까요?\n\n다른 회사·협력사의 검색에서 우리 회사 직원 전체가 숨겨집니다.\n(이미 열린 대화방은 유지)'
    if (!window.confirm(msg)) return
    setBusy(true)
    try { const r = await tenantAdminAPI.setTenantVisible(v); setT(p => ({ ...p, isExternalVisible: r.isExternalVisible })); toast('저장했습니다') }
    catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  if (!t) return <div style={{ color: C.dim, fontSize: 12 }}>불러오는 중…</div>
  const row = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '14px 16px', borderBottom: `0.5px solid ${C.line}` }
  return (
    <div style={{ ...card, maxWidth: 640 }}>
      <div style={row}><span style={{ fontSize: 12, color: C.sub }}>회사명</span><span style={{ fontSize: 13, fontWeight: 600 }}>{t.name}</span></div>
      <div style={row}><span style={{ fontSize: 12, color: C.sub }}>회사 코드</span><span style={{ fontSize: 12, fontFamily: 'monospace', color: C.accent }}>{t.code}</span></div>
      <div style={{ ...row, borderBottom: 'none' }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>회사 외부공개</div>
          <div style={{ fontSize: 11, color: C.dim, marginTop: 4, lineHeight: 1.6 }}>
            켜면 다른 회사·협력사가 협업 상대를 찾을 때 우리 회사가 검색됩니다.<br />
            실제 노출은 <b>회사 공개 + 개인 공개</b>가 모두 켜진 직원만 됩니다.
          </div>
        </div>
        <Switch on={t.isExternalVisible} disabled={busy} onChange={change} />
      </div>
    </div>
  )
}
function CompanyPage({ toast }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Company toast={toast} />
      <HistoryOptions toast={toast} />
    </div>
  )
}

// ── 6. 담당자 관리 (+ 작업 이력) ────────────────────────────────
const ACTION_LABEL = {
  'session.open': '관리자 화면 진입', 'user.unlock': '잠금 해제', 'user.revoke_tokens': '강제 로그아웃',
  'user.external_visible': '개인 외부공개 변경', 'tenant.external_visible': '회사 외부공개 변경',
  'partner.unlink': '협력사 연결 해제', 'admin.grant': '담당자 지정', 'admin.revoke': '담당자 해제',
  'admin.auto_revoke': '담당자 자동 해제',
  'history.request': '이력 열람 신청', 'history.approve': '이력 열람 승인', 'history.reject': '이력 열람 반려',
  'history.cancel': '이력 열람 취소', 'history.view_room': '퇴사자 대화방 열람', 'history.download': '퇴사자 첨부 다운로드',
  'settings.update': '옵션 설정 변경',
}
function describe(l) {
  const d = l.detail || {}
  if (l.action.endsWith('external_visible')) return `${d.from ? '공개' : '비공개'} → ${d.to ? '공개' : '비공개'}`
  if (l.action === 'admin.auto_revoke') return d.note || ''
  if (l.action === 'history.request') return d.reason ? `사유: ${d.reason}` : ''
  if (l.action === 'history.reject') return d.note ? `반려 사유: ${d.note}` : ''
  if (l.action === 'history.download') return d.fileName || ''
  if (l.action === 'settings.update') {
    const f = d.from || {}, t = d.to || {}, out = []
    if (f.notifyParticipants !== t.notifyParticipants) out.push(`동료 알림 ${t.notifyParticipants ? '켜짐' : '꺼짐'}`)
    if (f.retentionYears !== t.retentionYears) out.push(`보존 기간 ${t.retentionYears ? t.retentionYears + '년' : '미설정'}`)
    return out.join(', ')
  }
  return ''
}
function Admins({ toast }) {
  const [tab, setTab] = useState('admins')
  const [onlyAdmins, setOnlyAdmins] = useState(false)
  const [q, setQ] = useState(''), [qApplied, setQApplied] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(null)
  const [logs, setLogs] = useState(null)
  const [logPage, setLogPage] = useState(1)

  const load = useCallback(() => {
    tenantAdminAPI.users({ status: onlyAdmins ? 'admin' : 'active', q: qApplied, page, limit: 50 })
      .then(setData).catch(e => toast(e.message, true))
  }, [onlyAdmins, qApplied, page])
  useEffect(() => { if (tab === 'admins') load() }, [tab, load])
  useEffect(() => {
    if (tab === 'logs') tenantAdminAPI.auditLogs({ page: logPage, limit: 50 }).then(setLogs).catch(e => toast(e.message, true))
  }, [tab, logPage])

  const toggle = async (u, enabled) => {
    const msg = enabled
      ? `${u.name} 님을 톡 담당자로 지정할까요?\n\n담당자는 이 관리자 화면에 들어올 수 있고 다른 담당자를 지정·해제할 수 있습니다.`
      : `${u.name} 님의 톡 담당자 지정을 해제할까요?\n\n해제 즉시 관리자 화면 접근이 차단됩니다.`
    if (!window.confirm(msg)) return
    setBusy(u.id)
    try { await tenantAdminAPI.setAdmin(u.id, enabled); toast(enabled ? '담당자로 지정했습니다' : '담당자 지정을 해제했습니다'); load() }
    catch (e) { toast(e.message, true) } finally { setBusy(null) }
  }

  const tabBtn = (k, l) => (
    <button onClick={() => setTab(k)} style={{ padding: '7px 14px', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
      background: 'none', border: 'none', borderBottom: `2px solid ${tab === k ? '#3b82f6' : 'transparent'}`, color: tab === k ? '#93c5fd' : C.sub }}>{l}</button>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 4, borderBottom: `0.5px solid ${C.line}` }}>{tabBtn('admins', '담당자 지정')}{tabBtn('logs', '작업 이력')}</div>

      {tab === 'admins' && <>
        <Notice>
          스위치를 켜면 해당 직원이 톡 담당자(이 관리자 화면 접근)가 됩니다.<br />
          · 본인은 해제할 수 없습니다 — 다른 담당자가 해제해야 합니다. · 마지막 남은 담당자는 해제할 수 없습니다.<br />
          · 퇴사가 ERP에서 반영되면 담당자 지정이 자동으로 해제됩니다.
        </Notice>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: C.sub, cursor: 'pointer' }}>
            <Switch on={onlyAdmins} onChange={(v) => { setOnlyAdmins(v); setPage(1) }} /> 담당자만 보기
          </label>
          <form onSubmit={e => { e.preventDefault(); setQApplied(q.trim()); setPage(1) }} style={{ position: 'relative', marginLeft: 'auto', minWidth: 220, flex: '0 1 280px' }}>
            <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: C.dim }} />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="이름·이메일·사번 검색 후 Enter"
              style={{ width: '100%', padding: '7px 10px 7px 30px', background: C.card, border: `0.5px solid ${C.line}`,
                borderRadius: 8, color: C.text, fontSize: 12, outline: 'none', boxSizing: 'border-box' }} />
          </form>
        </div>
        <Table head={['이름', '사번', '이메일', '지정일', '톡 담당자']}
          empty={data && data.users.length === 0 ? '해당하는 구성원이 없습니다' : null}>
          {(data?.users || []).map(u => (
            <tr key={u.id}>
              <td style={td}><span style={{ fontWeight: 600 }}>{u.name}</span>{u.isMe && <span style={{ marginLeft: 6 }}><Pill color={C.dim}>나</Pill></span>}</td>
              <td style={{ ...td, color: C.sub, fontFamily: 'monospace' }}>{u.empNo || '—'}</td>
              <td style={{ ...td, color: C.sub }}>{u.email}</td>
              <td style={{ ...td, color: C.sub }}>{u.isTenantAdmin ? fmtD(u.adminSince) : '—'}</td>
              <td style={td}>
                <Switch on={u.isTenantAdmin} disabled={busy === u.id || (u.isMe && u.isTenantAdmin) || !u.isActive}
                  title={u.isMe ? '본인은 해제할 수 없습니다' : ''} onChange={(v) => toggle(u, v)} />
              </td>
            </tr>
          ))}
        </Table>
        {data && <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />}
      </>}

      {tab === 'logs' && <>
        <Table head={['시각', '작업자', '작업', '대상', '내용', 'IP']} empty={logs && logs.logs.length === 0 ? '이력이 없습니다' : null}>
          {(logs?.logs || []).map(l => (
            <tr key={l.id}>
              <td style={{ ...td, color: C.sub, whiteSpace: 'nowrap' }}>{fmt(l.at)}</td>
              <td style={td}>{l.actor || '—'}{l.actorKind === 'system_admin' && <span style={{ marginLeft: 4 }}><Pill color={C.amber}>시스템 관리자</Pill></span>}</td>
              <td style={td}>{ACTION_LABEL[l.action] || l.action}</td>
              <td style={{ ...td, color: C.sub }}>{l.target || '—'}</td>
              <td style={{ ...td, color: C.sub, fontSize: 11 }}>{describe(l)}</td>
              <td style={{ ...td, color: C.dim, fontSize: 11, fontFamily: 'monospace' }}>{l.ip || ''}</td>
            </tr>
          ))}
        </Table>
        {logs && <Pager page={logs.page} limit={logs.limit} total={logs.total} onPage={setLogPage} />}
      </>}
    </div>
  )
}

// ── 비밀번호 재확인 ─────────────────────────────────────────────
function PasswordGate({ tenantName, reason, onOpened }) {
  const nav = useNavigate()
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault()
    if (!pw) return
    setBusy(true); setErr('')
    try {
      const r = await tenantAdminAPI.openSession(pw)
      taSession.set(r.token)
      onOpened(r)
    } catch (e2) { setErr(e2.message) } finally { setBusy(false); setPw('') }
  }
  return (
    <div style={{ minHeight: '100vh', background: C.bg, color: C.text, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
      fontFamily: "'Noto Sans KR', system-ui, sans-serif" }}>
      <form onSubmit={submit} style={{ ...card, width: '100%', maxWidth: 360, padding: 26, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 34, height: 34, borderRadius: 10, background: 'linear-gradient(135deg,#3b82f6,#2563eb)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Lock size={16} color="#fff" />
          </div>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>{tenantName || '고객사'} 관리자 화면</div>
            <div style={{ fontSize: 11, color: C.dim }}>본인 확인을 위해 비밀번호를 입력하세요</div>
          </div>
        </div>
        {reason && <div style={{ fontSize: 12, color: C.amber }}>{reason}</div>}
        <input type="password" autoFocus value={pw} onChange={e => setPw(e.target.value)} placeholder="로그인 비밀번호"
          autoComplete="current-password"
          style={{ padding: '10px 12px', background: C.side, border: `0.5px solid ${C.line}`, borderRadius: 8, color: C.text, fontSize: 13, outline: 'none' }} />
        {err && <div style={{ fontSize: 12, color: C.red }}>{err}</div>}
        <button disabled={busy || !pw} style={{ padding: 11, borderRadius: 8, border: 'none', background: pw ? '#2563eb' : 'rgba(37,99,235,0.4)',
          color: '#fff', fontSize: 13, fontWeight: 700, cursor: pw ? 'pointer' : 'not-allowed', fontFamily: 'inherit' }}>
          {busy ? '확인 중…' : '확인'}
        </button>
        <button type="button" onClick={() => nav('/chat')} style={{ background: 'none', border: 'none', color: C.sub, fontSize: 12, cursor: 'pointer' }}>
          ← 채팅으로 돌아가기
        </button>
        <div style={{ fontSize: 10, color: C.dim, lineHeight: 1.6 }}>관리자 세션은 30분 동안 사용하지 않으면 종료되며, 브라우저 탭을 닫으면 종료됩니다.</div>
      </form>
    </div>
  )
}

// ── 페이지 ─────────────────────────────────────────────────────
const NAV = [
  { id: 'dashboard', icon: LayoutDashboard, label: '대시보드',      sub: '우리 회사 현황' },
  { id: 'members',   icon: Users,           label: '구성원',        sub: '계정 상태·조치' },
  { id: 'hr',        icon: RefreshCcw,      label: '인사 반영 현황', sub: 'ERP 기준 · 조회' },
  { id: 'partners',  icon: Handshake,       label: '협력사',        sub: '초대한 파트너' },
  { id: 'history',   icon: Archive,         label: '퇴사자 이력',    sub: '열람 신청·승인' },
  { id: 'company',   icon: Building2,       label: '회사 설정',      sub: '외부공개·이력 옵션' },
  { id: 'admins',    icon: UserCog,         label: '담당자 관리',    sub: '지정·작업 이력' },
]

export default function TenantAdminPage() {
  const nav = useNavigate()
  const [phase, setPhase] = useState('checking')   // checking | denied | gate | ready
  const [tenantName, setTenantName] = useState('')
  const [me, setMe] = useState(readTaUser)
  const [reason, setReason] = useState('')
  const [page, setPage] = useState('dashboard')
  const [memberStatus, setMemberStatus] = useState('all')
  const [sideOpen, setSideOpen] = useState(false)
  const [toastMsg, setToastMsg] = useState(null)

  const toast = (msg, isErr) => { setToastMsg({ msg, isErr }); setTimeout(() => setToastMsg(null), 2600) }

  useEffect(() => {
    tenantAdminAPI.me()
      .then(r => {
        if (!r?.isTenantAdmin) { taSession.clear(); setPhase('denied'); return }
        setTenantName(r.tenantName || '')
        setPhase(taSession.get() ? 'ready' : 'gate')
      })
      .catch(() => setPhase('denied'))
  }, [])

  // 세션 만료/권한 해제 → 재확인 화면
  useEffect(() => {
    const h = (e) => {
      if (e.detail?.code === 'ta_forbidden') { setPhase('denied'); return }
      setReason('관리자 세션이 만료되었습니다. 다시 확인해 주세요.')
      setPhase('gate')
    }
    window.addEventListener(TA_SESSION_EVENT, h)
    return () => window.removeEventListener(TA_SESSION_EVENT, h)
  }, [])

  const go = (p, status) => { setPage(p); if (p === 'members') setMemberStatus(status || 'all'); setSideOpen(false) }
  const leave = () => { taSession.clear(); try { sessionStorage.removeItem(TA_USER_KEY) } catch {}; nav('/chat') }

  if (phase === 'checking') return <div style={{ minHeight: '100vh', background: C.bg }} />
  if (phase === 'denied') return (
    <div style={{ minHeight: '100vh', background: C.bg, color: C.text, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
      fontFamily: "'Noto Sans KR', system-ui, sans-serif" }}>
      <div style={{ ...card, padding: 26, maxWidth: 360, textAlign: 'center' }}>
        <Shield size={28} color={C.dim} />
        <div style={{ fontSize: 14, fontWeight: 700, margin: '10px 0 6px' }}>접근 권한이 없습니다</div>
        <div style={{ fontSize: 12, color: C.sub, lineHeight: 1.6 }}>고객사 톡 담당자로 지정된 사용자만 이용할 수 있습니다.</div>
        <button onClick={leave} style={{ marginTop: 16, padding: '9px 16px', borderRadius: 8, border: `0.5px solid ${C.line}`, background: 'transparent', color: C.sub, cursor: 'pointer' }}>
          채팅으로 돌아가기
        </button>
      </div>
    </div>
  )
  if (phase === 'gate') return (
    <PasswordGate tenantName={tenantName} reason={reason}
      onOpened={(r) => {
        try { sessionStorage.setItem(TA_USER_KEY, JSON.stringify(r.user)) } catch {}
        setMe(r.user); setTenantName(r.tenant?.name || tenantName); setReason(''); setPhase('ready')
      }} />
  )

  const current = NAV.find(n => n.id === page) || NAV[0]
  return (
    <div className="h-screen flex overflow-hidden" style={{ fontFamily: "'Noto Sans KR', system-ui, sans-serif", background: C.bg, color: C.text }}>
      {sideOpen && <div className="fixed inset-0 z-20 bg-black/60 md:hidden" onClick={() => setSideOpen(false)} />}
      <aside className={`fixed md:static inset-y-0 left-0 z-30 w-60 flex flex-col border-r border-white/5 transition-transform duration-200
        ${sideOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`} style={{ background: C.side }}>
        <div className="flex items-center gap-3 px-5 h-16 border-b border-white/5 flex-shrink-0">
          <div style={{ width: 32, height: 32, borderRadius: 10, background: 'linear-gradient(135deg,#3b82f6,#2563eb)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Shield size={15} color="#fff" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold truncate">{tenantName}</div>
            <div className="text-[10px] font-bold uppercase tracking-widest" style={{ color: C.accent }}>Talk Admin</div>
          </div>
          <button className="md:hidden" style={{ color: C.sub }} onClick={() => setSideOpen(false)}><X size={15} /></button>
        </div>
        <nav className="flex-1 px-3 py-4 flex flex-col gap-1 overflow-y-auto">
          {NAV.map(n => {
            const active = n.id === page
            return (
              <button key={n.id} onClick={() => go(n.id)}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all text-left"
                style={{ border: `1px solid ${active ? 'rgba(59,130,246,0.25)' : 'transparent'}`, background: active ? 'rgba(59,130,246,0.1)' : 'transparent' }}>
                <n.icon size={15} color={active ? C.accent : C.dim} />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold" style={{ color: active ? '#93c5fd' : C.sub }}>{n.label}</div>
                  <div className="text-[10px]" style={{ color: '#3a4a6a' }}>{n.sub}</div>
                </div>
                {active && <ChevronRight size={12} color={C.accent} />}
              </button>
            )
          })}
        </nav>
        <div className="p-4 border-t border-white/5 flex-shrink-0">
          {me && <div className="text-xs font-semibold truncate mb-2">{me.name} <span style={{ color: C.dim, fontWeight: 400 }}>{me.email}</span></div>}
          <button onClick={leave} className="w-full py-2 rounded-xl text-[11px] font-semibold border border-white/5 hover:bg-white/5"
            style={{ color: C.sub, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <ArrowLeft size={12} /> 채팅으로 돌아가기 <LogOut size={11} />
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="flex items-center gap-4 px-6 h-16 border-b border-white/5 flex-shrink-0" style={{ background: 'rgba(11,20,36,0.9)' }}>
          <button className="md:hidden" style={{ color: C.sub }} onClick={() => setSideOpen(true)}><Menu size={20} /></button>
          <div>
            <h1 className="text-sm font-bold">{current.label}</h1>
            <p className="text-[11px]" style={{ color: C.dim }}>{current.sub}</p>
          </div>
          <div className="ml-auto px-2.5 py-1 rounded-lg" style={{ background: 'rgba(59,130,246,0.1)', border: '1px solid rgba(59,130,246,0.2)' }}>
            <span className="text-[10px] font-bold tracking-wider" style={{ color: C.accent }}>고객사 관리자</span>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto p-4 md:p-6">
          {page === 'dashboard' && <Dashboard go={go} />}
          {page === 'members'   && <Members initialStatus={memberStatus} toast={toast} />}
          {page === 'hr'        && <HrSync />}
          {page === 'partners'  && <Partners toast={toast} />}
          {page === 'history'   && <HistoryView toast={toast} viewer={me} />}
          {page === 'company'   && <CompanyPage toast={toast} />}
          {page === 'admins'    && <Admins toast={toast} />}
        </main>
      </div>

      {toastMsg && (
        <div style={{ position: 'fixed', top: 18, right: 20, zIndex: 9999, padding: '10px 16px', borderRadius: 10,
          background: toastMsg.isErr ? '#dc2626' : '#16a34a', color: '#fff', fontSize: 13, fontWeight: 600, boxShadow: '0 4px 16px rgba(0,0,0,0.3)' }}>
          {toastMsg.msg}
        </div>
      )}
    </div>
  )
}
