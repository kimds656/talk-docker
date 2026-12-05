// 경로: client/src/utils/officePreview.js
// 기능: 대화방 첨부 '열기' 미리보기용 문서 읽기 — 브라우저 안에서만  [NEW 2026-12-02]
//
//   왜: 브라우저에서 내려받거나 Office 실행 링크(ms-excel:ofv|u|…)로 연 파일은 Windows 가
//       「인터넷에서 온 파일」 표시를 붙여 Office 가 '제한된 보기 · 콘텐츠 사용' 경고를 띄운다.
//       웹은 그 표시를 지울 수 없으므로, 열기는 내려받지 않고 화면 안에서 보여 준다.
//   라이브러리 없이: zip 은 직접 읽고 압축은 브라우저 DecompressionStream('deflate-raw'),
//       XML 은 DOMParser. 엑셀은 서식 · 그림까지(2026-12-05), 워드 · 파워포인트 · 한글은 글자만.
//
//   xlsx · xlsm → { kind:'sheets', look, sheets:[{ name, styled, rows:[[{ t, s, num, fc }]], merges, colW, rowH, pics, truncated }] }
//   csv         → { kind:'sheets', sheets:[{ name, rows:[[문자열]], merges, truncated }] } (서식 없음)
//   docx · hwpx → { kind:'doc', blocks:[{ type:'p', text, heading } | { type:'table', rows }] }
//   pptx        → { kind:'slides', slides:[[문단 문자열]] }

import { formatNumber, general } from './xlsxNumFmt'

const MAX_ROWS = 3000
const MAX_COLS = 200

// ── zip ──────────────────────────────────────────────────────────
async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw')
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer()
  return new Uint8Array(buf)
}

/** zip 목록 — Map(이름 → () => Promise<Uint8Array>) */
function readZip(buf) {
  const u8 = new Uint8Array(buf)
  const dv = new DataView(buf)
  let eocd = -1
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('zip')
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  const dec = new TextDecoder('utf-8')
  const files = new Map()
  for (let n = 0; n < count && dv.getUint32(p, true) === 0x02014b50; n++) {
    const method = dv.getUint16(p + 10, true)
    const csize = dv.getUint32(p + 20, true)
    const nlen = dv.getUint16(p + 28, true)
    const elen = dv.getUint16(p + 30, true)
    const clen = dv.getUint16(p + 32, true)
    const lho = dv.getUint32(p + 42, true)
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen))
    files.set(name, async () => {
      const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true)
      const data = u8.subarray(start, start + csize)
      if (method === 0) return data
      if (method === 8) return inflateRaw(data)
      throw new Error('zip-method')
    })
    p += 46 + nlen + elen + clen
  }
  return files
}

async function xmlOf(zip, name) {
  const get = zip.get(name)
  if (!get) return null
  const text = new TextDecoder('utf-8').decode(await get())
  return new DOMParser().parseFromString(text, 'application/xml')
}
const all = (node, local) => node ? Array.from(node.getElementsByTagNameNS('*', local)) : []
const kids = (node, local) => node ? Array.from(node.children).filter(e => e.localName === local) : []
const attr = (el, name) => {
  if (!el) return null
  if (el.hasAttribute(name)) return el.getAttribute(name)
  for (const a of el.attributes) if (a.localName === name) return a.value   // r:id 처럼 접두어가 붙은 것
  return null
}
/** r:id — 같은 요소에 접두어 없는 id(sldId 의 256 등)가 함께 있으므로 이름공간이 붙은 것만 */
const rid = (el) => {
  if (!el) return null
  for (const a of el.attributes) if (a.localName === 'id' && a.namespaceURI) return a.value
  return null
}
/** rels 대상 경로 → zip 안 이름 */
function relPath(base, target) {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/'); parts.pop()
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}
async function relsOf(zip, part) {
  const i = part.lastIndexOf('/')
  const doc = await xmlOf(zip, `${part.slice(0, i)}/_rels/${part.slice(i + 1)}.rels`)
  const m = new Map()
  for (const r of all(doc, 'Relationship')) m.set(r.getAttribute('Id'), relPath(part, r.getAttribute('Target') || ''))
  return m
}

