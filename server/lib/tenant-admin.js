// ================================================================
//  server/lib/tenant-admin.js — 고객사(ERP 회원사) 관리자 화면 API
//  [NEW 2026-11-24]
//
//  원칙
//   - 대상: tenants.tenant_type = 1 (ERP 회원사) 만.
//   - 인사정보(입사/퇴사/이름/이메일/비밀번호)는 ERP 동기화가 기준 → 여기서는 '조회만'.
//     · 비밀번호는 ERP 동기화가 매번 덮어쓰므로 초기화 기능 없음.
//     · 재직자 사용 중지 기능 없음(정책). 퇴사(retire_yn=Y) 시 ERP 동기화가 비활성 처리.
//   - 톡 사용 설정만 처리: 잠금 해제 / 강제 로그아웃 / 개인·회사 외부공개 / 파트너 연결 해제 / 담당자 지정.
//   - 모든 쿼리는 세션 토큰에 고정된 tenantId 로만 범위를 제한한다(요청 값의 회사 id 는 쓰지 않음).
//   - 변경 작업은 같은 트랜잭션에서 tenant_admin_audit_logs 에 기록.
//
//  인증 흐름
//   일반 로그인 토큰(auth) → POST /api/tenant-admin/session {password} (비밀번호 재확인)
//   → 관리자 세션 토큰(scope='tenant_admin', tid=회사, te=token_epoch, 30분)
//   → /api/tenant-admin/* 는 tenantAdminAuth 가 '매 요청' DB 재검증(캐시 없음)
//     · 담당자 해제 / 퇴사 / 소속 변경 / 회사 비활성 / 토큰 폐기 → 다음 요청부터 즉시 차단
//   → 남은 시간이 15분 미만이면 응답 헤더 X-TA-Token 으로 새 토큰을 내려 슬라이딩 연장
// ================================================================
'use strict'

const SESSION_TTL_SEC   = 30 * 60
const RENEW_BELOW_SEC   = 15 * 60
const ERP_TENANT_TYPE   = 1

