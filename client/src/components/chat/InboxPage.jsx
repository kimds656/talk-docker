// 경로: client/src/components/chat/InboxPage.jsx
// 기능: [FIX 2026-05-19 v9] "초대" 메뉴 — 그리드 뷰
//
// 변경사항 (v9):
//   컬럼: 발송구분 / 초대일자 / 초대자 / 소속구분 / 초대상대방 / 승인(거부)일자 / 탈퇴일자 / 상태
//   소속구분: ERP / 파트너 배지

import { useState, useMemo, useEffect, useCallback } from 'react'
import { Inbox, Send, ArrowDownLeft, Users as UsersIcon, Search, X } from 'lucide-react'
import useStore from '../../store/useStore'
import http from '../../api'

// ─────────────────────────────────────────────────────────────
// 시간 포맷 헬퍼
// ─────────────────────────────────────────────────────────────
function fmtSmart(dt) {
  if (!dt) return ''
  const d = new Date(dt)
  if (isNaN(d.getTime())) return ''
  const now = new Date()
  const isToday = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate()
  if (isToday) {
    const h = d.getHours(), m = String(d.getMinutes()).padStart(2,'0')
    const ampm = h < 12 ? '오전' : '오후'
    const h12 = h % 12 || 12
    return `${ampm} ${h12}:${m}`
  }
  const yy = String(d.getFullYear()).slice(2)
  const mm = String(d.getMonth()+1).padStart(2,'0')
  const dd = String(d.getDate()).padStart(2,'0')
  return `${yy}.${mm}.${dd}`
}
function fmtDateTime(ts) { return fmtSmart(ts) }

function fmtDate(ts) {
  if (!ts) return '-'
  try {
    const d = ts instanceof Date ? ts : new Date(typeof ts === 'number' ? ts : ts)
    if (isNaN(d.getTime())) return '-'
    const pad = v => String(v).padStart(2, '0')
    return `${d.getFullYear()}.${pad(d.getMonth()+1)}.${pad(d.getDate())}`
  } catch { return '-' }
}

function timeAgo(dateStr) { return fmtSmart(dateStr) }

// ─────────────────────────────────────────────────────────────
// 발송구분 배지 (발송 / 수신)
// ─────────────────────────────────────────────────────────────
function DirBadge({ dir }) {
  const isSend = dir === 'send'
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4,
      padding: '2px 7px', borderRadius: 8,
      background: isSend ? '#E6F1FB' : '#E1F5EE',
      color: isSend ? '#185FA5' : '#0F6E56',
      fontSize: 11, fontWeight: 500, whiteSpace: 'nowrap',
    }}>
      {isSend ? <Send size={11} /> : <ArrowDownLeft size={11} />}
      {isSend ? '발송' : '수신'}
    </span>
  )
}

// ─────────────────────────────────────────────────────────────
// 소속구분 배지 (ERP / 파트너)
// ─────────────────────────────────────────────────────────────
function OrgBadge({ orgType }) {
  // orgType: 'erp' | 'partner'
  const isPartner = orgType === 'partner'
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center',
      padding: '2px 7px', borderRadius: 8,
      background: isPartner ? '#EAF3DE' : '#FFF0E8',
      color: isPartner ? '#3B6D11' : '#C07030',
      fontSize: 11, fontWeight: 500, whiteSpace: 'nowrap',
    }}>
      {isPartner ? '파트너' : 'ERP'}
    </span>
  )
}

// ─────────────────────────────────────────────────────────────
// 상태 배지
// ─────────────────────────────────────────────────────────────
function StatusBadge({ status }) {
  const config = {
    pending:   { label: '대기중',   bg: '#FAEEDA', color: '#854F0B', dot: '#EF9F27' },
    joined:    { label: '가입완료', bg: '#EAF3DE', color: '#3B6D11', dot: '#639922' },
    used:      { label: '가입완료', bg: '#EAF3DE', color: '#3B6D11', dot: '#639922' },
    accepted:  { label: '수락됨',   bg: '#EAF3DE', color: '#3B6D11', dot: '#639922' },
    rejected:  { label: '거절됨',   bg: '#FCEBEB', color: '#A32D2D', dot: '#E24B4A' },
    expired:   { label: '만료됨',   bg: '#F1EFE8', color: '#5F5E5A', dot: '#888780' },
    withdrawn: { label: '탈퇴',     bg: '#EEEDFE', color: '#534AB7', dot: '#7F77DD' },
  }[status] || { label: status || '-', bg: '#F1EFE8', color: '#5F5E5A', dot: '#888780' }

  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4,
      padding: '2px 8px', borderRadius: 10,
      background: config.bg, color: config.color,
      fontSize: 11, fontWeight: 500, whiteSpace: 'nowrap',
    }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: config.dot, flexShrink: 0 }} />
      {config.label}
    </span>
  )
}

