// 경로: client/src/pages/TenantAdminPage.jsx
// [NEW 2026-11-24] 고객사(ERP 회원사) 관리자 화면
//   진입: 일반 로그인 → 프로필 메뉴 '관리자 화면' → 비밀번호 재확인 → 이 화면
//   원칙: 인사정보(입사/퇴사/이름/이메일/비밀번호)는 ERP 기준 — 조회만.
//         톡 사용 설정(잠금 해제, 외부공개, 파트너 연결, 담당자)만 변경.
//   디자인: assetMail 메일관리자 화면과 같은 체계(남색 사이드바 · 청회색 바탕 · 흰 카드) — ./tenantAdmin/ui.jsx
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Home, Users, RefreshCcw, Handshake, Building2, UserCog, Archive, History, Lock, Unlock,
  Menu, X, ChevronDown, Shield, ArrowLeft, Calendar, UserCheck, UserX, Moon, UserPlus, AlertTriangle, CheckCircle2,
} from 'lucide-react'
import { tenantAdminAPI, taSession, TA_SESSION_EVENT } from '../api/tenantAdminApi'
import { appConfirm } from '../components/ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업
import HistoryView, { HistoryOptions } from './tenantAdmin/HistoryView'
// 로고 타이틀 — src/assets 에 두고 import (웹 /talk/ · 앱 · 단일 파일 미리보기 모두 같은 경로로 동작, 빌드 시 해시)
import LOGO_TITLE from '../assets/brand/logo-title.png'
import {
  T, fmt, fmtD, Card, More, Kpi, Btn, Badge, Notice, Switch, FilterCard, SearchBox, Seg, Label,
  TableCard, td, tdSub, Pager, Loading, Modal, CountBadge,
} from './tenantAdmin/ui'

// 참여자 구분 표시
const MEMBER_KIND = { internal: ['사내', 'info'], partner: ['파트너', 'warn'], guest: ['비회원', 'dang'], other: ['타사', 'gray'] }
const ROOM_KIND_LABEL = { direct: '1:1 대화방', group: '그룹 대화방', partner: '파트너 참여 대화방' }
const restrictionBadge = (r) => r === 'room' ? <Badge tone="dang">사용 제한</Badge>
  : r === 'user' || r === 'self' ? <Badge tone="warn">일부 제한</Badge> : null