module.exports = function registerTenantAdmin(deps) {
  const {
    app, query, pool, auth, adminAuth, log, jwt, bcrypt, JWT_SECRET, MAX_FAIL,
    wss, WebSocket, invalidateAuthCache, userDisplayName,
  } = deps

  // ── 스키마 (13_tenant_admin.sql 과 동일, IF NOT EXISTS) ─────────────
  ;(async () => {
    try {
      await query(`CREATE TABLE IF NOT EXISTS tenant_admins (
        id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        user_id     UUID        NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
        granted_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
        granted_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        revoked_at  TIMESTAMPTZ,
        revoked_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
        revoke_note TEXT)`)
      await query(`CREATE UNIQUE INDEX IF NOT EXISTS tenant_admins_active_uk
                     ON tenant_admins(tenant_id, user_id) WHERE revoked_at IS NULL`)
      await query(`CREATE INDEX IF NOT EXISTS idx_tenant_admins_user
                     ON tenant_admins(user_id) WHERE revoked_at IS NULL`)
      await query(`CREATE TABLE IF NOT EXISTS tenant_admin_audit_logs (
        id          BIGSERIAL   PRIMARY KEY,
        tenant_id   UUID        NOT NULL,
        actor_id    UUID,
        actor_kind  TEXT        NOT NULL DEFAULT 'tenant_admin'
                    CHECK (actor_kind IN ('tenant_admin','system_admin','system')),
        action      TEXT        NOT NULL,
        target_id   UUID,
        detail      JSONB,
        ip          TEXT,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
      await query(`CREATE INDEX IF NOT EXISTS idx_ta_audit_tenant_date
                     ON tenant_admin_audit_logs(tenant_id, created_at DESC)`)
    } catch (e) { log.warn('[tenant-admin] 스키마 준비 실패:', e.message) }
  })()

  // ── 공통 헬퍼 ───────────────────────────────────────────────
  const clientIp = (req) =>
    (String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.ip || null

  const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''))

  async function audit(db, { tenantId, actorId = null, actorKind = 'tenant_admin', action, targetId = null, detail = null, ip = null }) {
    await db.query(
      `INSERT INTO tenant_admin_audit_logs (tenant_id, actor_id, actor_kind, action, target_id, detail, ip)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [tenantId, actorId, actorKind, action, targetId, detail ? JSON.stringify(detail) : null, ip]
    )
  }

  // 퇴사(비활성) / 소속 변경된 담당자 자동 해제 — 조회 시점에 정리 (ERP 동기화 코드는 건드리지 않음)
  async function sweepInvalidAdmins(tenantId) {
    const { rows } = await query(
      `UPDATE tenant_admins ta
          SET revoked_at = NOW(),
              revoke_note = CASE WHEN u.tenant_id <> ta.tenant_id THEN '소속 변경 자동해제'
                                 ELSE '퇴사(비활성) 자동해제' END
         FROM users u
        WHERE u.id = ta.user_id
          AND ta.tenant_id = $1
          AND ta.revoked_at IS NULL
          AND (u.is_active = FALSE OR u.tenant_id <> ta.tenant_id)
      RETURNING ta.user_id, ta.revoke_note`, [tenantId]
    )
    for (const r of rows) {
      await audit({ query }, { tenantId, actorKind: 'system', action: 'admin.auto_revoke',
                               targetId: r.user_id, detail: { note: r.revoke_note } }).catch(() => {})
    }
    return rows.length
  }

  // 유효한 담당자인지 (회사 ERP·활성 / 사용자 활성·같은 소속 / 지정 유효)
  async function loadAdminContext(userId) {
    const { rows } = await query(
      `SELECT u.id AS user_id, u.username, u.alias_seq, u.email, u.is_active, u.is_locked,
              COALESCE(u.token_epoch,0) AS token_epoch,
              t.id AS tenant_id, t.tenant_id AS tenant_code, t.tenant_name,
              t.tenant_type, t.is_active AS tenant_active,
              EXISTS (SELECT 1 FROM tenant_admins ta
                       WHERE ta.user_id = u.id AND ta.tenant_id = u.tenant_id
                         AND ta.revoked_at IS NULL) AS is_admin
         FROM users u JOIN tenants t ON t.id = u.tenant_id
        WHERE u.id = $1 LIMIT 1`, [userId]
    )
    const r = rows[0]
    if (!r) return null
    r.valid = r.is_admin && r.is_active && r.tenant_active && Number(r.tenant_type) === ERP_TENANT_TYPE
    return r
  }

  function signSession(ctx) {
    return jwt.sign(
      { id: ctx.user_id, scope: 'tenant_admin', tid: ctx.tenant_id, te: Number(ctx.token_epoch || 0) },
      JWT_SECRET, { expiresIn: SESSION_TTL_SEC }
    )
  }

  // ── 관리자 세션 미들웨어 ─────────────────────────────────────
  async function tenantAdminAuth(req, res, next) {
    const hdr = req.headers.authorization || ''
    const token = hdr.startsWith('Bearer ') ? hdr.slice(7) : null
    if (!token) return res.status(401).json({ error: '관리자 인증이 필요합니다', code: 'ta_session_required' })
    let p
    try { p = jwt.verify(token, JWT_SECRET) }
    catch { return res.status(401).json({ error: '관리자 세션이 만료되었습니다', code: 'ta_session_required' }) }
    if (p.scope !== 'tenant_admin' || !p.tid || !p.id)
      return res.status(401).json({ error: '관리자 세션이 아닙니다', code: 'ta_session_required' })
    try {
      const ctx = await loadAdminContext(p.id)
      if (!ctx || !ctx.valid || ctx.tenant_id !== p.tid)
        return res.status(403).json({ error: '고객사 관리자 권한이 없습니다', code: 'ta_forbidden' })
      if (Number(p.te || 0) < Number(ctx.token_epoch || 0))
        return res.status(401).json({ error: '세션이 만료되었습니다', code: 'ta_session_required' })
      req.ta = {
        userId: ctx.user_id, tenantId: ctx.tenant_id, tenantCode: ctx.tenant_code,
        tenantName: ctx.tenant_name, username: ctx.username, ip: clientIp(req),
      }
      const left = Number(p.exp || 0) - Math.floor(Date.now() / 1000)
      if (left < RENEW_BELOW_SEC) res.setHeader('X-TA-Token', signSession(ctx))
      next()
    } catch (e) {
      log.error('[tenant-admin auth]', e.message)
      res.status(500).json({ error: '서버 오류' })   // 실패 시 통과시키지 않는다(관리 기능)
    }
  }

  // 대상 사용자가 우리 회사 소속인지 (아니면 404 — 존재 여부 노출 방지)
  async function memberOf(tenantId, userId) {
    if (!isUuid(userId)) return null
    const { rows } = await query(
      `SELECT id, username, alias_seq, email, is_active, is_locked, is_external_visible
         FROM users WHERE id = $1 AND tenant_id = $2 LIMIT 1`, [userId, tenantId]
    )
    return rows[0] || null
  }

  const nameOf = (u) => userDisplayName(u.username, u.alias_seq || 0)

  // ════════════════════════════════════════════════════════════
  //  일반 사용자 영역 (auth)
  // ════════════════════════════════════════════════════════════

  // 진입 링크 노출 여부
  app.get('/api/tenant-admin/me', auth, async (req, res) => {
    try {
      const ctx = await loadAdminContext(req.user.id)
      res.json({ isTenantAdmin: !!ctx?.valid, tenantName: ctx?.valid ? ctx.tenant_name : null })
    } catch (e) { log.error('[tenant-admin/me]', e.message); res.json({ isTenantAdmin: false }) }
  })

  // 비밀번호 재확인 → 관리자 세션 발급
  app.post('/api/tenant-admin/session', auth, async (req, res) => {
    const password = String(req.body?.password || '')
    if (!password) return res.status(400).json({ error: '비밀번호를 입력하세요' })
    try {
      const ctx = await loadAdminContext(req.user.id)
      if (!ctx?.valid) return res.status(403).json({ error: '고객사 관리자 권한이 없습니다', code: 'ta_forbidden' })
      if (ctx.is_locked) return res.status(403).json({ error: '비밀번호 오류 횟수 초과로 잠긴 계정입니다.' })

      const { rows } = await query(`SELECT password, login_fail_count FROM users WHERE id=$1`, [ctx.user_id])
      const ok = rows[0] && await bcrypt.compare(password, rows[0].password)
      if (!ok) {
        const fail = Number(rows[0]?.login_fail_count || 0) + 1
        const locked = fail >= MAX_FAIL
        await query(`UPDATE users SET login_fail_count=$1, is_locked=$2 WHERE id=$3`, [fail, locked, ctx.user_id])
        invalidateAuthCache(ctx.user_id)
        return res.status(400).json({
          error: locked ? `비밀번호 ${MAX_FAIL}회 오류로 계정이 잠겼습니다.`
                        : `비밀번호가 올바르지 않습니다. (${MAX_FAIL - fail}회 남음)`,
          remaining: Math.max(MAX_FAIL - fail, 0),
        })
      }
      await query(`UPDATE users SET login_fail_count=0 WHERE id=$1 AND login_fail_count<>0`, [ctx.user_id])
      await audit({ query }, { tenantId: ctx.tenant_id, actorId: ctx.user_id, action: 'session.open', ip: clientIp(req) })
      res.json({
        token: signSession(ctx),
        expiresIn: SESSION_TTL_SEC,
        tenant: { id: ctx.tenant_id, code: ctx.tenant_code, name: ctx.tenant_name },
        user:   { id: ctx.user_id, name: nameOf(ctx), email: ctx.email },
      })
    } catch (e) { log.error('[tenant-admin/session]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // ════════════════════════════════════════════════════════════
  //  고객사 관리자 영역 (tenantAdminAuth)
  // ════════════════════════════════════════════════════════════

  // 대시보드
  app.get('/api/tenant-admin/dashboard', tenantAdminAuth, async (req, res) => {
    const tid = req.ta.tenantId
    try {
      await sweepInvalidAdmins(tid)
      const [{ rows: c }, { rows: sync }, { rows: p }, { rows: a }, { rows: hires }, { rows: t }] = await Promise.all([
        query(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE is_active)::int AS active,
                  COUNT(*) FILTER (WHERE NOT is_active)::int AS inactive,
                  COUNT(*) FILTER (WHERE is_active AND is_locked)::int AS locked,
                  COUNT(*) FILTER (WHERE is_active AND last_login_at >=
                     (date_trunc('day', NOW() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul'))::int AS today_login,
                  COUNT(*) FILTER (WHERE is_active AND last_login_at >= NOW() - INTERVAL '7 days')::int AS week_login,
                  COUNT(*) FILTER (WHERE is_active AND (last_login_at IS NULL
                                    OR last_login_at < NOW() - INTERVAL '30 days'))::int AS dormant30,
                  COUNT(*) FILTER (WHERE is_active AND is_external_visible)::int AS external_visible
             FROM users WHERE tenant_id = $1`, [tid]),
        query(`SELECT started_at, finished_at, status FROM erp_sync_log ORDER BY started_at DESC LIMIT 1`)
          .catch(() => ({ rows: [] })),
        query(`SELECT COUNT(*)::int AS n FROM partner_invites WHERE tenant_id = $1`, [tid]),
        query(`SELECT COUNT(*)::int AS n FROM tenant_admins WHERE tenant_id = $1 AND revoked_at IS NULL`, [tid]),
        query(`SELECT COUNT(*)::int AS n FROM users WHERE tenant_id = $1 AND created_at >= NOW() - INTERVAL '30 days'`, [tid]),
        query(`SELECT is_external_visible FROM tenants WHERE id = $1`, [tid]),
      ])
      res.json({
        tenant: { name: req.ta.tenantName, code: req.ta.tenantCode, isExternalVisible: t[0]?.is_external_visible !== false },
        members: c[0],
        partners: p[0].n,
        admins: a[0].n,
        newHires30: hires[0].n,
        lastSync: sync[0] || null,
      })
    } catch (e) { log.error('[tenant-admin/dashboard]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 구성원 목록 (담당자 관리 화면도 이 목록 + isTenantAdmin 사용)
  app.get('/api/tenant-admin/users', tenantAdminAuth, async (req, res) => {
    const tid    = req.ta.tenantId
    const q      = String(req.query.q || '').trim()
    const status = String(req.query.status || 'all')         // all | active | inactive | locked | dormant | admin
    const page   = Math.max(parseInt(req.query.page, 10) || 1, 1)
    const limit  = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200)
    const cond   = ['u.tenant_id = $1']
    const params = [tid]
    if (q) {
      params.push(`%${q.toLowerCase()}%`)
      cond.push(`(LOWER(u.username) LIKE $${params.length} OR LOWER(u.email) LIKE $${params.length}
                  OR LOWER(COALESCE(eu.emp_no,'')) LIKE $${params.length})`)
    }
    if (status === 'active')   cond.push('u.is_active')
    if (status === 'inactive') cond.push('NOT u.is_active')
    if (status === 'locked')   cond.push('u.is_active AND u.is_locked')
    if (status === 'dormant')  cond.push(`u.is_active AND (u.last_login_at IS NULL OR u.last_login_at < NOW() - INTERVAL '30 days')`)
    if (status === 'admin')    cond.push('ta.id IS NOT NULL')
    try {
      await sweepInvalidAdmins(tid)
      const from = `FROM users u
                    LEFT JOIN erp_users eu ON eu.emp_id = u.erp_emp_id
                    LEFT JOIN tenant_admins ta ON ta.user_id = u.id AND ta.tenant_id = u.tenant_id
                                              AND ta.revoked_at IS NULL
                   WHERE ${cond.join(' AND ')}`
      const { rows: cnt } = await query(`SELECT COUNT(*)::int AS n ${from}`, params)
      const { rows } = await query(
        `SELECT u.id, u.username, u.alias_seq, u.email, eu.emp_no, eu.retire_yn,
                u.is_active, u.is_locked, u.login_fail_count, u.last_login_at, u.created_at,
                u.is_external_visible, (ta.id IS NOT NULL) AS is_tenant_admin, ta.granted_at
           ${from}
          ORDER BY u.is_active DESC, u.username ASC, u.email ASC
          LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params)
      res.json({
        total: cnt[0].n, page, limit,
        users: rows.map(r => ({
          id: r.id, name: nameOf(r), email: r.email, empNo: r.emp_no || null,
          erpRetired: r.retire_yn === 'Y',
          isActive: r.is_active, isLocked: r.is_locked, loginFailCount: r.login_fail_count,
          lastLoginAt: r.last_login_at, createdAt: r.created_at,
          isExternalVisible: r.is_external_visible !== false,
          isTenantAdmin: r.is_tenant_admin, adminSince: r.granted_at || null,
          isMe: r.id === req.ta.userId,
        })),
      })
    } catch (e) { log.error('[tenant-admin/users]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 잠금 해제 (+ 로그인 실패 횟수 초기화)
  app.put('/api/tenant-admin/users/:id/unlock', tenantAdminAuth, async (req, res) => {
    const { tenantId, userId: actor, ip } = req.ta
    const u = await memberOf(tenantId, req.params.id).catch(() => null)
    if (!u) return res.status(404).json({ error: '구성원을 찾을 수 없습니다' })
    if (!u.is_active) return res.status(400).json({ error: '퇴사(비활성) 계정은 처리할 수 없습니다' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(`UPDATE users SET is_locked=FALSE, login_fail_count=0 WHERE id=$1 AND tenant_id=$2`, [u.id, tenantId])
      await audit(client, { tenantId, actorId: actor, action: 'user.unlock', targetId: u.id,
                            detail: { wasLocked: u.is_locked }, ip })
      await client.query('COMMIT')
      invalidateAuthCache(u.id)
      res.json({ ok: true })
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {})
      log.error('[tenant-admin/unlock]', e.message); res.status(500).json({ error: '서버 오류' })
    } finally { client.release() }
  })

  // 강제 로그아웃 (모든 기기 세션 폐기)
  app.post('/api/tenant-admin/users/:id/revoke-tokens', tenantAdminAuth, async (req, res) => {
    const { tenantId, userId: actor, ip } = req.ta
    if (req.params.id === actor) return res.status(400).json({ error: '본인 계정은 처리할 수 없습니다' })
    const u = await memberOf(tenantId, req.params.id).catch(() => null)
    if (!u) return res.status(404).json({ error: '구성원을 찾을 수 없습니다' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(`UPDATE users SET token_epoch = COALESCE(token_epoch,0) + 1 WHERE id=$1 AND tenant_id=$2`, [u.id, tenantId])
      await audit(client, { tenantId, actorId: actor, action: 'user.revoke_tokens', targetId: u.id, ip })
      await client.query('COMMIT')
      invalidateAuthCache(u.id)
      try {
        wss.clients.forEach(c => {
          if (c._userId === u.id && c.readyState === WebSocket.OPEN) {
            c.send(JSON.stringify({ type: 'force_logout', reason: '관리자에 의해 로그아웃되었습니다. 다시 로그인해주세요.' }))
            try { c.close() } catch {}
          }
        })
      } catch (e) { log.warn('[tenant-admin/revoke] WS 종료 실패:', e.message) }
      res.json({ ok: true })
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {})
      log.error('[tenant-admin/revoke]', e.message); res.status(500).json({ error: '서버 오류' })
    } finally { client.release() }
  })

  // 개인 외부공개
  app.put('/api/tenant-admin/users/:id/external-visible', tenantAdminAuth, async (req, res) => {
    const { tenantId, userId: actor, ip } = req.ta
    const visible = req.body?.visible
    if (typeof visible !== 'boolean') return res.status(400).json({ error: 'visible (boolean) 필요' })
    const u = await memberOf(tenantId, req.params.id).catch(() => null)
    if (!u) return res.status(404).json({ error: '구성원을 찾을 수 없습니다' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(`UPDATE users SET is_external_visible=$1 WHERE id=$2 AND tenant_id=$3`, [visible, u.id, tenantId])
      await audit(client, { tenantId, actorId: actor, action: 'user.external_visible', targetId: u.id,
                            detail: { from: u.is_external_visible !== false, to: visible }, ip })
      await client.query('COMMIT')
      // 기존 /api/users/me/external-visible 과 동일한 실시간 이벤트 → 주소록 뱃지 즉시 갱신
      try {
        const msg = JSON.stringify({ type: 'user_visibility_changed', userId: u.id, isExternalVisible: visible })
        wss.clients.forEach(c => { if (c.readyState === WebSocket.OPEN) c.send(msg) })
      } catch (_) {}
      res.json({ ok: true, isExternalVisible: visible })
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {})
      log.error('[tenant-admin/user-visible]', e.message); res.status(500).json({ error: '서버 오류' })
    } finally { client.release() }
  })

  // 회사 정보 + 외부공개
  app.get('/api/tenant-admin/tenant', tenantAdminAuth, async (req, res) => {
    try {
      const { rows } = await query(
        `SELECT tenant_id AS code, tenant_name AS name, is_external_visible FROM tenants WHERE id=$1`, [req.ta.tenantId])
      res.json({ code: rows[0].code, name: rows[0].name, isExternalVisible: rows[0].is_external_visible !== false })
    } catch (e) { log.error('[tenant-admin/tenant]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  app.put('/api/tenant-admin/tenant/external-visible', tenantAdminAuth, async (req, res) => {
    const { tenantId, userId: actor, ip } = req.ta
    const visible = req.body?.visible
    if (typeof visible !== 'boolean') return res.status(400).json({ error: 'visible (boolean) 필요' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const { rows } = await client.query(`SELECT is_external_visible FROM tenants WHERE id=$1 FOR UPDATE`, [tenantId])
      await client.query(`UPDATE tenants SET is_external_visible=$1 WHERE id=$2`, [visible, tenantId])
      await audit(client, { tenantId, actorId: actor, action: 'tenant.external_visible',
                            detail: { from: rows[0]?.is_external_visible !== false, to: visible }, ip })
      await client.query('COMMIT')
      res.json({ ok: true, isExternalVisible: visible })
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {})
      log.error('[tenant-admin/tenant-visible]', e.message); res.status(500).json({ error: '서버 오류' })
    } finally { client.release() }
  })

  // 인사 반영 현황 (ERP 기준 — 조회만)
  app.get('/api/tenant-admin/hr-sync', tenantAdminAuth, async (req, res) => {
    const { tenantId, tenantCode } = req.ta
    try {
      const [{ rows: syncs }, { rows: erp }, { rows: hires }, { rows: mismatch }, { rows: errors }] = await Promise.all([
        // 동기화 이력은 전사 배치 — 다른 회사 수치가 섞이므로 시각/상태만 노출
        query(`SELECT started_at, finished_at, status FROM erp_sync_log ORDER BY started_at DESC LIMIT 10`)
          .catch(() => ({ rows: [] })),
        query(`SELECT COUNT(*)::int AS total,
                      COUNT(*) FILTER (WHERE retire_yn = 'Y')::int AS retired,
                      COUNT(*) FILTER (WHERE COALESCE(retire_yn,'N') <> 'Y')::int AS employed
                 FROM erp_users WHERE UPPER(TRIM(company_domain)) = $1`, [tenantCode]),
        query(`SELECT u.id, u.username, u.alias_seq, u.email, u.created_at
                 FROM users u WHERE u.tenant_id = $1 AND u.created_at >= NOW() - INTERVAL '30 days'
                ORDER BY u.created_at DESC LIMIT 100`, [tenantId]),
        // ERP 재직인데 톡 비활성 / ERP 에 있는데 톡 계정 없음 → 담당자가 ERP 쪽 확인할 대상
        query(`SELECT eu.emp_no, eu.emp_nm, eu.email_addr, eu.retire_yn,
                      u.id AS user_id, u.is_active,
                      CASE WHEN u.id IS NULL THEN 'no_account'
                           WHEN COALESCE(eu.retire_yn,'N') <> 'Y' AND u.is_active = FALSE THEN 'employed_but_inactive'
                           WHEN eu.retire_yn = 'Y' AND u.is_active = TRUE THEN 'retired_but_active'
                      END AS issue
                 FROM erp_users eu
                 LEFT JOIN users u ON u.erp_emp_id = eu.emp_id
                WHERE UPPER(TRIM(eu.company_domain)) = $1
                  AND (u.id IS NULL
                       OR (COALESCE(eu.retire_yn,'N') <> 'Y' AND u.is_active = FALSE)
                       OR (eu.retire_yn = 'Y' AND u.is_active = TRUE))
                ORDER BY eu.emp_nm LIMIT 200`, [tenantCode]),
        query(`SELECT e.created_at, e.emp_no, e.email, e.error_type, e.error_msg
                 FROM erp_sync_error_log e
                WHERE e.created_at >= NOW() - INTERVAL '14 days'
                  AND e.company_id IN (SELECT DISTINCT company_id FROM erp_users
                                        WHERE UPPER(TRIM(company_domain)) = $1 AND company_id IS NOT NULL)
                ORDER BY e.created_at DESC LIMIT 100`, [tenantCode]).catch(() => ({ rows: [] })),
      ])
      res.json({
        syncs,
        erp: erp[0],
        newHires: hires.map(h => ({ id: h.id, name: nameOf(h), email: h.email, createdAt: h.created_at })),
        mismatches: mismatch.map(m => ({
          empNo: m.emp_no, name: m.emp_nm, email: m.email_addr, erpRetired: m.retire_yn === 'Y',
          talkActive: m.user_id ? m.is_active : null, issue: m.issue,
        })),
        errors: errors.map(e => ({ at: e.created_at, empNo: e.emp_no, email: e.email, type: e.error_type, message: e.error_msg })),
      })
    } catch (e) { log.error('[tenant-admin/hr-sync]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 협력사(파트너)
  app.get('/api/tenant-admin/partners', tenantAdminAuth, async (req, res) => {
    try {
      const { rows } = await query(
        `SELECT p.id, p.username, p.alias_seq, p.email, p.is_active, p.last_login_at,
                pt.tenant_name AS company, pi.created_at AS invited_at,
                inv.username AS inviter_name, inv.alias_seq AS inviter_alias
           FROM partner_invites pi
           JOIN users p        ON p.id = pi.partner_id
           JOIN tenants pt     ON pt.id = p.tenant_id
           LEFT JOIN users inv ON inv.id = pi.inviter_id
          WHERE pi.tenant_id = $1
          ORDER BY pi.created_at DESC`, [req.ta.tenantId])
      res.json(rows.map(r => ({
        id: r.id, name: nameOf(r), email: r.email, company: r.company,
        isActive: r.is_active, lastLoginAt: r.last_login_at, invitedAt: r.invited_at,
        inviterName: r.inviter_name ? userDisplayName(r.inviter_name, r.inviter_alias || 0) : null,
      })))
    } catch (e) { log.error('[tenant-admin/partners]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 파트너 연결 해제 — 우리 회사와의 관계만 삭제 (계정·타사 관계·대화방은 유지)
  app.delete('/api/tenant-admin/partners/:partnerId', tenantAdminAuth, async (req, res) => {
    const { tenantId, userId: actor, ip } = req.ta
    if (!isUuid(req.params.partnerId)) return res.status(404).json({ error: '파트너 관계를 찾을 수 없습니다' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const { rows } = await client.query(
        `DELETE FROM partner_invites WHERE partner_id=$1 AND tenant_id=$2 RETURNING inviter_id, created_at`,
        [req.params.partnerId, tenantId])
      if (!rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: '파트너 관계를 찾을 수 없습니다' }) }
      await audit(client, { tenantId, actorId: actor, action: 'partner.unlink', targetId: req.params.partnerId,
                            detail: { inviterId: rows[0].inviter_id, invitedAt: rows[0].created_at }, ip })
      await client.query('COMMIT')
      res.json({ ok: true })
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {})
      log.error('[tenant-admin/partner-unlink]', e.message); res.status(500).json({ error: '서버 오류' })
    } finally { client.release() }
  })

  // 담당자 스위치 — 켜기/끄기
  //   규칙: 재직(활성) 구성원만 지정 / 본인 해제 불가 / 마지막 담당자 해제 불가
  app.put('/api/tenant-admin/admins/:userId', tenantAdminAuth, async (req, res) => {
    const { tenantId, userId: actor, ip } = req.ta
    const enabled = req.body?.enabled
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled (boolean) 필요' })
    const u = await memberOf(tenantId, req.params.userId).catch(() => null)
    if (!u) return res.status(404).json({ error: '구성원을 찾을 수 없습니다' })
    if (!enabled && u.id === actor) return res.status(400).json({ error: '본인은 해제할 수 없습니다. 다른 담당자에게 요청하세요.' })
    if (enabled && !u.is_active) return res.status(400).json({ error: '퇴사(비활성) 구성원은 담당자로 지정할 수 없습니다' })

    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      // 같은 회사 담당자 변경을 직렬화 → '마지막 담당자' 판정 경합 방지
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('tenant_admins:' || $1::text))`, [tenantId])
      const { rows: cur } = await client.query(
        `SELECT id FROM tenant_admins WHERE tenant_id=$1 AND user_id=$2 AND revoked_at IS NULL`, [tenantId, u.id])
      if (enabled) {
        if (cur.length) { await client.query('ROLLBACK'); return res.json({ ok: true, isTenantAdmin: true }) }
        await client.query(
          `INSERT INTO tenant_admins (tenant_id, user_id, granted_by) VALUES ($1,$2,$3)`, [tenantId, u.id, actor])
        await audit(client, { tenantId, actorId: actor, action: 'admin.grant', targetId: u.id, ip })
      } else {
        if (!cur.length) { await client.query('ROLLBACK'); return res.json({ ok: true, isTenantAdmin: false }) }
        const { rows: cnt } = await client.query(
          `SELECT COUNT(*)::int AS n FROM tenant_admins ta JOIN users x ON x.id = ta.user_id
            WHERE ta.tenant_id=$1 AND ta.revoked_at IS NULL AND x.is_active AND x.tenant_id = ta.tenant_id`, [tenantId])
        if (cnt[0].n <= 1) { await client.query('ROLLBACK'); return res.status(400).json({ error: '마지막 담당자는 해제할 수 없습니다' }) }
        await client.query(
          `UPDATE tenant_admins SET revoked_at=NOW(), revoked_by=$1 WHERE id=$2`, [actor, cur[0].id])
        await audit(client, { tenantId, actorId: actor, action: 'admin.revoke', targetId: u.id, ip })
      }
      await client.query('COMMIT')
      res.json({ ok: true, isTenantAdmin: enabled })
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {})
      log.error('[tenant-admin/admins]', e.message); res.status(500).json({ error: '서버 오류' })
    } finally { client.release() }
  })

  // 작업 이력
  app.get('/api/tenant-admin/audit-logs', tenantAdminAuth, async (req, res) => {
    const page  = Math.max(parseInt(req.query.page, 10) || 1, 1)
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200)
    const params = [req.ta.tenantId]
    let actionCond = ''
    if (req.query.action) { params.push(String(req.query.action) + '%'); actionCond = `AND l.action LIKE $${params.length}` }
    try {
      const { rows: cnt } = await query(
        `SELECT COUNT(*)::int AS n FROM tenant_admin_audit_logs l WHERE l.tenant_id=$1 ${actionCond}`, params)
      const { rows } = await query(
        `SELECT l.id, l.created_at, l.action, l.actor_kind, l.detail, l.ip,
                a.username AS actor_name, a.alias_seq AS actor_alias,
                t.username AS target_name, t.alias_seq AS target_alias, t.email AS target_email
           FROM tenant_admin_audit_logs l
           LEFT JOIN users a ON a.id = l.actor_id
           LEFT JOIN users t ON t.id = l.target_id
          WHERE l.tenant_id=$1 ${actionCond}
          ORDER BY l.created_at DESC, l.id DESC
          LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params)
      res.json({
        total: cnt[0].n, page, limit,
        logs: rows.map(r => ({
          id: r.id, at: r.created_at, action: r.action, actorKind: r.actor_kind, detail: r.detail, ip: r.ip,
          actor: r.actor_name ? userDisplayName(r.actor_name, r.actor_alias || 0) : (r.actor_kind === 'system' ? '시스템' : null),
          target: r.target_name ? userDisplayName(r.target_name, r.target_alias || 0) : null,
          targetEmail: r.target_email || null,
        })),
      })
    } catch (e) { log.error('[tenant-admin/audit]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // ════════════════════════════════════════════════════════════
  //  시스템 관리자 영역 (adminAuth) — 고객사 담당자 지정
  // ════════════════════════════════════════════════════════════

  // 회사별 유효 담당자 수 (회원사 목록 표시용)
  app.get('/api/admin/tenant-admins', adminAuth, async (req, res) => {
    try {
      const { rows } = await query(
        `SELECT ta.tenant_id, COUNT(*)::int AS n
           FROM tenant_admins ta JOIN users u ON u.id = ta.user_id
          WHERE ta.revoked_at IS NULL AND u.is_active AND u.tenant_id = ta.tenant_id
          GROUP BY ta.tenant_id`)
      res.json(Object.fromEntries(rows.map(r => [r.tenant_id, r.n])))
    } catch (e) { log.error('[admin/tenant-admins]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 특정 회사 담당자 현황 + 이력
  app.get('/api/admin/tenant-admins/:tenantId', adminAuth, async (req, res) => {
    const tid = req.params.tenantId
    if (!isUuid(tid)) return res.status(404).json({ error: '회원사 없음' })
    try {
      const { rows: t } = await query(`SELECT id, tenant_id AS code, tenant_name AS name, tenant_type FROM tenants WHERE id=$1`, [tid])
      if (!t.length) return res.status(404).json({ error: '회원사 없음' })
      await sweepInvalidAdmins(tid)
      const { rows } = await query(
        `SELECT ta.id, ta.user_id, ta.granted_at, ta.revoked_at, ta.revoke_note,
                u.username, u.alias_seq, u.email, u.is_active,
                g.username AS granted_by_name, r.username AS revoked_by_name
           FROM tenant_admins ta
           JOIN users u      ON u.id = ta.user_id
           LEFT JOIN users g ON g.id = ta.granted_by
           LEFT JOIN users r ON r.id = ta.revoked_by
          WHERE ta.tenant_id = $1
          ORDER BY (ta.revoked_at IS NULL) DESC, ta.granted_at DESC
          LIMIT 100`, [tid])
      res.json({
        tenant: { id: t[0].id, code: t[0].code, name: t[0].name, isErp: Number(t[0].tenant_type) === ERP_TENANT_TYPE },
        admins: rows.map(r => ({
          id: r.id, userId: r.user_id, name: nameOf(r), email: r.email, isActive: r.is_active,
          grantedAt: r.granted_at, grantedBy: r.granted_by_name || null,
          revokedAt: r.revoked_at, revokedBy: r.revoked_by_name || null, revokeNote: r.revoke_note || null,
        })),
      })
    } catch (e) { log.error('[admin/tenant-admins/:id]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 지정 후보 검색 (해당 회사 재직자)
  app.get('/api/admin/tenant-admins/:tenantId/candidates', adminAuth, async (req, res) => {
    const tid = req.params.tenantId
    if (!isUuid(tid)) return res.json([])
    const q = String(req.query.q || '').trim().toLowerCase()
    try {
      const { rows } = await query(
        `SELECT u.id, u.username, u.alias_seq, u.email,
                EXISTS (SELECT 1 FROM tenant_admins ta WHERE ta.user_id=u.id AND ta.tenant_id=u.tenant_id
                         AND ta.revoked_at IS NULL) AS is_admin
           FROM users u
          WHERE u.tenant_id = $1 AND u.is_active
            AND ($2 = '' OR LOWER(u.username) LIKE '%' || $2 || '%' OR LOWER(u.email) LIKE '%' || $2 || '%')
          ORDER BY u.username LIMIT 30`, [tid, q])
      res.json(rows.map(r => ({ id: r.id, name: nameOf(r), email: r.email, isTenantAdmin: r.is_admin })))
    } catch (e) { log.error('[admin/tenant-admins/candidates]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 지정
  app.post('/api/admin/tenant-admins/:tenantId', adminAuth, async (req, res) => {
    const tid = req.params.tenantId
    const userId = req.body?.userId
    if (!isUuid(tid) || !isUuid(userId)) return res.status(400).json({ error: '잘못된 요청' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('tenant_admins:' || $1::text))`, [tid])
      const { rows: t } = await client.query(`SELECT tenant_type, is_active FROM tenants WHERE id=$1`, [tid])
      if (!t.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: '회원사 없음' }) }
      if (Number(t[0].tenant_type) !== ERP_TENANT_TYPE) {
        await client.query('ROLLBACK'); return res.status(400).json({ error: 'ERP 고객사만 담당자를 지정할 수 있습니다' })
      }
      const { rows: u } = await client.query(`SELECT is_active FROM users WHERE id=$1 AND tenant_id=$2`, [userId, tid])
      if (!u.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: '해당 회원사 구성원이 아닙니다' }) }
      if (!u[0].is_active) { await client.query('ROLLBACK'); return res.status(400).json({ error: '퇴사(비활성) 구성원은 지정할 수 없습니다' }) }
      const { rowCount } = await client.query(
        `INSERT INTO tenant_admins (tenant_id, user_id, granted_by) VALUES ($1,$2,$3)
         ON CONFLICT (tenant_id, user_id) WHERE revoked_at IS NULL DO NOTHING`, [tid, userId, req.user.id])
      if (rowCount) await audit(client, { tenantId: tid, actorId: req.user.id, actorKind: 'system_admin',
                                          action: 'admin.grant', targetId: userId, ip: clientIp(req) })
      await client.query('COMMIT')
      res.json({ ok: true })
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {})
      log.error('[admin/tenant-admins grant]', e.message); res.status(500).json({ error: '서버 오류' })
    } finally { client.release() }
  })

  // 해제 (시스템 관리자는 마지막 담당자도 해제 가능)
  app.delete('/api/admin/tenant-admins/:tenantId/:userId', adminAuth, async (req, res) => {
    const { tenantId: tid, userId } = req.params
    if (!isUuid(tid) || !isUuid(userId)) return res.status(400).json({ error: '잘못된 요청' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const { rows } = await client.query(
        `UPDATE tenant_admins SET revoked_at=NOW(), revoked_by=$3, revoke_note='시스템 관리자 해제'
          WHERE tenant_id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING id`, [tid, userId, req.user.id])
      if (!rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: '지정 내역 없음' }) }
      await audit(client, { tenantId: tid, actorId: req.user.id, actorKind: 'system_admin',
                            action: 'admin.revoke', targetId: userId, ip: clientIp(req) })
      await client.query('COMMIT')
      res.json({ ok: true })
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {})
      log.error('[admin/tenant-admins revoke]', e.message); res.status(500).json({ error: '서버 오류' })
    } finally { client.release() }
  })

  return { tenantAdminAuth, loadAdminContext, audit, isUuid, nameOf }
}
