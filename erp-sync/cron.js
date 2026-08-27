// 경로: erp-sync/cron.js
// 수정: 2026-03-20
// - SKIP_INITIAL_SYNC=true 환경변수로 컨테이너 시작 시 즉시 동기화 건너뜀

'use strict'
const cron  = require('node-cron')
const http  = require('http')
const { exec } = require('child_process')
const path  = require('path')

const CRON_EXPR       = process.env.SYNC_CRON       || '0 1,13 * * *'
const HEALTH_PORT     = parseInt(process.env.HEALTH_PORT || '9090')
const SYNC_SCRIPT     = path.join(__dirname, 'sync.js')
const INTERNAL_SECRET = process.env.INTERNAL_SECRET || 'talk_internal'

function ts() { return new Date().toISOString() }

let isRunning  = false
let lastStatus = 'idle'
let lastRun    = null

// ── 동기화 실행 (비동기, 중복 방지) ──────────────────────────
function runSync(extraArgs, label) {
  extraArgs = extraArgs || ''
  label     = label     || '수동 실행'

  if (isRunning) {
    console.log(`[${ts()}] [CRON] 동기화 이미 실행 중 — 스킵`)
    return { ok: false, reason: '이미 실행 중입니다' }
  }
  isRunning  = true
  lastStatus = 'running'
  lastRun    = new Date().toISOString()
  console.log(`[${ts()}] [CRON] ${label} 시작${extraArgs ? ' / 필터: ' + extraArgs : ''}`)

  exec('node ' + SYNC_SCRIPT + ' ' + extraArgs, { stdio: 'inherit' }, (err) => {
    isRunning  = false
    lastStatus = err ? 'error' : 'done'
    console.log(`[${ts()}] [CRON] ${label} ${err ? '오류: ' + err.message : '완료'}`)
  })
  return { ok: true, message: label + ' 시작됨' }
}

// ── HTTP 서버 ─────────────────────────────────────────────────
const server = http.createServer((req, res) => {
  const url    = req.url
  const method = req.method

  function checkAuth() {
    const secret = req.headers['x-internal-secret']
    if (secret !== INTERNAL_SECRET) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'forbidden' }))
      return false
    }
    return true
  }

  function json(code, body) {
    res.writeHead(code, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }

  function readBody(cb) {
    let data = ''
    req.on('data', chunk => { data += chunk })
    req.on('end', () => {
      try { cb(JSON.parse(data || '{}')) } catch(e) { cb({}) }
    })
  }

  // GET /health
  if (method === 'GET' && url === '/health') {
    return json(200, { ok: true, status: lastStatus, lastRun, running: isRunning })
  }
  // GET /ready
  if (method === 'GET' && url === '/ready') {
    return json(200, { ok: true })
  }
  // POST /run — 전체 동기화
  if (method === 'POST' && url === '/run') {
    if (!checkAuth()) return
    const result = runSync('', '전체 수동 동기화')
    return json(result.ok ? 202 : 409, result)
  }
  // POST /run/tenant — body: { tenantIds: ["KFS","DEMO"] }
  if (method === 'POST' && url === '/run/tenant') {
    if (!checkAuth()) return
    readBody(body => {
      const ids = (body.tenantIds || []).join(',')
      if (!ids) return json(400, { error: 'tenantIds 필요' })
      json(202, runSync('--tenant ' + ids, 'tenant 동기화: ' + ids))
    })
    return
  }
  // POST /run/empno — body: { empNos: ["10234"] }
  if (method === 'POST' && url === '/run/empno') {
    if (!checkAuth()) return
    readBody(body => {
      const nos = (body.empNos || []).join(',')
      if (!nos) return json(400, { error: 'empNos 필요' })
      json(202, runSync('--empno ' + nos, '사번 동기화: ' + nos))
    })
    return
  }
  // POST /run/userid — body: { userIds: ["uuid-..."] }
  if (method === 'POST' && url === '/run/userid') {
    if (!checkAuth()) return
    readBody(body => {
      const ids = (body.userIds || []).join(',')
      if (!ids) return json(400, { error: 'userIds 필요' })
      json(202, runSync('--userid ' + ids, 'userId 동기화: ' + ids))
    })
    return
  }

  json(404, { error: 'not found' })
})

server.listen(HEALTH_PORT, () => {
  console.log(`[${ts()}] [CRON] HTTP 서버 시작 — 포트: ${HEALTH_PORT}`)
})

// ── 스케줄러 ─────────────────────────────────────────────────
console.log(`[${ts()}] [CRON] 스케줄러 시작 — 표현식: "${CRON_EXPR}"`)

// 컨테이너 시작 시 즉시 실행 — SKIP_INITIAL_SYNC=true 이면 건너뜀
if (process.env.SKIP_INITIAL_SYNC !== 'true') {
  runSync('', '초기 동기화')
} else {
  console.log(`[${ts()}] [CRON] 초기 동기화 건너뜀 (SKIP_INITIAL_SYNC=true)`)
}

// 주기 스케줄
cron.schedule(CRON_EXPR, () => {
  runSync('', '스케줄 동기화')
}, { timezone: 'Asia/Seoul' })

console.log(`[${ts()}] [CRON] 대기 중...`)