// 경로: client/src/pages/tenantAdmin/HistoryView.jsx
// [NEW 2026-11-24] 고객사 관리자 — 열람 관리 (퇴사자 대화 열람)
//   단계: 1 열람 요청 → 2 승인 처리(다른 담당자) → 3 열람(요청자만 7일) → 4 열람 종료(직접 종료 / 기간 만료)
//   종료 후에는 상세 불가. 요청·승인·열람·키워드 검색·다운로드·종료 이벤트를 모두 이력으로 남긴다.
//   · 열람 화면은 읽기 전용 + 워터마크(열람자·시각). 첨부는 서버 경유 다운로드(감사 기록).
//   · 조회조건: 범위(사내/외부/시스템) · 유형(1:1/그룹)
//   디자인: assetMail 메일관리자 화면 체계 — ./ui.jsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, FileText, Download, Clock, Users, FilePlus2, StopCircle, ListChecks, Eye } from 'lucide-react'
import { tenantAdminAPI } from '../../api/tenantAdminApi'
// [NEW 2026-12-05] 첨부 미리보기 — 대화방 첨부 '열기' 와 같은 화면 안 미리보기(서버 경유로 받아 blob 으로 보임)
import FilePreviewModal, { previewKind } from '../../components/chat/FilePreviewModal'
import { appConfirm, appPrompt } from '../../components/ui/AppDialog'   // 브라우저 기본 팝업 대신 앱 팝업
import {
  T, fmt, Card, Btn, Badge, Notice, Switch, FilterCard, SearchBox, Seg, Label, TableCard, td, tdSub, Loading, Modal,
} from './ui'

