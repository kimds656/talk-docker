// 경로: client/src/pages/tenantAdmin/ui.jsx
// [NEW 2026-11-24] 고객사 관리자 화면 공통 디자인 — assetMail 메일관리자 화면과 같은 체계
//   기준: mail-docker/web/erp-tokens.css · app/admin.css (남색 사이드바 + 옅은 청회색 바탕 + 흰 카드)
//   값을 바꿀 때는 이 파일만 고친다. 화면 파일에서 색·크기를 따로 정하지 않는다.
import { useEffect } from 'react'
import { Search, X } from 'lucide-react'

export const T = {
  font: "'Noto Sans KR', 'Malgun Gothic', '맑은 고딕', system-ui, sans-serif",
  num:  "'SF Mono', ui-monospace, 'Cascadia Mono', 'Roboto Mono', Consolas, monospace",
  // 사이드바
  navBg: '#0f1b35', navTx: '#aebad3', navStr: '#ffffff', navCap: '#7f8db0', navHov: 'rgba(255,255,255,.07)',
  navOn: '#3b6fe0', navIcon: '#8fb1ff', navLine: 'rgba(255,255,255,.08)',
  // 면 · 선 · 글자
  canvas: '#f3f6fb', card: '#ffffff', line: '#e6eaf1', lineSf: '#eef1f6', head: '#f4f6fa',
  text: '#0f172a', sub: '#64748b', mute: '#94a3b8', ph: '#9aa4b2', inLine: '#cbd5e1',
  radius: 12, radiusCtl: 8, shadow: '0 1px 2px rgba(15,27,53,.04)',
  // 기능 색 (erp-tokens: 주=남색 / 추가=파랑 / 삭제=흰 바탕 빨강 / 보통=흰 바탕 회색)
  primary: '#1f3a68', primaryHv: '#172d52', add: '#2563eb', accent: '#2563eb',
  // 상태
  ok:   { bg: '#e3f3ec', bd: '#a9d3bf', tx: '#1c6b4d' },
  warn: { bg: '#fdf6e6', bd: '#e0c283', tx: '#7a5a12' },
  dang: { bg: '#fbecec', bd: '#e8a9a6', tx: '#8a2f2c' },
  info: { bg: '#f4f8fd', bd: '#cfd9e6', tx: '#2c4a70' },
  gray: { bg: '#f1f5f9', bd: '#dde3ec', tx: '#475569' },
  // KPI 아이콘 면
  tone: {
    b: ['#e8efff', '#2f5bd7'], p: ['#f0eaff', '#7a4fd6'], c: ['#e6f6fb', '#1a86a8'],
    g: ['#e7f7ee', '#1f8a52'], r: ['#ffeef0', '#d6455d'], o: ['#fff5e0', '#b7791f'],
  },
}