// 사용자별 대화방 목록 (뱃지 클릭) — 방 이름 · 참여자만, 대화 내용 없음
function UserRoomsModal({ user, kind, onClose }) {
  const [d, setD] = useState(null)
  useEffect(() => { tenantAdminAPI.userRooms(user.id, kind).then(setD).catch(() => setD({ rooms: [] })) }, [user.id, kind])
  return (
    <Modal title={`${user.name} · ${ROOM_KIND_LABEL[kind] || '대화방'}`} sub="방 이름과 참여자만 표시합니다 (대화 내용은 표시하지 않음)" onClose={onClose} width={720}>
      {!d && <Loading />}
      {d && d.rooms.length === 0 && <div style={{ color: T.mute, fontSize: 13 }}>대화방이 없습니다</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {(d?.rooms || []).map(r => (
          <div key={r.id} style={{ border: `1px solid ${T.line}`, borderRadius: 10, padding: '12px 14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <b style={{ fontSize: 13 }}>{r.title}</b>
              <Badge tone={r.type === 'group' ? 'info' : 'gray'}>{r.type === 'group' ? `그룹 ${r.members.length}명` : '1:1'}</Badge>
              {r.hasPartner && <Badge tone="warn">파트너 참여</Badge>}
              {restrictionBadge(r.restriction)}
              <span style={{ marginLeft: 'auto', fontSize: 11, color: T.mute }}>최근 {fmt(r.lastMessageAt)}</span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              {r.members.map((m, i) => {
                const [kl, kt] = MEMBER_KIND[m.kind] || MEMBER_KIND.other
                return (
                  <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 8px', borderRadius: 8,
                    background: m.isMe ? '#eaf2ff' : T.head, fontSize: 12, color: m.active ? T.text : T.mute }}>
                    {m.name}{m.isMe && ' (본인)'}<span style={{ color: T.sub }}>· {m.company}</span>
                    {m.kind !== 'internal' && <Badge tone={kt}>{kl}</Badge>}
                    {!m.active && <Badge>비활성</Badge>}
                  </span>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  )
}

// 관리자 세션 사용자(워터마크·하단 표시) — 새로고침 후에도 유지 (탭 단위)
const TA_USER_KEY = 'at_ta_user'
const readTaUser = () => { try { return JSON.parse(sessionStorage.getItem(TA_USER_KEY) || 'null') } catch { return null } }

// ── 1. 대시보드 ────────────────────────────────────────────────
function Dashboard({ go }) {
  const [d, setD] = useState(null)
  useEffect(() => { tenantAdminAPI.dashboard().then(setD).catch(() => {}) }, [])
  if (!d) return <Loading />
  const m = d.members
  const sync = d.lastSync
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
        <Kpi tone="b" icon={<Users size={18} />} label="전체 구성원" value={m.total} sub={`재직 ${m.active} · 퇴사 ${m.inactive}`} onClick={() => go('members', 'all')} />
        <Kpi tone="g" icon={<UserCheck size={18} />} label="오늘 접속" value={m.today_login} sub={`최근 7일 ${m.week_login}명`} />
        <Kpi tone="r" icon={<Lock size={18} />} label="잠긴 계정" value={m.locked} sub={m.locked ? '잠금 해제가 필요합니다' : '잠긴 계정 없음'} onClick={() => go('members', 'locked')} />
        <Kpi tone="o" icon={<Moon size={18} />} label="30일 이상 미접속" value={m.dormant30} sub="재직자 기준" onClick={() => go('members', 'dormant')} />
        <Kpi tone="p" icon={<UserPlus size={18} />} label="최근 30일 입사 반영" value={d.newHires30} sub="ERP 인사정보" onClick={() => go('hr')} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 }}>
        <Card title="ERP 인사 동기화" right={<More onClick={() => go('hr')}>인사 반영 현황</More>}>
          <Row k="마지막 동기화" v={fmt(sync?.finished_at || sync?.started_at)} />
          <Row k="상태" v={sync?.status === 'success' ? <Badge tone="ok">정상</Badge> : sync ? <Badge tone="dang">{sync.status}</Badge> : '—'} last />
        </Card>
        <Card title="회사 설정" right={<More onClick={() => go('company')}>회사 설정</More>}>
          <Row k="회사 외부공개" v={d.tenant.isExternalVisible ? <Badge tone="ok">공개</Badge> : <Badge>비공개</Badge>} />
          <Row k="외부공개 구성원" v={`${m.external_visible}명`} last />
        </Card>
        <Card title="협업 · 관리" right={<More onClick={() => go('partners')}>협력사</More>}>
          <Row k="초대한 협력사" v={`${d.partners}명`} />
          <Row k="톡 담당자" v={`${d.admins}명`} last />
        </Card>
      </div>
    </div>
  )
}
function Row({ k, v, last }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '9px 0',
      borderBottom: last ? 'none' : `1px solid ${T.lineSf}`, fontSize: 13 }}>
      <span style={{ color: T.sub }}>{k}</span><span style={{ color: T.text, fontWeight: 500 }}>{v}</span>
    </div>
  )
}

// ── 2. 구성원 ──────────────────────────────────────────────────
const STATUS_TABS = [['all', '전체'], ['active', '재직'], ['inactive', '퇴사(비활성)'], ['locked', '잠김'], ['dormant', '30일 미접속']]
// 상태 필터 — 알림 배너 형태(색·건수 표시, 클릭하면 필터)
const STATUS_BANNERS = [
  { key: 'all',      label: '전체',         icon: Users,     cnt: 'total',    c: { bg: '#eff6ff', bd: '#bfdbfe', tx: '#1e3a8a', on: '#2563eb' } },
  { key: 'active',   label: '재직',         icon: UserCheck, cnt: 'active',   c: { bg: '#ecfdf5', bd: '#a7f3d0', tx: '#065f46', on: '#059669' } },
  { key: 'inactive', label: '퇴사·비활성',  icon: UserX,     cnt: 'inactive', c: { bg: '#f3f4f6', bd: '#d1d5db', tx: '#374151', on: '#4b5563' } },
  { key: 'locked',   label: '잠김',         icon: Lock,      cnt: 'locked',   c: { bg: '#fef2f2', bd: '#fecaca', tx: '#991b1b', on: '#dc2626' } },
  { key: 'dormant',  label: '30일 미접속',  icon: Moon,      cnt: 'dormant30',c: { bg: '#fffbeb', bd: '#fcd34d', tx: '#92400e', on: '#d97706' } },
]
function StatusBanners({ status, counts, onSelect }) {
  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        {STATUS_BANNERS.map(b => {
          const on = status === b.key, Icon = b.icon
          return (
            <button key={b.key} type="button" onClick={() => onSelect(b.key)}
              style={{ textAlign: 'left', cursor: 'pointer', padding: '10px 14px', borderRadius: 10, fontFamily: T.font,
                background: b.c.bg, color: b.c.tx, border: on ? `2px solid ${b.c.on}` : `1px solid ${b.c.bd}`,
                boxShadow: on ? `0 0 0 3px ${b.c.on}22` : 'none' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 500 }}><Icon size={15} />{b.label}</div>
              <div style={{ fontSize: 22, fontWeight: 600, marginTop: 2, fontFamily: T.num }}>
                {counts ? (counts[b.cnt] ?? 0).toLocaleString() : '–'}<span style={{ fontSize: 11, fontWeight: 400, marginLeft: 3 }}>명</span>
              </div>
            </button>
          )
        })}
      </div>
      {counts?.locked > 0 && status !== 'locked' && (
        <Notice tone="dang">
          <AlertTriangle size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
          잠긴 계정이 <b>{counts.locked}명</b> 있습니다. 목록에서 잠금 해제할 수 있습니다.{' '}
          <a href="#" onClick={(e) => { e.preventDefault(); onSelect('locked') }} style={{ color: 'inherit', textDecoration: 'underline' }}>잠김만 보기</a>
        </Notice>
      )}
    </>
  )
}
function Members({ initialStatus, toast }) {
  const [status, setStatus] = useState(initialStatus || 'all')
  const [q, setQ] = useState(''), [qApplied, setQApplied] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(null)
  const [roomsOf, setRoomsOf] = useState(null)   // { user, kind } — 대화방 뱃지 팝업
  const [counts, setCounts] = useState(null)      // 상태별 인원(대시보드 API) — 배너 표시용

  const loadCounts = useCallback(() => { tenantAdminAPI.dashboard().then(d => setCounts(d.members)).catch(() => {}) }, [])
  useEffect(() => { loadCounts() }, [loadCounts])

  const load = useCallback(() => {
    tenantAdminAPI.users({ status, q: qApplied, page, limit: 50 }).then(setData).catch(e => toast(e.message, true))
  }, [status, qApplied, page])
  useEffect(() => { load() }, [load])
  useEffect(() => { setStatus(initialStatus || 'all'); setPage(1) }, [initialStatus])

  const act = async (key, fn, okMsg) => {
    setBusy(key)
    try { await fn(); toast(okMsg); load(); loadCounts() } catch (e) { toast(e.message, true) } finally { setBusy(null) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Notice>입사·퇴사·이름·이메일·비밀번호는 <b>ERP 인사정보 기준</b>으로 자동 반영되며 여기서는 변경할 수 없습니다.
        비밀번호는 ERP에서 변경하면 다음 동기화 때 반영됩니다.</Notice>
      <StatusBanners status={status} counts={counts} onSelect={(k) => { setStatus(k); setPage(1) }} />
      <FilterCard>
        <SearchBox value={q} onChange={setQ} onSubmit={() => { setQApplied(q.trim()); setPage(1) }} placeholder="이름, 이메일, 사번 검색 (Enter)" />
        <span style={{ flex: 1 }} />
        <Btn kind="primary" onClick={() => { setQApplied(q.trim()); setPage(1) }}>조회</Btn>
        <Btn onClick={() => { setQ(''); setQApplied(''); setStatus('all'); setPage(1) }}>조건 초기화</Btn>
      </FilterCard>
      <TableCard title={`총 ${data?.total ?? 0}명`}
        head={['No', '이름', '사번', '이메일', '상태', '대화방', '마지막 로그인', '외부공개', '관리']}
        empty={data && data.users.length === 0 ? '해당하는 구성원이 없습니다' : null}
        footer={data && <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />}>
        {(data?.users || []).map((u, i) => (
          <tr key={u.id}>
            <td style={{ ...tdSub, width: 44 }}>{(data.page - 1) * data.limit + i + 1}</td>
            <td style={td}>
              <span style={{ fontWeight: 600 }}>{u.name}</span>
              {u.isTenantAdmin && <span style={{ marginLeft: 6 }}><Badge tone="info">담당자</Badge></span>}
              {u.isMe && <span style={{ marginLeft: 4 }}><Badge>나</Badge></span>}
            </td>
            <td style={{ ...td, fontFamily: T.num }}>{u.empNo || '—'}</td>
            <td style={td}>{u.email}</td>
            <td style={td}>
              {!u.isActive ? <Badge>{u.erpRetired ? '퇴사' : '비활성'}</Badge>
                : u.isLocked ? <Badge tone="dang">잠김</Badge> : <Badge tone="ok">재직</Badge>}
            </td>
            <td style={td}>
              <div style={{ display: 'flex', gap: 4 }}>
                <CountBadge label="1:1" tone="b" n={u.roomCounts?.direct} title="1:1 대화방" onClick={() => setRoomsOf({ user: u, kind: 'direct' })} />
                <CountBadge label="그룹" tone="p" n={u.roomCounts?.group} title="그룹 대화방" onClick={() => setRoomsOf({ user: u, kind: 'group' })} />
                <CountBadge label="파트너" tone="o" n={u.roomCounts?.partner} title="협력사·파트너·비회원이 참여한 대화방" onClick={() => setRoomsOf({ user: u, kind: 'partner' })} />
              </div>
            </td>
            <td style={tdSub}>{fmt(u.lastLoginAt)}</td>
            <td style={td}>
              <Switch on={u.isExternalVisible} disabled={!u.isActive || busy === 'v' + u.id}
                title="다른 회사·협력사의 주소록 검색에 노출"
                onChange={(v) => act('v' + u.id, () => tenantAdminAPI.setUserVisible(u.id, v), v ? '외부공개로 변경했습니다' : '비공개로 변경했습니다')} />
            </td>
            <td style={td}>
              <div style={{ display: 'flex', gap: 6 }}>
                {u.isActive && u.isLocked && (
                  <Btn sm kind="primary" disabled={busy === 'u' + u.id}
                    onClick={() => act('u' + u.id, () => tenantAdminAPI.unlock(u.id), '잠금을 해제했습니다')}>
                    <Unlock size={12} /> 잠금 해제
                  </Btn>
                )}
              </div>
            </td>
          </tr>
        ))}
      </TableCard>
      {roomsOf && <UserRoomsModal user={roomsOf.user} kind={roomsOf.kind} onClose={() => setRoomsOf(null)} />}
    </div>
  )
}

// ── 3. 인사 반영 현황 ───────────────────────────────────────────
const ISSUE = {
  no_account:            ['톡 계정 없음', 'warn', 'ERP 이메일 누락·중복 등으로 계정이 만들어지지 않았습니다. ERP 인사정보를 확인하세요.'],
  employed_but_inactive: ['재직인데 비활성', 'dang', 'ERP 재직자인데 톡 계정이 비활성입니다. 시스템 관리자에게 문의하세요.'],
  retired_but_active:    ['퇴사인데 사용 중', 'dang', '다음 동기화에서 비활성 처리됩니다.'],
}
function HrSync() {
  const [d, setD] = useState(null)
  useEffect(() => { tenantAdminAPI.hrSync().then(setD).catch(() => {}) }, [])
  if (!d) return <Loading />
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Notice>ERP 인사정보가 톡 계정에 자동 반영된 현황입니다. <b>조회 전용</b>이며, 수정이 필요하면 ERP에서 변경하세요.</Notice>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
        <Kpi tone="b" icon={<Users size={18} />} label="ERP 등록 인원" value={d.erp.total} sub="우리 회사 기준" />
        <Kpi tone="g" icon={<UserCheck size={18} />} label="재직" value={d.erp.employed} />
        <Kpi tone="c" icon={<UserX size={18} />} label="퇴사" value={d.erp.retired} />
        <Kpi tone={d.mismatches.length ? 'r' : 'g'} icon={<AlertTriangle size={18} />} label="확인 필요" value={d.mismatches.length}
          sub={d.mismatches.length ? 'ERP 인사정보 확인' : '모두 일치'} />
      </div>
      <TableCard title="확인 필요" head={['이름', '사번', '이메일', '구분', '안내']} empty={d.mismatches.length ? null : 'ERP와 톡 계정 상태가 모두 일치합니다'}>
        {d.mismatches.map((m, i) => {
          const [label, tone, help] = ISSUE[m.issue] || [m.issue, 'gray', '']
          return (
            <tr key={i}>
              <td style={{ ...td, fontWeight: 600 }}>{m.name}</td>
              <td style={{ ...td, fontFamily: T.num }}>{m.empNo || '—'}</td>
              <td style={td}>{m.email || '—'}</td>
              <td style={td}><Badge tone={tone}>{label}</Badge></td>
              <td style={{ ...tdSub, fontSize: 12 }}>{help}</td>
            </tr>
          )
        })}
      </TableCard>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 14 }}>
        <TableCard title="최근 30일 입사 반영" head={['이름', '이메일', '반영일']} empty={d.newHires.length ? null : '최근 30일 신규 반영 없음'}>
          {d.newHires.map(h => (
            <tr key={h.id}><td style={{ ...td, fontWeight: 600 }}>{h.name}</td><td style={td}>{h.email}</td><td style={tdSub}>{fmt(h.createdAt)}</td></tr>
          ))}
        </TableCard>
        <TableCard title="동기화 실행 이력" head={['시작', '종료', '상태']} empty={d.syncs.length ? null : '이력 없음'}>
          {d.syncs.map((s, i) => (
            <tr key={i}><td style={tdSub}>{fmt(s.started_at)}</td><td style={tdSub}>{fmt(s.finished_at)}</td>
              <td style={td}><Badge tone={s.status === 'success' ? 'ok' : s.status === 'running' ? 'info' : 'dang'}>
                {s.status === 'success' ? '정상' : s.status === 'running' ? '진행 중' : '실패'}</Badge></td></tr>
          ))}
        </TableCard>
      </div>
      <TableCard title="동기화 오류 (최근 14일)" head={['시각', '사번', '이메일', '유형', '내용']} empty={d.errors.length ? null : '오류 없음'}>
        {d.errors.map((e, i) => (
          <tr key={i}>
            <td style={tdSub}>{fmt(e.at)}</td>
            <td style={{ ...td, fontFamily: T.num }}>{e.empNo || '—'}</td>
            <td style={td}>{e.email || '—'}</td>
            <td style={td}><Badge tone="dang">{e.type}</Badge></td>
            <td style={{ ...tdSub, fontSize: 12 }}>{e.message}</td>
          </tr>
        ))}
      </TableCard>
    </div>
  )
}

