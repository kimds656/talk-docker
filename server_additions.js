// ================================================================
//  server_additions.js — 접근정책 + 알림톡 신규 API
//  server.js의 module.exports 바로 위에 붙여넣기
//
//  ※ [1]~[7] (tenants/public, register, login, find-id, find-pw,
//     password, health) 은 server.js에 이미 존재하므로 제거됨
// ================================================================


// ── 접근 정책 인메모리 캐시 ─────────────────────────────────────
let _policyCache = null

async function loadPolicyCache() {
  try {
    const { rows } = await query('SELECT * FROM group_access_policies')
    _policyCache = new Map(rows.map(r => [`${r.from_type}:${r.to_type}`, r]))
    console.log(`[policy] 캐시 로드 완료 (${rows.length}건)`)
  } catch (e) {
    console.error('[policy] 캐시 로드 실패:', e.message)
  }
}
loadPolicyCache()

// 정책 조회 헬퍼 — server.js 내 접근 제한 로직에서 호출
// 예: const p = getPolicy(fromMemberType, toMemberType)
//     if (!p.allow_direct) return res.status(403).json({ error: '채팅 불가' })
function getPolicy(fromType, toType) {
  if (!_policyCache) return { allow_direct: true, allow_group: true, allow_note: true }
  return _policyCache.get(`${fromType}:${toType}`)
    || { allow_direct: false, allow_group: false, allow_note: false }
}


// ── [8] 접근 정책 전체 조회 ────────────────────────────────────
// GET /api/admin/access-policies
app.get('/api/admin/access-policies', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(
      'SELECT * FROM group_access_policies ORDER BY from_type, to_type'
    )
    res.json(rows)
  } catch (e) { res.status(500).json({ error: '서버 오류' }) }
})

// ── [9] 접근 정책 일괄 저장 ────────────────────────────────────
// PUT /api/admin/access-policies
// body: { policies: [{from_type, to_type, allow_direct, allow_group, allow_note}] }
app.put('/api/admin/access-policies', adminAuth, async (req, res) => {
  const { policies } = req.body
  if (!Array.isArray(policies) || !policies.length)
    return res.status(400).json({ error: '정책 데이터 필요' })

  const client = await getClient()
  try {
    await client.query('BEGIN')
    for (const p of policies) {
      await client.query(
        `INSERT INTO group_access_policies
           (from_type, to_type, allow_direct, allow_group, allow_note, updated_by, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,NOW())
         ON CONFLICT (from_type, to_type) DO UPDATE
           SET allow_direct=$3, allow_group=$4, allow_note=$5,
               updated_by=$6, updated_at=NOW()`,
        [p.from_type, p.to_type, p.allow_direct, p.allow_group, p.allow_note, req.user?.id]
      )
    }
    await client.query('COMMIT')
    await loadPolicyCache()   // 저장 즉시 캐시 갱신
    res.json({ ok: true, count: policies.length })
  } catch (e) {
    await client.query('ROLLBACK')
    res.status(500).json({ error: '저장 실패: ' + e.message })
  } finally { client.release() }
})


// ── [10] 알림톡 템플릿 목록 ────────────────────────────────────
// GET /api/admin/alimtalk/templates
app.get('/api/admin/alimtalk/templates', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(
      'SELECT * FROM alimtalk_templates ORDER BY created_at'
    )
    res.json(rows)
  } catch (e) { res.status(500).json({ error: '서버 오류' }) }
})

// ── [11] 알림톡 템플릿 수정 ────────────────────────────────────
// PUT /api/admin/alimtalk/templates/:id
// body: { name, content, template_code, variables, status }
app.put('/api/admin/alimtalk/templates/:id', adminAuth, async (req, res) => {
  const { id } = req.params
  const { name, content, template_code, variables, status } = req.body
  try {
    const { rows } = await query(
      `UPDATE alimtalk_templates
         SET name=$1, content=$2, template_code=$3, variables=$4,
             status=$5, is_active=($5='active'), updated_at=NOW()
       WHERE id=$6 RETURNING *`,
      [name, content, template_code || null, JSON.stringify(variables || []), status, id]
    )
    if (!rows.length) return res.status(404).json({ error: '템플릿 없음' })
    res.json(rows[0])
  } catch (e) { res.status(500).json({ error: '저장 실패' }) }
})