// ── xlsx ─────────────────────────────────────────────────────────
const colNum = (letters) => { let n = 0; for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1 }
const refRC = (ref) => { const m = /^([A-Z]+)(\d+)$/.exec(ref || ''); return m ? [Number(m[2]) - 1, colNum(m[1])] : null }

// [CHANGE 2026-12-05] 엑셀 서식대로 — assetMail src/xlsx.js(readLook · readStyledSheet) 를 브라우저용으로 옮김.
//   글꼴(굵게 · 기울임 · 밑줄 · 크기 · 색) · 채움 · 테두리 · 맞춤 · 표시 형식(utils/xlsxNumFmt.js) ·
//   열 너비 · 줄 높이 · 숨긴 줄/열 · 눈금선 · 그림(로고 등). 흰 글자로 숨긴 보조 칸도 엑셀처럼 안 보인다.
//   읽지 않는 것: 글상자 · 차트 · 조건부 서식 · 수식 계산(엑셀이 저장해 둔 값을 쓴다)
const BUILTIN_FMT = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 5: '"₩"#,##0;\\-"₩"#,##0', 6: '"₩"#,##0;[Red]\\-"₩"#,##0',
  7: '"₩"#,##0.00;\\-"₩"#,##0.00', 8: '"₩"#,##0.00;[Red]\\-"₩"#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm',
  37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)',
  41: '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-', 42: '_-"₩"* #,##0_-;\\-"₩"* #,##0_-;_-"₩"* "-"_-;_-@_-',
  43: '_-* #,##0.00_-;\\-* #,##0.00_-;_-* "-"??_-;_-@_-', 44: '_-"₩"* #,##0.00_-;\\-"₩"* #,##0.00_-;_-"₩"* "-"??_-;_-@_-',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@',
}
// 날짜로 보는 내장 번호 — 27~36 · 50~58 은 한국어판 날짜 형식
const DATE_FMT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58])
// 내장 색 번호(indexed)
const INDEXED = ('000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF '
  + '800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF '
  + '000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 '
  + '3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333').split(' ')
const BORDER = {
  thin: [1, 'solid'], hair: [1, 'dotted'], dotted: [1, 'dotted'], dashed: [1, 'dashed'], dashDot: [1, 'dashed'], dashDotDot: [1, 'dashed'],
  medium: [2, 'solid'], mediumDashed: [2, 'dashed'], mediumDashDot: [2, 'dashed'], mediumDashDotDot: [2, 'dashed'], slantDashDot: [2, 'dashed'],
  thick: [3, 'solid'], double: [3, 'double'],
}
const PIC_TOTAL = 6 * 1024 * 1024   // 통합문서 전체 그림 상한
const PIC_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' }
export const pt2px = (pt) => Math.round(pt * 4 / 3)
const wid2px = (w) => Math.max(0, Math.round(w * 7))   // 열 너비(글자 수) → 화소(기본 글꼴 숫자 폭 7px)

