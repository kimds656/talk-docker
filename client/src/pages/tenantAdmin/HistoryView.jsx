// 경로: client/src/pages/tenantAdmin/HistoryView.jsx
// [NEW 2026-11-24] 고객사 관리자 — 퇴사자 업무 이력 (신청 → 다른 담당자 승인 → 7일간 신청자 열람)
//   · 열람 화면은 읽기 전용 + 워터마크(열람자·시각). 첨부는 서버 경유 다운로드(감사 기록).
//   · 조회조건: 범위(사내/외부/시스템) · 유형(1:1/그룹)
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Search, ArrowLeft, FileText, Download, Clock, Users } from 'lucide-react'
import { tenantAdminAPI } from '../../api/tenantAdminApi'

const C = {
  card: '#0d1829', side: '#0b1424', line: 'rgba(255,255,255,0.07)',
  text: '#e2e8f4', sub: '#7a8aaa', dim: '#4a5a7a', accent: '#60a5fa',
  green: '#34d399', red: '#f87171', amber: '#fbbf24',
}
const card = { background: C.card, border: `0.5px solid ${C.line}`, borderRadius: 10 }
const fmt  = (v) => v ? new Date(v).toLocaleString('ko-KR', { year:'2-digit', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '—'
const size = (n) => !n ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.ceil(n / 1024)}KB`

const STATUS = {
  pending:   ['승인 대기', C.amber], approved: ['열람 가능', C.green], expired: ['기간 만료', C.dim],
  rejected:  ['반려', C.red], cancelled: ['취소', C.dim],
}
const SCOPES = [['all', '전체'], ['internal', '사내'], ['external', '외부(협력사·타사)'], ['system', '시스템 알림']]
const TYPES  = [['all', '전체'], ['direct', '1:1'], ['group', '그룹']]

function Pill({ color, children }) {
  return <span style={{ fontSize: 10, padding: '2px 7px', borderRadius: 5, fontWeight: 600, background: `${color}22`, color, whiteSpace: 'nowrap' }}>{children}</span>
}
function Btn({ color = C.accent, onClick, disabled, children, solid }) {
  return (
    <button onClick={onClick} disabled={disabled}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: solid ? '7px 14px' : '4px 9px', borderRadius: 7,
        border: solid ? 'none' : `0.5px solid ${color}55`, background: solid ? '#2563eb' : `${color}14`, color: solid ? '#fff' : color,
        fontSize: solid ? 12 : 11, fontWeight: 600, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1,
        fontFamily: 'inherit', whiteSpace: 'nowrap' }}>{children}</button>
  )
}
function Chip({ on, onClick, children }) {
  return (
    <button onClick={onClick} style={{ padding: '4px 10px', borderRadius: 7, fontSize: 11, cursor: 'pointer', fontFamily: 'inherit',
      border: `0.5px solid ${on ? '#2563eb' : C.line}`, background: on ? 'rgba(37,99,235,0.18)' : 'transparent', color: on ? '#93c5fd' : C.sub }}>{children}</button>
  )
}

// ── 신청 폼 ──────────────────────────────────────────────────
function RequestForm({ onDone, onCancel, toast }) {
  const [q, setQ] = useState('')
  const [cands, setCands] = useState([])
  const [target, setTarget] = useState(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => tenantAdminAPI.historyCandidates(q).then(setCands).catch(() => setCands([])), 300)
    return () => clearTimeout(t)
  }, [q])
  const submit = async () => {
    setBusy(true)
    try { await tenantAdminAPI.createHistory(target.id, reason.trim()); toast('열람을 신청했습니다. 다른 담당자의 승인이 필요합니다.'); onDone() }
    catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  return (
    <div style={{ ...card, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontSize: 13, fontWeight: 700 }}>업무 이력 열람 신청</div>
      <div>
        <div style={{ fontSize: 11, color: C.sub, marginBottom: 6 }}>대상자 (퇴사·비활성 구성원)</div>
        {target ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', background: C.side, borderRadius: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>{target.name}</span>
            <span style={{ fontSize: 11, color: C.dim }}>{target.email}{target.empNo ? ` · ${target.empNo}` : ''}</span>
            <button onClick={() => setTarget(null)} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: C.sub, cursor: 'pointer', fontSize: 11 }}>변경</button>
          </div>
        ) : (
          <>
            <div style={{ position: 'relative' }}>
              <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: C.dim }} />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="이름·이메일·사번"
                style={{ width: '100%', padding: '8px 10px 8px 30px', background: C.side, border: `0.5px solid ${C.line}`, borderRadius: 8, color: C.text, fontSize: 12, outline: 'none', boxSizing: 'border-box' }} />
            </div>
            <div style={{ maxHeight: 200, overflowY: 'auto', marginTop: 6, background: C.side, borderRadius: 8 }}>
              {cands.length === 0 && <div style={{ padding: 12, fontSize: 12, color: C.dim }}>퇴사(비활성) 구성원이 없습니다</div>}
              {cands.map(c => (
                <button key={c.id} onClick={() => setTarget(c)}
                  style={{ display: 'flex', width: '100%', gap: 10, padding: '8px 12px', background: 'none', border: 'none',
                    borderBottom: `0.5px solid ${C.line}`, color: C.text, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' }}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>{c.name}</span>
                  <span style={{ fontSize: 11, color: C.dim }}>{c.email}{c.empNo ? ` · ${c.empNo}` : ''}</span>
                  <span style={{ marginLeft: 'auto', fontSize: 10, color: C.dim }}>{c.deactivatedAt ? `퇴사 ${fmt(c.deactivatedAt)}` : '퇴사일 기록 없음'}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <div>
        <div style={{ fontSize: 11, color: C.sub, marginBottom: 6 }}>열람 사유 (승인 담당자에게 표시·작업 이력에 기록)</div>
        <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} maxLength={500}
          placeholder="예) 담당 거래처 인수인계를 위해 ○○ 프로젝트 관련 대화 확인"
          style={{ width: '100%', padding: '8px 10px', background: C.side, border: `0.5px solid ${C.line}`, borderRadius: 8, color: C.text, fontSize: 12, outline: 'none', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'inherit' }} />
      </div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <Btn color={C.sub} onClick={onCancel}>취소</Btn>
        <Btn solid disabled={busy || !target || reason.trim().length < 5} onClick={submit}>신청</Btn>
      </div>
    </div>
  )
}

// ── 열람 화면 ────────────────────────────────────────────────
function Viewer({ request, viewer, onBack, toast }) {
  const [scope, setScope] = useState('all')
  const [type, setType]   = useState('all')
  const [data, setData]   = useState(null)
  const [room, setRoom]   = useState(null)
  const [msgs, setMsgs]   = useState([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const boxRef = useRef(null)

  useEffect(() => {
    tenantAdminAPI.historyRooms(request.id, { scope, type }).then(setData).catch(e => toast(e.message, true))
  }, [request.id, scope, type])

  const openRoom = useCallback(async (r) => {
    setRoom(r); setMsgs([]); setLoading(true)
    try {
      const d = await tenantAdminAPI.historyMessages(request.id, r.id, { limit: 100 })
      setMsgs(d.messages); setHasMore(d.hasMore)
      setTimeout(() => { if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight }, 0)
    } catch (e) { toast(e.message, true) } finally { setLoading(false) }
  }, [request.id])

  const loadOlder = async () => {
    if (!msgs.length) return
    setLoading(true)
    try {
      const d = await tenantAdminAPI.historyMessages(request.id, room.id, { limit: 100, before: msgs[0].createdAt })
      setMsgs(p => [...d.messages, ...p]); setHasMore(d.hasMore)
    } catch (e) { toast(e.message, true) } finally { setLoading(false) }
  }

  const download = async (m) => {
    try {
      const blob = await tenantAdminAPI.historyFile(request.id, m.id)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = m.fileName || 'file'
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 5000)
    } catch (e) { toast(e.message || '다운로드 실패', true) }
  }

  // 워터마크 — 열람자 · 시각 (캡처·유출 억제)
  const wm = useMemo(() => {
    const label = `${viewer?.name || ''} ${viewer?.email || ''} · ${new Date().toLocaleString('ko-KR')}`
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='340' height='160'><text x='10' y='90' fill='rgba(255,255,255,0.06)' font-size='13' font-family='sans-serif' transform='rotate(-18 170 80)'>${label.replace(/[<&>]/g, '')}</text></svg>`
    return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`
  }, [viewer])

  const counts = data?.counts || {}
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, height: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <Btn color={C.sub} onClick={onBack}><ArrowLeft size={12} /> 목록</Btn>
        <div style={{ fontSize: 13, fontWeight: 700 }}>{data?.target?.name || request.target.name} 업무 이력</div>
        <span style={{ fontSize: 11, color: C.dim }}>{data?.target?.email}</span>
        <span style={{ marginLeft: 'auto', fontSize: 11, color: C.amber, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <Clock size={12} /> 열람 기한 {fmt(request.expiresAt)} · 읽기 전용 · 열람·다운로드는 기록됩니다
        </span>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ fontSize: 11, color: C.dim, marginRight: 2 }}>범위</span>
        {SCOPES.map(([k, l]) => <Chip key={k} on={scope === k} onClick={() => { setScope(k); setRoom(null) }}>{l} {counts[k] ?? ''}</Chip>)}
        <span style={{ fontSize: 11, color: C.dim, margin: '0 2px 0 10px' }}>유형</span>
        {TYPES.map(([k, l]) => <Chip key={k} on={type === k} onClick={() => { setType(k); setRoom(null) }}>{l} {k === 'all' ? '' : counts[k] ?? ''}</Chip>)}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 300px) 1fr', gap: 12, minHeight: 480, flex: 1 }}>
        <div style={{ ...card, overflowY: 'auto', maxHeight: '70vh' }}>
          {!data && <div style={{ padding: 14, fontSize: 12, color: C.dim }}>불러오는 중…</div>}
          {data && data.rooms.length === 0 && <div style={{ padding: 14, fontSize: 12, color: C.dim }}>조건에 맞는 대화방이 없습니다</div>}
          {(data?.rooms || []).map(r => (
            <button key={r.id} onClick={() => openRoom(r)}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '10px 12px', border: 'none', borderBottom: `0.5px solid ${C.line}`,
                background: room?.id === r.id ? 'rgba(59,130,246,0.12)' : 'transparent', color: C.text, cursor: 'pointer', fontFamily: 'inherit' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{r.title}</span>
                {r.type === 'group' && <span style={{ fontSize: 10, color: C.dim, display: 'inline-flex', alignItems: 'center', gap: 2 }}><Users size={10} />{r.participants}</span>}
              </div>
              <div style={{ display: 'flex', gap: 4, marginTop: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                {r.scope === 'internal' && <Pill color={C.accent}>사내</Pill>}
                {r.scope === 'external' && <Pill color={C.amber}>외부{r.externalCompanies ? ` · ${r.externalCompanies}` : ''}</Pill>}
                {r.scope === 'system' && <Pill color={C.dim}>시스템</Pill>}
                <span style={{ fontSize: 10, color: C.dim }}>메시지 {r.messageCount} · 첨부 {r.fileCount}</span>
                <span style={{ fontSize: 10, color: C.dim, marginLeft: 'auto' }}>{fmt(r.lastMessageAt)}</span>
              </div>
            </button>
          ))}
        </div>

        <div style={{ ...card, display: 'flex', flexDirection: 'column', minWidth: 0, maxHeight: '70vh' }}>
          {!room && <div style={{ margin: 'auto', fontSize: 12, color: C.dim }}>왼쪽에서 대화방을 선택하세요</div>}
          {room && (
            <>
              <div style={{ padding: '10px 14px', borderBottom: `0.5px solid ${C.line}`, fontSize: 12, fontWeight: 700 }}>
                {room.title} <span style={{ fontWeight: 400, color: C.dim, fontSize: 11 }}>· 퇴사자가 볼 수 있었던 구간만 표시</span>
              </div>
              <div ref={boxRef} onCopy={e => e.preventDefault()}
                style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 8,
                  backgroundImage: wm, backgroundRepeat: 'repeat', userSelect: 'none', WebkitUserSelect: 'none' }}>
                {hasMore && <div style={{ textAlign: 'center' }}><Btn color={C.sub} disabled={loading} onClick={loadOlder}>이전 대화 더 보기</Btn></div>}
                {loading && !msgs.length && <div style={{ fontSize: 12, color: C.dim }}>불러오는 중…</div>}
                {!loading && !msgs.length && <div style={{ fontSize: 12, color: C.dim }}>표시할 메시지가 없습니다</div>}
                {msgs.map(m => (
                  <div key={m.id} style={{ display: 'flex', flexDirection: 'column', alignItems: m.isTarget ? 'flex-end' : 'flex-start' }}>
                    <div style={{ fontSize: 10, color: C.dim, marginBottom: 2 }}>{m.senderName} · {fmt(m.createdAt)}{m.edited ? ' · 수정됨' : ''}</div>
                    <div style={{ maxWidth: '78%', padding: '7px 11px', borderRadius: 10, fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                      background: m.isTarget ? 'rgba(59,130,246,0.18)' : 'rgba(255,255,255,0.06)', color: m.isDeleted ? C.dim : C.text }}>
                      {m.isDeleted ? '삭제된 메시지입니다'
                        : m.hasFile ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                            <FileText size={14} /> {m.fileName || '첨부파일'} <span style={{ color: C.dim, fontSize: 10 }}>{size(m.fileSize)}</span>
                            <Btn onClick={() => download(m)}><Download size={11} /> 받기</Btn>
                          </span>
                        ) : (m.type === 'text' || m.type === 'system') ? m.content : `[${m.type}] ${m.content || ''}`}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

// ── 메인 ────────────────────────────────────────────────────
export default function HistoryView({ toast, viewer }) {
  const [data, setData] = useState(null)
  const [mode, setMode] = useState('list')   // list | form | view
  const [viewing, setViewing] = useState(null)
  const [busy, setBusy] = useState(null)

  const load = () => tenantAdminAPI.historyRequests().then(setData).catch(e => toast(e.message, true))
  useEffect(() => { load() }, [])

  const act = async (key, fn, msg) => {
    setBusy(key)
    try { await fn(); toast(msg); load() } catch (e) { toast(e.message, true) } finally { setBusy(null) }
  }
  const approve = (r) => window.confirm(`${r.requester.name} 님의 열람 신청을 승인할까요?\n\n대상: ${r.target.name}\n사유: ${r.reason}\n\n승인 후 7일간 신청자만 열람할 수 있습니다.`)
    && act(r.id, () => tenantAdminAPI.approveHistory(r.id), '승인했습니다')
  const reject = (r) => {
    const note = window.prompt('반려 사유를 입력하세요')
    if (note && note.trim().length >= 2) act(r.id, () => tenantAdminAPI.rejectHistory(r.id, note.trim()), '반려했습니다')
  }
  const cancel = (r) => window.confirm('열람 신청을 취소할까요?') && act(r.id, () => tenantAdminAPI.cancelHistory(r.id), '취소했습니다')

  if (mode === 'view' && viewing) return <Viewer request={viewing} viewer={viewer} toast={toast} onBack={() => { setMode('list'); setViewing(null); load() }} />

  const td = { padding: '9px 12px', borderBottom: '0.5px solid rgba(255,255,255,0.05)', color: C.text, verticalAlign: 'middle', fontSize: 12 }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ ...card, padding: '10px 14px', fontSize: 12, color: C.sub, lineHeight: 1.7 }}>
        퇴사자의 대화·첨부를 <b style={{ color: C.text }}>업무 목적</b>으로 열람합니다.
        신청 → <b style={{ color: C.text }}>다른 담당자 승인</b> → 승인 후 <b style={{ color: C.text }}>7일간 신청자만</b> 읽기 전용으로 열람할 수 있습니다.
        모든 신청·승인·열람·다운로드는 작업 이력에 기록됩니다.
      </div>
      {data && data.adminCount < 2 && (
        <div style={{ ...card, padding: '10px 14px', fontSize: 12, color: C.amber }}>
          승인할 다른 담당자가 없습니다. '담당자 관리'에서 담당자를 1명 이상 더 지정해야 신청을 승인할 수 있습니다.
        </div>
      )}
      {mode === 'form'
        ? <RequestForm toast={toast} onCancel={() => setMode('list')} onDone={() => { setMode('list'); load() }} />
        : <div><Btn solid onClick={() => setMode('form')}>열람 신청</Btn></div>}

      <div style={{ ...card, overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: 'rgba(255,255,255,0.03)' }}>
                {['대상자', '신청자', '사유', '상태', '신청일', '처리', ''].map((h, i) =>
                  <th key={i} style={{ padding: '9px 12px', textAlign: 'left', fontSize: 10, fontWeight: 500, color: C.dim, whiteSpace: 'nowrap' }}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {(data?.requests || []).map(r => {
                const [label, color] = STATUS[r.status] || [r.status, C.sub]
                return (
                  <tr key={r.id}>
                    <td style={td}><b>{r.target.name}</b><div style={{ fontSize: 10, color: C.dim }}>{r.target.email}</div></td>
                    <td style={td}>{r.requester.name}{r.isMine && <span style={{ marginLeft: 4 }}><Pill color={C.dim}>나</Pill></span>}</td>
                    <td style={{ ...td, color: C.sub, maxWidth: 280 }}>{r.reason}</td>
                    <td style={td}><Pill color={color}>{label}</Pill>
                      {r.status === 'approved' && <div style={{ fontSize: 10, color: C.dim, marginTop: 3 }}>~ {fmt(r.expiresAt)}</div>}</td>
                    <td style={{ ...td, color: C.sub, whiteSpace: 'nowrap' }}>{fmt(r.createdAt)}</td>
                    <td style={{ ...td, color: C.sub, fontSize: 11 }}>
                      {r.approver ? `${r.approver.name} · ${fmt(r.decidedAt)}` : '—'}
                      {r.decisionNote && <div style={{ color: C.dim }}>{r.decisionNote}</div>}
                    </td>
                    <td style={td}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {r.canDecide && <>
                          <Btn color={C.green} disabled={busy === r.id} onClick={() => approve(r)}>승인</Btn>
                          <Btn color={C.red} disabled={busy === r.id} onClick={() => reject(r)}>반려</Btn>
                        </>}
                        {r.isMine && r.status === 'pending' && <Btn color={C.sub} disabled={busy === r.id} onClick={() => cancel(r)}>취소</Btn>}
                        {r.canView && <Btn onClick={() => { setViewing(r); setMode('view') }}>열람</Btn>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {data && data.requests.length === 0 && <div style={{ padding: 28, textAlign: 'center', color: C.dim, fontSize: 12 }}>신청 내역이 없습니다</div>}
        </div>
      </div>
    </div>
  )
}

// ── 회사 설정 > 퇴사자 이력 옵션 ─────────────────────────────────
export function HistoryOptions({ toast }) {
  const [s, setS] = useState(null)
  const [pv, setPv] = useState(null)
  const [busy, setBusy] = useState(false)
  const loadPv = () => tenantAdminAPI.retentionPreview().then(setPv).catch(() => {})
  useEffect(() => { tenantAdminAPI.settings().then(setS).catch(e => toast(e.message, true)); loadPv() }, [])
  const save = async (patch, msg) => {
    if (msg && !window.confirm(msg)) return
    setBusy(true)
    try { const r = await tenantAdminAPI.saveSettings(patch); setS(r); toast('저장했습니다'); loadPv() }
    catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  if (!s) return null
  const row = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '14px 16px', borderBottom: `0.5px solid ${C.line}` }
  return (
    <div style={{ ...card, maxWidth: 640 }}>
      <div style={{ padding: '12px 16px', borderBottom: `0.5px solid ${C.line}`, fontSize: 12, fontWeight: 700, color: C.sub }}>퇴사자 이력 옵션</div>
      <div style={row}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>열람 시 함께 대화한 동료에게 알림</div>
          <div style={{ fontSize: 11, color: C.dim, marginTop: 4, lineHeight: 1.6 }}>
            퇴사자 대화방을 처음 열람할 때, 그 방의 <b>재직 중인 우리 회사 동료</b>에게 '대화 이력 열람 안내' 알림을 보냅니다.<br />
            (외부 협력사·타사 참여자에게는 보내지 않습니다)
          </div>
        </div>
        <button type="button" role="switch" aria-checked={s.notifyParticipants} disabled={busy}
          onClick={() => save({ notifyParticipants: !s.notifyParticipants })}
          style={{ width: 36, height: 20, borderRadius: 10, border: 'none', padding: 2, flexShrink: 0, cursor: 'pointer',
            background: s.notifyParticipants ? '#2563eb' : 'rgba(255,255,255,0.12)' }}>
          <span style={{ display: 'block', width: 16, height: 16, borderRadius: 8, background: '#fff', transform: `translateX(${s.notifyParticipants ? 16 : 0}px)`, transition: 'transform .15s' }} />
        </button>
      </div>
      <div style={{ ...row, borderBottom: 'none', alignItems: 'flex-start', flexDirection: 'column' }}>
        <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>퇴사 후 보존 기간</div>
            <div style={{ fontSize: 11, color: C.dim, marginTop: 4, lineHeight: 1.6 }}>
              보존 기간이 지난 퇴사자를 '파기 대상'으로 표시합니다.<br />
              <b style={{ color: C.amber }}>현재는 대상 확인만 가능하며 자동 파기는 하지 않습니다.</b>
            </div>
          </div>
          <select value={s.retentionYears ?? ''} disabled={busy}
            onChange={e => save({ retentionYears: e.target.value ? Number(e.target.value) : null })}
            style={{ padding: '7px 10px', background: C.side, border: `0.5px solid ${C.line}`, borderRadius: 8, color: C.text, fontSize: 12 }}>
            <option value="">미설정</option>
            {[1, 2, 3, 5, 7, 10].map(y => <option key={y} value={y}>{y}년</option>)}
          </select>
        </div>
        {pv && (
          <div style={{ width: '100%', fontSize: 11, color: C.sub, lineHeight: 1.7 }}>
            {pv.retentionYears
              ? <>파기 대상 <b style={{ color: pv.due.length ? C.amber : C.text }}>{pv.due.length}명</b>
                  {pv.due.slice(0, 10).map(d => <div key={d.id} style={{ color: C.dim }}>· {d.name} ({d.email}) — 퇴사 {fmt(d.deactivatedAt)}</div>)}
                  {pv.due.length > 10 && <div style={{ color: C.dim }}>외 {pv.due.length - 10}명</div>}</>
              : '보존 기간 미설정'}
            {pv.unknownDateCount > 0 && <div style={{ color: C.dim }}>※ 퇴사일 기록이 없는 퇴사자 {pv.unknownDateCount}명은 계산에서 제외됩니다 (2026-11-24 이전 퇴사).</div>}
          </div>
        )}
      </div>
    </div>
  )
}