// ── 4. 협력사 (협력사 · 파트너 · 비회원) ─────────────────────────
//   연결 해제 → 기존 대화방 사용 제한(1:1 방 전체 / 그룹방은 그 외부인만) + 비회원 즉시 만료.
//   제한 허용(해제)은 시스템 관리자만 한다.
function PartnerContactsModal({ partner, onClose }) {
  const [d, setD] = useState(null)
  useEffect(() => { tenantAdminAPI.partnerContacts(partner.id).then(setD).catch(() => setD({ rooms: [] })) }, [partner.id])
  const emps = {}
  for (const r of (d?.rooms || [])) for (const e of r.employees) {
    emps[e.id] = emps[e.id] || { ...e, rooms: [] }
    emps[e.id].rooms.push(r)
  }
  const list = Object.values(emps)
  return (
    <Modal title={`${partner.name} 와 대화 중인 우리 직원`} sub={`${partner.company} · 방 이름과 참여 직원만 표시합니다 (대화 내용 없음)`} onClose={onClose} width={720}>
      {!d && <Loading />}
      {d && list.length === 0 && <div style={{ color: T.mute, fontSize: 13 }}>함께 있는 대화방이 없습니다</div>}
      {list.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ background: T.head }}>
            {['직원', '이메일', '함께 있는 대화방'].map(h => <th key={h} style={{ height: 34, padding: '0 10px', textAlign: 'left', fontSize: 12, fontWeight: 500, color: T.sub }}>{h}</th>)}
          </tr></thead>
          <tbody>
            {list.map(e => (
              <tr key={e.id}>
                <td style={{ ...td, fontWeight: 600 }}>{e.name}{!e.active && <span style={{ marginLeft: 4 }}><Badge>퇴사</Badge></span>}</td>
                <td style={tdSub}>{e.email}</td>
                <td style={td}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {e.rooms.map(r => (
                      <span key={r.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 8, background: T.head, fontSize: 12 }}>
                        {r.type === 'group' ? `${r.title} (${r.participants}명)` : '1:1'}
                        {restrictionBadge(r.restriction)}
                      </span>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  )
}

const PARTNER_FILTER = [['all', '전체'], ['partner', '협력사·파트너'], ['guest', '비회원'], ['restricted', '사용 제한']]
function Partners({ toast }) {
  const [list, setList] = useState(null)
  const [busy, setBusy] = useState(null)
  const [filter, setFilter] = useState('all')
  const [contactsOf, setContactsOf] = useState(null)
  const load = () => tenantAdminAPI.partners().then(setList).catch(e => toast(e.message, true))
  useEffect(() => { load() }, [])

  const unlink = async (p) => {
    const guestLine = p.kind === 'guest' ? '\n· 비회원은 즉시 사용 기간이 종료되어 더 이상 접속할 수 없습니다.' : ''
    if (!(await appConfirm({ title: '협력 관계 해제', danger: true, confirmLabel: '연결 해제',
      message: `${p.name} (${p.company}) 와의 협력 관계를 해제할까요?\n\n`
        + `· 함께 있는 대화방 ${p.rooms}개가 사용 제한됩니다.\n`
        + `  1:1 방은 양쪽 모두, 그룹방은 ${p.name}님만 메시지를 보낼 수 없습니다.\n`
        + `· 대화방과 기존 대화 내용은 삭제되지 않으며, 방 안에 안내 메시지가 표시됩니다.${guestLine}\n`
        + `· 제한 해제는 시스템 관리자에게 요청해야 합니다.` }))) return
    setBusy(p.id)
    try {
      const r = await tenantAdminAPI.unlinkPartner(p.id)
      toast(`협력 관계를 해제했습니다 (대화방 ${r?.restrictedRooms ?? 0}개 사용 제한)`); load()
    } catch (e) { toast(e.message, true) } finally { setBusy(null) }
  }

  const shown = (list || []).filter(p =>
    filter === 'all' ? true : filter === 'restricted' ? p.restricted > 0 : filter === 'guest' ? p.kind === 'guest' : p.kind !== 'guest')
  const cnt = (f) => (list || []).filter(p => f === 'all' ? true : f === 'restricted' ? p.restricted > 0 : f === 'guest' ? p.kind === 'guest' : p.kind !== 'guest').length

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Notice>
        우리 회사 직원이 초대한 협력사·파트너·비회원 목록입니다. <b>연결 해제</b> 시 함께 있는 기존 대화방은 삭제되지 않고 <b>사용 제한</b>됩니다
        (1:1 방은 양쪽 모두, 그룹방은 해당 외부인만 메시지 전송 불가). 비회원은 즉시 접속이 종료됩니다. 제한 해제는 시스템 관리자가 합니다.
      </Notice>
      <FilterCard>
        <Label>구분</Label>
        <Seg items={PARTNER_FILTER.map(([k, l]) => [k, `${l} ${cnt(k)}`])} value={filter} onChange={setFilter} />
      </FilterCard>
      <TableCard title={`총 ${shown.length}명`}
        head={['No', '이름', '구분', '소속', '초대한 직원', '대화 중인 직원', '상태', '사용 기한', '관리']}
        empty={list && shown.length === 0 ? '해당하는 외부 사용자가 없습니다' : null}>
        {shown.map((p, i) => (
          <tr key={p.id}>
            <td style={{ ...tdSub, width: 44 }}>{i + 1}</td>
            <td style={td}><span style={{ fontWeight: 600 }}>{p.name}</span><div style={{ fontSize: 11, color: T.sub }}>{p.email}</div></td>
            <td style={td}>{p.kind === 'guest' ? <Badge tone="dang">비회원</Badge> : <Badge tone="warn">파트너</Badge>}</td>
            <td style={td}>{p.company}</td>
            <td style={td}>{p.inviterName || '—'}<div style={{ fontSize: 11, color: T.mute }}>{p.invitedAt ? fmtD(p.invitedAt) : ''}</div></td>
            <td style={td}>
              <CountBadge label="직원" tone="b" n={p.employees} onClick={() => setContactsOf(p)} title="이 외부인과 대화방이 있는 우리 직원" />
              <span style={{ marginLeft: 6, fontSize: 11, color: T.sub }}>방 {p.rooms}</span>
            </td>
            <td style={td}>
              {p.restricted > 0
                ? <Badge tone="dang">사용 제한 {p.restricted}</Badge>
                : p.linked ? <Badge tone="ok">연결됨</Badge> : <Badge>연결 해제</Badge>}
              {p.kind === 'guest' && p.expired && <span style={{ marginLeft: 4 }}><Badge tone="dang">기한 만료</Badge></span>}
            </td>
            <td style={p.kind === 'guest' ? td : tdSub}>
              {p.kind !== 'guest' ? '—'
                : p.accessExpiresAt
                  ? <span style={{ color: p.expired ? '#dc2626' : T.text, fontWeight: p.expired ? 600 : 400 }}>{fmt(p.accessExpiresAt)}{p.expired ? ' (만료)' : ' 까지'}</span>
                  : <span style={{ color: T.mute }}>기록 없음</span>}
            </td>
            <td style={td}>
              {p.linked
                ? <Btn sm kind="del" disabled={busy === p.id} onClick={() => unlink(p)}>연결 해제</Btn>
                : <span style={{ fontSize: 12, color: T.mute }}>제한 해제는 시스템 관리자</span>}
            </td>
          </tr>
        ))}
      </TableCard>
      {contactsOf && <PartnerContactsModal partner={contactsOf} onClose={() => setContactsOf(null)} />}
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
    if (!(await appConfirm({ title: '회사 외부공개', message: msg, confirmLabel: v ? '켜기' : '끄기' }))) return
    setBusy(true)
    try { const r = await tenantAdminAPI.setTenantVisible(v); setT(p => ({ ...p, isExternalVisible: r.isExternalVisible })); toast('저장했습니다') }
    catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  if (!t) return <Loading />
  return (
    <Card title="회사 정보" style={{ maxWidth: 760 }}>
      <Row k="회사명" v={t.name} />
      <Row k="회사 코드" v={<span style={{ fontFamily: T.num }}>{t.code}</span>} />
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '12px 0 2px' }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: T.text }}>회사 외부공개</div>
          <div style={{ fontSize: 12, color: T.sub, marginTop: 4, lineHeight: 1.6 }}>
            켜면 다른 회사·협력사가 협업 상대를 찾을 때 우리 회사가 검색됩니다.<br />
            실제 노출은 <b>회사 공개 + 개인 공개</b>가 모두 켜진 직원만 됩니다.
          </div>
        </div>
        <Switch on={t.isExternalVisible} disabled={busy} onChange={change} />
      </div>
    </Card>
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

// ── 6. 담당자 관리 ─────────────────────────────────────────────
function Admins({ toast }) {
  const [onlyAdmins, setOnlyAdmins] = useState(false)
  const [q, setQ] = useState(''), [qApplied, setQApplied] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(null)

  const load = useCallback(() => {
    tenantAdminAPI.users({ status: onlyAdmins ? 'admin' : 'active', q: qApplied, page, limit: 50 })
      .then(setData).catch(e => toast(e.message, true))
  }, [onlyAdmins, qApplied, page])
  useEffect(() => { load() }, [load])

  const toggle = async (u, enabled) => {
    const msg = enabled
      ? `${u.name} 님을 톡 담당자로 지정할까요?\n\n담당자는 이 관리자 화면에 들어올 수 있고 다른 담당자를 지정·해제할 수 있습니다.`
      : `${u.name} 님의 톡 담당자 지정을 해제할까요?\n\n해제 즉시 관리자 화면 접근이 차단됩니다.`
    if (!(await appConfirm({ title: enabled ? '톡 담당자 지정' : '톡 담당자 해제', message: msg,
      confirmLabel: enabled ? '지정' : '해제', danger: !enabled }))) return
    setBusy(u.id)
    try { await tenantAdminAPI.setAdmin(u.id, enabled); toast(enabled ? '담당자로 지정했습니다' : '담당자 지정을 해제했습니다'); load() }
    catch (e) { toast(e.message, true) } finally { setBusy(null) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Notice>
        스위치를 켜면 해당 직원이 톡 담당자(이 관리자 화면 접근)가 됩니다.<br />
        · 본인은 해제할 수 없습니다 — 다른 담당자가 해제해야 합니다. · 마지막 남은 담당자는 해제할 수 없습니다.<br />
        · 퇴사가 ERP에서 반영되면 담당자 지정이 자동으로 해제됩니다.
      </Notice>
      <FilterCard>
        <Label>구분</Label>
        <Seg items={[['all', '재직자 전체'], ['admin', '담당자만']]} value={onlyAdmins ? 'admin' : 'all'}
          onChange={(k) => { setOnlyAdmins(k === 'admin'); setPage(1) }} />
        <SearchBox value={q} onChange={setQ} onSubmit={() => { setQApplied(q.trim()); setPage(1) }} placeholder="이름, 이메일, 사번 검색 (Enter)" />
        <span style={{ flex: 1 }} />
        <Btn kind="primary" onClick={() => { setQApplied(q.trim()); setPage(1) }}>조회</Btn>
      </FilterCard>
      <TableCard title={`총 ${data?.total ?? 0}명`} head={['No', '이름', '사번', '이메일', '지정일', '톡 담당자']}
        empty={data && data.users.length === 0 ? '해당하는 구성원이 없습니다' : null}
        footer={data && <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />}>
        {(data?.users || []).map((u, i) => (
          <tr key={u.id}>
            <td style={{ ...tdSub, width: 44 }}>{(data.page - 1) * data.limit + i + 1}</td>
            <td style={td}><span style={{ fontWeight: 600 }}>{u.name}</span>{u.isMe && <span style={{ marginLeft: 6 }}><Badge>나</Badge></span>}</td>
            <td style={{ ...td, fontFamily: T.num }}>{u.empNo || '—'}</td>
            <td style={td}>{u.email}</td>
            <td style={tdSub}>{u.isTenantAdmin ? fmtD(u.adminSince) : '—'}</td>
            <td style={td}>
              <Switch on={u.isTenantAdmin} disabled={busy === u.id || (u.isMe && u.isTenantAdmin) || !u.isActive}
                title={u.isMe ? '본인은 해제할 수 없습니다' : ''} onChange={(v) => toggle(u, v)} />
            </td>
          </tr>
        ))}
      </TableCard>
    </div>
  )
}

// ── 7. 작업 이력 ───────────────────────────────────────────────
const ACTION_LABEL = {
  'session.open': '관리자 화면 진입', 'user.unlock': '잠금 해제', 'user.revoke_tokens': '강제 로그아웃',
  'user.external_visible': '개인 외부공개 변경', 'tenant.external_visible': '회사 외부공개 변경',
  'partner.unlink': '협력사 연결 해제', 'admin.grant': '담당자 지정', 'admin.revoke': '담당자 해제',
  'admin.auto_revoke': '담당자 자동 해제',
  'history.request': '열람 요청', 'history.approve': '열람 승인', 'history.reject': '열람 반려',
  'history.cancel': '열람 요청 취소', 'history.view_room': '퇴사자 대화방 열람', 'history.download': '퇴사자 첨부 다운로드',
  'history.end': '열람 종료', 'history.expire': '열람 기간 만료',
  'partner.allow': '협력 허용(시스템 관리자)', 'guest.extend': '비회원 기한 연장',
  'settings.update': '옵션 설정 변경',
}
function describe(l) {
  const d = l.detail || {}
  if (l.action.endsWith('external_visible')) return `${d.from ? '공개' : '비공개'} → ${d.to ? '공개' : '비공개'}`
  if (l.action === 'admin.auto_revoke') return d.note || ''
  if (l.action === 'history.request') return d.reason ? `사유: ${d.reason}` : ''
  if (l.action === 'history.reject') return d.note ? `반려 사유: ${d.note}` : ''
  if (l.action === 'history.download') return d.fileName || ''
  if (l.action === 'partner.unlink') return `대화방 ${d.rooms ?? 0}개 사용 제한${d.kind === 'guest' ? ' · 비회원 접속 종료' : ''}`
  if (l.action === 'partner.allow') return `제한 해제 ${d.rooms ?? 0}개${d.restored ? ' · 연결 복원' : ''}${d.extended ? ' · 비회원 7일 연장' : ''}`
  if (l.action === 'guest.extend') return `${d.days}일 연장 (~${fmt(d.until)})`
  if (l.action === 'settings.update') {
    const f = d.from || {}, t = d.to || {}, out = []
    if (f.notifyParticipants !== t.notifyParticipants) out.push(`동료 알림 ${t.notifyParticipants ? '켜짐' : '꺼짐'}`)
    if (f.retentionYears !== t.retentionYears) out.push(`보존 기간 ${t.retentionYears ? t.retentionYears + '년' : '미설정'}`)
    return out.join(', ')
  }
  return ''
}
const LOG_GROUPS = [['', '전체'], ['user.', '계정 조치'], ['admin.', '담당자'], ['history.', '열람 관리'], ['partner.', '협력사'], ['session.', '화면 진입']]
function AuditLogs({ toast }) {
  const [group, setGroup] = useState('')
  const [page, setPage] = useState(1)
  const [logs, setLogs] = useState(null)
  useEffect(() => {
    tenantAdminAPI.auditLogs({ page, limit: 50, ...(group ? { action: group } : {}) }).then(setLogs).catch(e => toast(e.message, true))
  }, [page, group])
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <FilterCard>
        <Label>작업 구분</Label>
        <Seg items={LOG_GROUPS} value={group} onChange={(k) => { setGroup(k); setPage(1) }} />
      </FilterCard>
      <TableCard title={`총 ${logs?.total ?? 0}건`} head={['시각', '작업자', '작업', '대상', '내용', 'IP']}
        empty={logs && logs.logs.length === 0 ? '이력이 없습니다' : null}
        footer={logs && <Pager page={logs.page} limit={logs.limit} total={logs.total} onPage={setPage} />}>
        {(logs?.logs || []).map(l => (
          <tr key={l.id}>
            <td style={{ ...tdSub, whiteSpace: 'nowrap' }}>{fmt(l.at)}</td>
            <td style={td}>{l.actor || '—'}{l.actorKind === 'system_admin' && <span style={{ marginLeft: 4 }}><Badge tone="warn">시스템 관리자</Badge></span>}</td>
            <td style={{ ...td, fontWeight: 500 }}>{ACTION_LABEL[l.action] || l.action}</td>
            <td style={td}>{l.target || '—'}</td>
            <td style={{ ...tdSub, fontSize: 12 }}>{describe(l)}</td>
            <td style={{ ...tdSub, fontSize: 12, fontFamily: T.num }}>{l.ip || ''}</td>
          </tr>
        ))}
      </TableCard>
    </div>
  )
}

// ── 진입 화면 (비밀번호 재확인 / 권한 없음) ─────────────────────
// 로고 타이틀 + 역할 딱지 — 메일관리자 화면과 같은 구성(밝은 상자 안 [로고][역할]).
//   로고의 'asset' 이 짙은 회색이라 남색 사이드바 위에 바로 두면 묻힌다 → 밝은 상자에 얹는다.
function Brand({ dark }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 8,
      background: dark ? '#eef1f6' : '#f4f6fa' }}>
      <img src={LOGO_TITLE} alt="assetTalk" style={{ height: 19, width: 'auto', display: 'block' }} />
      <span style={{ fontSize: 10, fontWeight: 700, color: '#fff', background: T.primary, padding: '2px 6px', borderRadius: 4, whiteSpace: 'nowrap' }}>톡관리자</span>
    </span>
  )
}
function EntryShell({ children }) {
  return (
    <div style={{ minHeight: '100vh', background: T.canvas, color: T.text, display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: 16, fontFamily: T.font }}>
      <div style={{ width: '100%', maxWidth: 380, background: T.card, border: `1px solid ${T.line}`, borderRadius: T.radius,
        boxShadow: '0 12px 32px rgba(15,23,42,.08)', padding: 28 }}>{children}</div>
    </div>
  )
}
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
    <EntryShell>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Brand />
        <div>
          <div style={{ fontSize: 17, fontWeight: 700 }}>{tenantName || '고객사'} 관리자 화면</div>
          <div style={{ fontSize: 13, color: T.sub, marginTop: 4 }}>본인 확인을 위해 비밀번호를 입력하세요</div>
        </div>
        {reason && <Notice tone="warn">{reason}</Notice>}
        <input type="password" autoFocus value={pw} onChange={e => setPw(e.target.value)} placeholder="로그인 비밀번호"
          autoComplete="current-password"
          style={{ height: 40, padding: '0 12px', background: '#fff', border: `1px solid ${T.inLine}`, borderRadius: T.radiusCtl,
            color: T.text, fontSize: 14, outline: 'none', fontFamily: T.font }} />
        {err && <div style={{ fontSize: 12, color: '#dc2626' }}>{err}</div>}
        <button disabled={busy || !pw} style={{ height: 40, borderRadius: T.radiusCtl, border: 'none',
          background: pw ? T.primary : '#94a3b8', color: '#fff', fontSize: 14, fontWeight: 600, cursor: pw ? 'pointer' : 'not-allowed', fontFamily: T.font }}>
          {busy ? '확인 중…' : '확인'}
        </button>
        <button type="button" onClick={() => nav('/chat')} style={{ background: 'none', border: 'none', color: T.sub, fontSize: 13, cursor: 'pointer', fontFamily: T.font }}>
          ← 채팅으로 돌아가기
        </button>
        <div style={{ fontSize: 11, color: T.mute, lineHeight: 1.6, borderTop: `1px solid ${T.lineSf}`, paddingTop: 12 }}>
          관리자 세션은 30분 동안 사용하지 않으면 종료되며, 브라우저 탭을 닫으면 종료됩니다.
        </div>
      </form>
    </EntryShell>
  )
}