/** 테마 색 — clrScheme(dk1 lt1 dk2 lt2 accent1~6 …)을 엑셀 번호(0=lt1, 1=dk1, 2=lt2, 3=dk2 …)로 */
async function themeColors(zip) {
  const th = await xmlOf(zip, 'xl/theme/theme1.xml')
  const sch = all(th, 'clrScheme')[0]
  const out = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map(k => {
    const el = kids(sch, k)[0]?.children[0]
    const v = el ? (attr(el, 'lastClr') || attr(el, 'val')) : null
    return v && /^[0-9A-Fa-f]{6}$/.test(v) ? v.toUpperCase() : null
  })
  if (!out[0]) return ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72']
  ;[out[0], out[1]] = [out[1], out[0]]; [out[2], out[3]] = [out[3], out[2]]
  return out
}
/** 밝기(tint) — 음수면 어둡게, 양수면 밝게 */
function tintHex(hex, t) {
  if (!t) return hex
  return hex.match(/../g).map(h => {
    let c = parseInt(h, 16); c = t < 0 ? c * (1 + t) : c + (255 - c) * t
    return Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')
  }).join('').toUpperCase()
}
/** <color …/> → '#RRGGBB' 또는 null(자동) */
function colorOf(el, theme) {
  if (!el) return null
  let hex = null
  const rgb = attr(el, 'rgb'), ix = attr(el, 'indexed'), tm = attr(el, 'theme')
  if (rgb && /^[0-9A-Fa-f]{6,8}$/.test(rgb)) hex = rgb.slice(-6).toUpperCase()
  else if (ix != null) hex = INDEXED[Number(ix)] || null
  else if (tm != null) hex = theme[Number(tm)] || null
  if (!hex) return null
  return '#' + tintHex(hex, Number(attr(el, 'tint') || 0))
}
const onFlag = (parent, k) => { const el = kids(parent, k)[0]; return !!el && !/^(0|false|none)$/.test(attr(el, 'val') || '') }

/** styles.xml → 셀 서식 번호(s)마다 { b, i, u, st, sz, color, fill, bd:{l,r,t,b}, al, va, wrap, ind, fmt, date } */
async function readLook(zip) {
  const doc = await xmlOf(zip, 'xl/styles.xml')
  const theme = await themeColors(zip)
  const fonts = kids(all(doc, 'fonts')[0], 'font').map(f => ({
    b: onFlag(f, 'b'), i: onFlag(f, 'i'), u: onFlag(f, 'u'), st: onFlag(f, 'strike'),
    sz: Number(attr(kids(f, 'sz')[0], 'val')) || null,
    color: colorOf(kids(f, 'color')[0], theme),
  }))
  const fills = kids(all(doc, 'fills')[0], 'fill').map(f => {
    const p = kids(f, 'patternFill')[0]
    if (!p || !/^(solid|gray\d+|dark\w+|light\w+)$/.test(attr(p, 'patternType') || '')) return null
    return colorOf(kids(p, 'fgColor')[0], theme) || (attr(p, 'patternType') === 'solid' ? colorOf(kids(p, 'bgColor')[0], theme) : null)
  })
  const borders = kids(all(doc, 'borders')[0], 'border').map(b => {
    const side = (k) => {
      const el = kids(b, k)[0], st = attr(el, 'style')
      if (!st || !BORDER[st]) return null
      return { w: BORDER[st][0], s: BORDER[st][1], c: colorOf(kids(el, 'color')[0], theme) || '#000000' }
    }
    return { l: side('left') || side('start'), r: side('right') || side('end'), t: side('top'), b: side('bottom') }
  })
  const custom = {}
  for (const f of all(doc, 'numFmt')) custom[Number(f.getAttribute('numFmtId'))] = f.getAttribute('formatCode') || ''
  const isDateCode = (c) => /[yd]/i.test(String(c || '').replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, ''))
  const xf = kids(all(doc, 'cellXfs')[0], 'xf').map(x => {
    const al = kids(x, 'alignment')[0]
    const f = fonts[Number(x.getAttribute('fontId') || 0)] || {}
    const fid = Number(x.getAttribute('numFmtId') || 0)
    const fmt = custom[fid] != null ? custom[fid] : BUILTIN_FMT[fid] || (DATE_FMT_IDS.has(fid) ? 'yyyy-mm-dd' : 'General')
    return {
      ...f, fmt, date: DATE_FMT_IDS.has(fid) || (custom[fid] != null && isDateCode(custom[fid])),
      fill: fills[Number(x.getAttribute('fillId') || 0)] || null,
      bd: borders[Number(x.getAttribute('borderId') || 0)] || {},
      al: attr(al, 'horizontal'), va: attr(al, 'vertical'), wrap: /^(1|true)$/.test(attr(al, 'wrapText') || ''), ind: Number(attr(al, 'indent') || 0),
    }
  })
  return { xf, font: fonts[0] || {} }
}