// ── [12] 알림톡 템플릿 상태 변경 ───────────────────────────────
// PATCH /api/admin/alimtalk/templates/:id/status
// body: { status: 'draft' | 'reviewing' | 'active' | 'paused' }
app.patch('/api/admin/alimtalk/templates/:id/status', adminAuth, async (req, res) => {
  const { id } = req.params
  const { status } = req.body
  if (!['draft','reviewing','active','paused'].includes(status))
    return res.status(400).json({ error: '유효하지 않은 상태' })
  try {
    const { rows } = await query(
      `UPDATE alimtalk_templates
         SET status=$1, is_active=($1='active'), updated_at=NOW()
       WHERE id=$2 RETURNING *`,
      [status, id]
    )
    res.json(rows[0])
  } catch (e) { res.status(500).json({ error: '상태 변경 실패' }) }
})

// ── [13] 알림톡 발송 이력 ──────────────────────────────────────
// GET /api/admin/alimtalk/logs?limit=50
app.get('/api/admin/alimtalk/logs', adminAuth, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 50, 200)
  try {
    const { rows } = await query(
      `SELECT nl.*, u.username, u.email, t.name AS template_name
         FROM notification_logs nl
         LEFT JOIN users u ON u.id = nl.user_id
         LEFT JOIN alimtalk_templates t ON t.id = nl.template_id
        WHERE nl.channel = 'alimtalk'
        ORDER BY nl.sent_at DESC LIMIT $1`,
      [limit]
    )
    const { rows: stats } = await query(
      `SELECT COUNT(*)                                         AS total,
              SUM(cost)                                        AS total_cost,
              COUNT(*) FILTER (WHERE status='success')         AS success_count
         FROM notification_logs
        WHERE channel='alimtalk'
          AND sent_at >= date_trunc('month', NOW())`
    )
    res.json({ logs: rows, stats: stats[0] })
  } catch (e) { res.status(500).json({ error: '서버 오류' }) }
})


// ── 알림톡 발송 함수 ───────────────────────────────────────────
// server.js 내 이벤트 발생 지점에서 호출:
//   await sendAlimtalk(userId, 'signup_approved', { username: '홍길동' })
async function sendAlimtalk(userId, eventType, variables = {}) {
  try {
    // 1. 활성 템플릿 조회
    const { rows: tplRows } = await query(
      `SELECT * FROM alimtalk_templates WHERE event_type=$1 AND is_active=TRUE LIMIT 1`,
      [eventType]
    )
    if (!tplRows.length) return

    // 2. 수신자 전화번호 조회
    const { rows: userRows } = await query(
      `SELECT phone FROM users WHERE id=$1 LIMIT 1`, [userId]
    )
    const phone = userRows[0]?.phone
    if (!phone) return  // 전화번호 없으면 발송 생략

    const tpl = tplRows[0]

    // 3. 변수 치환
    let content = tpl.content
    for (const [k, v] of Object.entries(variables)) {
      content = content.replace(new RegExp(`#\\{${k}\\}`, 'g'), v)
    }

    // 4. 카카오 알림톡 API 호출
    //    환경변수 설정 후 주석 해제:
    //    KAKAO_APP_KEY, KAKAO_SECRET_KEY, KAKAO_SENDER_KEY
    /*
    const resp = await fetch(
      `https://api-alimtalk.cloud.toast.com/alimtalk/v2.3/appkeys/${process.env.KAKAO_APP_KEY}/messages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json;charset=UTF-8',
          'X-Secret-Key': process.env.KAKAO_SECRET_KEY,
        },
        body: JSON.stringify({
          senderKey: process.env.KAKAO_SENDER_KEY,
          templateCode: tpl.template_code,
          recipientList: [{ recipientNo: phone, templateParameter: variables }]
        })
      }
    )
    const result = await resp.json()
    const success = result.header?.resultCode === '0000'
    */
    const success = true  // 실제 연동 전 테스트용

    // 5. 발송 이력 저장
    await query(
      `INSERT INTO notification_logs
         (user_id, channel, template_id, event_type, phone, variables, status, cost, sent_at)
       VALUES ($1,'alimtalk',$2,$3,$4,$5,$6,$7,NOW())`,
      [
        userId,
        tpl.id,
        eventType,
        phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2'),  // 번호 마스킹
        JSON.stringify(variables),
        success ? 'success' : 'failed',
        success ? 15 : 0   // 건당 15원 (실제 단가에 맞게 조정)
      ]
    )
  } catch (e) {
    console.error('[alimtalk] 발송 실패:', e.message)
  }
}