// ── 메뉴 (메일관리자 화면과 같은 갈래 구성) ───────────────────────
const MENU = [
  { key: 'home', solo: { id: 'dashboard', icon: Home, label: '대시보드' } },
  { key: 'people', icon: Users, title: '구성원 관리', items: [
    { id: 'members', icon: Users, label: '구성원' },
    { id: 'hr', icon: RefreshCcw, label: '인사 반영 현황' },
  ] },
  { key: 'collab', icon: Handshake, title: '협업', items: [
    { id: 'partners', icon: Handshake, label: '협력사' },
  ] },
  { key: 'rec', icon: Archive, title: '기록 · 요청', items: [
    { id: 'history', icon: Archive, label: '열람 관리' },
    { id: 'audit', icon: History, label: '작업 이력' },
  ] },
  { key: 'setup', icon: Building2, title: '설정', items: [
    { id: 'company', icon: Building2, label: '회사 설정' },
    { id: 'admins', icon: UserCog, label: '담당자 관리' },
  ] },
]
const PAGE_META = Object.fromEntries(MENU.flatMap(g => g.solo
  ? [[g.solo.id, { label: g.solo.label, crumb: '홈', icon: g.solo.icon }]]
  : g.items.map(it => [it.id, { label: it.label, crumb: g.title, icon: it.icon }])))

