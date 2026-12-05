// 경로: client/src/components/chat/FilePreviewModal.jsx
// 기능: 대화방 첨부 '열기' — 브라우저 안 미리보기 창  [NEW 2026-12-02]
//   내려받지 않고 화면 안에서 보여 준다 → Office '제한된 보기 · 콘텐츠 사용' 경고가 생기지 않는다
//   (내려받은 파일에 붙는 「인터넷에서 온 파일」 표시 때문 — utils/officePreview.js 머리 참고).
//   그림 · 동영상 · 소리 · PDF · 글 → 그대로 / 엑셀(xlsx · csv) · 워드(docx) · 파워포인트(pptx) · 한글(hwpx) → 내용
//   그 밖(xls · doc · ppt · hwp 등 옛 형식) → 미리보기 불가 안내 + 다운로드(+ PC 의 Office 에서 열기)
//   [경고] 닫기 단추 · Esc 를 없애지 말 것 — 화면을 덮는 창의 유일한 탈출구다.
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { parseOffice, decodeText, DOC_PREVIEW_EXT, canDecompress, OFFICE_SCHEME } from '../../utils/officePreview'

const extOf = (name) => (String(name || '').split('.').pop() || '').toLowerCase()
const IMG = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'])
const VID = new Set(['mp4', 'webm', 'mov', 'm4v'])
const AUD = new Set(['mp3', 'wav', 'm4a', 'ogg'])
const TXT = new Set(['txt', 'log', 'md', 'json', 'xml'])
const MAX_PARSE = 30 * 1024 * 1024   // 이보다 큰 문서는 브라우저에서 읽지 않는다(멈춤 방지)
const isMobileUA = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')

/** 이 파일을 미리보기 창으로 열 수 있나 — FileOpenLinks 가 '열기' 표시 여부에 쓴다 */
export function previewKind(fileName) {
  const ext = extOf(fileName)
  if (IMG.has(ext)) return 'image'
  if (VID.has(ext)) return 'video'
  if (AUD.has(ext)) return 'audio'
  if (ext === 'pdf') return 'pdf'
  if (TXT.has(ext)) return 'text'
  if (DOC_PREVIEW_EXT.has(ext) && canDecompress()) return 'office'
  if (OFFICE_SCHEME[ext] || ext === 'hwp') return 'none'   // 창은 열되 안내 + 다운로드
  return null
}

const fmtSize = b => { if (!b) return ''; if (b < 1048576) return `${Math.max(0.1, b / 1024).toFixed(1)}KB`; return `${(b / 1048576).toFixed(1)}MB` }
const colName = (i) => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26) } return s }

const ovBtn = {
  height: 36, minWidth: 36, borderRadius: 18, border: 'none', flexShrink: 0, padding: '0 10px',
  background: 'rgba(255,255,255,0.15)', color: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5,
  textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, whiteSpace: 'nowrap',
}
const paper = {
  background: '#fff', color: '#1f2937', borderRadius: 8, width: '100%', height: '100%',
  overflow: 'auto', boxShadow: '0 4px 24px rgba(0,0,0,.3)',
}
const cellBase = {
  border: '1px solid #e5e7eb', padding: '3px 6px', fontSize: 12, whiteSpace: 'pre-wrap',
  verticalAlign: 'top', maxWidth: 360, minWidth: 40, wordBreak: 'break-word',
}

