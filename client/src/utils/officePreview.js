// 경로: client/src/utils/officePreview.js
// 기능: 대화방 첨부 '열기' 미리보기용 문서 읽기 — 브라우저 안에서만  [NEW 2026-12-02]
//
//   왜: 브라우저에서 내려받거나 Office 실행 링크(ms-excel:ofv|u|…)로 연 파일은 Windows 가
//       「인터넷에서 온 파일」 표시를 붙여 Office 가 '제한된 보기 · 콘텐츠 사용' 경고를 띄운다.
//       웹은 그 표시를 지울 수 없으므로, 열기는 내려받지 않고 화면 안에서 보여 준다.
//   라이브러리 없이: zip 은 직접 읽고 압축은 브라우저 DecompressionStream('deflate-raw'),
//       XML 은 DOMParser. (서식 · 그림 · 수식은 보이지 않는다 — 내용 확인용)
//
//   xlsx · xlsm → { kind:'sheets', sheets:[{ name, rows:[[문자열]], merges, truncated }] }
//   csv         → 같은 모양(시트 하나)
//   docx · hwpx → { kind:'doc', blocks:[{ type:'p', text, heading } | { type:'table', rows }] }
//   pptx        → { kind:'slides', slides:[[문단 문자열]] }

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

const BUILTIN_FMT = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%',
  14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM',
  20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 49: '@',
}
async function stylesOf(zip) {
  const doc = await xmlOf(zip, 'xl/styles.xml')
  const custom = {}
  for (const f of all(doc, 'numFmt')) custom[f.getAttribute('numFmtId')] = f.getAttribute('formatCode') || ''
  const xfs = kids(all(doc, 'cellXfs')[0], 'xf').map(x => {
    const id = Number(x.getAttribute('numFmtId') || 0)
    return custom[id] ?? BUILTIN_FMT[id] ?? ''
  })
  return xfs
}
const pad = (n, w = 2) => String(n).padStart(w, '0')
function fmtNumber(raw, code) {
  const n = Number(raw)
  if (!Number.isFinite(n)) return raw
  const sec = String(code || '').split(';')[0].replace(/"[^"]*"|\\./g, '').replace(/\[[^\]]*\]/g, '')
  if (/[ydhsm]/i.test(sec)) {
    // 날짜 · 시각 — 엑셀 일련번호(1900 체계)
    const ms = Math.round((n - 25569) * 86400000)
    const d = new Date(ms)
    if (!Number.isNaN(d.getTime())) {
      const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
      const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${/s/i.test(sec) ? ':' + pad(d.getUTCSeconds()) : ''}`
      const hasDate = /[yd]/i.test(sec) || (/m/i.test(sec) && !/[hs]/i.test(sec))
      const hasTime = /h|s/i.test(sec)
      return hasDate && hasTime ? `${date} ${time}` : hasDate ? date : time
    }
  }
  if (/%/.test(sec)) {
    const dp = (/\.(0+)/.exec(sec)?.[1].length) || 0
    return `${(n * 100).toFixed(dp)}%`
  }
  if (/[#0]/.test(sec)) {
    const dp = (/\.(0+)/.exec(sec)?.[1].length) || 0
    return n.toLocaleString('ko-KR', { minimumFractionDigits: dp, maximumFractionDigits: dp, useGrouping: /,/.test(sec) })
  }
  return String(Number(n.toPrecision(15)))   // 일반 — 부동소수 찌꺼기 제거
}

function siText(si) {
  let s = ''
  for (const ch of si.children) {
    if (ch.localName === 't') s += ch.textContent
    else if (ch.localName === 'r') for (const t of kids(ch, 't')) s += t.textContent
  }
  return s
}

async function readXlsx(zip) {
  const wb = await xmlOf(zip, 'xl/workbook.xml')
  if (!wb) throw new Error('xlsx')
  const rels = await relsOf(zip, 'xl/workbook.xml')
  const sstDoc = await xmlOf(zip, 'xl/sharedStrings.xml')
  const sst = kids(sstDoc?.documentElement, 'si').map(siText)
  const xfs = await stylesOf(zip)
  const sheets = []
  for (const sh of all(wb, 'sheet')) {
    if ((sh.getAttribute('state') || 'visible') !== 'visible') continue
    const path = rels.get(rid(sh))
    const doc = path ? await xmlOf(zip, path) : null
    if (!doc) continue
    const rows = []
    let truncated = false
    let maxC = 0
    for (const row of all(doc, 'row')) {
      const r = Number(row.getAttribute('r') || rows.length + 1) - 1
      if (r >= MAX_ROWS) { truncated = true; break }
      let cIdx = -1
      for (const c of kids(row, 'c')) {
        const rc = refRC(c.getAttribute('r'))
        cIdx = rc ? rc[1] : cIdx + 1
        if (cIdx >= MAX_COLS) { truncated = true; continue }
        const t = c.getAttribute('t') || 'n'
        const v = kids(c, 'v')[0]?.textContent ?? ''
        let text = ''
        if (t === 's') text = sst[Number(v)] ?? ''
        else if (t === 'inlineStr') text = kids(c, 'is').map(siText).join('')
        else if (t === 'b') text = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : v
        else if (t === 'str' || t === 'e') text = v
        else if (v !== '') text = fmtNumber(v, xfs[Number(c.getAttribute('s') || 0)])
        if (text === '') continue
        ;(rows[r] ||= [])[cIdx] = text
        if (cIdx + 1 > maxC) maxC = cIdx + 1
      }
    }
    const merges = all(doc, 'mergeCell').map(m => {
      const [a, b] = (m.getAttribute('ref') || '').split(':')
      const s = refRC(a), e = refRC(b || a)
      return s && e ? { r: s[0], c: s[1], rs: e[0] - s[0] + 1, cs: e[1] - s[1] + 1 } : null
    }).filter(m => m && m.r < MAX_ROWS && m.c < MAX_COLS)
    for (const m of merges) if (m.c + m.cs > maxC) maxC = Math.min(MAX_COLS, m.c + m.cs)
    sheets.push({ name: sh.getAttribute('name') || `시트${sheets.length + 1}`, rows, cols: maxC, merges, truncated })
  }
  return { kind: 'sheets', sheets }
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