// ─────────────────────────────────────────────────────────────
// 그리드 단일 행
// 컬럼 순서: 초대일자 / 발송구분 / 상태 / 초대자 / 소속구분 / 초대상대방 / 승인(거부)일자 / 탈퇴일자
// ─────────────────────────────────────────────────────────────
function GridRow({ row, showDir, gridTemplate }) {
  const [hovered, setHovered] = useState(false)

  const cell = {
    fontSize: 13, fontWeight: 400, color: 'var(--text-2)',
    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', lineHeight: 1.4,
  }

  const approvalDate = row.approvalAt || row.rejectedAt || row.joinedAt || row.usedAt || null
  const isRejected = row.status === 'rejected'
  const invitedFull = row.invitedAt ? fmtDateTime(row.invitedAt) : '-'

  // 셀 공통 — 세로 중앙 정렬
  const cellWrap = { display: 'flex', alignItems: 'center', overflow: 'hidden' }

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'grid',
        gridTemplateColumns: gridTemplate,
        padding: '0 24px',
        gap: 12,
        height: 48,
        alignItems: 'center',
        background: hovered ? 'var(--list-hover-bg, rgba(0,0,0,0.04))' : 'transparent',
        borderBottom: '0.5px solid var(--border-s)',
        transition: 'background 0.12s',
      }}
    >
      {/* 초대일자 */}
      <div style={cellWrap}><span style={cell}>{invitedFull}</span></div>

      {/* 발송구분 — 전체/미응답 탭에서만 */}
      {showDir && (
        <div style={cellWrap}><DirBadge dir={row.dir} /></div>
      )}

      {/* 상태 */}
      <div style={cellWrap}><StatusBadge status={row.status} /></div>

      {/* 초대자 */}
      <div style={cellWrap}><span style={cell}>{row.inviterName || '-'}</span></div>

      {/* 소속구분 */}
      <div style={cellWrap}><OrgBadge orgType={row.orgType} /></div>

      {/* 초대상대방 */}
      <div style={cellWrap}><span style={cell}>{row.targetEmail || '-'}</span></div>

      {/* 승인(거부)일자 */}
      <div style={cellWrap}>
        <span style={{ ...cell, fontSize: 11.5, color: isRejected ? '#E24B4A' : 'var(--text-2)' }}>
          {fmtDate(approvalDate)}
        </span>
      </div>

      {/* 탈퇴일자 */}
      <div style={cellWrap}>
        <span style={{ ...cell, fontSize: 11.5, color: row.withdrawnAt ? '#E24B4A' : 'var(--text-4)' }}>
          {fmtDate(row.withdrawnAt)}
        </span>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// 그리드 컨테이너 — 헤더 + 바디
