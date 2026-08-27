// 경로: src/components/modals/VoiceGrid.jsx
// 그룹 음성통화 — 줌(Zoom)식 페이지네이션 그리드 (웹).
//   · 페이지당 인원 상한(pageSize, 기본 9) + 좌우 페이지 이동
//   · 각 프로필에 보이스그래프(발언 중 애니메이션, 대기 시 정지)
//   · 발언자가 현재 페이지에 없으면 현재 페이지로 끌어와 표시(relocate)
// props:
//   me      = { id, name, avatarUrl, speaking, muted }
//   remotes = [{ id, name, avatarUrl, speaking, muted }, ...]
//   pageSize(기본 9)

import React, { useState } from 'react'

export default function VoiceGrid({ me, remotes = [], pageSize = 9 }) {
  const all = [me, ...remotes].filter(Boolean)
  const ps = Math.max(1, pageSize)
  const pages = Math.max(1, Math.ceil(all.length / ps))
  const [page, setPage] = useState(0)
  const cur = Math.min(page, pages - 1)

  // 발언자 — 발언 중인 첫 원격 참가자
  const speaker = remotes.find(r => r && r.speaking) || null
  const start = cur * ps
  let slice = all.slice(start, start + ps)
  let movedId = null
  if (speaker && !slice.some(p => p.id === speaker.id)) {
    slice = [speaker, ...slice].slice(0, ps)
    movedId = speaker.id
  }

  // 페이지 내 적응형 분할 (가로 비율 반영, 행 안 늘리는 선에서 열 축소)
  const n = slice.length
  let cols = Math.ceil(Math.sqrt(n * 1.4))
  let rows = Math.ceil(n / cols)
  while (cols > 1 && Math.ceil(n / (cols - 1)) === rows) cols--

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <style>{`@keyframes vgeq{0%,100%{height:18%}50%{height:100%}}@keyframes vgpulse{0%,100%{box-shadow:0 0 0 0 rgba(34,197,94,0.5)}50%{box-shadow:0 0 0 6px rgba(34,197,94,0)}}`}</style>
      <div style={{
        flex: 1, padding: 10, display: 'grid', gap: 8, minHeight: 0,
        gridTemplateColumns: `repeat(${cols},1fr)`,
        gridTemplateRows: `repeat(${rows},1fr)`,
      }}>
        {slice.map(p => (
          <Tile key={p.id} p={p} moved={p.id === movedId} isMe={p.id === me.id} />
        ))}
      </div>
      {pages > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, padding: '4px 0 8px' }}>
          <button onClick={() => setPage(Math.max(0, cur - 1))} disabled={cur === 0} style={pgBtn(cur === 0)}>‹</button>
          <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.55)', minWidth: 54, textAlign: 'center' }}>{cur + 1} / {pages}</span>
          <button onClick={() => setPage(Math.min(pages - 1, cur + 1))} disabled={cur === pages - 1} style={pgBtn(cur === pages - 1)}>›</button>
        </div>
      )}
    </div>
  )
}

function pgBtn(off) {
  return {
    width: 30, height: 30, borderRadius: 8,
    border: '1px solid rgba(255,255,255,0.14)', background: 'transparent',
    color: 'rgba(255,255,255,0.8)', fontSize: 15,
    cursor: off ? 'default' : 'pointer', opacity: off ? 0.3 : 1, fontFamily: 'inherit',
  }
}

function Tile({ p, moved, isMe }) {
  const spk = !!p.speaking && !p.muted
  const border = isMe ? '#3b82f6' : (spk ? 'rgba(34,197,94,0.65)' : 'rgba(255,255,255,0.08)')
  return (
    <div style={{
      position: 'relative', borderRadius: 10, background: '#0f1829',
      border: `1.5px solid ${border}`, animation: spk && !isMe ? 'vgpulse 1.4s ease-in-out infinite' : undefined, display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', gap: 7, overflow: 'hidden', minHeight: 0,
    }}>
      {isMe && <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, background: '#3b82f6' }} />}
      {moved && (
        <div style={{ position: 'absolute', top: 5, left: 5, fontSize: 8, padding: '1px 5px', borderRadius: 4, background: 'rgba(34,197,94,0.85)', color: '#04241a', fontWeight: 500 }}>발언자</div>
      )}
      {p.muted && (
        <div style={{ position: 'absolute', top: 5, right: 5, width: 17, height: 17, borderRadius: '50%', background: 'rgba(239,68,68,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <MicOffIcon />
        </div>
      )}
      <Avatar name={p.name} url={p.avatarUrl} />
      <div style={{ fontSize: 12, fontWeight: 500, color: 'rgba(255,255,255,0.82)', maxWidth: '90%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {isMe ? '나' : (p.name || '참가자')}
      </div>
      <Eq active={spk} />
    </div>
  )
}

function Eq({ active }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 13 }}>
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} style={{
          width: 3, borderRadius: 2,
          background: active ? '#34d399' : 'rgba(255,255,255,0.18)',
          height: active ? '100%' : '18%',
          animation: active ? `vgeq .9s ease-in-out ${i * 0.15}s infinite` : 'none',
        }} />
      ))}
    </div>
  )
}

function Avatar({ name, url }) {
  const initial = (name || '?').trim().charAt(0).toUpperCase()
  return url
    ? <img src={url} alt="" style={{ width: 46, height: 46, borderRadius: '50%', objectFit: 'cover' }} />
    : <div style={{ width: 46, height: 46, borderRadius: '50%', background: '#1b3557', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, fontWeight: 700, color: '#fff' }}>{initial}</div>
}

function MicOffIcon() {
  return (
    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round">
      <line x1="1" y1="1" x2="23" y2="23" /><path d="M9 9v3a3 3 0 0 0 5.12 2.12" />
      <path d="M15 9.34V4a3 3 0 0 0-5.94-.6" /><path d="M17 16.95A7 7 0 0 1 5 12v-1m14 0v1a7 7 0 0 1-.11 1.23" />
    </svg>
  )
}