function siText(si) {
  let s = ''
  for (const ch of si.children) {
    if (ch.localName === 't') s += ch.textContent
    else if (ch.localName === 'r') for (const t of kids(ch, 't')) s += t.textContent
  }
  return s
}
function toBase64(u8) {
  let s = ''
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000))
  return btoa(s)
}

/** 시트 그림 — 자리(칸 + EMU 띄움)를 시트 왼쪽 위 기준 화소로. 숨긴 줄 · 열은 0 으로 센다 */
async function readPics(zip, path, doc, X, Y, budget) {
  const dm = all(doc, 'drawing')[0]
  if (!dm) return []
  const rels = await relsOf(zip, path)
  const dpath = rels.get(rid(dm))
  const ddoc = dpath ? await xmlOf(zip, dpath) : null
  if (!ddoc) return []
  const drels = await relsOf(zip, dpath)
  const num = (el, k) => Number(kids(el, k)[0]?.textContent) || 0
  const pos = (el) => ({ c: num(el, 'col'), co: num(el, 'colOff'), r: num(el, 'row'), ro: num(el, 'rowOff') })
  const out = []
  for (const a of [...all(ddoc, 'twoCellAnchor'), ...all(ddoc, 'oneCellAnchor')]) {
    if (a.closest?.('Fallback')) continue
    const pic = all(a, 'pic')[0]
    if (!pic) continue
    const blip = all(pic, 'blip')[0]
    let emb = null
    for (const at of blip?.attributes || []) if (at.localName === 'embed') emb = at.value
    const target = drels.get(emb)
    const mime = PIC_MIME[(/\.(\w+)$/.exec(target || '')?.[1] || '').toLowerCase()]
    const get = target && zip.get(target)
    if (!mime || !get) continue
    let bytes
    try { bytes = await get() } catch { continue }
    if (!bytes?.length || bytes.length > budget.left) continue
    budget.left -= bytes.length
    const from = pos(kids(a, 'from')[0]), toEl = kids(a, 'to')[0]
    const ext = kids(a, 'ext')[0] || all(pic, 'ext')[0]
    const x0 = X(from.c, from.co), y0 = Y(from.r, from.ro)
    let w, h
    if (toEl) { const to = pos(toEl); w = X(to.c, to.co) - x0; h = Y(to.r, to.ro) - y0 }
    else { w = Number(attr(ext, 'cx')) / 9525; h = Number(attr(ext, 'cy')) / 9525 }
    if (!(w > 0 && h > 0)) continue
    // 잘라내기(srcRect, 1/1000 %) — 원본의 일부만 보인다
    const sr = all(pic, 'srcRect')[0]
    const crop = ['l', 't', 'r', 'b'].map(k => Math.max(0, Math.min(99000, Number(attr(sr, k)) || 0)) / 100000)
    out.push({ x: Math.round(x0), y: Math.round(y0), w: Math.round(w), h: Math.round(h),
      crop: crop.some(v => v > 0) && crop[0] + crop[2] < 0.98 && crop[1] + crop[3] < 0.98 ? crop : null,
      src: `data:${mime};base64,${toBase64(bytes)}` })
  }
  return out
}