// ─────────────────────────────────────────────────────────────
function InviteGrid({ rows, loading, emptyMessage, showDir }) {
  // 컬럼 순서: 초대일자 / 발송구분(조건) / 상태 / 초대자 / 소속구분 / 초대상대방 / 승인(거부)일자 / 탈퇴일자
  // [FIX 2026-05-19] 컬럼 폭을 fr 비율 기반으로 변경
  //   기존: 고정 px 위주 + 초대상대방 1fr → 좌/우 컬럼 비좁고 한 컬럼만 너무 넓음
  //   변경: 텍스트 컬럼은 fr 비율, 배지/짧은 텍스트는 minmax 로 최소폭 보장
  //         → 화면 가로 공간을 균등하게 활용
  const gridTemplate = showDir
    ? 'minmax(140px,1.2fr) minmax(80px,0.7fr) minmax(90px,0.8fr) minmax(140px,1.2fr) minmax(80px,0.7fr) minmax(200px,2fr) minmax(120px,1fr) minmax(110px,0.9fr)'
    : 'minmax(140px,1.2fr) minmax(90px,0.8fr) minmax(140px,1.2fr) minmax(80px,0.7fr) minmax(200px,2fr) minmax(120px,1fr) minmax(110px,0.9fr)'

  const headerCols = [
    { key: 'invitedAt',   label: '초대일자'      },
    ...(showDir ? [{ key: 'dir', label: '발송구분' }] : []),
    { key: 'status',      label: '상태'          },
    { key: 'inviterName', label: '초대자'        },
    { key: 'orgType',     label: '소속구분'      },
    { key: 'targetEmail', label: '초대상대방'    },
    { key: 'approvalAt',  label: '승인(거부)일자' },
    { key: 'withdrawnAt', label: '탈퇴일자'      },
  ]

  if (loading) {
    return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: 'var(--text-3)', fontSize: 13 }}>
        불러오는 중...
      </div>
    )
  }

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
      {/* 헤더 행 — 쪽지 상세페이지와 동일한 스타일 */}
      <div style={{
        display: 'grid', gridTemplateColumns: gridTemplate,
        padding: '0 24px', height: 32, alignItems: 'center',
        gap: 12,
        background: '#f8f9fc',
        borderBottom: '0.5px solid var(--border-s)',
        flexShrink: 0,
      }}>
        {headerCols.map(col => (
          <div key={col.key} style={{
            fontSize: 13, fontWeight: 400, color: 'var(--text-3)',
            whiteSpace: 'nowrap',
            overflow: 'hidden', textOverflow: 'ellipsis',
          }}>
            {col.label}
          </div>
        ))}
      </div>

      {/* 데이터 행 */}
      <div style={{ flex: 1, overflowY: 'auto', background: 'transparent' }}>
        {rows.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center',
            justifyContent: 'center', gap: 12, padding: '60px 20px' }}>
            <div style={{ width: 56, height: 56, borderRadius: '50%',
              background: 'var(--bg-surface)', display: 'grid', placeItems: 'center' }}>
              <Inbox size={28} strokeWidth={1.4} color="var(--text-3)" style={{ opacity: 0.5 }} />
            </div>
            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-2)' }}>{emptyMessage}</div>
          </div>
        ) : (
          rows.map((row, idx) => (
            <GridRow key={row.id || idx} row={row} showDir={showDir} gridTemplate={gridTemplate} />
          ))
        )}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// row 정규화 헬퍼 — API 응답 → 그리드 행
// ─────────────────────────────────────────────────────────────
function normalizeRow(inv) {
  const isUsed      = inv.status === 'used' || inv.status === 'joined'
  const isExpired   = inv.isExpired || inv.status === 'expired'
  const isWithdrawn = inv.status === 'withdrawn'
  const isAccepted  = inv.status === 'accepted'
  const isRejected  = inv.status === 'rejected'

  const status = isWithdrawn ? 'withdrawn'
               : isUsed      ? 'joined'
               : isAccepted  ? 'accepted'
               : isRejected  ? 'rejected'
               : isExpired   ? 'expired'
               : 'pending'

  // 소속구분: memberType 2=파트너, 9=게스트(파트너), 나머지=ERP
  const mt = Number(inv.memberType || inv.targetMemberType || 0)
  const orgType = (mt === 2 || mt === 9) ? 'partner' : 'erp'

  // 승인(거부)일자
  const approvalAt = inv.approvalAt || inv.acceptedAt
    || (isUsed    ? (inv.joinedAt || inv.usedAt)    : null)
    || (isRejected ? (inv.rejectedAt || inv.updatedAt) : null)

  const invitedAt = inv.createdAt || inv.invitedAt || inv.sentAt

  return {
    id:           inv.id,
    dir:          inv.dir || 'send',
    invitedAt,
    invitedTime:  invitedAt ? fmtDateTime(invitedAt).split(' ')[1] : '',
    inviterName:  inv.senderName  || inv.inviterName  || '-',
    inviterDept:  inv.senderDept  || inv.inviterDept  || '',
    orgType,
    targetEmail:  inv.email       || inv.targetEmail  || '-',
    targetName:   inv.targetName  || '',
    approvalAt,
    joinedAt:     inv.joinedAt    || (isUsed ? inv.usedAt : null),
    withdrawnAt:  inv.withdrawnAt || (isWithdrawn ? inv.updatedAt : null),
    status,
  }
}