function SheetView({ sheet }) {
  // 병합: 왼쪽 위 칸에 span, 나머지는 그리지 않음
  const { span, covered } = useMemo(() => {
    const span = new Map(), covered = new Set()
    for (const m of sheet.merges) {
      span.set(`${m.r},${m.c}`, m)
      for (let r = m.r; r < m.r + m.rs; r++) for (let c = m.c; c < m.c + m.cs; c++) if (r !== m.r || c !== m.c) covered.add(`${r},${c}`)
    }
    return { span, covered }
  }, [sheet])
  const nRows = Math.max(sheet.rows.length, ...sheet.merges.map(m => m.r + m.rs), 0)
  const cols = Math.max(sheet.cols, 1)
  if (!nRows) return <div style={{ padding: 24, color: '#6b7280', fontSize: 13 }}>빈 시트입니다.</div>
  const head = { ...cellBase, background: '#f3f4f6', color: '#6b7280', textAlign: 'center', fontSize: 11, position: 'sticky', top: 0, zIndex: 1 }
  const rowHead = { ...cellBase, background: '#f3f4f6', color: '#6b7280', textAlign: 'right', fontSize: 11, position: 'sticky', left: 0, minWidth: 34 }
  return (
    <table style={{ borderCollapse: 'collapse', fontFamily: 'inherit' }}>
      <thead>
        <tr>
          <th style={{ ...head, left: 0, zIndex: 2 }} />
          {Array.from({ length: cols }, (_, c) => <th key={c} style={head}>{colName(c)}</th>)}
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: nRows }, (_, r) => (
          <tr key={r}>
            <th style={rowHead}>{r + 1}</th>
            {Array.from({ length: cols }, (_, c) => {
              const k = `${r},${c}`
              if (covered.has(k)) return null
              const m = span.get(k)
              const v = sheet.rows[r]?.[c] ?? ''
              const num = /^[-+]?[\d,]+(\.\d+)?%?$/.test(v)
              // 엑셀처럼 줄바꿈 없이(칸 안 줄바꿈만) — 긴 글은 말줄임, 전체는 마우스를 올리면
              return <td key={c} rowSpan={m?.rs} colSpan={m?.cs} title={v.length > 30 ? v : undefined}
                style={{ ...cellBase, whiteSpace: 'pre', overflow: 'hidden', textOverflow: 'ellipsis', textAlign: num ? 'right' : m ? 'center' : 'left' }}>{v}</td>
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// ── 서식 시트(xlsx) — assetMail office-preview.js styledSheetHtml 을 React 로 옮김  [NEW 2026-12-05]
//   ★ 테두리는 칸마다 오른쪽 · 아래만 긋는다(border-collapse 를 쓰지 않음) — 눈금선이 진한 테두리를 이기지 않게,
//     맞닿은 선은 이 칸 오른쪽과 옆 칸 왼쪽 중 굵은 것으로. 첫 열 왼쪽 · 첫 줄 위만 그 칸이 긋는다.
const BD_RANK = { double: 4, solid: 3, dashed: 2, dotted: 1 }
const strongBd = (a, b) => (!a ? b || null : !b ? a : b.w > a.w || (b.w === a.w && (BD_RANK[b.s] || 0) > (BD_RANK[a.s] || 0)) ? b : a)
const bdCss = (b) => `${b.w}px ${b.s} ${b.c}`
const GRID_BD = { w: 1, s: 'solid', c: '#e5e7eb' }
const HEAD_W = 40, HEAD_H = 22

function StyledSheetView({ sheet, look }) {
  const xf = look?.xf || []
  const basePx = look?.basePx || 15
  const layout = useMemo(() => {
    const hid = new Set(sheet.hiddenRows || [])
    const visRows = [], visCols = []
    for (let r = 0; r < sheet.nRows; r++) if (!hid.has(r)) visRows.push(r)
    for (let c = 0; c < sheet.cols; c++) if (sheet.colW[c] > 0) visCols.push(c)
    // 병합: 범위 안 첫 「보이는 줄 · 열」 칸에 span, 나머지는 덮임
    const span = new Map(), covered = new Set()
    for (const m of sheet.merges) {
      const rs = visRows.filter(r => r >= m.r && r < m.r + m.rs), cs = visCols.filter(c => c >= m.c && c < m.c + m.cs)
      for (let r = m.r; r < m.r + m.rs; r++) for (let c = m.c; c < m.c + m.cs; c++) covered.add(`${r},${c}`)
      if (!rs.length || !cs.length) continue
      covered.delete(`${rs[0]},${cs[0]}`)
      span.set(`${rs[0]},${cs[0]}`, { rs: rs.length, cs: cs.length, lastR: rs[rs.length - 1], lastC: cs[cs.length - 1] })
    }
    const rIdx = new Map(visRows.map((r, i) => [r, i])), cIdx = new Map(visCols.map((c, i) => [c, i]))
    return { visRows, visCols, span, covered, rIdx, cIdx }
  }, [sheet])
  const { visRows, visCols, span, covered, rIdx, cIdx } = layout
  if (!visRows.length || !visCols.length) return <div style={{ padding: 24, color: '#6b7280', fontSize: 13 }}>빈 시트입니다.</div>

  const cellAt = (r, c) => sheet.rows[r]?.[c]
  const stOf = (r, c) => { const x = cellAt(r, c); return x ? xf[x.s] || {} : {} }
  const bd = (r, c, k) => (stOf(r, c).bd || {})[k] || null
  const nextC = (c) => { const i = cIdx.get(c); return i != null && i + 1 < visCols.length ? visCols[i + 1] : c + 1 }
  const nextR = (r) => { const i = rIdx.get(r); return i != null && i + 1 < visRows.length ? visRows[i + 1] : r + 1 }
  const grid = sheet.grid ? GRID_BD : null
  const head = { background: '#f3f4f6', color: '#6b7280', fontSize: 11, fontWeight: 400, border: '1px solid #e5e7eb', padding: 0, textAlign: 'center' }
  const total = HEAD_W + visCols.reduce((a, c) => a + sheet.colW[c], 0)

  const rowsOut = visRows.map((r, ri) => {
    const tds = []
    for (const c of visCols) {
      const key = `${r},${c}`
      if (covered.has(key)) continue
      const g = span.get(key)
      const lastR = g ? g.lastR : r, lastC = g ? g.lastC : c
      const x = cellAt(r, c), st = x ? xf[x.s] || {} : {}
      const css = { padding: '0 3px', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'clip', boxSizing: 'border-box' }
      // 선
      let br = null, bb = null
      for (let i = rIdx.get(r); i <= rIdx.get(lastR); i++) { const y = visRows[i]; br = strongBd(br, strongBd(bd(y, lastC, 'r'), bd(y, nextC(lastC), 'l'))) }
      for (let i = cIdx.get(c); i <= cIdx.get(lastC); i++) { const xc = visCols[i]; bb = strongBd(bb, strongBd(bd(lastR, xc, 'b'), bd(nextR(lastR), xc, 't'))) }
      br = br || grid; bb = bb || grid
      if (br) css.borderRight = bdCss(br)
      if (bb) css.borderBottom = bdCss(bb)
      const bl = c === visCols[0] ? bd(r, c, 'l') : null, bt = ri === 0 ? bd(r, c, 't') : null
      if (bl) css.borderLeft = bdCss(bl)
      if (bt) css.borderTop = bdCss(bt)
      // 글꼴 · 채움
      if (st.fill) css.background = st.fill
      if (st.b) css.fontWeight = 700
      if (st.i) css.fontStyle = 'italic'
      if (st.u || st.st) css.textDecoration = [st.u ? 'underline' : '', st.st ? 'line-through' : ''].join(' ').trim()
      if (st.sz) css.fontSize = Math.round(st.sz * 4 / 3)
      // 글자 색: 표시 형식의 색([Red]) → 칸 글꼴(흰 글자로 숨긴 칸도 그대로 — 엑셀처럼 안 보임)
      const tc = x?.fc || st.color
      if (tc) css.color = tc
      // 맞춤
      const v = x?.t ?? ''
      const al = st.al === 'centerContinuous' || st.al === 'distributed' ? 'center' : st.al === 'fill' ? 'left'
        : st.al && st.al !== 'general' ? st.al : x?.num ? 'right' : v === 'TRUE' || v === 'FALSE' ? 'center' : null
      if (al) css.textAlign = al
      css.verticalAlign = st.va === 'center' || st.va === 'distributed' ? 'middle' : st.va === 'top' || st.va === 'justify' ? 'top' : 'bottom'
      if (st.ind) css.paddingLeft = 3 + st.ind * 9
      if (st.wrap) { css.whiteSpace = 'pre-wrap'; css.wordBreak = 'break-word' }
      else if (v && !x?.num && (!al || al === 'left') && !g) {
        // 엑셀처럼 옆 칸이 비어 있으면 글이 넘어가 보이게
        const nk = `${r},${nextC(c)}`, nx = cellAt(r, nextC(c))
        if (nextC(c) < sheet.cols && !(nx && nx.t) && !span.has(nk) && !covered.has(nk)) css.overflow = 'visible'
      }
      tds.push(<td key={c} rowSpan={g?.rs > 1 ? g.rs : undefined} colSpan={g?.cs > 1 ? g.cs : undefined}
        title={v.length > 30 && !st.wrap ? v : undefined} style={css}>{v}</td>)
    }
    return (
      <tr key={r} style={{ height: sheet.rowH[r] }}>
        <th style={{ ...head, position: 'sticky', left: 0, zIndex: 1, textAlign: 'right', paddingRight: 4 }}>{r + 1}</th>
        {tds}
      </tr>
    )
  })

  return (
    <div style={{ position: 'relative', width: total, fontSize: basePx, color: '#000' }}>
      <table style={{ borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', width: total, fontFamily: '"맑은 고딕", "Malgun Gothic", inherit', lineHeight: 1.25 }}>
        <colgroup>
          <col style={{ width: HEAD_W }} />
          {visCols.map(c => <col key={c} style={{ width: sheet.colW[c] }} />)}
        </colgroup>
        <thead>
          <tr style={{ height: HEAD_H }}>
            <th style={{ ...head, position: 'sticky', top: 0, left: 0, zIndex: 3 }} />
            {visCols.map(c => <th key={c} style={{ ...head, position: 'sticky', top: 0, zIndex: 2 }}>{colName(c)}</th>)}
          </tr>
        </thead>
        <tbody>{rowsOut}</tbody>
      </table>
      {/* 그림 — 시트 왼쪽 위 기준 화소(숨긴 줄 · 열은 0). 줄이 글자로 늘어나면 조금 어긋날 수 있다 */}
      {(sheet.pics || []).map((p, k) => {
        const box = { position: 'absolute', left: HEAD_W + p.x, top: HEAD_H + p.y, width: p.w, height: p.h, pointerEvents: 'none' }
        if (!p.crop) return <img key={k} alt="" src={p.src} style={box} />
        const [l, t, rr, b] = p.crop, fw = p.w / (1 - l - rr), fh = p.h / (1 - t - b)
        return (
          <span key={k} style={{ ...box, overflow: 'hidden' }}>
            <img alt="" src={p.src} style={{ position: 'absolute', left: -Math.round(fw * l), top: -Math.round(fh * t), width: Math.round(fw), height: Math.round(fh), maxWidth: 'none' }} />
          </span>
        )
      })}
    </div>
  )
}

function SheetsView({ model }) {
  const [i, setI] = useState(0)
  const sheet = model.sheets[i]
  if (!sheet) return <Notice text="표시할 시트가 없습니다." />
  return (
    <div style={{ ...paper, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>{sheet.styled ? <StyledSheetView sheet={sheet} look={model.look} /> : <SheetView sheet={sheet} />}</div>
      {(model.sheets.length > 1 || sheet.truncated) && (
        <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 2, borderTop: '1px solid #e5e7eb', background: '#f9fafb', padding: '0 6px', overflowX: 'auto' }}>
          {model.sheets.map((s, k) => (
            <button key={k} onClick={() => setI(k)} style={{
              border: 'none', background: k === i ? '#fff' : 'none', fontFamily: 'inherit', fontSize: 12, cursor: 'pointer',
              padding: '7px 12px', whiteSpace: 'nowrap', color: k === i ? '#217346' : '#4b5563', fontWeight: k === i ? 700 : 500,
              borderBottom: k === i ? '2px solid #217346' : '2px solid transparent',
            }}>{s.name}</button>
          ))}
          {sheet.truncated && <span style={{ marginLeft: 'auto', fontSize: 11, color: '#9ca3af', whiteSpace: 'nowrap', padding: '0 6px' }}>앞부분만 표시 — 전체는 다운로드</span>}
        </div>
      )}
    </div>
  )
}

function DocView({ model }) {
  return (
    <div style={paper}>
      <div style={{ maxWidth: 820, margin: '0 auto', padding: '36px 44px', fontSize: 13.5, lineHeight: 1.7 }}>
        {model.blocks.map((b, k) => b.type === 'p' ? (
          <p key={k} style={{ margin: '0 0 6px', whiteSpace: 'pre-wrap', minHeight: '1em', fontWeight: b.heading ? 700 : 400, fontSize: b.heading ? 16 : undefined }}>{b.text}</p>
        ) : (
          <table key={k} style={{ borderCollapse: 'collapse', margin: '8px 0 12px', width: '100%' }}>
            <tbody>{b.rows.map((row, r) => <tr key={r}>{row.map((c, ci) => <td key={ci} style={{ ...cellBase, fontSize: 12.5, maxWidth: 'none' }}>{c}</td>)}</tr>)}</tbody>
          </table>
        ))}
        {!model.blocks.some(b => b.type === 'table' || b.text.trim()) && <div style={{ color: '#6b7280' }}>글자가 없는 문서입니다.</div>}
      </div>
    </div>
  )
}

function SlidesView({ model }) {
  return (
    <div style={{ ...paper, background: '#f3f4f6' }}>
      <div style={{ maxWidth: 820, margin: '0 auto', padding: 24, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {model.slides.map((lines, k) => (
          <div key={k} style={{ background: '#fff', borderRadius: 8, boxShadow: '0 1px 4px rgba(0,0,0,.12)', padding: '18px 24px', aspectRatio: '16 / 9', overflow: 'auto' }}>
            <div style={{ fontSize: 11, color: '#D04423', fontWeight: 700, marginBottom: 10 }}>슬라이드 {k + 1}</div>
            {lines.length ? lines.map((t, i) => (
              <div key={i} style={{ fontSize: i === 0 ? 17 : 13.5, fontWeight: i === 0 ? 700 : 400, marginBottom: 6, whiteSpace: 'pre-wrap' }}>{t}</div>
            )) : <div style={{ fontSize: 12.5, color: '#9ca3af' }}>(글자 없음)</div>}
          </div>
        ))}
        {!model.slides.length && <div style={{ color: '#6b7280', fontSize: 13 }}>슬라이드가 없습니다.</div>}
      </div>
    </div>
  )
}

function Notice({ text, children }) {
  return (
    <div style={{ background: 'rgba(255,255,255,0.08)', borderRadius: 14, padding: '28px 26px', textAlign: 'center', color: '#fff', maxWidth: 360 }}>
      <div style={{ fontSize: 13, lineHeight: 1.7, whiteSpace: 'pre-line' }}>{text}</div>
      {children && <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 16 }}>{children}</div>}
    </div>
  )
}


/** 미리보기 본문 — 미리보기 창과 대화창 첨부 파일함 미리보기(ChatFloatingWindow RoomDrawer)가 함께 쓴다
 *  [NEW 2026-12-02] 파일함은 이전 · 다음 · 머리를 그대로 두고 본문만 이것으로 바꾼다.
 *  [NEW 2026-12-05] load · onDownload — 주소로 바로 받을 수 없는 파일(고객사 관리자 열람: 서버 경유 · 토큰 인증)
 *    load: () => Promise<Blob|ArrayBuffer>. 주면 그림 · 동영상 · 소리도 이것으로 받아 보인다(url 은 쓰지 않음).
 *    onDownload: 다운로드 단추가 <a href download> 대신 이것을 부른다. */
export function PreviewBody({ url, name, size, load, onDownload }) {
  const ext = extOf(name)
  const kind = previewKind(name)
  const media = kind === 'image' || kind === 'video' || kind === 'audio'
  const fetches = kind === 'office' || kind === 'pdf' || kind === 'text' || (!!load && media)
  const [st, setSt] = useState({ loading: fetches })

  useEffect(() => {
    setSt({ loading: fetches })
    if (!fetches) return
    // load(서버 경유)는 파일 전체를 메모리로 받으므로 동영상 · 소리도 같은 한도
    if ((kind === 'office' || load) && size > MAX_PARSE) { setSt({ error: 'big' }); return }
    let alive = true, objUrl = null
    ;(async () => {
      try {
        let buf
        if (load) {
          const got = await load()
          buf = got instanceof ArrayBuffer ? got : await new Blob([got]).arrayBuffer()
        } else {
          const res = await fetch(url, { credentials: 'include' })
          if (!res.ok) throw new Error(`http ${res.status}`)
          buf = await res.arrayBuffer()
        }
        if (!alive) return
        if (media) {
          objUrl = URL.createObjectURL(new Blob([buf]))
          setSt({ media: objUrl })
        } else if (kind === 'pdf') {
          // 서버 응답 형식과 무관하게 PDF 로 보이게 — 내려받기로 넘어가지 않는다
          objUrl = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }))
          setSt({ pdf: objUrl })
        } else if (kind === 'text') {
          setSt({ text: decodeText(new Uint8Array(buf)).slice(0, 2_000_000) })
        } else {
          if (buf.byteLength > MAX_PARSE) { setSt({ error: 'big' }); return }
          const model = await parseOffice(ext, buf)
          if (alive) setSt({ model })
        }
      } catch (e) {
        console.warn('[preview] 미리보기 실패', name, e)
        if (alive) setSt({ error: 'read' })
      }
    })()
    return () => { alive = false; if (objUrl) URL.revokeObjectURL(objUrl) }
    // load 는 부르는 쪽에서 매번 새 함수일 수 있어 의존성에서 뺀다(파일이 바뀌면 url · name 이 바뀐다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, name, size, kind, ext, fetches])

  const dlStyle = { ...ovBtn, background: 'var(--accent, #2563eb)', borderRadius: 8, padding: '0 14px', height: 34 }
  const dlBtn = onDownload
    ? <button type="button" onClick={onDownload} style={dlStyle}>다운로드</button>
    : <a href={url} download={name} style={dlStyle}>다운로드</a>
  const src = load ? st.media : url

  let body
  if (media && src && !st.error) {
    if (kind === 'image') body = <img src={src} alt={name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
    else if (kind === 'video') body = <video src={src} controls autoPlay style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 8 }} />
    else body = <audio src={src} controls autoPlay style={{ width: 'min(480px, 100%)' }} />
  }
  else if (st.loading && !st.pdf && !st.text && !st.model && !st.error) body = <div style={{ color: 'rgba(255,255,255,.75)', fontSize: 13 }}>불러오는 중…</div>
  else if (st.error || kind === 'none' || kind == null) {
    const text = st.error === 'big' ? `파일이 커서(${fmtSize(size)}) 미리볼 수 없습니다.\n내려받아 확인하세요.`
      : st.error === 'read' ? '이 파일은 미리볼 수 없습니다.\n내려받아 확인하세요.'
      : `${ext ? `.${ext} ` : ''}형식은 미리보기를 지원하지 않습니다.\n내려받아 확인하세요.`
    body = <Notice text={text}>{dlBtn}</Notice>
  }
  else if (st.pdf) body = <iframe src={st.pdf} title={name} style={{ width: '100%', height: '100%', border: 'none', borderRadius: 8, background: '#fff' }} />
  else if (st.text != null) body = <pre style={{ ...paper, margin: 0, padding: 20, fontSize: 12.5, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'Consolas, "D2Coding", monospace' }}>{st.text}</pre>
  else if (st.model?.kind === 'sheets') body = <SheetsView model={st.model} />
  else if (st.model?.kind === 'doc') body = <DocView model={st.model} />
  else if (st.model?.kind === 'slides') body = <SlidesView model={st.model} />

  const fill = st.pdf || st.text != null || st.model
  return (
    // 빈 곳을 누르면 바깥(덮개)으로 올려 보내 창이 닫히게, 내용을 누르면 멈춘다
    <div onClick={e => { if (e.target !== e.currentTarget) e.stopPropagation() }}
      style={fill ? { width: '100%', height: '100%', maxWidth: st.model?.kind === 'sheets' || st.pdf ? 'none' : 980 } : { width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {body}
    </div>
  )
}

/** PC 의 Office 에서 열기 링크(편집용) — 없으면 null */
export function officeOpenHref(url, name) {
  const scheme = OFFICE_SCHEME[extOf(name)]
  if (!scheme || isMobileUA()) return null
  try { return `${scheme}:ofv|u|${new URL(url, window.location.href).href}` } catch { return null }
}
export function openOfficeHref(href) {
  if (!href) return
  const a = document.createElement('a'); a.href = href; a.rel = 'noreferrer'
  document.body.appendChild(a); a.click(); a.remove()
}

/** 미리보기 창.
 *  [NEW 2026-12-05] load · onDownload — PreviewBody 참고. url 이 없으면 'Office 에서 열기' 는 보이지 않는다.
 *    noCopy: 복사 · 글자 선택 막기(고객사 관리자 열람 — 읽기 전용 화면과 같게) */
export default function FilePreviewModal({ url, name, size, onClose, load, onDownload, noCopy }) {
  const ext = extOf(name)
  const kind = previewKind(name)

  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [onClose])

  const officeHref = url ? officeOpenHref(url, name) : null
  const dlIcon = (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  )
  return createPortal(
    // React 이벤트는 포털을 지나 부모(파일 말풍선 <a>)로 올라가므로 여기서 끊는다
    <div onClick={e => { e.stopPropagation(); onClose() }} onMouseDown={e => e.stopPropagation()}
      onCopy={noCopy ? e => e.preventDefault() : undefined} onContextMenu={noCopy ? e => e.preventDefault() : undefined}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.88)', zIndex: 99999, display: 'flex', flexDirection: 'column',
        ...(noCopy ? { userSelect: 'none', WebkitUserSelect: 'none' } : null) }}>
      <div onClick={e => e.stopPropagation()}
        style={{ flexShrink: 0, padding: '12px 16px', paddingTop: 'max(12px, env(safe-area-inset-top, 12px))', display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(0,0,0,0.4)', color: '#fff' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name || '첨부파일'}</div>
          <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.65)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            미리보기{size ? ` · ${fmtSize(size)}` : ''}{kind === 'office' && ext !== 'csv' && !/^xls[xm]$/.test(ext) ? ' · 서식 · 그림은 보이지 않습니다' : ''}
          </div>
        </div>
        {officeHref && (
          <button onClick={() => openOfficeHref(officeHref)} style={ovBtn} title="PC 의 Office 에서 엽니다(편집할 때 — Office 보안 경고가 뜰 수 있습니다)">Office 에서 열기</button>
        )}
        {onDownload
          ? <button type="button" onClick={onDownload} title="다운로드" aria-label="다운로드" style={ovBtn}>{dlIcon}</button>
          : <a href={url} download={name} title="다운로드" aria-label="다운로드" style={ovBtn}>{dlIcon}</a>}
        <button onClick={onClose} title="닫기 (Esc)" aria-label="닫기" style={ovBtn}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
      <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <PreviewBody url={url} name={name} size={size} load={load} onDownload={onDownload} />
      </div>
    </div>,
    document.body,
  )
}