function Sidebar({ page, go, tenantName, me, onLeave, open, onClose }) {
  const [shut, setShut] = useState({})
  const tab = (it, solo) => {
    const on = page === it.id
    return (
      <button key={it.id} onClick={() => go(it.id)}
        style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', fontFamily: T.font,
          height: solo ? 38 : 34, padding: solo ? '0 14px' : '0 12px', margin: solo ? 0 : '1px 0', borderRadius: 8, border: 'none',
          cursor: 'pointer', fontSize: solo ? 13 : 12, fontWeight: on || solo ? 600 : 400,
          background: on ? T.navOn : 'transparent', color: on ? '#fff' : (solo ? '#fff' : T.navTx),
          boxShadow: on ? '0 2px 8px rgba(37,99,235,.28)' : 'none' }}
        onMouseEnter={e => { if (!on) e.currentTarget.style.background = T.navHov }}
        onMouseLeave={e => { if (!on) e.currentTarget.style.background = 'transparent' }}>
        {solo && <it.icon size={16} color={on ? '#fff' : T.navIcon} />}
        <span>{it.label}</span>
      </button>
    )
  }
  return (
    <aside className={`fixed md:static inset-y-0 left-0 z-30 flex flex-col transition-transform duration-200
      ${open ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`}
      style={{ width: 226, flex: '0 0 226px', background: T.navBg, fontFamily: T.font }}>
      <div style={{ padding: '14px 12px 12px', borderBottom: `1px solid ${T.navLine}` }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <Brand dark />
          <button className="md:hidden" style={{ marginLeft: 'auto', color: T.navTx, background: 'none', border: 'none' }} onClick={onClose}><X size={16} /></button>
        </div>
        <div style={{ color: '#fff', fontSize: 13, fontWeight: 700, marginTop: 12, padding: '0 4px',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tenantName}</div>
      </div>
      <nav style={{ flex: 1, overflowY: 'auto', padding: '10px 8px' }}>
        {MENU.map(g => g.solo ? (
          <div key={g.key} style={{ marginBottom: 6 }}>{tab(g.solo, true)}</div>
        ) : (
          <div key={g.key} style={{ marginBottom: 4 }}>
            <button onClick={() => setShut(s => ({ ...s, [g.key]: !s[g.key] }))}
              style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', height: 36, padding: '0 14px', border: 'none',
                background: 'none', color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: T.font }}>
              <g.icon size={15} color={T.navIcon} /><span style={{ flex: 1, textAlign: 'left' }}>{g.title}</span>
              <ChevronDown size={13} color={T.navCap} style={{ transform: shut[g.key] ? 'rotate(-90deg)' : 'none', transition: 'transform .15s' }} />
            </button>
            {!shut[g.key] && (
              <div style={{ margin: '2px 0 6px 21px', paddingLeft: 10, borderLeft: `1px solid ${T.navLine}` }}>
                {g.items.map(it => tab(it, false))}
              </div>
            )}
          </div>
        ))}
      </nav>
      <div style={{ margin: 10, padding: 12, borderRadius: 10, background: 'rgba(255,255,255,.06)', border: '1px solid rgba(255,255,255,.1)' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 10, minWidth: 0 }}>
          <b style={{ color: '#e8edf5', fontSize: 13 }}>{me?.name || '담당자'}</b>
          <span style={{ color: '#9fb0c8', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tenantName}</span>
        </div>
        <button onClick={onLeave}
          style={{ width: '100%', height: 30, borderRadius: 8, border: '1px solid rgba(255,255,255,.25)', background: 'transparent',
            color: '#e8edf5', fontSize: 12, cursor: 'pointer', fontFamily: T.font, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <ArrowLeft size={12} /> 채팅으로 돌아가기
        </button>
      </div>
    </aside>
  )
}

function Header({ meta, tenantName, me, onRefresh, onMenu }) {
  const d = new Date(), W = '일월화수목금토'
  const today = `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${W[d.getDay()]}) ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return (
    <header style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 24px 12px', background: T.canvas, flexShrink: 0, fontFamily: T.font }}>
      <button className="md:hidden" style={{ color: T.sub, background: 'none', border: 'none' }} onClick={onMenu}><Menu size={20} /></button>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 12, color: T.mute, marginBottom: 4 }}>{meta.crumb} › {meta.label}</div>
        <h1 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 10, fontSize: 16, fontWeight: 600, color: T.text }}>
          <span style={{ width: 30, height: 30, borderRadius: 8, background: T.navBg, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
            <meta.icon size={15} color="#fff" />
          </span>
          {meta.label}
        </h1>
      </div>
      <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 14 }}>
        <span className="hidden lg:inline-flex" style={{ alignItems: 'center', gap: 6, fontSize: 12, color: '#475569', whiteSpace: 'nowrap' }}>
          <Calendar size={14} /> {today}
        </span>
        <Btn kind="primary" onClick={onRefresh}>조회</Btn>
        <span className="hidden sm:inline-flex" style={{ alignItems: 'center', gap: 10, paddingLeft: 12, borderLeft: `1px solid ${T.line}` }}>
          <span style={{ display: 'flex', flexDirection: 'column', textAlign: 'right', lineHeight: 1.3 }}>
            <b style={{ fontSize: 12, color: T.text }}>{tenantName}</b>
            <span style={{ fontSize: 12, color: T.sub }}>{me?.name || ''}</span>
          </span>
          <span style={{ width: 32, height: 32, borderRadius: '50%', background: '#475569', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
            <Shield size={15} />
          </span>
        </span>
      </div>
    </header>
  )
}

// ── 페이지 ─────────────────────────────────────────────────────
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
  const [nonce, setNonce] = useState(0)            // [조회] — 현재 화면 다시 읽기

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

  if (phase === 'checking') return <div style={{ minHeight: '100vh', background: T.canvas }} />
  if (phase === 'denied') return (
    <EntryShell>
      <div style={{ textAlign: 'center' }}>
        <span style={{ width: 48, height: 48, borderRadius: 12, background: T.tone.r[0], color: T.tone.r[1], display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
          <Shield size={22} />
        </span>
        <div style={{ fontSize: 17, fontWeight: 700, margin: '14px 0 6px' }}>접근 권한이 없습니다</div>
        <div style={{ fontSize: 13, color: T.sub, lineHeight: 1.6 }}>고객사 톡 담당자로 지정된 사용자만 이용할 수 있습니다.</div>
        <div style={{ marginTop: 18 }}><Btn onClick={leave}>채팅으로 돌아가기</Btn></div>
      </div>
    </EntryShell>
  )
  if (phase === 'gate') return (
    <PasswordGate tenantName={tenantName} reason={reason}
      onOpened={(r) => {
        try { sessionStorage.setItem(TA_USER_KEY, JSON.stringify(r.user)) } catch {}
        setMe(r.user); setTenantName(r.tenant?.name || tenantName); setReason(''); setPhase('ready')
      }} />
  )

  const meta = PAGE_META[page] || PAGE_META.dashboard
  return (
    <div className="h-screen flex overflow-hidden" style={{ fontFamily: T.font, background: T.canvas, color: T.text }}>
      {sideOpen && <div className="fixed inset-0 z-20 bg-black/40 md:hidden" onClick={() => setSideOpen(false)} />}
      <Sidebar page={page} go={go} tenantName={tenantName} me={me} onLeave={leave} open={sideOpen} onClose={() => setSideOpen(false)} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <Header meta={meta} tenantName={tenantName} me={me} onRefresh={() => setNonce(n => n + 1)} onMenu={() => setSideOpen(true)} />
        <main className="flex-1 overflow-y-auto ta-main" style={{ padding: '4px 24px 24px' }} key={`${page}-${nonce}`}>
          {page === 'dashboard' && <Dashboard go={go} />}
          {page === 'members'   && <Members initialStatus={memberStatus} toast={toast} />}
          {page === 'hr'        && <HrSync />}
          {page === 'partners'  && <Partners toast={toast} />}
          {page === 'history'   && <HistoryView toast={toast} viewer={me} />}
          {page === 'audit'     && <AuditLogs toast={toast} />}
          {page === 'company'   && <CompanyPage toast={toast} />}
          {page === 'admins'    && <Admins toast={toast} />}
        </main>
      </div>

      {toastMsg && (
        <div style={{ position: 'fixed', top: 18, right: 24, zIndex: 9999, display: 'flex', alignItems: 'center', gap: 8,
          padding: '10px 16px', borderRadius: 10, fontSize: 13, fontWeight: 500, fontFamily: T.font,
          background: toastMsg.isErr ? T.dang.bg : T.ok.bg, color: toastMsg.isErr ? T.dang.tx : T.ok.tx,
          border: `1px solid ${toastMsg.isErr ? T.dang.bd : T.ok.bd}`, boxShadow: '0 6px 18px rgba(15,23,42,.08)' }}>
          {toastMsg.isErr ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}{toastMsg.msg}
        </div>
      )}
    </div>
  )
}