// ─────────────────────────────────────────────────────────────
// InboxPage — 메인
// ─────────────────────────────────────────────────────────────
export default function InboxPage({ ws, onCallAccept, onGroupAccept, onDirectAccept, onPartnerAccept,
  filter = 'all',
  isMobile = false,
}) {
  const user                  = useStore(s => s.user)
  const users                 = useStore(s => s.users)
  const pendingDirectRequests = useStore(s => s.pendingDirectRequests) || []
  const pendingPartnerInvites = useStore(s => s.pendingPartnerInvites) || []

  // ── API: 전체 이력 (동일 ERP사 공유) ──
  const [allHistory, setAllHistory] = useState([])
  const [historyLoading, setHistoryLoading] = useState(false)

  const tab = filter || 'all'
  const needsHistory = ['all','sent','received','pending','approved','rejected','expired','withdrawn'].includes(tab)

  const fetchHistory = useCallback(() => {
    if (!needsHistory) return
    setHistoryLoading(true)
    http.get('/external-invites/history')
      .then(data => setAllHistory(Array.isArray(data) ? data : []))
      .catch(() => setAllHistory([]))
      .finally(() => setHistoryLoading(false))
  }, [tab])

  // 탭 전환 시 API 호출
  useEffect(() => { fetchHistory() }, [fetchHistory])

  // at:invite:refresh 이벤트 수신 → 실시간 갱신
  useEffect(() => {
    const handler = () => fetchHistory()
    window.addEventListener('at:invite:refresh', handler)
    return () => window.removeEventListener('at:invite:refresh', handler)
  }, [fetchHistory])

  // ── 이력 rows 정규화 ──
  const historyRows = useMemo(() => allHistory.map(normalizeRow), [allHistory])

  // ── 미응답 rows (로컬 store 기반) ──
  const pendingRows = useMemo(() => {
    const list = []

    // 내가 보낸 파트너 초대 대기중
    for (const pi of pendingPartnerInvites) {
      const mt = Number(pi.memberType || 0)
      list.push({
        id:          `sent_partner_${pi.id}`,
        dir:         'send',
        invitedAt:   pi.createdAt,
        invitedTime: pi.createdAt ? fmtDateTime(pi.createdAt).split(' ')[1] : '',
        inviterName: pi.senderName || user?.username || '-',
        inviterDept: pi.senderDept || user?.department || '',
        orgType:     (mt === 2 || mt === 9) ? 'partner' : 'erp',
        targetEmail: pi.email,
        targetName:  pi.targetName || '',
        approvalAt:  null,
        joinedAt:    pi.joinedAt || null,
        withdrawnAt: pi.withdrawnAt || null,
        status:      'pending',
      })
    }

    // 받은 파트너 초대 대기중
    for (const req of pendingDirectRequests) {
      const isReceived = req.target_id === user?.id || req.targetId === user?.id
      if (!isReceived) continue
      const requesterUser = (users || []).find(u => u.id === (req.requester_id || req.requesterId))
      const isPartner = requesterUser &&
        (Number(requesterUser.memberType) === 2 || Number(requesterUser.memberType) === 9)
      if (!isPartner) continue
      list.push({
        id:          `recv_direct_${req.id}`,
        dir:         'recv',
        invitedAt:   req.created_at,
        invitedTime: req.created_at ? fmtDateTime(req.created_at).split(' ')[1] : '',
        inviterName: req.requester_name || requesterUser?.username || '-',
        inviterDept: requesterUser?.department || '',
        orgType:     'partner',
        targetEmail: user?.email || '-',
        targetName:  user?.username || '',
        approvalAt:  null,
        joinedAt:    null,
        withdrawnAt: null,
        status:      'pending',
      })
    }

    list.sort((a, b) => new Date(b.invitedAt || 0) - new Date(a.invitedAt || 0))
    return list
  }, [pendingPartnerInvites, pendingDirectRequests, user, users])

  // ── 탭별 rows / 옵션 ──
  const { rows, loading, emptyMessage, showDir } = useMemo(() => {
    if (tab === 'sent') return {
      rows:         historyRows.filter(r => r.dir === 'send'),
      loading:      historyLoading,
      emptyMessage: '발송한 초대가 없습니다',
      showDir:      false,
    }
    if (tab === 'received') return {
      rows:         historyRows.filter(r => r.dir === 'recv'),
      loading:      historyLoading,
      emptyMessage: '수신한 초대가 없습니다',
      showDir:      false,
    }
    if (tab === 'pending') return {
      // [FIX 2026-05-21] historyRows 기반 — store pendingRows와 건수 불일치 해소
      rows:         historyRows.filter(r => r.status === 'pending'),
      loading:      historyLoading,
      emptyMessage: '대기 중인 초대가 없습니다',
      showDir:      true,
    }
    // 상태별 filter (approved/rejected/expired/withdrawn)
    if (tab === 'approved') return {
      rows:         historyRows.filter(r => ['joined','accepted','used','approved'].includes(r.status)),
      loading:      historyLoading,
      emptyMessage: '완료된 초대가 없습니다',
      showDir:      true,
    }
    if (tab === 'rejected') return {
      rows:         historyRows.filter(r => r.status === 'rejected'),
      loading:      historyLoading,
      emptyMessage: '거절된 초대가 없습니다',
      showDir:      true,
    }
    if (tab === 'expired') return {
      rows:         historyRows.filter(r => r.status === 'expired'),
      loading:      historyLoading,
      emptyMessage: '만료된 초대가 없습니다',
      showDir:      true,
    }
    if (tab === 'withdrawn') return {
      rows:         historyRows.filter(r => r.status === 'withdrawn'),
      loading:      historyLoading,
      emptyMessage: '탈퇴한 초대가 없습니다',
      showDir:      true,
    }
    // 'all'
    return {
      rows:         historyRows,
      loading:      historyLoading,
      emptyMessage: '초대 이력이 없습니다',
      showDir:      true,
    }
  }, [tab, historyRows, historyLoading, pendingRows])

  const pendingCount = pendingRows.length

  // ── 검색 상태 ──
  const [searchQ, setSearchQ] = useState('')

  // 검색 필터 적용 (초대자 / 소속 / 이메일 / 상대방 이름)
  const filteredRows = useMemo(() => {
    if (!searchQ.trim()) return rows
    const q = searchQ.trim().toLowerCase()
    return rows.filter(r =>
      (r.inviterName  || '').toLowerCase().includes(q) ||
      (r.inviterDept  || '').toLowerCase().includes(q) ||
      (r.targetEmail  || '').toLowerCase().includes(q) ||
      (r.targetName   || '').toLowerCase().includes(q)
    )
  }, [rows, searchQ])

  const FILTER_LABEL = {
    all:       '전체',
    sent:      '발신이력',
    received:  '수신이력',
    pending:   '대기',
    approved:  '완료',
    rejected:  '거절',
    expired:   '만료',
    withdrawn: '탈퇴',
  }
  const headerTitle = FILTER_LABEL[tab] || '전체'

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column',
      background: '#fff', minHeight: 0, overflow: 'hidden' }}>

      {/* ── 헤더 — 좌측 타이틀+건수 / 우측 1/3 검색창 ── */}
      <div style={{ height: 46, borderBottom: '0.5px solid var(--border-s)',
        background: '#fff',
        display: 'flex', alignItems: 'center',
        padding: '0 24px', gap: 12, flexShrink: 0 }}>

        {/* 좌측: 타이틀 + 건수 */}
        <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-1)', whiteSpace: 'nowrap' }}>
          {headerTitle}
        </span>
        {filteredRows.length > 0 && (
          <span style={{ fontSize: 11, color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
            {filteredRows.length}건
          </span>
        )}

        {/* 스페이서 */}
        <div style={{ flex: 1 }} />

        {/* 우측 1/3: 검색창 우측 정렬 */}
        <div style={{ width: '33%', display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 6,
            background: 'var(--bg-surface)', border: '0.5px solid var(--border-s)',
            borderRadius: 7, padding: '0 10px', height: 28, width: '100%', maxWidth: 400,
          }}>
            <Search size={12} color="var(--text-4)" style={{ flexShrink: 0 }} />
            <input
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              placeholder="초대자, 이메일, 상대방 검색..."
              style={{
                border: 'none', background: 'transparent', outline: 'none',
                fontSize: 12, color: 'var(--text-1)', width: '100%', fontFamily: 'inherit',
              }}
            />
            {searchQ && (
              <button onClick={() => setSearchQ('')} style={{
                border: 'none', background: 'none', cursor: 'pointer', padding: 0,
                display: 'flex', alignItems: 'center', color: 'var(--text-4)', flexShrink: 0,
              }}>
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── 그리드 ── */}
      <InviteGrid
        rows={filteredRows}
        loading={loading}
        emptyMessage={searchQ ? '검색 결과가 없습니다' : emptyMessage}
        showDir={showDir}
      />
    </div>
  )
}
