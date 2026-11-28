// 경로: src/components/modals/InviteBox.jsx
// [NEW] 쪽지 서브메뉴 — 초대 보낸함 / 초대 받은함
//   대상: 파트너 초대(이메일)만. 채팅방·강의·통화 초대는 제외(별도 통화알림 처리).
//   - 보낸함: GET /external-invites/history  (없으면 /external-invites/pending 폴백)
//   - 받은함: GET /direct-requests/received (전체 이력) + store.pendingDirectRequests 병합
import { useState, useEffect, useCallback, useMemo } from 'react'
import { Mail, Check, RefreshCw, Copy } from 'lucide-react'
import http from '../../api'
import useStore from '../../store/useStore'
import { appConfirm } from '../ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업

/* ── 상태 칩 ── */
const STATUS_META = {
  pending:   { label: '대기중',   bg: '#fff7ed', fg: '#c2410c', bd: '#fed7aa' },
  used:      { label: '참여완료', bg: '#f0fdf4', fg: '#15803d', bd: '#bbf7d0' },
  expired:   { label: '만료',     bg: '#f8fafc', fg: '#64748b', bd: '#e2e8f0' },
  accepted:  { label: '수락함',   bg: '#f0fdf4', fg: '#15803d', bd: '#bbf7d0' },
  rejected:  { label: '거절',     bg: '#fef2f2', fg: '#b91c1c', bd: '#fecaca' },
  declined:  { label: '거절',     bg: '#fef2f2', fg: '#b91c1c', bd: '#fecaca' },   // [p3] 파트너 초대 거절
  blocked:   { label: '차단',     bg: '#fef2f2', fg: '#b91c1c', bd: '#fecaca' },
  cancelled: { label: '취소됨',   bg: '#f8fafc', fg: '#64748b', bd: '#e2e8f0' },
  withdrawn: { label: '회수',     bg: '#f8fafc', fg: '#64748b', bd: '#e2e8f0' },
}

function StatusChip({ status }) {
  const m = STATUS_META[status] || STATUS_META.pending
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', height: 19, padding: '0 8px',
      borderRadius: 10, fontSize: 11, fontWeight: 600, lineHeight: 1,
      background: m.bg, color: m.fg, border: `0.5px solid ${m.bd}`, flexShrink: 0,
    }}>{m.label}</span>
  )
}

function fmt(d) {
  if (!d) return '-'
  const t = new Date(d)
  if (isNaN(t)) return '-'
  const now = new Date()
  const sameYear = t.getFullYear() === now.getFullYear()
  const mm = String(t.getMonth() + 1).padStart(2, '0')
  const dd = String(t.getDate()).padStart(2, '0')
  const hh = String(t.getHours()).padStart(2, '0')
  const mi = String(t.getMinutes()).padStart(2, '0')
  return sameYear ? `${mm}.${dd} ${hh}:${mi}` : `${String(t.getFullYear()).slice(2)}.${mm}.${dd}`
}

function EmptyBox({ text }) {
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center',
      justifyContent: 'center', gap: 10, color: 'var(--text-3)' }}>
      <Mail size={40} strokeWidth={1.2} style={{ opacity: 0.35 }} />
      <span style={{ fontSize: 13 }}>{text}</span>
    </div>
  )
}

