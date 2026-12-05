// ================================================================
//  server/lib/tenant-history.js — 고객사 관리자: 퇴사자 업무 이력(대화·첨부) 열람
//  [NEW 2026-11-24]
//
//  흐름
//   담당자 A 가 퇴사자 + 사유로 '열람 신청' → 다른 담당자 B 가 승인/반려
//   → 승인 후 7일간 '신청자 A 만' 읽기 전용 열람 (첨부는 서버 경유 다운로드)
//
//  범위
//   - 퇴사자(비활성)가 참여했던 모든 대화방. 조회조건으로 구분:
//       scope: internal(전원 우리 회사) / external(협력사·타사 참여) / system(알림 계정 참여)
//       type : direct(1:1) / group
//   - 메시지는 '퇴사자가 볼 수 있었던 구간'만:
//       시작 = 현재 멤버면 joined_at (아니면 제한 없음)
//       종료 = 방을 나갔으면 left_at, 퇴사 시각(deactivated_at)이 있으면 그 시각 — 둘 중 이른 쪽
//     → 퇴사 이후 동료들끼리 나눈 대화는 노출되지 않는다.
//   - 삭제된 메시지는 '삭제됨'만 표시(본문·편집 전 원문 비노출). 삭제 시 파일은 이미 물리 삭제됨.
//
//  옵션(회사별 tenant_admin_settings)
//   - history_notify_participants: 방을 처음 열람할 때 함께 대화한 재직 동료(우리 회사)에게 인앱 알림
//   - retention_years: 퇴사 후 보존 기간 — 현재는 '파기 대상 미리보기'만. 자동 파기 없음.
//
//  감사 로그(tenant_admin_audit_logs)
//   history.request / history.approve / history.reject / history.cancel /
//   history.view_room(요청·방당 1회) / history.download / settings.update
// ================================================================
'use strict'

const path = require('path')
const fs   = require('fs')

const VIEW_DAYS = 7