async function readXlsx(zip) {
  const wb = await xmlOf(zip, 'xl/workbook.xml')
  if (!wb) throw new Error('xlsx')
  const date1904 = /^(1|true)$/.test(attr(all(wb, 'workbookPr')[0], 'date1904') || '')
  const rels = await relsOf(zip, 'xl/workbook.xml')
  const sstDoc = await xmlOf(zip, 'xl/sharedStrings.xml')
  const sst = kids(sstDoc?.documentElement, 'si').map(siText)
  const look = await readLook(zip)
  const xf = look.xf
  const budget = { left: PIC_TOTAL }
  const sheets = []
  for (const sh of all(wb, 'sheet')) {
    if ((sh.getAttribute('state') || 'visible') !== 'visible') continue
    const path = rels.get(rid(sh))
    const doc = path ? await xmlOf(zip, path) : null
    if (!doc) continue
    const rows = []
    const rowH = {}, hiddenRows = new Set()
    let truncated = false
    let maxC = 0, maxR = 0
    for (const row of all(doc, 'row')) {
      const r = Number(row.getAttribute('r') || rows.length + 1) - 1
      if (r >= MAX_ROWS) { truncated = true; break }
      if (/^(1|true)$/.test(row.getAttribute('hidden') || '')) hiddenRows.add(r)
      const ht = Number(row.getAttribute('ht'))
      if (ht > 0) rowH[r] = pt2px(ht)
      let cIdx = -1
      for (const c of kids(row, 'c')) {
        const rc = refRC(c.getAttribute('r'))
        cIdx = rc ? rc[1] : cIdx + 1
        if (cIdx >= MAX_COLS) { truncated = true; continue }
        const t = c.getAttribute('t') || 'n'
        const s = Number(c.getAttribute('s') || 0)
        const st = xf[s] || {}
        const v = kids(c, 'v')[0]?.textContent ?? ''
        let text = '', num = false, fc = null
        if (t === 's') text = sst[Number(v)] ?? ''
        else if (t === 'inlineStr') text = kids(c, 'is').map(siText).join('')
        else if (t === 'b') text = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : v
        else if (t === 'str' || t === 'e') text = v
        else if (v !== '') {
          const n = Number(v)
          if (Number.isFinite(n)) {
            num = true
            const f = formatNumber(n, st.fmt, date1904)
            if (f) { text = f.text; fc = f.color } else text = general(n)
          } else text = v
        }
        const shows = text !== '' || st.fill || (st.bd && (st.bd.l || st.bd.r || st.bd.t || st.bd.b))
        if (!shows) continue
        ;(rows[r] ||= [])[cIdx] = { t: text, s, num, fc }
        if (cIdx + 1 > maxC) maxC = cIdx + 1
        if (r + 1 > maxR) maxR = r + 1
      }
    }
    const merges = all(doc, 'mergeCell').map(m => {
      const [a, b] = (m.getAttribute('ref') || '').split(':')
      const s = refRC(a), e = refRC(b || a)
      return s && e ? { r: s[0], c: s[1], rs: e[0] - s[0] + 1, cs: e[1] - s[1] + 1 } : null
    }).filter(m => m && m.r < MAX_ROWS && m.c < MAX_COLS)
    for (const m of merges) { maxC = Math.max(maxC, Math.min(MAX_COLS, m.c + m.cs)); maxR = Math.max(maxR, Math.min(MAX_ROWS, m.r + m.rs)) }
    // 열 너비(화소, 숨긴 열 0) · 기본 너비 · 기본 높이
    const fmtPr = all(doc, 'sheetFormatPr')[0]
    const defColW = wid2px(Number(attr(fmtPr, 'defaultColWidth')) || (Number(attr(fmtPr, 'baseColWidth')) || 8) + 0.71)
    const defRowH = pt2px(Number(attr(fmtPr, 'defaultRowHeight')) || 15)
    const colW = []
    for (const c of kids(all(doc, 'cols')[0], 'col')) {
      const a = Number(c.getAttribute('min')), b = Math.min(Number(c.getAttribute('max')), MAX_COLS)
      const w = /^(1|true)$/.test(c.getAttribute('hidden') || '') ? 0 : wid2px(Number(c.getAttribute('width')))
      for (let k = a; k <= b && Number.isFinite(w); k++) colW[k - 1] = w
    }
    const cw = (c) => colW[c] ?? defColW
    const rh = (r) => (hiddenRows.has(r) ? 0 : rowH[r] ?? defRowH)
    const X = (c, off) => { let x = 0; for (let k = 0; k < c; k++) x += cw(k); return x + Math.min(off / 9525, cw(c)) }
    const Y = (r, off) => { let y = 0; for (let k = 0; k < r; k++) y += rh(k); return y + Math.min(off / 9525, rh(r)) }
    let pics = []
    try { pics = await readPics(zip, path, doc, X, Y, budget) } catch { pics = [] }
    for (const p of pics) {   // 그림이 걸친 곳까지 표를 늘린다
      let c = 0, x = 0; while (c < MAX_COLS && x + cw(c) < p.x + p.w) { x += cw(c); c++ }
      let r = 0, y = 0; while (r < MAX_ROWS && y + rh(r) < p.y + p.h) { y += rh(r); r++ }
      maxC = Math.max(maxC, c + 1); maxR = Math.max(maxR, r + 1)
    }
    const grid = !all(doc, 'sheetView').some(v => /^(0|false)$/.test(v.getAttribute('showGridLines') || ''))
    sheets.push({
      name: sh.getAttribute('name') || `시트${sheets.length + 1}`, rows, cols: maxC, nRows: maxR, merges, truncated,
      styled: true, colW: Array.from({ length: maxC }, (_, c) => cw(c)), rowH: Array.from({ length: maxR }, (_, r) => rh(r)),
      hiddenRows: [...hiddenRows], grid, pics,
    })
  }
  return { kind: 'sheets', sheets, look: { xf, basePx: pt2px(look.font.sz || 11) } }
}

