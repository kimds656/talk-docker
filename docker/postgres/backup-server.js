// 경로: docker/postgres/backup-server.js
// 역할: postgres-backup 컨테이너에서 실행되는 경량 HTTP 서버
//   · GET  /health  : 헬스체크 (status, lastRun, running)
//   · POST /run     : 백업 즉시 실행 (x-internal-secret 인증)

'use strict'
const http  = require('http')
const { exec } = require('child_process')

const HEALTH_PORT     = parseInt(process.env.BACKUP_HTTP_PORT || '9091')
const INTERNAL_SECRET = process.env.INTERNAL_SECRET           || 'talk_internal'
const BACKUP_SCRIPT   = '/usr/local/bin/backup.sh'
const BACKUP_LOG      = '/backup/backup.log'

function ts() { return new Date().toISOString() }

let isRunning  = false
let lastStatus = 'idle'
let lastRun    = null

function runBackup() {
  if (isRunning) return { ok: false, reason: '이미 백업이 진행 중입니다' }

  isRunning  = true
  lastStatus = 'running'
  lastRun    = new Date().toISOString()
  console.log(`[${ts()}] [BACKUP] 수동 백업 시작`)

  exec(`sh ${BACKUP_SCRIPT} >> ${BACKUP_LOG} 2>&1`, (err) => {
    isRunning  = false
    lastStatus = err ? 'error' : 'done'
    console.log(`[${ts()}] [BACKUP] ${err ? '오류: ' + err.message : '완료'}`)
  })
  return { ok: true, message: '백업이 시작되었습니다' }
}

const server = http.createServer((req, res) => {
  function json(code, body) {
    res.writeHead(code, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  function checkAuth() {
    const secret = req.headers['x-internal-secret']
    if (secret !== INTERNAL_SECRET) {
      json(403, { error: 'forbidden' })
      return false
    }
    return true
  }

  // GET /health
  if (req.method === 'GET' && req.url === '/health') {
    return json(200, { ok: true, status: lastStatus, lastRun, running: isRunning })
  }
  // POST /run
  if (req.method === 'POST' && req.url === '/run') {
    if (!checkAuth()) return
    const result = runBackup()
    return json(result.ok ? 202 : 409, result)
  }

  json(404, { error: 'not found' })
})

server.listen(HEALTH_PORT, () => {
  console.log(`[${ts()}] [BACKUP] HTTP 서버 시작 — 포트: ${HEALTH_PORT}`)
})