/* ══════════════════════════════════════════════════════════
   InviteBox
   props: kind = 'sent' | 'recv'
══════════════════════════════════════════════════════════ */
export default function InviteBox({ kind = 'sent', onAcceptDirect }) {
  const isSent = kind === 'sent'

  const user  = useStore(s => s.user)
  const users = useStore(s => s.users) || []
  const pendingDirectRequests = useStore(s => s.pendingDirectRequests) || []

  const [rows, setRows]       = useState([])
  const [recvRows, setRecvRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [tick, setTick]       = useState(0)
  const [copiedId, setCopied] = useState(null)

  /* ── 보낸 초대: 서버 이력 ── */
  const loadSent = useCallback(async () => {
    setLoading(true)
    try {
      let data = await http.get('/external-invites/history').catch(() => null)
      // history 미배포 서버 폴백 — 대기중만이라도 표시
      if (!Array.isArray(data)) data = await http.get('/external-invites/pending').catch(() => [])
      const list = (Array.isArray(data) ? data : [])
        .filter(r => (r.inviteType || 'partner') === 'partner')
        .map(r => ({
          id:        r.id,
          email:     r.email || r.inviteeEmail || '-',
          status:    r.status === 'declined' ? 'declined'
                   : r.isExpired && r.status === 'pending' ? 'expired' : (r.status || 'pending'),
          isMember:  !!r.inviteeIsMember,   // [p3] 회원 수신자 표시
          declinedAt: r.declinedAt || null,
          createdAt: r.createdAt,
          expiresAt: r.expiresAt,
          usedAt:    r.usedAt || null,
          inviteUrl: r.inviteUrl || null,
        }))
        .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
      setRows(list)
    } catch { setRows([]) } finally { setLoading(false) }
  }, [])

  useEffect(() => { if (isSent) loadSent() }, [isSent, loadSent, tick])

  /* ── 받은 초대: 서버 전체 이력 ── */
  const loadRecv = useCallback(async () => {
    setLoading(true)
    try {
      // [p3 2026-10-01] 받은함 = 내 이메일로 온 파트너 초대 (1:1 요청 pending 은 폐지됨)
      const data = await http.get('/external-invites/received').catch(() => [])
      const list = (Array.isArray(data) ? data : []).map(r => ({
        id:        r.id,
        rid:       r.inviterId,
        name:      r.inviterName || '-',
        // 그룹방 지정 초대면 방 이름을 소속 뒤에 표시
        tenant:    [r.inviterTenant, r.roomName ? `${r.roomName} 방 초대` : ''].filter(Boolean).join(' · '),
        status:    r.status || 'pending',   // pending | accepted | declined | expired
        createdAt:   r.createdAt,
        respondedAt: r.respondedAt || null,
      }))
      setRecvRows(list)
    } catch { setRecvRows([]) } finally { setLoading(false) }
  }, [])

  useEffect(() => { if (!isSent) loadRecv() }, [isSent, loadRecv, tick])

  // 요청 수락/거절 후 즉시 갱신
  useEffect(() => {
    if (isSent) return
    const h = () => setTick(v => v + 1)
    window.addEventListener('at:invite:refresh', h)
    return () => window.removeEventListener('at:invite:refresh', h)
  }, [isSent])

  // 초대 발송/수락 시 즉시 갱신
  useEffect(() => {
    if (!isSent) return
    const h = () => setTick(v => v + 1)
    window.addEventListener('at:invite:refresh', h)
    return () => window.removeEventListener('at:invite:refresh', h)
  }, [isSent])

  /* ── [p3] 승인 / 거절 ── */
  const [busyId, setBusyId] = useState(null)
  const respond = async (row, action) => {
    if (busyId) return
    if (action === 'decline' && !await appConfirm(`${row.name}님의 초대를 거절할까요?`)) return
    setBusyId(row.id)
    try {
      const r = await http.post(`/external-invites/${row.id}/${action}`)
      if (action === 'accept' && r?.roomId) {
        window.dispatchEvent(new CustomEvent('at:room:openById', { detail: { roomId: r.roomId } }))
      }
    } catch (e) {
      window.alert(e?.message || '처리하지 못했습니다.')
    } finally {
      setBusyId(null)
      setTick(v => v + 1)
    }
  }

  /* ── 받은 초대: 서버 이력 + store 미응답 병합(서버 미반영분 보정) ── */
  const recvMerged = useMemo(() => {
    if (isSent) return []
    return recvRows   // [p4] 파트너 초대만 표시 — 1:1 요청(pending) 병합 중단
  }, [isSent, recvRows, pendingDirectRequests, users, user])

  const list = isSent ? rows : recvMerged

  const copyLink = (row) => {
    if (!row.inviteUrl) return
    navigator.clipboard.writeText(row.inviteUrl).then(() => {
      setCopied(row.id)
      setTimeout(() => setCopied(null), 1600)
    }).catch(() => {})
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%',
      overflow: 'hidden', fontFamily: 'inherit', background: '#fff' }}>

      {/* ── 툴바 ── */}
      <div style={{ height: 42, borderBottom: '0.5px solid var(--border-s)', display: 'flex',
        alignItems: 'center', padding: '0 16px', gap: 8, flexShrink: 0 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>
          {isSent ? '초대 보낸함' : '초대 받은함'}
        </span>
        <span style={{ fontSize: 12, color: 'var(--text-3)' }}>{list.length}건</span>
        <div style={{ flex: 1 }} />
        {(
          <button onClick={() => setTick(v => v + 1)}
            style={{ height: 28, padding: '0 10px', border: '0.5px solid var(--border-s)',
              borderRadius: 6, background: 'transparent', fontSize: 12, color: 'var(--text-2)',
              cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 4 }}>
            <RefreshCw size={12} />새로고침
          </button>
        )}
      </div>

      {/* ── 컬럼 헤더 ── */}
      <div style={{ height: 28, borderBottom: '0.5px solid var(--border-s)', background: '#f8f9fc',
        display: 'flex', alignItems: 'center', padding: '0 16px', gap: 8, flexShrink: 0 }}>
        <span style={{ fontSize: 13, color: 'var(--text-3)', flex: 1 }}>
          {isSent ? '초대한 이메일' : '초대한 사람'}
        </span>
        <span style={{ fontSize: 13, color: 'var(--text-3)', width: 64, textAlign: 'center', flexShrink: 0 }}>상태</span>
        <span style={{ fontSize: 13, color: 'var(--text-3)', width: 78, textAlign: 'right', flexShrink: 0 }}>
          {isSent ? '보낸날짜' : '받은날짜'}
        </span>
      </div>

      {/* ── 목록 ── */}
      {loading ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 13, color: 'var(--text-3)' }}>불러오는 중...</div>
      ) : list.length === 0 ? (
        <EmptyBox text={isSent ? '보낸 초대가 없습니다' : '받은 초대가 없습니다'} />
      ) : (
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {list.map(row => (
            <div key={row.id}
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '11px 16px',
                borderBottom: '0.5px solid var(--border-s)', transition: 'background .12s' }}
              onMouseEnter={e => { e.currentTarget.style.background = '#f8f9fc' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, color: 'var(--text-1)', overflow: 'hidden',
                  textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {isSent ? row.email : row.name}
                  {isSent && row.isMember && (
                    <span style={{ marginLeft: 6, fontSize: 10.5, padding: '1px 6px', borderRadius: 6,
                      background: '#f1f5f9', color: '#475569' }}>회원</span>
                  )}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 2,
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {isSent
                    ? (row.status === 'used'
                        ? `참여 ${fmt(row.usedAt)}`
                        : row.expiresAt ? `만료 ${fmt(row.expiresAt)}` : '')
                    : (row.status === 'accepted' && row.respondedAt
                        ? `${row.tenant ? row.tenant + ' · ' : ''}승인 ${fmt(row.respondedAt)}`
                        : row.status === 'declined' && row.respondedAt
                        ? `${row.tenant ? row.tenant + ' · ' : ''}거절 ${fmt(row.respondedAt)}`
                        : row.tenant)}
                </div>
              </div>

              <div style={{ width: 64, display: 'flex', justifyContent: 'center', flexShrink: 0 }}>
                <StatusChip status={row.status} />
              </div>

              <span style={{ width: 78, textAlign: 'right', fontSize: 12,
                color: 'var(--text-3)', flexShrink: 0 }}>{fmt(row.createdAt)}</span>

              {/* 보낸함: 대기중이면 링크 복사 */}
              {isSent && row.status === 'pending' && row.inviteUrl && (
                <button onClick={() => copyLink(row)} title="초대 링크 복사"
                  style={{ border: 'none', background: 'transparent', cursor: 'pointer',
                    color: copiedId === row.id ? '#15803d' : 'var(--text-3)', padding: 2,
                    display: 'flex', flexShrink: 0 }}>
                  {copiedId === row.id ? <Check size={13} /> : <Copy size={13} />}
                </button>
              )}

              {/* 받은함: [p3] 거절 / 승인 */}
              {!isSent && row.status === 'pending' && (
                <>
                  <button onClick={() => respond(row, 'decline')} disabled={busyId === row.id}
                    style={{ height: 26, padding: '0 10px', border: '0.5px solid var(--border-s)', borderRadius: 6,
                      background: 'transparent', color: 'var(--text-2)', fontSize: 12,
                      cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0 }}>
                    거절
                  </button>
                  <button onClick={() => respond(row, 'accept')} disabled={busyId === row.id}
                    style={{ height: 26, padding: '0 10px', border: 'none', borderRadius: 6,
                      background: 'var(--accent)', color: '#fff', fontSize: 12, fontWeight: 600,
                      cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0 }}>
                    승인
                  </button>
                </>
              )}
              {!isSent && row.status !== 'pending' && <span style={{ width: 13 }} />}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