export const fmt  = (v) => v ? new Date(v).toLocaleString('ko-KR', { year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
export const fmtD = (v) => v ? new Date(v).toLocaleDateString('ko-KR', { year: '2-digit', month: '2-digit', day: '2-digit' }) : '—'

// ── 카드 ──────────────────────────────────────────────────────
export function Card({ title, right, children, pad = true, style }) {
  return (
    <div style={{ background: T.card, border: `1px solid ${T.line}`, borderRadius: T.radius, boxShadow: T.shadow, ...style }}>
      {(title || right) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 18px 10px' }}>
          {title && <b style={{ fontSize: 14, color: T.text }}>{title}</b>}
          <span style={{ flex: 1 }} />
          {right}
        </div>
      )}
      <div style={pad ? { padding: title ? '0 18px 16px' : '16px 18px' } : null}>{children}</div>
    </div>
  )
}

// 카드 머리 오른쪽 작은 이동 단추 ('전체보기 ›')
export function More({ onClick, children }) {
  return (
    <button onClick={onClick} style={{ height: 26, padding: '0 10px', borderRadius: 6, border: `1px solid ${T.line}`, background: '#fff',
      color: T.sub, fontSize: 12, cursor: 'pointer', fontFamily: T.font }}>{children} ›</button>
  )
}

// ── KPI ───────────────────────────────────────────────────────
export function Kpi({ tone = 'b', icon, label, value, sub, onClick }) {
  const [bg, fg] = T.tone[tone] || T.tone.b
  return (
    <div onClick={onClick} role={onClick ? 'button' : undefined}
      style={{ position: 'relative', display: 'flex', gap: 12, alignItems: 'center', padding: '16px 18px', background: T.card,
        border: `1px solid ${T.line}`, borderRadius: T.radius, boxShadow: T.shadow, cursor: onClick ? 'pointer' : 'default' }}
      onMouseEnter={e => { if (onClick) { e.currentTarget.style.borderColor = '#bfd0ee'; e.currentTarget.style.boxShadow = '0 6px 18px rgba(15,23,42,.07)' } }}
      onMouseLeave={e => { e.currentTarget.style.borderColor = T.line; e.currentTarget.style.boxShadow = T.shadow }}>
      <span style={{ flex: '0 0 38px', width: 38, height: 38, borderRadius: 10, background: bg, color: fg,
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{icon}</span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 12, color: T.sub }}>{label}</div>
        <div style={{ fontSize: 21, fontWeight: 700, color: T.text, lineHeight: 1.3, fontFamily: T.num }}>{value}</div>
        {sub && <div style={{ fontSize: 12, color: T.mute }}>{sub}</div>}
      </div>
      {onClick && <span style={{ position: 'absolute', right: 14, color: T.mute, fontSize: 18 }} aria-hidden="true">›</span>}
    </div>
  )
}

// ── 단추 ──────────────────────────────────────────────────────
//   kind: primary(남색 — 조회·저장·확정) / add(파랑 — 추가·신청) / del(흰 바탕 빨강) / line(흰 바탕 회색)
const BTN = {
  primary: { bg: T.primary, fg: '#fff', bd: T.primary },
  add:     { bg: T.add,     fg: '#fff', bd: T.add },
  del:     { bg: '#fef2f2', fg: '#dc2626', bd: '#f0a8a8' },
  line:    { bg: '#fff',    fg: '#374151', bd: '#d5dbe4' },
}
export function Btn({ kind = 'line', sm, onClick, disabled, children, title, type = 'button' }) {
  const c = BTN[kind] || BTN.line
  return (
    <button type={type} onClick={onClick} disabled={disabled} title={title}
      style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
        height: sm ? 28 : 34, padding: sm ? '0 10px' : '0 16px', minWidth: sm ? 0 : 68,
        borderRadius: T.radiusCtl, border: `1px solid ${c.bd}`, background: c.bg, color: c.fg,
        fontSize: sm ? 12 : 13, fontWeight: 500, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? .45 : 1,
        fontFamily: T.font, whiteSpace: 'nowrap' }}>
      {children}
    </button>
  )
}

// ── 상태 표시 ─────────────────────────────────────────────────
export function Badge({ tone = 'gray', children }) {
  const c = T[tone] || T.gray
  return <span style={{ display: 'inline-block', fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 999,
    background: c.bg, color: c.tx, border: `1px solid ${c.bd}`, whiteSpace: 'nowrap', lineHeight: 1.5 }}>{children}</span>
}

export function Notice({ tone = 'info', children }) {
  const c = T[tone] || T.info
  return <div style={{ padding: '10px 14px', borderRadius: 10, background: c.bg, border: `1px solid ${c.bd}`, color: c.tx,
    fontSize: 12, lineHeight: 1.7 }}>{children}</div>
}

export function Switch({ on, disabled, onChange, title }) {
  return (
    <button type="button" role="switch" aria-checked={!!on} title={title} disabled={disabled}
      onClick={() => !disabled && onChange(!on)}
      style={{ width: 36, height: 20, borderRadius: 10, border: 'none', padding: 2, flexShrink: 0,
        background: on ? T.accent : T.inLine, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? .45 : 1, transition: 'background .15s' }}>
      <span style={{ display: 'block', width: 16, height: 16, borderRadius: 8, background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,.2)',
        transform: `translateX(${on ? 16 : 0}px)`, transition: 'transform .15s' }} />
    </button>
  )
}

// ── 조회 조건 ─────────────────────────────────────────────────
export function FilterCard({ children }) {
  return <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '14px 16px', background: T.card,
    border: `1px solid ${T.line}`, borderRadius: T.radius, boxShadow: T.shadow }}>{children}</div>
}
export function SearchBox({ value, onChange, onSubmit, placeholder, width = 300 }) {
  return (
    <form onSubmit={e => { e.preventDefault(); onSubmit?.() }} style={{ position: 'relative', width, maxWidth: '100%' }}>
      <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: T.mute }} />
      <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        style={{ width: '100%', height: 34, padding: '0 14px 0 34px', borderRadius: 999, border: `1px solid ${T.inLine}`,
          background: '#fff', color: T.text, fontSize: 13, outline: 'none', boxSizing: 'border-box', fontFamily: T.font }} />
    </form>
  )
}
// 조건 칩 (구분 선택)
// 조회 그룹 — 알약(필) 칩: 선택된 칩만 파란 채움, 나머지는 흰 바탕 + 회색 테두리 (메일 시스템관리자와 동일)
export function Seg({ items, value, onChange }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      {items.map(([k, l]) => {
        const on = value === k
        return (
          <button key={k} type="button" onClick={() => onChange(k)}
            style={{ height: 30, padding: '0 14px', borderRadius: 20, cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap',
              fontFamily: T.font,
              background: on ? '#1d4ed8' : '#fff', color: on ? '#fff' : '#111827',
              border: on ? '1px solid #1d4ed8' : '1px solid #d1d5db', fontWeight: on ? 600 : 400 }}>{l}</button>
        )
      })}
    </div>
  )
}

