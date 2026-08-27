// =============================================================
// 파일 경로 : rms-docker/api/src/utils/talkClient.js
// 기    능 : talk-docker 내부 HTTP 클라이언트 (rms 전용)
//            DB 직접 접속(queryAt) 제거 → REST API 호출 방식
//
// 호출 대상 : https://talk.k-fs.co.kr/talk/api/internal/*
//   GET /messages              — 메신저 내용 조회
//   GET /recordings            — 음성녹취 목록
//   GET /recordings/:id/stream — 음성녹취 스트리밍
//
// 인증 : x-internal-secret 헤더 (TALK_INTERNAL_SECRET 환경변수)
// [수정] phone 파라미터 지원, listTalkRecordings count/ids 헬퍼 추가
// =============================================================

const https = require('https')
const http  = require('http')
const { URL } = require('url')

const BASE_URL = (process.env.TALK_API_URL || 'https://talk.k-fs.co.kr/talk').replace(/\/$/, '')
const SECRET   = process.env.TALK_INTERNAL_SECRET || 'talk_internal'
const PREFIX   = '/api/internal'

if (!process.env.TALK_INTERNAL_SECRET) {
  console.warn('[talkClient] TALK_INTERNAL_SECRET 미설정 — 기본값 사용')
}

// ── 내부 GET 헬퍼 ────────────────────────────────────────────

async function _get(path, query = {}) {
  const url = new URL(BASE_URL + PREFIX + path)

  Object.entries(query).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v))
    }
  })

  const agent = url.protocol === 'https:'
    ? new https.Agent({ rejectUnauthorized: false })
    : undefined

  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http
    const req = mod.get(url.toString(), {
      headers: {
        'x-internal-secret': SECRET,
        'Accept': 'application/json',
      },
      agent,
      timeout: 10000,
    }, (res) => {
      let data = ''
      res.on('data', chunk => { data += chunk })
      res.on('end', () => {
        if (res.statusCode >= 400) {
          let msg = `talk-api ${res.statusCode}`
          try { msg = JSON.parse(data).error || msg } catch {}
          return reject(Object.assign(new Error(msg), { status: res.statusCode }))
        }
        try { resolve(JSON.parse(data)) }
        catch { reject(new Error('talk-api 응답 파싱 오류')) }
      })
    })
    req.on('error', reject)
    req.on('timeout', () => { req.destroy(); reject(new Error('talk-api 타임아웃')) })
  })
}

// ── 스트리밍 헬퍼 ─────────────────────────────────────────────

function pipeRecordingStream(recId, expressRes) {
  const url  = new URL(`${BASE_URL}${PREFIX}/recordings/${recId}/stream`)
  const mod  = url.protocol === 'https:' ? https : http
  const agent = url.protocol === 'https:'
    ? new https.Agent({ rejectUnauthorized: false })
    : undefined

  const req = mod.get(url.toString(), {
    headers: { 'x-internal-secret': SECRET },
    agent,
    timeout: 30000,
  }, (upstream) => {
    if (upstream.statusCode === 404) {
      expressRes.status(404).json({ error: '녹취 파일을 찾을 수 없습니다' })
      return
    }
    if (upstream.statusCode >= 400) {
      expressRes.status(upstream.statusCode).json({ error: '스트리밍 오류' })
      return
    }
    expressRes.writeHead(200, {
      'Content-Type':        upstream.headers['content-type']   || 'audio/wav',
      'Content-Length':      upstream.headers['content-length'] || '',
      'Content-Disposition': upstream.headers['content-disposition'] || 'inline',
      'Accept-Ranges':       'none',
      'Cache-Control':       'no-cache',
    })
    upstream.pipe(expressRes)
  })

  req.on('error', (err) => {
    console.error('[talkClient] stream error:', err.message)
    if (!expressRes.headersSent) {
      expressRes.status(500).json({ error: '스트리밍 오류' })
    }
  })
}

// ── 공개 API ─────────────────────────────────────────────────

/**
 * 메신저 내용 조회
 * @param {object} params
 *   date_from, date_to   — YYYY-MM-DD
 *   employee_name        — 직원명
 *   phone                — 내선번호 (ext_no → phone 변환 후 전달)
 *   tenant_id            — 테넌트 ID
 *   msg_type             — 'voice' | 'chat' | ''(전체)
 *   keyword              — STT/채팅 내용 검색
 *   page, limit
 */
async function listMessages(params = {}) {
  // [수정] ext_no → phone 자동 변환
  const p = { ...params }
  if (p.ext_no && !p.phone) { p.phone = p.ext_no; delete p.ext_no }
  return _get('/messages', p)
}

/**
 * 음성녹취 목록 조회
 */
async function listTalkRecordings(params = {}) {
  const p = { ...params }
  if (p.ext_no && !p.phone) { p.phone = p.ext_no; delete p.ext_no }
  return _get('/recordings', p)
}

/**
 * 메신저/음성 건수 조회 (열람신청 미리보기용)
 */
async function countMessages(params = {}) {
  try {
    const result = await listMessages({ ...params, limit: 1 })
    return result.total || 0
  } catch {
    return 0
  }
}

/**
 * 메신저/음성 ID 목록 (승인 스냅샷용)
 */
async function resolveMessageIds(params = {}) {
  try {
    const result = await listMessages({ ...params, limit: 500 })
    return (result.data || []).map(r => ({ id: String(r.id), rec_type: r.type === 'voice' ? 'voice' : 'chat' }))
  } catch {
    return []
  }
}

/**
 * 음성녹취 스트리밍
 */
function streamTalkRecording(recId, expressRes) {
  return pipeRecordingStream(recId, expressRes)
}

module.exports = {
  listMessages,
  listTalkRecordings,
  countMessages,
  resolveMessageIds,
  streamTalkRecording,
}