// ── csv ──────────────────────────────────────────────────────────
function decodeText(u8) {
  if (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) return new TextDecoder('utf-8').decode(u8.subarray(3))
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8.subarray(2))
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8) } catch {}
  try { return new TextDecoder('euc-kr').decode(u8) } catch {}   // 한국어 엑셀이 저장한 csv
  return new TextDecoder('utf-8').decode(u8)
}
export { decodeText }

function readCsv(u8) {
  const s = decodeText(u8)
  const rows = []
  let row = [], cell = '', q = false, truncated = false, cols = 0
  const push = () => { row.push(cell); cell = '' }
  const end = () => { push(); if (row.length > cols) cols = Math.min(MAX_COLS, row.length); rows.push(row.slice(0, MAX_COLS)); row = [] }
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++ } else q = false }
      else cell += ch
    } else if (ch === '"') q = true
    else if (ch === ',') push()
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++
      end()
      if (rows.length >= MAX_ROWS) { truncated = i < s.length - 1; break }
    } else cell += ch
  }
  if (cell !== '' || row.length) end()
  return { kind: 'sheets', sheets: [{ name: 'CSV', rows, cols, merges: [], truncated }] }
}

// ── docx ─────────────────────────────────────────────────────────
function wParaText(p) {
  let s = ''
  const walk = (n) => {
    for (const ch of n.children) {
      const ln = ch.localName
      if (ln === 't') s += ch.textContent
      else if (ln === 'tab') s += '\t'
      else if (ln === 'br' || ln === 'cr') s += '\n'
      else if (ln === 'del' || ln === 'instrText' || ln === 'drawing' || ln === 'pict') continue
      else walk(ch)
    }
  }
  walk(p)
  return s
}
function wBlocks(container) {
  const out = []
  for (const el of container.children) {
    if (el.localName === 'p') {
      const style = attr(all(el, 'pStyle')[0], 'val') || ''
      const heading = /heading|제목|title/i.test(style)
      out.push({ type: 'p', text: wParaText(el), heading })
    } else if (el.localName === 'tbl') {
      out.push({
        type: 'table',
        rows: kids(el, 'tr').map(tr => kids(tr, 'tc').map(tc => kids(tc, 'p').map(wParaText).join('\n'))),
      })
    } else if (el.localName === 'sdt') {
      const content = kids(el, 'sdtContent')[0]
      if (content) out.push(...wBlocks(content))
    }
  }
  return out
}
async function readDocx(zip) {
  const doc = await xmlOf(zip, 'word/document.xml')
  const body = all(doc, 'body')[0]
  if (!body) throw new Error('docx')
  return { kind: 'doc', blocks: wBlocks(body) }
}

