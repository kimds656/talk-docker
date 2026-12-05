// 경로: client/src/utils/xlsxNumFmt.js
// 기능: 엑셀 표시 형식(numFmt formatCode)으로 숫자 · 날짜를 글자로 — 첨부 미리보기  [NEW 2026-12-05]
//   assetMail src/numfmt.js 를 브라우저용으로 옮김(같은 규칙).
//   General · 0 · 0.00 · #,##0 · 백분율 · 지수 · 천 단위 나눔(끝 쉼표) · 구역(양수;음수;0;글자) · 색([Red]) ·
//   글자 그대로("원" · \- · ₩) · 자리 띄움(_x) · 채움(*x, 무시) · 통화 표기([$₩-412]) · 날짜 · 시각(yyyy mm dd hh mm ss AM/PM 오전/오후 aaa)
//   조건 구역([>=100]) · 분수(# ?/?) 는 General. 읽지 못하면 null — 부르는 쪽이 원래 모양으로.

const COLORS = { black: '#000000', blue: '#0000FF', cyan: '#00FFFF', green: '#00FF00', magenta: '#FF00FF', red: '#FF0000', white: '#FFFFFF', yellow: '#FFFF00' }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], DAYL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const KDAY = ['일', '월', '화', '수', '목', '금', '토']

/** 구역 나누기 — 따옴표 · \ 뒤의 ; 는 나누지 않는다 */
function sections(code) {
  const out = []; let cur = '', q = false
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]
    if (ch === '"') q = !q
    if (!q && ch === '\\') { cur += ch + (code[i + 1] || ''); i++; continue }
    if (!q && ch === ';') { out.push(cur); cur = ''; continue }
    cur += ch
  }
  out.push(cur)
  return out
}

/** 엑셀 General — 정수는 그대로, 소수는 유효 숫자 10자리, 아주 크거나 작으면 지수 */
export function general(n) {
  if (!Number.isFinite(n)) return String(n)
  const a = Math.abs(n)
  if (a !== 0 && (a >= 1e11 || a < 1e-9)) return n.toExponential(5).replace(/\.?0+e/, 'E').replace(/E([+-])(\d)$/, 'E$10$2').replace('e', 'E')
  if (Number.isInteger(n)) return String(n)
  return String(Number(n.toPrecision(10)))
}