module.exports = function registerTenantHistory(deps, ta) {
  const { app, query, pool, log, uploadsDir, insertUserNotification, userDisplayName } = deps
  const { tenantAdminAuth, audit, isUuid } = ta
  const nameOf = (u) => userDisplayName(u.username, u.alias_seq || 0)

  // ── 스키마 (14_tenant_history.sql 과 동일) ──────────────────────
  ;(async () => {
    try {
      await query(`CREATE TABLE IF NOT EXISTS tenant_history_requests (
        id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id      UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        target_user_id UUID        NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
        requester_id   UUID        NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
        reason         TEXT        NOT NULL,
        status         TEXT        NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending','approved','rejected','cancelled')),
        approver_id    UUID        REFERENCES users(id) ON DELETE SET NULL,
        decided_at     TIMESTAMPTZ,
        decision_note  TEXT,
        expires_at     TIMESTAMPTZ,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
      await query(`CREATE INDEX IF NOT EXISTS idx_thr_tenant ON tenant_history_requests(tenant_id, created_at DESC)`)
      // [2026-11-24] 4단계(요청→승인→열람→열람종료) — 열람 시작/종료 시각, 종료 사유(manual|expired)
      await query(`ALTER TABLE tenant_history_requests ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ`)
      await query(`ALTER TABLE tenant_history_requests ADD COLUMN IF NOT EXISTS ended_at   TIMESTAMPTZ`)
      await query(`ALTER TABLE tenant_history_requests ADD COLUMN IF NOT EXISTS ended_by   UUID REFERENCES users(id) ON DELETE SET NULL`)
      await query(`ALTER TABLE tenant_history_requests ADD COLUMN IF NOT EXISTS end_reason TEXT`)
      const { rows: ck } = await query(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conrelid = 'tenant_history_requests'::regclass AND conname = 'tenant_history_requests_status_check'`)
      if (!ck.length || !ck[0].def.includes('ended')) {
        await query(`ALTER TABLE tenant_history_requests DROP CONSTRAINT IF EXISTS tenant_history_requests_status_check`)
        await query(`ALTER TABLE tenant_history_requests ADD CONSTRAINT tenant_history_requests_status_check
                       CHECK (status IN ('pending','approved','rejected','cancelled','ended'))`)
      }
      // 열람 이벤트 이력 — 요청·승인·열람(방 열기)·검색 키워드·다운로드·종료를 모두 남긴다
      await query(`CREATE TABLE IF NOT EXISTS tenant_history_events (
        id          BIGSERIAL   PRIMARY KEY,
        request_id  UUID        NOT NULL REFERENCES tenant_history_requests(id) ON DELETE CASCADE,
        tenant_id   UUID        NOT NULL,
        actor_id    UUID,
        event       TEXT        NOT NULL,   -- request|approve|reject|cancel|view_start|room_open|search|download|preview|end|expire
        room_id     UUID,
        keyword     TEXT,
        detail      JSONB,
        ip          TEXT,
        at          TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
      await query(`CREATE INDEX IF NOT EXISTS idx_the_req ON tenant_history_events(request_id, at)`)
      await query(`CREATE UNIQUE INDEX IF NOT EXISTS thr_pending_uk
                     ON tenant_history_requests(tenant_id, target_user_id, requester_id) WHERE status = 'pending'`)
      await query(`CREATE TABLE IF NOT EXISTS tenant_admin_settings (
        tenant_id                   UUID        PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
        history_notify_participants BOOLEAN     NOT NULL DEFAULT FALSE,
        retention_years             SMALLINT    CHECK (retention_years IS NULL OR retention_years BETWEEN 1 AND 20),
        updated_by                  UUID        REFERENCES users(id) ON DELETE SET NULL,
        updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
      await query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ`)
      await query(`CREATE OR REPLACE FUNCTION trg_users_deactivated_at() RETURNS trigger AS $f$
        BEGIN
          IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
            IF NEW.is_active = FALSE THEN NEW.deactivated_at := NOW(); ELSE NEW.deactivated_at := NULL; END IF;
          END IF;
          RETURN NEW;
        END $f$ LANGUAGE plpgsql`)
      const { rows } = await query(`SELECT 1 FROM pg_trigger WHERE tgname='users_deactivated_at_trg'`)
      if (!rows.length) {
        await query(`CREATE TRIGGER users_deactivated_at_trg BEFORE UPDATE OF is_active ON users
                       FOR EACH ROW EXECUTE FUNCTION trg_users_deactivated_at()`)
      }
    } catch (e) { log.warn('[tenant-history] 스키마 준비 실패:', e.message) }
  })()

  // ── 헬퍼 ────────────────────────────────────────────────────
  async function logEvent(db, { requestId, tenantId, actorId = null, event, roomId = null, keyword = null, detail = null, ip = null }) {
    await db.query(
      `INSERT INTO tenant_history_events (request_id, tenant_id, actor_id, event, room_id, keyword, detail, ip)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [requestId, tenantId, actorId, event, roomId, keyword, detail ? JSON.stringify(detail) : null, ip])
  }

  // 열람 기간이 지난 승인 건 → '열람 종료(기간 만료)' 로 확정 (조회 시점에 정리)
  async function expireDue(tenantId) {
    const { rows } = await query(
      `UPDATE tenant_history_requests SET status = 'ended', ended_at = expires_at, end_reason = 'expired'
        WHERE tenant_id = $1 AND status = 'approved' AND expires_at <= NOW()
      RETURNING id, expires_at`, [tenantId])
    for (const r of rows) {
      await logEvent({ query }, { requestId: r.id, tenantId, event: 'expire', detail: { at: r.expires_at } }).catch(() => {})
      await audit({ query }, { tenantId, actorKind: 'system', action: 'history.expire', detail: { requestId: r.id } }).catch(() => {})
    }
  }

  async function getSettings(tenantId) {
    const { rows } = await query(
      `SELECT history_notify_participants, retention_years FROM tenant_admin_settings WHERE tenant_id=$1`, [tenantId])
    return { notifyParticipants: rows[0]?.history_notify_participants === true, retentionYears: rows[0]?.retention_years ?? null }
  }

  // 신청 1건 로드 (우리 회사 것만)
  async function loadRequest(tenantId, id) {
    if (!isUuid(id)) return null
    const { rows } = await query(
      `SELECT r.*, t.username AS t_name, t.alias_seq AS t_alias, t.email AS t_email, t.is_active AS t_active,
              t.deactivated_at AS t_deactivated_at
         FROM tenant_history_requests r JOIN users t ON t.id = r.target_user_id
        WHERE r.id=$1 AND r.tenant_id=$2`, [id, tenantId])
    return rows[0] || null
  }

  // 열람 가능 여부 — 승인 + 미만료 + 신청자 본인 + 대상이 여전히 퇴사(비활성)·우리 회사 소속
  async function requireViewable(req, res) {
    await expireDue(req.ta.tenantId)
    const r = await loadRequest(req.ta.tenantId, req.params.id)
    if (!r) { res.status(404).json({ error: '신청을 찾을 수 없습니다' }); return null }
    if (r.requester_id !== req.ta.userId) { res.status(403).json({ error: '신청한 담당자만 열람할 수 있습니다' }); return null }
    if (r.status === 'ended') { res.status(403).json({ error: '열람이 종료된 신청입니다. 상세 내용을 볼 수 없습니다.', code: 'history_ended' }); return null }
    if (r.status !== 'approved') { res.status(403).json({ error: '승인된 신청이 아닙니다' }); return null }
    if (!r.expires_at || new Date(r.expires_at) <= new Date()) { res.status(403).json({ error: '열람 기간이 만료되었습니다' }); return null }
    if (r.t_active) { res.status(403).json({ error: '대상자가 재직(활성) 상태라 열람할 수 없습니다' }); return null }
    const { rows } = await query(`SELECT tenant_id FROM users WHERE id=$1`, [r.target_user_id])
    if (rows[0]?.tenant_id !== req.ta.tenantId) { res.status(403).json({ error: '대상자가 우리 회사 소속이 아닙니다' }); return null }
    return r
  }

  // 대상자가 참여했던 방 + 분류
  async function listTargetRooms(tenantId, targetId) {
    const { rows } = await query(
      `WITH tr AS (
         SELECT room_id FROM room_members      WHERE user_id = $2
         UNION SELECT room_id FROM room_left_history WHERE user_id = $2
         UNION SELECT DISTINCT room_id FROM messages WHERE sender_id = $2
       ),
       parts AS (
         SELECT tr.room_id, p.user_id
           FROM tr
           JOIN LATERAL (
             SELECT user_id FROM room_members WHERE room_id = tr.room_id
             UNION SELECT user_id FROM room_left_history WHERE room_id = tr.room_id
             UNION SELECT DISTINCT sender_id FROM messages WHERE room_id = tr.room_id
           ) p ON TRUE
       )
       SELECT r.id, r.type, r.name, r.created_at,
              BOOL_OR(t.member_type = 0 OR COALESCE(u.is_notify_sender, FALSE))                       AS has_system,
              BOOL_OR(u.tenant_id <> $1 AND NOT (t.member_type = 0 OR COALESCE(u.is_notify_sender, FALSE))) AS has_external,
              COUNT(DISTINCT p.user_id)::int                                                           AS participants,
              STRING_AGG(DISTINCT CASE WHEN p.user_id <> $2 THEN u.username END, ', ')                 AS others,
              STRING_AGG(DISTINCT CASE WHEN u.tenant_id <> $1 AND t.member_type <> 0 THEN t.tenant_name END, ', ') AS ext_companies
         FROM rooms r
         JOIN parts p   ON p.room_id = r.id
         JOIN users u   ON u.id = p.user_id
         JOIN tenants t ON t.id = u.tenant_id
        GROUP BY r.id`, [tenantId, targetId])
    return rows.map(r => ({
      id: r.id, type: r.type === 'group' ? 'group' : 'direct',
      scope: r.has_system ? 'system' : r.has_external ? 'external' : 'internal',
      title: r.type === 'group' ? (r.name || '그룹 대화') : (r.others || r.name || '1:1 대화'),
      participants: r.participants, externalCompanies: r.ext_companies || null, createdAt: r.created_at,
    }))
  }

  // 대상자가 볼 수 있었던 구간
  async function visibleWindow(roomId, target) {
    const { rows: m } = await query(`SELECT joined_at FROM room_members WHERE room_id=$1 AND user_id=$2`, [roomId, target.target_user_id])
    const { rows: l } = await query(`SELECT left_at FROM room_left_history WHERE room_id=$1 AND user_id=$2`, [roomId, target.target_user_id])
    const from = m[0]?.joined_at || null
    const ends = [m.length ? null : l[0]?.left_at, target.t_deactivated_at].filter(Boolean).map(d => new Date(d))
    const to = ends.length ? new Date(Math.min(...ends)) : null
    return { from, to }
  }

  // 대상자가 참여한 방인지
  async function isTargetRoom(roomId, targetId) {
    if (!isUuid(roomId)) return false
    const { rows } = await query(
      `SELECT 1 WHERE EXISTS (SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2)
                   OR EXISTS (SELECT 1 FROM room_left_history WHERE room_id=$1 AND user_id=$2)
                   OR EXISTS (SELECT 1 FROM messages WHERE room_id=$1 AND sender_id=$2)`, [roomId, targetId])
    return rows.length > 0
  }

  // ════════════════════════════════════════════════════════════
  //  신청 / 승인
  // ════════════════════════════════════════════════════════════

  // 신청 대상 후보 — 퇴사(비활성) 구성원
  app.get('/api/tenant-admin/history/candidates', tenantAdminAuth, async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase()
    try {
      const { rows } = await query(
        `SELECT u.id, u.username, u.alias_seq, u.email, u.deactivated_at, u.last_login_at, eu.emp_no
           FROM users u LEFT JOIN erp_users eu ON eu.emp_id = u.erp_emp_id
          WHERE u.tenant_id=$1 AND u.is_active = FALSE
            AND ($2 = '' OR LOWER(u.username) LIKE '%'||$2||'%' OR LOWER(u.email) LIKE '%'||$2||'%'
                 OR LOWER(COALESCE(eu.emp_no,'')) LIKE '%'||$2||'%')
          ORDER BY u.deactivated_at DESC NULLS LAST, u.username LIMIT 50`, [req.ta.tenantId, q])
      res.json(rows.map(r => ({ id: r.id, name: nameOf(r), email: r.email, empNo: r.emp_no || null,
                                deactivatedAt: r.deactivated_at, lastLoginAt: r.last_login_at })))
    } catch (e) { log.error('[history/candidates]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 신청 목록 — 단계(1 요청 · 2 승인 · 3 열람 · 4 열람 종료)와 각 시각, 이벤트 건수
  app.get('/api/tenant-admin/history/requests', tenantAdminAuth, async (req, res) => {
    try {
      await expireDue(req.ta.tenantId)
      const { rows } = await query(
        `SELECT r.id, r.status, r.reason, r.created_at, r.decided_at, r.decision_note, r.expires_at,
                r.started_at, r.ended_at, r.end_reason,
                r.requester_id, r.approver_id, r.target_user_id,
                t.username AS t_name, t.alias_seq AS t_alias, t.email AS t_email,
                q.username AS q_name, q.alias_seq AS q_alias,
                a.username AS a_name, a.alias_seq AS a_alias,
                (SELECT COUNT(DISTINCT e.room_id) FROM tenant_history_events e WHERE e.request_id = r.id AND e.event = 'room_open')::int AS rooms_viewed,
                (SELECT COUNT(*) FROM tenant_history_events e WHERE e.request_id = r.id AND e.event = 'search')::int   AS searches,
                (SELECT COUNT(*) FROM tenant_history_events e WHERE e.request_id = r.id AND e.event = 'download')::int AS downloads
           FROM tenant_history_requests r
           JOIN users t      ON t.id = r.target_user_id
           JOIN users q      ON q.id = r.requester_id
           LEFT JOIN users a ON a.id = r.approver_id
          WHERE r.tenant_id = $1
          ORDER BY (r.status IN ('pending','approved')) DESC, r.created_at DESC
          LIMIT 200`, [req.ta.tenantId])
      const { rows: ac } = await query(
        `SELECT COUNT(*)::int AS n FROM tenant_admins ta JOIN users u ON u.id = ta.user_id
          WHERE ta.tenant_id=$1 AND ta.revoked_at IS NULL AND u.is_active AND u.tenant_id = ta.tenant_id`, [req.ta.tenantId])
      res.json({
        adminCount: ac[0].n,
        requests: rows.map(r => ({
          id: r.id, status: r.status, reason: r.reason,
          // 단계: 1 요청 · 2 승인 · 3 열람 · 4 열람 종료 (반려·취소는 2단계에서 멈춤)
          step: r.status === 'pending' ? 1 : r.status === 'ended' ? 4 : r.status === 'approved' ? (r.started_at ? 3 : 2) : 2,
          createdAt: r.created_at, decidedAt: r.decided_at, decisionNote: r.decision_note, expiresAt: r.expires_at,
          startedAt: r.started_at, endedAt: r.ended_at, endReason: r.end_reason,
          stats: { roomsViewed: r.rooms_viewed, searches: r.searches, downloads: r.downloads },
          target: { id: r.target_user_id, name: userDisplayName(r.t_name, r.t_alias || 0), email: r.t_email },
          requester: { id: r.requester_id, name: userDisplayName(r.q_name, r.q_alias || 0) },
          approver: r.approver_id ? { id: r.approver_id, name: userDisplayName(r.a_name, r.a_alias || 0) } : null,
          isMine: r.requester_id === req.ta.userId,
          canDecide: r.status === 'pending' && (r.requester_id !== req.ta.userId || ac[0].n <= 1),   // 담당자 1명뿐이면 본인 승인 허용
          selfDecide: r.status === 'pending' && r.requester_id === req.ta.userId && ac[0].n <= 1,
          canView: r.status === 'approved' && r.requester_id === req.ta.userId,   // 열람 종료 후에는 상세 불가
          canEnd: r.status === 'approved' && r.requester_id === req.ta.userId,
        })),
      })
    } catch (e) { log.error('[history/requests]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 열람 이벤트 이력 (담당자 누구나 조회 — 감사 목적)
  app.get('/api/tenant-admin/history/requests/:id/events', tenantAdminAuth, async (req, res) => {
    try {
      const r = await loadRequest(req.ta.tenantId, req.params.id)
      if (!r) return res.status(404).json({ error: '신청을 찾을 수 없습니다' })
      const { rows } = await query(
        `SELECT e.id, e.event, e.room_id, e.keyword, e.detail, e.ip, e.at, u.username, u.alias_seq,
                rm.type AS room_type, rm.name AS room_name
           FROM tenant_history_events e
           LEFT JOIN users u  ON u.id = e.actor_id
           LEFT JOIN rooms rm ON rm.id = e.room_id
          WHERE e.request_id = $1 ORDER BY e.at, e.id`, [r.id])
      res.json({
        request: {
          id: r.id, status: r.status, reason: r.reason, createdAt: r.created_at, decidedAt: r.decided_at,
          startedAt: r.started_at, endedAt: r.ended_at, endReason: r.end_reason, expiresAt: r.expires_at,
          target: { name: userDisplayName(r.t_name, r.t_alias || 0), email: r.t_email },
        },
        events: rows.map(e => ({
          id: e.id, event: e.event, at: e.at, ip: e.ip, keyword: e.keyword, detail: e.detail,
          actor: e.username ? userDisplayName(e.username, e.alias_seq || 0) : '시스템',
          room: e.room_id ? (e.detail?.roomTitle || (e.room_type === 'group' ? e.room_name : '1:1 대화')) : null,
        })),
      })
    } catch (e) { log.error('[history/events]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 열람 종료 (신청자) — 종료 후에는 상세에 들어갈 수 없다
  app.put('/api/tenant-admin/history/requests/:id/end', tenantAdminAuth, async (req, res) => {
    const { tenantId, userId: actor, ip } = req.ta
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const { rows } = await client.query(
        `SELECT * FROM tenant_history_requests WHERE id=$1 AND tenant_id=$2 FOR UPDATE`,
        [isUuid(req.params.id) ? req.params.id : null, tenantId])
      const r = rows[0]
      if (!r) { await client.query('ROLLBACK'); return res.status(404).json({ error: '신청을 찾을 수 없습니다' }) }
      if (r.requester_id !== actor) { await client.query('ROLLBACK'); return res.status(403).json({ error: '신청한 담당자만 종료할 수 있습니다' }) }
      if (r.status !== 'approved') { await client.query('ROLLBACK'); return res.status(409).json({ error: '열람 중인 신청이 아닙니다' }) }
      await client.query(
        `UPDATE tenant_history_requests SET status='ended', ended_at=NOW(), ended_by=$2, end_reason='manual' WHERE id=$1`, [r.id, actor])
      await logEvent(client, { requestId: r.id, tenantId, actorId: actor, event: 'end', ip })
      await audit(client, { tenantId, actorId: actor, action: 'history.end', targetId: r.target_user_id, detail: { requestId: r.id }, ip })
      await client.query('COMMIT')
      res.json({ ok: true })
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {})
      log.error('[history/end]', e.message); res.status(500).json({ error: '서버 오류' })
    } finally { client.release() }
  })

  // 키워드 검색 — 열람 가능한 방 · 구간 안에서만. 키워드와 결과 수를 이벤트로 남긴다
  app.get('/api/tenant-admin/history/requests/:id/search', tenantAdminAuth, async (req, res) => {
    try {
      const r = await requireViewable(req, res); if (!r) return
      const kw = String(req.query.q || '').trim()
      if (kw.length < 2) return res.status(400).json({ error: '검색어를 2자 이상 입력하세요' })
      if (kw.length > 100) return res.status(400).json({ error: '검색어가 너무 깁니다' })
      const rooms = await listTargetRooms(req.ta.tenantId, r.target_user_id)
      const results = []
      for (const room of rooms) {
        const w = await visibleWindow(room.id, r)
        const { rows } = await query(
          `SELECT id, sender_name, msg_type, content, file_name, created_at, sender_id
             FROM messages
            WHERE room_id=$1 AND NOT COALESCE(is_deleted,FALSE)
              AND ($2::timestamptz IS NULL OR created_at >= $2)
              AND ($3::timestamptz IS NULL OR created_at <= $3)
              AND (content ILIKE '%' || $4 || '%' OR file_name ILIKE '%' || $4 || '%')
            ORDER BY created_at DESC LIMIT 50`,
          [room.id, w.from, w.to, kw.replace(/[%_\\]/g, (c) => '\\' + c)])
        for (const m of rows) results.push({
          roomId: room.id, roomTitle: room.title, scope: room.scope, type: room.type,
          messageId: m.id, senderName: m.sender_name, isTarget: m.sender_id === r.target_user_id,
          text: m.msg_type === 'text' || m.msg_type === 'system' ? m.content : (m.file_name || m.content), createdAt: m.created_at,
        })
      }
      results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      await logEvent({ query }, { requestId: r.id, tenantId: req.ta.tenantId, actorId: req.ta.userId, event: 'search',
                                  keyword: kw, detail: { results: results.length }, ip: req.ta.ip })
      res.json({ keyword: kw, total: results.length, results: results.slice(0, 200) })
    } catch (e) { log.error('[history/search]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 신청
  app.post('/api/tenant-admin/history/requests', tenantAdminAuth, async (req, res) => {
    const { tenantId, userId: actor, ip } = req.ta
    const targetId = req.body?.targetUserId
    const reason = String(req.body?.reason || '').trim()
    if (!isUuid(targetId)) return res.status(400).json({ error: '대상자를 선택하세요' })
    if (reason.length < 5) return res.status(400).json({ error: '열람 사유를 5자 이상 입력하세요' })
    if (reason.length > 500) return res.status(400).json({ error: '열람 사유는 500자 이내로 입력하세요' })
    try {
      const { rows: t } = await query(`SELECT is_active FROM users WHERE id=$1 AND tenant_id=$2`, [targetId, tenantId])
      if (!t.length) return res.status(404).json({ error: '구성원을 찾을 수 없습니다' })
      if (t[0].is_active) return res.status(400).json({ error: '퇴사(비활성) 구성원만 신청할 수 있습니다' })
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const { rows } = await client.query(
          `INSERT INTO tenant_history_requests (tenant_id, target_user_id, requester_id, reason)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (tenant_id, target_user_id, requester_id) WHERE status='pending' DO NOTHING
           RETURNING id`, [tenantId, targetId, actor, reason])
        if (!rows.length) { await client.query('ROLLBACK'); return res.status(409).json({ error: '이미 대기 중인 신청이 있습니다' }) }
        await audit(client, { tenantId, actorId: actor, action: 'history.request', targetId, detail: { requestId: rows[0].id, reason }, ip })
        await logEvent(client, { requestId: rows[0].id, tenantId, actorId: actor, event: 'request', detail: { reason }, ip })
        await client.query('COMMIT')
        res.json({ ok: true, id: rows[0].id })
      } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e } finally { client.release() }
    } catch (e) { log.error('[history/request]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 승인 / 반려 / 취소
  async function decide(req, res, kind) {
    const { tenantId, userId: actor, ip } = req.ta
    const note = String(req.body?.note || '').trim().slice(0, 500)
    if (kind === 'reject' && note.length < 2) return res.status(400).json({ error: '반려 사유를 입력하세요' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const { rows } = await client.query(
        `SELECT * FROM tenant_history_requests WHERE id=$1 AND tenant_id=$2 FOR UPDATE`,
        [isUuid(req.params.id) ? req.params.id : null, tenantId])
      const r = rows[0]
      if (!r) { await client.query('ROLLBACK'); return res.status(404).json({ error: '신청을 찾을 수 없습니다' }) }
      if (r.status !== 'pending') { await client.query('ROLLBACK'); return res.status(409).json({ error: '이미 처리된 신청입니다' }) }
      let selfDecided = false   // 담당자 1명뿐인 회사의 본인 승인/반려 여부(감사 기록용)
      if (kind === 'cancel') {
        if (r.requester_id !== actor) { await client.query('ROLLBACK'); return res.status(403).json({ error: '본인 신청만 취소할 수 있습니다' }) }
        await client.query(`UPDATE tenant_history_requests SET status='cancelled', decided_at=NOW() WHERE id=$1`, [r.id])
      } else {
        if (r.requester_id === actor) {
          // [POLICY] 이중 확인이 원칙. 단, 회사의 활성 담당자가 1명뿐이면 본인 승인을 허용하고 감사 기록에 남긴다.
          const { rows: cnt } = await client.query(
            `SELECT COUNT(*)::int AS n FROM tenant_admins ta JOIN users u ON u.id = ta.user_id
              WHERE ta.tenant_id=$1 AND ta.revoked_at IS NULL AND u.is_active AND u.tenant_id = ta.tenant_id`, [tenantId])
          if (cnt[0].n > 1) { await client.query('ROLLBACK'); return res.status(403).json({ error: '본인 신청은 다른 담당자가 승인해야 합니다' }) }
          selfDecided = true
        }
        if (kind === 'approve') {
          await client.query(
            `UPDATE tenant_history_requests SET status='approved', approver_id=$2, decided_at=NOW(), decision_note=$3,
                    expires_at = NOW() + INTERVAL '${VIEW_DAYS} days' WHERE id=$1`, [r.id, actor, note || null])
        } else {
          await client.query(
            `UPDATE tenant_history_requests SET status='rejected', approver_id=$2, decided_at=NOW(), decision_note=$3 WHERE id=$1`,
            [r.id, actor, note])
        }
      }
      await audit(client, { tenantId, actorId: actor, action: `history.${kind}`, targetId: r.target_user_id,
                            detail: { requestId: r.id, ...(note ? { note } : {}), ...(selfDecided ? { selfApproved: true } : {}) }, ip })
      await logEvent(client, { requestId: r.id, tenantId, actorId: actor, event: kind,
                               detail: kind === 'approve' ? { days: VIEW_DAYS, ...(note ? { note } : {}) } : (note ? { note } : null), ip })
      await client.query('COMMIT')
      res.json({ ok: true })
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {})
      log.error(`[history/${kind}]`, e.message); res.status(500).json({ error: '서버 오류' })
    } finally { client.release() }
  }
  app.put('/api/tenant-admin/history/requests/:id/approve', tenantAdminAuth, (req, res) => decide(req, res, 'approve'))
  app.put('/api/tenant-admin/history/requests/:id/reject',  tenantAdminAuth, (req, res) => decide(req, res, 'reject'))
  app.put('/api/tenant-admin/history/requests/:id/cancel',  tenantAdminAuth, (req, res) => decide(req, res, 'cancel'))

  // ════════════════════════════════════════════════════════════
  //  열람 (승인된 신청자 본인, 7일)
  // ════════════════════════════════════════════════════════════

  // 방 목록 (조회조건: scope=all|internal|external|system, type=all|direct|group)
  app.get('/api/tenant-admin/history/requests/:id/rooms', tenantAdminAuth, async (req, res) => {
    try {
      const r = await requireViewable(req, res); if (!r) return
      const scope = String(req.query.scope || 'all'), type = String(req.query.type || 'all')
      const all = await listTargetRooms(req.ta.tenantId, r.target_user_id)
      // 방별 '볼 수 있었던 구간' 기준 메시지 수/마지막 시각
      const enriched = []
      for (const room of all) {
        const w = await visibleWindow(room.id, r)
        const { rows: s } = await query(
          `SELECT COUNT(*)::int AS n, MAX(created_at) AS last_at,
                  COUNT(*) FILTER (WHERE msg_type IN ('file','image') AND NOT COALESCE(is_deleted,FALSE))::int AS files
             FROM messages WHERE room_id=$1
              AND ($2::timestamptz IS NULL OR created_at >= $2)
              AND ($3::timestamptz IS NULL OR created_at <= $3)`, [room.id, w.from, w.to])
        enriched.push({ ...room, messageCount: s[0].n, fileCount: s[0].files, lastMessageAt: s[0].last_at })
      }
      const counts = {
        all: enriched.length,
        internal: enriched.filter(x => x.scope === 'internal').length,
        external: enriched.filter(x => x.scope === 'external').length,
        system:   enriched.filter(x => x.scope === 'system').length,
        direct:   enriched.filter(x => x.type === 'direct').length,
        group:    enriched.filter(x => x.type === 'group').length,
      }
      const list = enriched
        .filter(x => scope === 'all' || x.scope === scope)
        .filter(x => type === 'all' || x.type === type)
        .sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0))
      res.json({
        target: { id: r.target_user_id, name: userDisplayName(r.t_name, r.t_alias || 0), email: r.t_email, deactivatedAt: r.t_deactivated_at },
        expiresAt: r.expires_at, counts, rooms: list,
      })
    } catch (e) { log.error('[history/rooms]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 메시지 (오래된→최신, before 커서로 과거 페이지)
  app.get('/api/tenant-admin/history/requests/:id/rooms/:roomId/messages', tenantAdminAuth, async (req, res) => {
    try {
      const r = await requireViewable(req, res); if (!r) return
      const roomId = req.params.roomId
      if (!await isTargetRoom(roomId, r.target_user_id)) return res.status(404).json({ error: '대화방을 찾을 수 없습니다' })
      const w = await visibleWindow(roomId, r)
      const limit  = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200)
      const before = req.query.before ? new Date(req.query.before) : null
      const { rows } = await query(
        `SELECT id, sender_id, sender_name, msg_type, content, file_name, file_size, created_at,
                COALESCE(is_deleted,FALSE) AS is_deleted, edited_at
           FROM messages
          WHERE room_id=$1
            AND ($2::timestamptz IS NULL OR created_at >= $2)
            AND ($3::timestamptz IS NULL OR created_at <= $3)
            AND ($4::timestamptz IS NULL OR created_at <  $4)
          ORDER BY created_at DESC, id DESC LIMIT ${limit}`,
        [roomId, w.from, w.to, before && !isNaN(before) ? before.toISOString() : null])
      const list = rows.reverse().map(m => ({
        id: m.id, senderId: m.sender_id, senderName: m.sender_name, type: m.msg_type,
        isTarget: m.sender_id === r.target_user_id,
        content: m.is_deleted ? null : m.content,             // 삭제된 메시지 본문 비노출
        fileName: m.is_deleted ? null : m.file_name, fileSize: m.is_deleted ? null : m.file_size,
        hasFile: !m.is_deleted && ['file', 'image'].includes(m.msg_type),
        isDeleted: m.is_deleted, edited: !!m.edited_at, createdAt: m.created_at,
      }))

      // 방 최초 열람(신청·방 단위 1회): 감사 로그 + (옵션) 재직 동료 알림
      const { rows: seen } = await query(
        `SELECT 1 FROM tenant_admin_audit_logs
          WHERE tenant_id=$1 AND action='history.view_room' AND target_id=$2 AND detail->>'requestId'=$3 LIMIT 1`,
        [req.ta.tenantId, roomId, r.id])
      if (!seen.length) {
        await audit({ query }, { tenantId: req.ta.tenantId, actorId: req.ta.userId, action: 'history.view_room',
                                 targetId: roomId, detail: { requestId: r.id, targetUserId: r.target_user_id }, ip: req.ta.ip })
        const settings = await getSettings(req.ta.tenantId)
        if (settings.notifyParticipants) {
          const { rows: peers } = await query(
            `SELECT DISTINCT u.id FROM room_members rm JOIN users u ON u.id = rm.user_id
              WHERE rm.room_id=$1 AND u.is_active AND u.tenant_id=$2 AND u.id <> $3 AND u.id <> $4`,
            [roomId, req.ta.tenantId, r.target_user_id, req.ta.userId])
          const targetName = userDisplayName(r.t_name, r.t_alias || 0)
          const day = new Date().toLocaleDateString('ko-KR')
          for (const p of peers) {
            insertUserNotification(p.id, 'system', '대화 이력 열람 안내',
              `${req.ta.tenantName} 톡 담당자(${req.ta.username})가 업무 목적으로 퇴사자 ${targetName}님과 함께한 대화 이력을 열람했습니다. (${day})`,
              { kind: 'history_view', roomId }).catch?.(() => {})
          }
        }
      }
      // [2026-11-24] 열람 이벤트 — 방 열기(첫 페이지만) · 최초 열람 시각(열람 시작)
      if (!before) {
        const { rows: st } = await query(
          `UPDATE tenant_history_requests SET started_at = NOW() WHERE id = $1 AND started_at IS NULL RETURNING started_at`, [r.id])
        if (st.length) await logEvent({ query }, { requestId: r.id, tenantId: req.ta.tenantId, actorId: req.ta.userId, event: 'view_start', ip: req.ta.ip })
        const roomTitle = (await listTargetRooms(req.ta.tenantId, r.target_user_id)).find(x => x.id === roomId)?.title || null
        await logEvent({ query }, { requestId: r.id, tenantId: req.ta.tenantId, actorId: req.ta.userId, event: 'room_open',
                                    roomId, detail: { roomTitle, messages: list.length }, ip: req.ta.ip })
      }
      res.json({ messages: list, hasMore: rows.length >= limit, window: w })
    } catch (e) { log.error('[history/messages]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 첨부 다운로드 — 서버 경유(직접 URL 미노출)
  //   [NEW 2026-12-05] ?preview=1 — 화면 안 미리보기(내려받지 않음). 권한 검사는 같고 이력만 'preview' 로 따로 남긴다.
  app.get('/api/tenant-admin/history/requests/:id/files/:messageId', tenantAdminAuth, async (req, res) => {
    try {
      const preview = req.query.preview === '1'
      const r = await requireViewable(req, res); if (!r) return
      if (!isUuid(req.params.messageId)) return res.status(404).json({ error: '파일을 찾을 수 없습니다' })
      const { rows } = await query(
        `SELECT id, room_id, file_url, file_name, created_at, COALESCE(is_deleted,FALSE) AS is_deleted
           FROM messages WHERE id=$1`, [req.params.messageId])
      const m = rows[0]
      if (!m || m.is_deleted || !m.file_url) return res.status(404).json({ error: '파일을 찾을 수 없습니다' })
      if (!await isTargetRoom(m.room_id, r.target_user_id)) return res.status(404).json({ error: '파일을 찾을 수 없습니다' })
      const w = await visibleWindow(m.room_id, r)
      if ((w.from && new Date(m.created_at) < new Date(w.from)) || (w.to && new Date(m.created_at) > new Date(w.to)))
        return res.status(404).json({ error: '파일을 찾을 수 없습니다' })
      // file_url → 실제 경로 (uploads 밖으로 나가는 경로 차단)
      const rel = String(m.file_url).replace('/talk/uploads/', '/uploads/').split('/uploads/')[1]
      if (!rel) return res.status(404).json({ error: '파일을 찾을 수 없습니다' })
      const abs = path.resolve(uploadsDir, decodeURIComponent(rel))
      if (!abs.startsWith(path.resolve(uploadsDir) + path.sep) || !fs.existsSync(abs))
        return res.status(404).json({ error: '파일이 서버에 없습니다' })
      await audit({ query }, { tenantId: req.ta.tenantId, actorId: req.ta.userId, action: preview ? 'history.preview' : 'history.download',
                               targetId: m.id, detail: { requestId: r.id, roomId: m.room_id, fileName: m.file_name }, ip: req.ta.ip })
      await logEvent({ query }, { requestId: r.id, tenantId: req.ta.tenantId, actorId: req.ta.userId, event: preview ? 'preview' : 'download',
                                  roomId: m.room_id, detail: { fileName: m.file_name }, ip: req.ta.ip })
      if (preview) {
        // 브라우저가 내려받기로 넘기지 않게 — 화면에서는 blob 으로만 읽는다
        res.setHeader('Content-Type', 'application/octet-stream')
        res.setHeader('Cache-Control', 'no-store')
        return res.sendFile(abs)
      }
      res.download(abs, m.file_name || path.basename(abs))
    } catch (e) { log.error('[history/file]', e.message); if (!res.headersSent) res.status(500).json({ error: '서버 오류' }) }
  })

  // ════════════════════════════════════════════════════════════
  //  옵션 설정
  // ════════════════════════════════════════════════════════════
  app.get('/api/tenant-admin/settings', tenantAdminAuth, async (req, res) => {
    try { res.json(await getSettings(req.ta.tenantId)) }
    catch (e) { log.error('[ta/settings]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  app.put('/api/tenant-admin/settings', tenantAdminAuth, async (req, res) => {
    const { tenantId, userId: actor, ip } = req.ta
    const b = req.body || {}
    if (b.notifyParticipants !== undefined && typeof b.notifyParticipants !== 'boolean')
      return res.status(400).json({ error: 'notifyParticipants (boolean)' })
    if (b.retentionYears !== undefined && b.retentionYears !== null &&
        !(Number.isInteger(b.retentionYears) && b.retentionYears >= 1 && b.retentionYears <= 20))
      return res.status(400).json({ error: '보존 기간은 1~20년 또는 미설정입니다' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const before = await getSettings(tenantId)
      const next = {
        notifyParticipants: b.notifyParticipants !== undefined ? b.notifyParticipants : before.notifyParticipants,
        retentionYears: b.retentionYears !== undefined ? b.retentionYears : before.retentionYears,
      }
      await client.query(
        `INSERT INTO tenant_admin_settings (tenant_id, history_notify_participants, retention_years, updated_by, updated_at)
         VALUES ($1,$2,$3,$4,NOW())
         ON CONFLICT (tenant_id) DO UPDATE SET history_notify_participants=$2, retention_years=$3, updated_by=$4, updated_at=NOW()`,
        [tenantId, next.notifyParticipants, next.retentionYears, actor])
      await audit(client, { tenantId, actorId: actor, action: 'settings.update', detail: { from: before, to: next }, ip })
      await client.query('COMMIT')
      res.json(next)
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {})
      log.error('[ta/settings put]', e.message); res.status(500).json({ error: '서버 오류' })
    } finally { client.release() }
  })

  // 보존 기간 — 파기 대상 미리보기 (조회만, 삭제 없음)
  app.get('/api/tenant-admin/retention/preview', tenantAdminAuth, async (req, res) => {
    try {
      const s = await getSettings(req.ta.tenantId)
      const { rows: unknown } = await query(
        `SELECT COUNT(*)::int AS n FROM users WHERE tenant_id=$1 AND is_active=FALSE AND deactivated_at IS NULL`, [req.ta.tenantId])
      if (!s.retentionYears) return res.json({ retentionYears: null, due: [], unknownDateCount: unknown[0].n })
      const { rows } = await query(
        `SELECT u.id, u.username, u.alias_seq, u.email, u.deactivated_at,
                (SELECT COUNT(*)::int FROM messages m WHERE m.sender_id = u.id) AS sent_messages
           FROM users u
          WHERE u.tenant_id=$1 AND u.is_active=FALSE AND u.deactivated_at IS NOT NULL
            AND u.deactivated_at < NOW() - make_interval(years => $2::int)
          ORDER BY u.deactivated_at LIMIT 500`, [req.ta.tenantId, s.retentionYears])
      res.json({
        retentionYears: s.retentionYears, unknownDateCount: unknown[0].n,
        due: rows.map(r => ({ id: r.id, name: nameOf(r), email: r.email, deactivatedAt: r.deactivated_at, sentMessages: r.sent_messages })),
      })
    } catch (e) { log.error('[retention/preview]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })
}