// ── hwpx (한글) ──────────────────────────────────────────────────
async function readHwpx(zip) {
  const names = [...zip.keys()].filter(n => /^Contents\/section\d+\.xml$/i.test(n))
    .sort((a, b) => Number(/(\d+)/.exec(a)[1]) - Number(/(\d+)/.exec(b)[1]))
  if (!names.length) throw new Error('hwpx')
  const blocks = []
  const paraText = (p) => all(p, 't').filter(t => t.closest?.('tbl') === p.closest?.('tbl')).map(t => t.textContent).join('')
  for (const n of names) {
    const doc = await xmlOf(zip, n)
    const walk = (node) => {
      for (const el of node.children) {
        if (el.localName === 'p') {
          const tbls = all(el, 'tbl')
          const own = paraText(el)
          if (own || !tbls.length) blocks.push({ type: 'p', text: own, heading: false })
          for (const tbl of tbls) {
            if (tbl.parentElement?.closest('tbl')) continue   // 표 안의 표는 바깥 표 칸 글자로
            blocks.push({
              type: 'table',
              rows: kids(tbl, 'tr').map(tr => kids(tr, 'tc').map(tc => all(tc, 't').map(t => t.textContent).join(''))),
            })
          }
        } else walk(el)
      }
    }
    walk(doc.documentElement)
  }
  return { kind: 'doc', blocks }
}

// ── pptx ─────────────────────────────────────────────────────────
async function readPptx(zip) {
  const pres = await xmlOf(zip, 'ppt/presentation.xml')
  if (!pres) throw new Error('pptx')
  const rels = await relsOf(zip, 'ppt/presentation.xml')
  const slides = []
  for (const id of all(pres, 'sldId')) {
    const path = rels.get(rid(id))
    const doc = path ? await xmlOf(zip, path) : null
    if (!doc) continue
    slides.push(all(doc, 'p').filter(p => p.namespaceURI?.includes('drawingml'))
      .map(p => all(p, 't').map(t => t.textContent).join('')).filter(s => s.trim()))
  }
  return { kind: 'slides', slides }
}

// ── 진입점 ───────────────────────────────────────────────────────
// PC 의 Office 실행 링크(ms-excel:ofv|u|주소) 종류 — fileOpen.js · FilePreviewModal 이 함께 쓴다
export const OFFICE_SCHEME = {
  xls: 'ms-excel', xlsx: 'ms-excel', xlsm: 'ms-excel', xlsb: 'ms-excel', csv: 'ms-excel',
  doc: 'ms-word', docx: 'ms-word', rtf: 'ms-word',
  ppt: 'ms-powerpoint', pptx: 'ms-powerpoint', pps: 'ms-powerpoint', ppsx: 'ms-powerpoint',
}
export const DOC_PREVIEW_EXT = new Set(['xlsx', 'xlsm', 'csv', 'docx', 'pptx', 'ppsx', 'hwpx'])
export const canDecompress = () => typeof DecompressionStream === 'function'

/** 확장자 · 바이트 → 미리보기 모델. 읽지 못하면 throw */
export async function parseOffice(ext, buf) {
  if (ext === 'csv') return readCsv(new Uint8Array(buf))
  const zip = readZip(buf)
  if (ext === 'xlsx' || ext === 'xlsm') return readXlsx(zip)
  if (ext === 'docx') return readDocx(zip)
  if (ext === 'pptx' || ext === 'ppsx') return readPptx(zip)
  if (ext === 'hwpx') return readHwpx(zip)
  throw new Error('ext')
}