/** 형식 구역 → 토큰 [{ k: 'lit'|'num'|'date'|'text', v }] · 색 · 조건 */
function tokens(sec) {
  const out = []; let color = null, cond = false, lit = ''
  const push = (k, v) => { if (lit) { out.push({ k: 'lit', v: lit }); lit = '' } out.push({ k, v }) }
  for (let pos = 0; pos < sec.length; pos++) {
    const ch = sec[pos]
    if (ch === '"') { const j = sec.indexOf('"', pos + 1); lit += sec.slice(pos + 1, j < 0 ? sec.length : j); pos = j < 0 ? sec.length : j; continue }
    if (ch === '\\') { lit += sec[pos + 1] || ''; pos++; continue }
    if (ch === '_') { lit += ' '; pos++; continue }        // 다음 글자 폭만큼 띄움
    if (ch === '*') { pos++; continue }                    // 칸 채움 — 무시
    if (ch === '[') {
      const j = sec.indexOf(']', pos); const b = sec.slice(pos + 1, j < 0 ? sec.length : j); pos = j < 0 ? sec.length : j
      if (COLORS[b.toLowerCase()]) color = COLORS[b.toLowerCase()]
      else if (/^color\d+$/i.test(b)) { /* 색 번호 — 무시 */ }
      else if (/^[<>=]/.test(b)) cond = true
      else if (/^\$/.test(b)) lit += b.slice(1).split('-')[0]   // [$₩-412] → ₩ · [$-412] → 없음
      else if (/^(h+|m+|s+)$/i.test(b)) push('date', '[' + b.toLowerCase() + ']')
      continue
    }
    if (/[0#?.,%]/.test(ch) || (/[eE]/.test(ch) && /[+-]/.test(sec[pos + 1] || '') && out.some(t => t.k === 'num'))) {
      let j = pos; let s = ''
      while (j < sec.length && (/[0#?.,% ]/.test(sec[j]) || (/[eE]/.test(sec[j]) && /[+-]/.test(sec[j + 1] || '')) || (/[+-]/.test(sec[j]) && /[eE]/.test(sec[j - 1] || '')))) {
        if (sec[j] === ' ' && !/[0#?]/.test(sec[j + 1] || '')) break
        s += sec[j]; j++
      }
      if (!/[0#?]/.test(s) && !/%/.test(s)) { lit += s; pos = j - 1; continue }
      push('num', s.replace(/ /g, '')); pos = j - 1; continue
    }
    const low = sec.slice(pos).toLowerCase()
    const am = low.startsWith('am/pm') ? 5 : low.startsWith('a/p') ? 3 : sec.startsWith('오전/오후', pos) ? 5 : 0
    if (am) { push('date', low.startsWith('a/p') ? 'a/p' : sec.startsWith('오전/오후', pos) ? '오전/오후' : 'am/pm'); pos = pos + am - 1; continue }
    if (/[ymdhsaYMDHSAgGeE]/.test(ch) && !/[eE]/.test(ch)) {
      let j = pos; while (j < sec.length && sec[j].toLowerCase() === ch.toLowerCase()) j++
      push('date', sec.slice(pos, j).toLowerCase()); pos = j - 1; continue
    }
    if (ch === '@') { push('text', '@'); continue }
    lit += ch
  }
  if (lit) out.push({ k: 'lit', v: lit })
  return { toks: out, color, cond }
}

/** 숫자 덩어리(#,##0.00% · 0.00E+00) → 글자 */
function fmtNum(n, pat) {
  const pct = (pat.match(/%/g) || []).length; pat = pat.replace(/%/g, '')
  let v = n * Math.pow(100, pct)
  const em = /[eE]([+-])(0+)$/.exec(pat)
  if (em) {
    const mant = pat.slice(0, em.index), dec = ((mant.split('.')[1]) || '').replace(/[^0#?]/g, '').length
    let e = v === 0 ? 0 : Math.floor(Math.log10(Math.abs(v)))
    const ip = (mant.split('.')[0].match(/[0#?]/g) || []).length
    if (ip > 1) e = Math.floor(e / ip) * ip
    let m = v / Math.pow(10, e)
    let ms = m.toFixed(dec)
    if (Math.abs(Number(ms)) >= Math.pow(10, Math.max(ip, 1))) { e += Math.max(ip, 1); m = v / Math.pow(10, e); ms = m.toFixed(dec) }
    const es = String(Math.abs(e)).padStart(em[2].length, '0')
    return ms + 'E' + (e < 0 ? '-' : em[1] === '+' ? '+' : '') + es
  }
  // 끝 쉼표 하나마다 1,000 으로 나눈다(#,##0, → 천 단위)
  const tail = /,+$/.exec(pat.replace(/\.[^.]*$/, m0 => m0.replace(/,/g, '')))
  if (tail) { v /= Math.pow(1000, tail[0].length); pat = pat.replace(/,+(?=[^0#?]*$)/, '') }
  const [ipat, dpat = ''] = pat.split('.')
  const dmax = (dpat.match(/[0#?]/g) || []).length, dmin = (dpat.match(/0/g) || []).length
  const group = /[0#?],[0#?]/.test(ipat)
  const imin = (ipat.replace(/,/g, '').match(/0/g) || []).length
  const s = Math.abs(v).toFixed(dmax)
  let [ip, dp = ''] = s.split('.')
  if (dmax > dmin) dp = dp.replace(new RegExp('0{1,' + (dmax - dmin) + '}$'), '')
  if (ip === '0' && imin === 0) ip = ''
  ip = ip.padStart(imin, '0')
  if (group) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return ip + (pat.includes('.') ? '.' + dp : '') + '%'.repeat(pct)
}

/** 일련번호 → 날짜 · 시각 조각 */
function parts(serial, date1904) {
  const ms = (date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)) + Math.round(serial * 86400000)
  const d = new Date(ms)
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), wd: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() }
}
function fmtDate(serial, toks, date1904) {
  if (serial < 0) return null
  const p = parts(serial, date1904)
  const ampm = toks.some(t => t.k === 'date' && /am\/pm|a\/p|오전\/오후/.test(t.v))
  const two = x => String(x).padStart(2, '0')
  const dates = toks.map((t, i) => ({ t, i })).filter(x => x.t.k === 'date')
  return toks.map((t, i) => {
    if (t.k === 'lit') return t.v
    if (t.k === 'num') return t.v.replace(/[0#?]/g, '')
    if (t.k !== 'date') return ''
    const v = t.v
    if (v[0] === 'y') return v.length <= 2 ? two(p.y % 100) : String(p.y)
    if (v[0] === 'm') {
      // m 이 분인지 달인지 — 바로 앞 시(h) · 바로 뒤 초(s) 면 분
      const k = dates.findIndex(x => x.i === i)
      const prev = dates[k - 1], next = dates[k + 1]
      if (v.length <= 2 && ((prev && /^h|^\[h/.test(prev.t.v)) || (next && /^s/.test(next.t.v)))) return v.length === 2 ? two(p.mi) : String(p.mi)
      return v.length === 1 ? String(p.mo + 1) : v.length === 2 ? two(p.mo + 1) : v.length === 3 ? MON[p.mo] : v.length === 5 ? MON[p.mo][0] : MONTH[p.mo]
    }
    if (v[0] === 'd') return v.length === 1 ? String(p.d) : v.length === 2 ? two(p.d) : v.length === 3 ? DAY[p.wd] : DAYL[p.wd]
    if (v[0] === 'a' && /^a+$/.test(v)) return v.length >= 4 ? KDAY[p.wd] + '요일' : KDAY[p.wd]
    if (v[0] === 'h') { const h = ampm ? (p.h % 12 || 12) : p.h; return v.length >= 2 ? two(h) : String(h) }
    if (v[0] === 's') return v.length >= 2 ? two(p.s) : String(p.s)
    if (v === '[h]' || v === '[hh]') return String(Math.floor(serial * 24))
    if (v === '[m]' || v === '[mm]') return String(Math.floor(serial * 1440))
    if (v === '[s]' || v === '[ss]') return String(Math.floor(serial * 86400))
    if (v === 'am/pm') return p.h < 12 ? 'AM' : 'PM'
    if (v === 'a/p') return p.h < 12 ? 'A' : 'P'
    if (v === '오전/오후') return p.h < 12 ? '오전' : '오후'
    if (v === 'e') return String(p.y)
    return ''
  }).join('')
}

const CACHE = new Map()
/**
 * @param {number} n 숫자 칸 값(날짜는 일련번호)
 * @param {string} code formatCode
 * @returns {{ text: string, color: string|null } | null}
 */
export function formatNumber(n, code, date1904) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null
  code = String(code == null ? 'General' : code)
  if (!code || /^general$/i.test(code)) return { text: general(n), color: null }
  let secs = CACHE.get(code)
  if (!secs) { secs = sections(code).map(tokens); if (CACHE.size > 500) CACHE.clear(); CACHE.set(code, secs) }
  if (secs.some(s => s.cond)) return { text: general(n), color: null }
  // 구역 고르기: 하나면 전부, 둘이면 양수·0 / 음수, 셋 이상이면 양수 / 음수 / 0
  let sec = secs[0], v = n
  if (secs.length >= 2 && n < 0) { sec = secs[1]; v = -n }
  else if (secs.length >= 3 && n === 0) sec = secs[2]
  const toks = sec.toks
  if (toks.some(t => t.k === 'date')) {
    const s = fmtDate(n, toks, date1904)
    return s == null ? null : { text: s, color: sec.color }
  }
  const numTok = toks.find(t => t.k === 'num')
  if (!numTok) {
    // 글자만 있는 구역(예: 0 이면 "-")
    const s = toks.map(t => (t.k === 'lit' ? t.v : '')).join('')
    return { text: secs.length === 1 && n < 0 ? '-' + s : s, color: sec.color }
  }
  if (/\//.test(numTok.v)) return { text: general(n), color: null }
  // 첫 숫자 덩어리만 숫자로, 뒤의 덩어리는 자리 표시를 걷어 글자로
  let used = false
  let s = toks.map(t => {
    if (t.k === 'lit') return t.v
    if (t.k === 'num') { if (used) return t.v.replace(/[0#?,]/g, ''); used = true; return fmtNum(v, t.v) }
    return ''
  }).join('')
  // 음수 구역이 따로 없으면 앞에 - 를 붙인다(엑셀과 같음). 반올림으로 0 이 되면 붙이지 않는다
  if (n < 0 && secs.length < 2 && /[1-9]/.test(s)) s = '-' + s
  return { text: s, color: sec.color }
}