const size = (n) => !n ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.ceil(n / 1024)}KB`

const STATUS = {
  pending: ['승인 대기', 'warn'], approved: ['열람 가능', 'ok'], expired: ['기간 만료', 'gray'],
  rejected: ['반려', 'dang'], cancelled: ['취소', 'gray'],
}
const SCOPE_BADGE = { internal: ['사내', 'info'], external: ['외부', 'warn'], system: ['시스템', 'gray'] }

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
    try { await tenantAdminAPI.createHistory(target.id, reason.trim()); toast('열람을 요청했습니다. 승인 후 열람할 수 있습니다.'); onDone() }
    catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  const field = { fontSize: 12, fontWeight: 600, color: T.text, marginBottom: 6 }
  return (
    <Card title="1. 열람 요청">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <div>
          <div style={field}>대상자 (퇴사·비활성 구성원)</div>
          {target ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: `1px solid ${T.line}`, borderRadius: T.radiusCtl, background: '#eaf2ff' }}>
              <b style={{ fontSize: 13 }}>{target.name}</b>
              <span style={{ fontSize: 12, color: T.sub }}>{target.email}{target.empNo ? ` · ${target.empNo}` : ''}</span>
              <span style={{ marginLeft: 'auto' }}><Btn sm onClick={() => setTarget(null)}>변경</Btn></span>
            </div>
          ) : (
            <>
              <SearchBox value={q} onChange={setQ} placeholder="이름, 이메일, 사번" width="100%" />
              <div style={{ maxHeight: 220, overflowY: 'auto', marginTop: 8, border: `1px solid ${T.line}`, borderRadius: T.radiusCtl }}>
                {cands.length === 0 && <div style={{ padding: 14, fontSize: 13, color: T.mute }}>퇴사(비활성) 구성원이 없습니다</div>}
                {cands.map(c => (
                  <button key={c.id} onClick={() => setTarget(c)}
                    style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, padding: '9px 12px', background: '#fff', border: 'none',
                      borderBottom: `1px solid ${T.lineSf}`, color: T.text, cursor: 'pointer', textAlign: 'left', fontFamily: T.font }}
                    onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc' }} onMouseLeave={e => { e.currentTarget.style.background = '#fff' }}>
                    <b style={{ fontSize: 13 }}>{c.name}</b>
                    <span style={{ fontSize: 12, color: T.sub }}>{c.email}{c.empNo ? ` · ${c.empNo}` : ''}</span>
                    <span style={{ marginLeft: 'auto', fontSize: 11, color: T.mute }}>{c.deactivatedAt ? `퇴사 ${fmt(c.deactivatedAt)}` : '퇴사일 기록 없음'}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <div>
          <div style={field}>열람 사유 <span style={{ fontWeight: 400, color: T.sub }}>(승인 담당자에게 표시 · 작업 이력에 기록)</span></div>
          <textarea value={reason} onChange={e => setReason(e.target.value)} rows={5} maxLength={500}
            placeholder="예) 담당 거래처 인수인계를 위해 ○○ 프로젝트 관련 대화 확인"
            style={{ width: '100%', padding: '10px 12px', background: '#fff', border: `1px solid ${T.inLine}`, borderRadius: T.radiusCtl,
              color: T.text, fontSize: 13, outline: 'none', resize: 'vertical', boxSizing: 'border-box', fontFamily: T.font, lineHeight: 1.6 }} />
          <div style={{ fontSize: 11, color: T.mute, textAlign: 'right', fontFamily: T.num }}>{reason.trim().length} / 500</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
        <Btn onClick={onCancel}>취소</Btn>
        <Btn kind="add" disabled={busy || !target || reason.trim().length < 5} onClick={submit}>요청</Btn>
      </div>
    </Card>
  )
}

// ── 단계 표시 (1 열람 요청 → 2 승인 처리 → 3 열람 → 4 열람 종료) ──────────
const STEPS = ['열람 요청', '승인 처리', '열람', '열람 종료']
function StepBar({ request: r, compact }) {
  // 반려·취소는 2단계에서 멈춤(빨강/회색)
  const stopped = r && (r.status === 'rejected' || r.status === 'cancelled')
  const cur = r ? r.step : 0
  const when = r ? [r.createdAt, r.decidedAt, r.startedAt, r.endedAt] : []
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: compact ? 4 : 8 }}>
      {STEPS.map((label, i) => {
        const n = i + 1
        const done = r ? (n < cur || (n === cur && (n === 4 || (n === 2 && !stopped && r.status !== 'pending')))) : false
        const now = r ? n === cur : false
        const bad = stopped && n === 2
        const c = bad ? (r.status === 'rejected' ? '#dc2626' : T.mute) : (done || now) ? T.accent : '#cbd5e1'
        const text = bad ? (r.status === 'rejected' ? '반려' : '취소') : label
        return (
          <div key={n} style={{ display: 'flex', alignItems: 'center', gap: compact ? 4 : 8 }}>
            {i > 0 && <span style={{ width: compact ? 10 : 28, height: 2, background: (done || now) && !bad ? T.accent : '#e2e8f0' }} />}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }} title={when[i] ? fmt(when[i]) : ''}>
              <span style={{ width: compact ? 18 : 24, height: compact ? 18 : 24, borderRadius: '50%', fontSize: compact ? 10 : 12, fontWeight: 700,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                background: (done && !now) || bad ? c : now ? '#fff' : '#fff', color: (done && !now) || bad ? '#fff' : c,
                border: `2px solid ${c}` }}>{n}</span>
              {(!compact || now || bad) && <span style={{ fontSize: compact ? 11 : 13, fontWeight: now || bad ? 700 : 500, color: bad ? c : now ? T.text : T.sub, whiteSpace: 'nowrap' }}>{text}</span>}
            </span>
          </div>
        )
      })}
    </div>
  )
}

// ── 열람 이벤트 이력 ─────────────────────────────────────────
const EVENT = {
  request: ['열람 요청', 'info'], approve: ['승인', 'ok'], reject: ['반려', 'dang'], cancel: ['요청 취소', 'gray'],
  view_start: ['열람 시작', 'info'], room_open: ['대화방 열람', 'gray'], search: ['키워드 검색', 'warn'],
  download: ['첨부 다운로드', 'warn'], preview: ['첨부 미리보기', 'info'], end: ['열람 종료', 'ok'], expire: ['기간 만료 종료', 'gray'],
}
const dur = (a, b) => {
  if (!a || !b) return '—'
  const m = Math.max(0, Math.round((new Date(b) - new Date(a)) / 60000))
  return m < 60 ? `${m}분` : m < 1440 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${Math.floor(m / 1440)}일 ${Math.floor((m % 1440) / 60)}시간`
}
function EventsModal({ request, onClose }) {
  const [d, setD] = useState(null)
  useEffect(() => { tenantAdminAPI.historyEvents(request.id).then(setD).catch(() => setD({ events: [] })) }, [request.id])
  const ev = d?.events || []
  const q = d?.request
  const cnt = (k) => ev.filter(e => e.event === k).length
  const rooms = new Set(ev.filter(e => e.event === 'room_open').map(e => e.room)).size
  return (
    <Modal title={`열람 이력 · ${request.target.name}`} sub={`사유: ${request.reason}`} onClose={onClose} width={760}>
      {!d && <Loading />}
      {d && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <StepBar request={request} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
            {[['열람 기간', q?.startedAt ? `${fmt(q.startedAt)} ~ ${q.endedAt ? fmt(q.endedAt) : '진행 중'}` : '열람 전'],
              ['열람 시간', q?.startedAt ? dur(q.startedAt, q.endedAt || new Date()) : '—'],
              ['열람한 대화방', `${rooms}개`], ['키워드 검색', `${cnt('search')}회`], ['첨부 다운로드', `${cnt('download')}건`], ['첨부 미리보기', `${cnt('preview')}건`],
              ['종료 사유', q?.endReason === 'manual' ? '담당자 종료' : q?.endReason === 'expired' ? '기간 만료' : '—']].map(([k, v]) => (
              <div key={k} style={{ padding: '10px 12px', border: `1px solid ${T.line}`, borderRadius: 10 }}>
                <div style={{ fontSize: 11, color: T.sub }}>{k}</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: T.text, marginTop: 2 }}>{v}</div>
              </div>
            ))}
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead><tr style={{ background: T.head }}>
              {['시각', '담당자', '이벤트', '대화방', '키워드 · 내용', 'IP'].map(h =>
                <th key={h} style={{ height: 32, padding: '0 10px', textAlign: 'left', fontWeight: 500, color: T.sub, whiteSpace: 'nowrap' }}>{h}</th>)}
            </tr></thead>
            <tbody>
              {ev.map(e => {
                const [label, tone] = EVENT[e.event] || [e.event, 'gray']
                const info = e.event === 'search' ? <><b>"{e.keyword}"</b> · 결과 {e.detail?.results ?? 0}건</>
                  : e.event === 'download' || e.event === 'preview' ? e.detail?.fileName
                  : e.event === 'room_open' ? `메시지 ${e.detail?.messages ?? 0}건 표시`
                  : e.event === 'request' ? e.detail?.reason
                  : e.event === 'approve' ? `승인 후 ${e.detail?.days ?? 7}일간 열람${e.detail?.note ? ` · ${e.detail.note}` : ''}`
                  : e.detail?.note || ''
                return (
                  <tr key={e.id}>
                    <td style={{ ...tdSub, height: 34, whiteSpace: 'nowrap' }}>{fmt(e.at)}</td>
                    <td style={{ ...td, height: 34 }}>{e.actor}</td>
                    <td style={{ ...td, height: 34 }}><Badge tone={tone}>{label}</Badge></td>
                    <td style={{ ...td, height: 34 }}>{e.room || '—'}</td>
                    <td style={{ ...td, height: 34 }}>{info}</td>
                    <td style={{ ...tdSub, height: 34, fontFamily: T.num, fontSize: 11 }}>{e.ip || ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {ev.length === 0 && <div style={{ color: T.mute, fontSize: 13 }}>이벤트가 없습니다</div>}
        </div>
      )}
    </Modal>
  )
}

// ── 3. 열람 화면 ─────────────────────────────────────────────
function Viewer({ request, viewer, onBack, onEnded, toast }) {
  const [scope, setScope] = useState('all')
  const [type, setType]   = useState('all')
  const [data, setData]   = useState(null)
  const [room, setRoom]   = useState(null)
  const [msgs, setMsgs]   = useState([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [kw, setKw] = useState('')
  const [found, setFound] = useState(null)      // 키워드 검색 결과
  const [hit, setHit] = useState(null)          // 강조할 메시지
  const [pv, setPv] = useState(null)            // [NEW 2026-12-05] 미리보기 중인 첨부 메시지
  const closePv = useCallback(() => setPv(null), [])   // 창의 Esc 처리기가 매번 다시 걸리지 않게
  const boxRef = useRef(null)

  useEffect(() => {
    tenantAdminAPI.historyRooms(request.id, { scope, type }).then(setData).catch(e => toast(e.message, true))
  }, [request.id, scope, type])

  const openRoom = useCallback(async (r, focusId) => {
    setRoom(r); setMsgs([]); setLoading(true); setHit(focusId || null)
    try {
      const d = await tenantAdminAPI.historyMessages(request.id, r.id, { limit: 200 })
      setMsgs(d.messages); setHasMore(d.hasMore)
      setTimeout(() => {
        const el = focusId && boxRef.current?.querySelector(`[data-mid="${focusId}"]`)
        if (el) el.scrollIntoView({ block: 'center' })
        else if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight
      }, 0)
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

  const search = async () => {
    const q = kw.trim()
    if (q.length < 2) { toast('검색어를 2자 이상 입력하세요', true); return }
    try { setFound(await tenantAdminAPI.historySearch(request.id, q)) } catch (e) { toast(e.message, true) }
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

  const end = async () => {
    if (!(await appConfirm({ title: '열람 종료', confirmLabel: '열람 종료', danger: true,
      message: '열람을 종료할까요?\n\n종료하면 이 신청으로는 더 이상 상세 내용을 볼 수 없습니다.\n다시 보려면 새로 열람 요청을 해야 합니다.' }))) return
    try { await tenantAdminAPI.historyEnd(request.id); toast('열람을 종료했습니다'); onEnded() } catch (e) { toast(e.message, true) }
  }

  // 워터마크 — 열람자 · 시각 (캡처·유출 억제)
  const wm = useMemo(() => {
    const label = `${viewer?.name || ''} ${viewer?.email || ''} · ${new Date().toLocaleString('ko-KR')}`
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='340' height='160'><text x='10' y='90' fill='rgba(15,23,42,0.06)' font-size='13' font-family='sans-serif' transform='rotate(-18 170 80)'>${label.replace(/[<&>]/g, '')}</text></svg>`
    return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`
  }, [viewer])

  const counts = data?.counts || {}
  const n = (k) => counts[k] !== undefined ? ` ${counts[k]}` : ''
  const mark = (text) => {
    const q = found?.keyword
    if (!q || !text) return text
    const parts = String(text).split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'))
    return parts.map((p, i) => p.toLowerCase() === q.toLowerCase() ? <mark key={i} style={{ background: '#fde68a', padding: 0 }}>{p}</mark> : p)
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* [NEW 2026-12-05] 첨부 미리보기 — 서버 경유(?preview=1, 이력 'preview'), 읽기 전용(복사 막음), Office 에서 열기 없음 */}
      {pv && (
        <FilePreviewModal key={pv.id} name={pv.fileName} size={pv.fileSize} noCopy
          load={() => tenantAdminAPI.historyFile(request.id, pv.id, { preview: true })}
          onDownload={() => download(pv)}
          onClose={closePv} />
      )}
      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Btn onClick={onBack}><ArrowLeft size={13} /> 목록</Btn>
          <div>
            <b style={{ fontSize: 15 }}>{data?.target?.name || request.target.name} 대화 열람</b>
            <span style={{ fontSize: 12, color: T.sub, marginLeft: 8 }}>{data?.target?.email}</span>
          </div>
          <span style={{ marginLeft: 'auto' }}><StepBar request={{ ...request, step: 3 }} compact /></span>
          <Badge tone="warn"><Clock size={11} style={{ verticalAlign: -1, marginRight: 4 }} />기한 {fmt(request.expiresAt)}</Badge>
          <Btn kind="del" onClick={end}><StopCircle size={13} /> 열람 종료</Btn>
        </div>
      </Card>
      <FilterCard>
        <Label>범위</Label>
        <Seg items={[['all', `전체${n('all')}`], ['internal', `사내${n('internal')}`], ['external', `외부(협력사·타사)${n('external')}`], ['system', `시스템 알림${n('system')}`]]}
          value={scope} onChange={(k) => { setScope(k); setRoom(null) }} />
        <Label>유형</Label>
        <Seg items={[['all', '전체'], ['direct', `1:1${n('direct')}`], ['group', `그룹${n('group')}`]]}
          value={type} onChange={(k) => { setType(k); setRoom(null) }} />
        <span style={{ flex: 1 }} />
        <SearchBox value={kw} onChange={setKw} onSubmit={search} placeholder="키워드 검색 (Enter) — 검색어는 기록됩니다" width={280} />
        <Btn kind="primary" onClick={search}>검색</Btn>
      </FilterCard>

      {found && (
        <TableCard title={`"${found.keyword}" 검색 결과 ${found.total}건`} right={<Btn sm onClick={() => setFound(null)}>닫기</Btn>}
          head={['시각', '대화방', '보낸 사람', '내용']} empty={found.total ? null : '검색 결과가 없습니다'}>
          {found.results.slice(0, 50).map(x => (
            <tr key={x.messageId} style={{ cursor: 'pointer' }}
              onClick={() => { const r = (data?.rooms || []).find(rr => rr.id === x.roomId) || { id: x.roomId, title: x.roomTitle, type: x.type, scope: x.scope }; openRoom(r, x.messageId) }}>
              <td style={{ ...tdSub, whiteSpace: 'nowrap' }}>{fmt(x.createdAt)}</td>
              <td style={td}>{x.roomTitle}</td>
              <td style={td}>{x.senderName}{x.isTarget && <span style={{ marginLeft: 4 }}><Badge tone="info">퇴사자</Badge></span>}</td>
              <td style={{ ...td, maxWidth: 460, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{mark(x.text)}</td>
            </tr>
          ))}
        </TableCard>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 320px) 1fr', gap: 14, minHeight: 520 }}>
        <div style={{ background: T.card, border: `1px solid ${T.line}`, borderRadius: T.radius, boxShadow: T.shadow, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: '12px 16px', borderBottom: `1px solid ${T.lineSf}`, fontSize: 14, fontWeight: 700 }}>대화방 {data?.rooms?.length ?? 0}</div>
          <div style={{ overflowY: 'auto', maxHeight: '64vh' }}>
            {!data && <div style={{ padding: 14 }}><Loading /></div>}
            {data && data.rooms.length === 0 && <div style={{ padding: 16, fontSize: 13, color: T.mute }}>조건에 맞는 대화방이 없습니다</div>}
            {(data?.rooms || []).map(r => {
              const on = room?.id === r.id
              const [sl, st] = SCOPE_BADGE[r.scope] || ['', 'gray']
              return (
                <button key={r.id} onClick={() => openRoom(r)}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '11px 16px', border: 'none', borderBottom: `1px solid ${T.lineSf}`,
                    borderLeft: `3px solid ${on ? T.accent : 'transparent'}`, background: on ? '#eaf2ff' : '#fff', color: T.text, cursor: 'pointer', fontFamily: T.font }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <b style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{r.title}</b>
                    {r.type === 'group' && <span style={{ fontSize: 11, color: T.sub, display: 'inline-flex', alignItems: 'center', gap: 2 }}><Users size={11} />{r.participants}</span>}
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                    <Badge tone={st}>{sl}{r.scope === 'external' && r.externalCompanies ? ` · ${r.externalCompanies}` : ''}</Badge>
                    <span style={{ fontSize: 11, color: T.sub }}>메시지 {r.messageCount} · 첨부 {r.fileCount}</span>
                    <span style={{ fontSize: 11, color: T.mute, marginLeft: 'auto' }}>{fmt(r.lastMessageAt)}</span>
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        <div style={{ background: T.card, border: `1px solid ${T.line}`, borderRadius: T.radius, boxShadow: T.shadow, display: 'flex', flexDirection: 'column', minWidth: 0, overflow: 'hidden' }}>
          {!room && <div style={{ margin: 'auto', fontSize: 13, color: T.mute }}>왼쪽에서 대화방을 선택하거나 키워드로 검색하세요</div>}
          {room && (
            <>
              <div style={{ padding: '12px 16px', borderBottom: `1px solid ${T.lineSf}`, display: 'flex', alignItems: 'center', gap: 8 }}>
                <b style={{ fontSize: 14 }}>{room.title}</b>
                <span style={{ fontSize: 12, color: T.sub }}>퇴사자가 볼 수 있었던 구간만 표시 · 읽기 전용</span>
              </div>
              <div ref={boxRef} onCopy={e => e.preventDefault()}
                style={{ flex: 1, overflowY: 'auto', maxHeight: '64vh', padding: 16, display: 'flex', flexDirection: 'column', gap: 10,
                  background: '#f8fafc', backgroundImage: wm, backgroundRepeat: 'repeat', userSelect: 'none', WebkitUserSelect: 'none' }}>
                {hasMore && <div style={{ textAlign: 'center' }}><Btn sm disabled={loading} onClick={loadOlder}>이전 대화 더 보기</Btn></div>}
                {loading && !msgs.length && <Loading />}
                {!loading && !msgs.length && <div style={{ fontSize: 13, color: T.mute }}>표시할 메시지가 없습니다</div>}
                {msgs.map(m => (
                  <div key={m.id} data-mid={m.id} style={{ display: 'flex', flexDirection: 'column', alignItems: m.isTarget ? 'flex-end' : 'flex-start' }}>
                    <div style={{ fontSize: 11, color: T.sub, marginBottom: 3 }}>
                      <b style={{ color: T.text, fontWeight: 600 }}>{m.senderName}</b> · {fmt(m.createdAt)}{m.edited ? ' · 수정됨' : ''}
                    </div>
                    <div style={{ maxWidth: '78%', padding: '8px 12px', borderRadius: m.isTarget ? '12px 4px 12px 12px' : '4px 12px 12px 12px',
                      fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                      background: m.isTarget ? '#eaf2ff' : '#fff', border: `1px solid ${hit === m.id ? '#f59e0b' : m.isTarget ? '#c9dbf8' : T.line}`,
                      boxShadow: hit === m.id ? '0 0 0 3px rgba(245,158,11,.25)' : 'none',
                      color: m.isDeleted ? T.mute : T.text, fontStyle: m.isDeleted ? 'italic' : 'normal' }}>
                      {m.isDeleted ? '삭제된 메시지입니다'
                        : m.hasFile ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <FileText size={15} color={T.accent} /> {mark(m.fileName || '첨부파일')} <span style={{ color: T.mute, fontSize: 11 }}>{size(m.fileSize)}</span>
                            {(previewKind(m.fileName) || 'none') !== 'none' && <Btn sm onClick={() => setPv(m)}><Eye size={12} /> 미리보기</Btn>}
                            <Btn sm onClick={() => download(m)}><Download size={12} /> 받기</Btn>
                          </span>
                        ) : (m.type === 'text' || m.type === 'system') ? mark(m.content) : `[${m.type}] ${m.content || ''}`}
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

// ── 메인 — 열람 관리 ──────────────────────────────
const LIST_FILTER = [['active', '진행 중'], ['ended', '종료'], ['all', '전체']]
export default function HistoryView({ toast, viewer }) {
  const [data, setData] = useState(null)
  const [mode, setMode] = useState('list')   // list | form | view
  const [viewing, setViewing] = useState(null)
  const [eventsOf, setEventsOf] = useState(null)
  const [busy, setBusy] = useState(null)
  const [filter, setFilter] = useState('active')

  const load = () => tenantAdminAPI.historyRequests().then(setData).catch(e => toast(e.message, true))
  useEffect(() => { load() }, [])

  const act = async (key, fn, msg) => {
    setBusy(key)
    try { await fn(); toast(msg); load() } catch (e) { toast(e.message, true) } finally { setBusy(null) }
  }
  const approve = async (r) => {
    if (!(await appConfirm({ title: '2. 승인 처리', confirmLabel: '승인',
      message: `${r.requester.name} 님의 열람 요청을 승인할까요?\n\n대상: ${r.target.name}\n사유: ${r.reason}\n\n승인 후 7일간 요청자만 열람할 수 있습니다.${r.selfDecide ? '\n\n※ 담당자가 1명뿐이라 본인 요청을 직접 승인합니다. 감사 기록에 "본인 승인"으로 남습니다.' : ''}` }))) return
    act(r.id, () => tenantAdminAPI.approveHistory(r.id), '승인했습니다')
  }
  const reject = async (r) => {
    const note = await appPrompt({ title: '2. 승인 처리 — 반려', danger: true, confirmLabel: '반려', minLength: 2,
      message: `${r.requester.name} 님의 요청(대상: ${r.target.name})을 반려합니다.\n반려 사유는 요청자에게 표시되고 이력에 남습니다.`,
      placeholder: '반려 사유 (2자 이상)' })
    if (note) act(r.id, () => tenantAdminAPI.rejectHistory(r.id, note), '반려했습니다')
  }
  const cancel = async (r) => {
    if (!(await appConfirm({ title: '열람 요청 취소', message: '열람 요청을 취소할까요?', confirmLabel: '요청 취소', cancelLabel: '닫기' }))) return
    act(r.id, () => tenantAdminAPI.cancelHistory(r.id), '취소했습니다')
  }
  const endFromList = async (r) => {
    if (!(await appConfirm({ title: '4. 열람 종료', confirmLabel: '열람 종료', danger: true,
      message: `${r.target.name} 열람을 종료할까요?\n종료 후에는 상세 내용을 볼 수 없습니다.` }))) return
    act(r.id, () => tenantAdminAPI.historyEnd(r.id), '열람을 종료했습니다')
  }

  if (mode === 'view' && viewing) return (
    <Viewer request={viewing} viewer={viewer} toast={toast}
      onBack={() => { setMode('list'); setViewing(null); load() }}
      onEnded={() => { setMode('list'); setViewing(null); load() }} />
  )

  const rows = (data?.requests || []).filter(r =>
    filter === 'all' ? true : filter === 'ended' ? ['ended', 'rejected', 'cancelled'].includes(r.status) : ['pending', 'approved'].includes(r.status))
  const statusBadge = (r) => r.status === 'pending' ? <Badge tone="warn">승인 대기</Badge>
    : r.status === 'approved' ? (r.startedAt ? <Badge tone="info">열람 중</Badge> : <Badge tone="ok">열람 가능</Badge>)
    : r.status === 'ended' ? <Badge>{r.endReason === 'expired' ? '종료(기간 만료)' : '열람 종료'}</Badge>
    : r.status === 'rejected' ? <Badge tone="dang">반려</Badge> : <Badge>요청 취소</Badge>

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* 단계별 프로세스 안내 */}
      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <StepBar request={null} />
          <span style={{ fontSize: 12, color: T.sub, lineHeight: 1.6, flex: '1 1 320px' }}>
            요청 사유와 함께 <b>열람 요청</b> → <b>다른 담당자</b>가 승인 → <b>요청자만 7일간</b> 읽기 전용 열람 → 직접 종료하거나 기한이 지나면 <b>열람 종료</b>.
            종료 후에는 상세를 볼 수 없으며, 열람·검색 키워드·다운로드 등 모든 이벤트가 이력에 남습니다.
          </span>
          <Btn kind="add" onClick={() => setMode('form')} disabled={mode === 'form'}><FilePlus2 size={14} /> 1. 열람 요청</Btn>
        </div>
      </Card>
      {data && data.adminCount < 2 && (
        <Notice tone="warn">담당자가 1명뿐이라 본인이 요청한 열람도 직접 승인할 수 있습니다(감사 기록에 "본인 승인"으로 남음). 이중 확인을 위해 '담당자 관리'에서 담당자를 1명 이상 더 지정하는 것을 권장합니다.</Notice>
      )}
      {mode === 'form' && <RequestForm toast={toast} onCancel={() => setMode('list')} onDone={() => { setMode('list'); load() }} />}

      <FilterCard>
        <Label>구분</Label>
        <Seg items={LIST_FILTER.map(([k, l]) => [k, `${l} ${(data?.requests || []).filter(r => k === 'all' ? true : k === 'ended' ? ['ended', 'rejected', 'cancelled'].includes(r.status) : ['pending', 'approved'].includes(r.status)).length}`])}
          value={filter} onChange={setFilter} />
      </FilterCard>

      <TableCard title={`총 ${rows.length}건`}
        head={['대상자', '요청 · 사유', '진행 단계', '상태', '열람 현황', '관리']}
        empty={data && rows.length === 0 ? '해당하는 열람 요청이 없습니다' : null}>
        {rows.map(r => (
          <tr key={r.id}>
            <td style={td}><b>{r.target.name}</b><div style={{ fontSize: 11, color: T.sub }}>{r.target.email}</div></td>
            <td style={{ ...td, maxWidth: 300 }}>
              <div style={{ fontSize: 12, color: T.sub }}>{r.requester.name}{r.isMine && ' (나)'} · {fmt(r.createdAt)}</div>
              <div>{r.reason}</div>
              {r.decisionNote && <div style={{ fontSize: 11, color: r.status === 'rejected' ? '#dc2626' : T.mute }}>처리 의견: {r.decisionNote}</div>}
            </td>
            <td style={td}><StepBar request={r} compact /></td>
            <td style={td}>
              {statusBadge(r)}
              {r.status === 'approved' && <div style={{ fontSize: 11, color: T.sub, marginTop: 3 }}>기한 {fmt(r.expiresAt)}</div>}
              {r.approver && <div style={{ fontSize: 11, color: T.mute, marginTop: 2 }}>승인자 {r.approver.name}</div>}
            </td>
            <td style={{ ...tdSub, fontSize: 12 }}>
              {r.startedAt ? <>
                <div>{fmt(r.startedAt)} ~ {r.endedAt ? fmt(r.endedAt) : '진행 중'}</div>
                <div>방 {r.stats.roomsViewed} · 검색 {r.stats.searches} · 다운로드 {r.stats.downloads}</div>
              </> : '—'}
            </td>
            <td style={td}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {r.canDecide && <>
                  <Btn sm kind="primary" disabled={busy === r.id} onClick={() => approve(r)}>승인</Btn>
                  <Btn sm kind="del" disabled={busy === r.id} onClick={() => reject(r)}>반려</Btn>
                </>}
                {r.isMine && r.status === 'pending' && <Btn sm disabled={busy === r.id} onClick={() => cancel(r)}>요청 취소</Btn>}
                {r.canView && <Btn sm kind="add" onClick={() => { setViewing(r); setMode('view') }}>3. 열람</Btn>}
                {r.canEnd && <Btn sm kind="del" disabled={busy === r.id} onClick={() => endFromList(r)}>4. 종료</Btn>}
                <Btn sm onClick={() => setEventsOf(r)}><ListChecks size={12} /> 이력</Btn>
              </div>
            </td>
          </tr>
        ))}
      </TableCard>
      {eventsOf && <EventsModal request={eventsOf} onClose={() => setEventsOf(null)} />}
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
  const save = async (patch) => {
    setBusy(true)
    try { const r = await tenantAdminAPI.saveSettings(patch); setS(r); toast('저장했습니다'); loadPv() }
    catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  if (!s) return null
  const row = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '12px 0', borderBottom: `1px solid ${T.lineSf}` }
  return (
    <Card title="퇴사자 열람 옵션" style={{ maxWidth: 760 }}>
      <div style={row}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>열람 시 함께 대화한 동료에게 알림</div>
          <div style={{ fontSize: 12, color: T.sub, marginTop: 4, lineHeight: 1.6 }}>
            퇴사자 대화방을 처음 열람할 때, 그 방의 <b>재직 중인 우리 회사 동료</b>에게 '대화 이력 열람 안내' 알림을 보냅니다.<br />
            외부 협력사·타사 참여자에게는 보내지 않습니다.
          </div>
        </div>
        <Switch on={s.notifyParticipants} disabled={busy} onChange={(v) => save({ notifyParticipants: v })} />
      </div>
      <div style={{ ...row, borderBottom: 'none', alignItems: 'flex-start', flexDirection: 'column' }}>
        <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>퇴사 후 보존 기간</div>
            <div style={{ fontSize: 12, color: T.sub, marginTop: 4, lineHeight: 1.6 }}>보존 기간이 지난 퇴사자를 '파기 대상'으로 표시합니다.</div>
          </div>
          <select value={s.retentionYears ?? ''} disabled={busy}
            onChange={e => save({ retentionYears: e.target.value ? Number(e.target.value) : null })}
            style={{ height: 34, padding: '0 10px', background: '#fff', border: `1px solid ${T.inLine}`, borderRadius: T.radiusCtl, color: T.text, fontSize: 13, fontFamily: T.font }}>
            <option value="">미설정</option>
            {[1, 2, 3, 5, 7, 10].map(y => <option key={y} value={y}>{y}년</option>)}
          </select>
        </div>
        <Notice tone="warn">현재는 대상 확인만 가능하며 <b>자동 파기는 하지 않습니다.</b></Notice>
        {pv && (
          <div style={{ width: '100%', fontSize: 12, color: T.sub, lineHeight: 1.8 }}>
            {pv.retentionYears
              ? <>파기 대상 <b style={{ color: pv.due.length ? '#b7791f' : T.text }}>{pv.due.length}명</b>
                  {pv.due.slice(0, 10).map(d => <div key={d.id}>· {d.name} ({d.email}) — 퇴사 {fmt(d.deactivatedAt)}</div>)}
                  {pv.due.length > 10 && <div>외 {pv.due.length - 10}명</div>}</>
              : '보존 기간 미설정'}
            {pv.unknownDateCount > 0 && <div style={{ color: T.mute }}>※ 퇴사일 기록이 없는 퇴사자 {pv.unknownDateCount}명은 계산에서 제외됩니다 (2026-11-24 이전 퇴사).</div>}
          </div>
        )}
      </div>
    </Card>
  )
}