export const Label = ({ children }) => <span style={{ fontSize: 12, color: T.text, fontWeight: 600 }}>{children}</span>

// ── 표 ────────────────────────────────────────────────────────
export function TableCard({ title, right, head, children, empty, footer }) {
  return (
    <div className="ta-grid" style={{ background: T.card, border: `1px solid ${T.line}`, borderRadius: T.radius, boxShadow: T.shadow, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      {(title || right) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px' }}>
          {title && <b style={{ fontSize: 15, color: T.text }}>{title}</b>}
          <span style={{ flex: 1 }} />{right}
        </div>
      )}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, fontFamily: T.font }}>
          <thead>
            <tr style={{ background: T.head }}>
              {head.map((h, i) => <th key={i} style={{ height: 38, padding: '0 12px', textAlign: 'left', fontSize: 12, fontWeight: 500,
                color: T.sub, whiteSpace: 'nowrap', borderBottom: `1px solid ${T.line}` }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
        {empty && <div style={{ padding: 32, textAlign: 'center', color: T.mute, fontSize: 13 }}>{empty}</div>}
      </div>
      {footer && <div style={{ padding: '10px 16px', borderTop: `1px solid ${T.lineSf}` }}>{footer}</div>}
    </div>
  )
}
export const td = { height: 40, padding: '6px 12px', borderBottom: `1px solid ${T.lineSf}`, color: T.text, verticalAlign: 'middle' }
export const tdSub = { ...td, color: T.sub }

export function Pager({ page, limit, total, onPage }) {
  const last = Math.max(Math.ceil(total / limit), 1)
  if (last <= 1) return null
  return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10, fontSize: 12, color: T.sub }}>
      <Btn sm disabled={page <= 1} onClick={() => onPage(page - 1)}>이전</Btn>
      <span style={{ fontFamily: T.num }}>{page} / {last}</span>
      <Btn sm disabled={page >= last} onClick={() => onPage(page + 1)}>다음</Btn>
    </div>
  )
}

export const Loading = () => <div style={{ color: T.mute, fontSize: 13, padding: 8 }}>불러오는 중…</div>

// ── 팝업(목록 보기용) — 흰 카드 · 머리 줄 · ESC/배경 클릭 닫기 ─────────
export function Modal({ title, sub, onClose, children, width = 640 }) {
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  return (
    <div onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(15,23,42,.45)', display: 'flex',
        alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: T.font }}>
      <div style={{ width: '100%', maxWidth: width, maxHeight: '86vh', display: 'flex', flexDirection: 'column', background: T.card,
        borderRadius: T.radius, border: `1px solid ${T.line}`, boxShadow: '0 20px 50px rgba(15,23,42,.18)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 18px', borderBottom: `1px solid ${T.lineSf}` }}>
          <div style={{ minWidth: 0 }}>
            <b style={{ fontSize: 15, color: T.text }}>{title}</b>
            {sub && <div style={{ fontSize: 12, color: T.sub, marginTop: 2 }}>{sub}</div>}
          </div>
          <button onClick={onClose} aria-label="닫기" style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: T.sub }}>
            <X size={18} />
          </button>
        </div>
        <div style={{ overflowY: 'auto', padding: 16 }}>{children}</div>
      </div>
    </div>
  )
}

// 숫자 뱃지(누르면 목록) — 0 이면 흐리게, 누를 수 없음
export function CountBadge({ label, n, tone = 'b', onClick, title }) {
  const [bg, fg] = T.tone[tone] || T.tone.b
  const off = !n
  return (
    <button type="button" onClick={off ? undefined : onClick} disabled={off} title={title}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 24, padding: '0 8px', borderRadius: 999,
        border: `1px solid ${off ? T.line : bg}`, background: off ? '#fff' : bg, color: off ? T.mute : fg,
        fontSize: 11, fontWeight: 600, cursor: off ? 'default' : 'pointer', fontFamily: T.font, whiteSpace: 'nowrap' }}>
      {label} <span style={{ fontFamily: T.num }}>{n || 0}</span>
    </button>
  )
}
