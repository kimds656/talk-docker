// ================================================================
//  server/lib/tenant-partners.js — 협력사(파트너·비회원) 연결 해제 · 대화방 사용 제한 · 비회원 사용 기한
//  [NEW 2026-11-24]
//
//  고객사 관리자 (tenantAdminAuth)
//   GET    /api/tenant-admin/users/:id/rooms?kind=direct|group|partner  사용자별 대화방(방이름·참여자) — 내용 없음
//   GET    /api/tenant-admin/partners                                   협력사·파트너·비회원 목록(+대화 중인 직원 수·제한 수)
//   GET    /api/tenant-admin/partners/:id/contacts                      그 외부인과 방이 있는 우리 직원 · 방 목록
//   DELETE /api/tenant-admin/partners/:id                               연결 해제 → 기존 방 사용 제한(+비회원 즉시 만료)
//
//  시스템 관리자 (adminAuth)
//   GET    /api/admin/tenant-partners/:tenantId                         회사별 외부인 · 제한 현황
//   POST   /api/admin/tenant-partners/:tenantId/:userId/allow           허용: 제한 해제 + 연결 복원(+만료 비회원 7일 연장)
//   POST   /api/admin/tenant-partners/:tenantId/:userId/restrict        다시 제한(고객사 연결 해제와 같은 처리)
//   POST   /api/admin/tenant-partners/:tenantId/:userId/extend {days}   비회원 사용 기한 연장
//
//  제한 규칙
//   - 대상 방: 그 외부인이 멤버이고 우리 회사 직원이 1명 이상 멤버인 활성 방
//   - 1:1 방 → scope='room'(방 전체 입력 불가) / 그룹방 → scope='user'(그 외부인만 입력 불가)
//   - 방·메시지는 지우지 않는다. 말풍선 영역에 시스템 메시지로 안내하고, 멤버에게 실시간(room_restriction) 통지.
//   - 전송 차단은 server.js WS 'message' 처리에서 sendBlockReason() 으로 한다(웹·앱 공통).
//
//  비회원 사용 기한(users.access_expires_at)
//   - 링크 유효시간만큼 '입장 시점부터' (setGuestExpiry). 지나면 auth / WS 에서 차단.
//   - 연결 해제 시 즉시 만료 + 토큰 폐기(접속 중이면 강제 로그아웃).
// ================================================================
'use strict'

module.exports = function registerTenantPartners(deps, ta) {
  const { app, query, pool, log, adminAuth, userDisplayName, insertSystemMsg, sendToUser, wss, WebSocket, invalidateAuthCache } = deps
  const { tenantAdminAuth, audit, isUuid } = ta
  const nameOf = (u) => userDisplayName(u.username, u.alias_seq || 0)

  // ── 스키마 (15_partner_restrictions.sql 과 동일) ─────────────────
  ;(async () => {
    try {
      await query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS access_expires_at TIMESTAMPTZ`)
      await query(`CREATE TABLE IF NOT EXISTS room_restrictions (
        id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        room_id            UUID        NOT NULL REFERENCES rooms(id)   ON DELETE CASCADE,
        tenant_id          UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        external_user_id   UUID        NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
        scope              TEXT        NOT NULL CHECK (scope IN ('room','user')),
        partner_inviter_id UUID        REFERENCES users(id) ON DELETE SET NULL,
        reason             TEXT,
        created_by         UUID        REFERENCES users(id) ON DELETE SET NULL,
        created_kind       TEXT        NOT NULL DEFAULT 'tenant_admin' CHECK (created_kind IN ('tenant_admin','system_admin')),
        created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        released_at        TIMESTAMPTZ,
        released_by        UUID        REFERENCES users(id) ON DELETE SET NULL,
        release_note       TEXT)`)
      await query(`CREATE UNIQUE INDEX IF NOT EXISTS room_restrictions_active_uk
                     ON room_restrictions(room_id, external_user_id) WHERE released_at IS NULL`)
      await query(`CREATE INDEX IF NOT EXISTS idx_room_restr_room ON room_restrictions(room_id) WHERE released_at IS NULL`)
      await query(`CREATE INDEX IF NOT EXISTS idx_room_restr_tenant ON room_restrictions(tenant_id, external_user_id)`)
    } catch (e) { log.warn('[tenant-partners] 스키마 준비 실패:', e.message) }
  })()

  // 알림 계정(봇)·시스템 계정이 낀 방 제외 조건
  const NOT_BOT = `NOT EXISTS (SELECT 1 FROM room_members x JOIN users xu ON xu.id = x.user_id JOIN tenants xt ON xt.id = xu.tenant_id
                                WHERE x.room_id = r.id AND (COALESCE(xu.is_notify_sender, FALSE) OR xt.member_type = 0))`

  const kindOf = (memberType, tenantId, myTenant) =>
    String(tenantId) === String(myTenant) ? 'internal'
      : Number(memberType) === 2 ? 'partner' : Number(memberType) === 9 ? 'guest' : 'other'

  function forceLogout(userId, reason) {
    try {
      wss.clients.forEach(c => {
        if (c._userId === userId && c.readyState === WebSocket.OPEN) {
          c.send(JSON.stringify({ type: 'force_logout', reason }))
          try { c.close() } catch {}
        }
      })
    } catch (_) {}
  }

  // ════════════════════════════════════════════════════════════
  //  공통: 제한 / 허용
  // ════════════════════════════════════════════════════════════
  async function restrictPartner({ tenantId, extId, actorId, actorKind, ip, reason }) {
    const client = await pool.connect()
    let ext, created = [], unlinked = false
    try {
      await client.query('BEGIN')
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('partner:' || $1::text || ':' || $2::text))`, [tenantId, extId])
      const { rows: e } = await client.query(
        `SELECT u.id, u.username, u.alias_seq, u.email, t.member_type FROM users u JOIN tenants t ON t.id = u.tenant_id
          WHERE u.id = $1 AND u.tenant_id <> $2`, [extId, tenantId])
      if (!e.length) { await client.query('ROLLBACK'); return { notFound: true } }
      ext = e[0]
      const { rows: pi } = await client.query(
        `DELETE FROM partner_invites WHERE partner_id = $1 AND tenant_id = $2 RETURNING inviter_id`, [extId, tenantId])
      unlinked = pi.length > 0
      const inviterId = pi[0]?.inviter_id || null
      const { rows: rooms } = await client.query(
        `SELECT r.id, r.type FROM rooms r JOIN room_members a ON a.room_id = r.id AND a.user_id = $1
          WHERE COALESCE(r.active, TRUE)
            AND EXISTS (SELECT 1 FROM room_members b JOIN users bu ON bu.id = b.user_id WHERE b.room_id = r.id AND bu.tenant_id = $2)`,
        [extId, tenantId])
      for (const r of rooms) {
        const scope = r.type === 'group' ? 'user' : 'room'
        const { rows: ins } = await client.query(
          `INSERT INTO room_restrictions (room_id, tenant_id, external_user_id, scope, partner_inviter_id, reason, created_by, created_kind)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (room_id, external_user_id) WHERE released_at IS NULL DO NOTHING RETURNING id`,
          [r.id, tenantId, extId, scope, inviterId, reason || '협력 관계 해제', actorId, actorKind])
        if (ins.length) created.push({ roomId: r.id, scope })
      }
      const isGuest = Number(ext.member_type) === 9
      if (isGuest) {
        await client.query(
          `UPDATE users SET access_expires_at = LEAST(COALESCE(access_expires_at, NOW()), NOW()),
                            token_epoch = COALESCE(token_epoch, 0) + 1 WHERE id = $1`, [extId])
      }
      await audit(client, { tenantId, actorId, actorKind, action: 'partner.unlink', targetId: extId, ip,
                            detail: { kind: isGuest ? 'guest' : Number(ext.member_type) === 2 ? 'partner' : 'other', rooms: created.length, unlinked } })
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally { client.release() }

    // 커밋 후: 시스템 메시지 · 실시간 통지 · 비회원 강제 로그아웃
    const extName = nameOf(ext)
    for (const c of created) {
      const text = c.scope === 'room'
        ? '협력 관계가 해제되어 이 대화방은 사용이 제한되었습니다. 더 이상 메시지를 보낼 수 없습니다.'
        : `${extName}님과의 협력 관계가 해제되어 ${extName}님은 이 대화방에서 메시지를 보낼 수 없습니다.`
      await insertSystemMsg(c.roomId, actorId, '시스템', 'restricted', { text }).catch(e => log.warn('[restrict msg]', e.message))
      await notifyRoom(c.roomId, extId)
    }
    if (Number(ext.member_type) === 9) {
      invalidateAuthCache(extId)
      forceLogout(extId, '사용 기간이 종료되어 더 이상 이용할 수 없습니다.')
    }
    return { rooms: created.length, unlinked }
  }

  async function allowPartner({ tenantId, extId, actorId, ip, note }) {
    const client = await pool.connect()
    let released = [], restored = false, extended = null, ext
    try {
      await client.query('BEGIN')
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('partner:' || $1::text || ':' || $2::text))`, [tenantId, extId])
      const { rows: e } = await client.query(
        `SELECT u.id, u.username, u.alias_seq, u.access_expires_at, t.member_type FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.id = $1`, [extId])
      if (!e.length) { await client.query('ROLLBACK'); return { notFound: true } }
      ext = e[0]
      const { rows: rel } = await client.query(
        `UPDATE room_restrictions SET released_at = NOW(), released_by = $3, release_note = $4
          WHERE tenant_id = $1 AND external_user_id = $2 AND released_at IS NULL
        RETURNING room_id, scope, partner_inviter_id`, [tenantId, extId, actorId, note || '시스템 관리자 허용'])
      released = rel
      const { rows: has } = await client.query(`SELECT 1 FROM partner_invites WHERE partner_id = $1 AND tenant_id = $2`, [extId, tenantId])
      if (!has.length) {
        // 원래 초대 직원으로 복원 (재직 · 우리 회사 소속일 때만)
        const { rows: lastInv } = await client.query(
          `SELECT rr.partner_inviter_id AS id FROM room_restrictions rr JOIN users u ON u.id = rr.partner_inviter_id
            WHERE rr.tenant_id = $1 AND rr.external_user_id = $2 AND u.tenant_id = $1 AND u.is_active
            ORDER BY rr.created_at DESC LIMIT 1`, [tenantId, extId])
        if (lastInv.length) {
          await client.query(`INSERT INTO partner_invites (partner_id, inviter_id, tenant_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
            [extId, lastInv[0].id, tenantId])
          restored = true
        }
      }
      if (Number(ext.member_type) === 9 && ext.access_expires_at && new Date(ext.access_expires_at) <= new Date()) {
        const { rows: x } = await client.query(
          `UPDATE users SET access_expires_at = NOW() + INTERVAL '7 days' WHERE id = $1 RETURNING access_expires_at`, [extId])
        extended = x[0].access_expires_at
      }
      await audit(client, { tenantId, actorId, actorKind: 'system_admin', action: 'partner.allow', targetId: extId, ip,
                            detail: { rooms: released.length, restored, extended } })
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally { client.release() }

    const extName = nameOf(ext)
    for (const r of released) {
      const text = r.scope === 'room'
        ? '이 대화방의 사용 제한이 해제되었습니다. 다시 메시지를 보낼 수 있습니다.'
        : `${extName}님의 메시지 제한이 해제되었습니다.`
      await insertSystemMsg(r.room_id, actorId, '시스템', 'restriction_released', { text }).catch(e => log.warn('[release msg]', e.message))
      await notifyRoom(r.room_id, extId)
    }
    if (extended) invalidateAuthCache(extId)
    return { rooms: released.length, restored, extended }
  }

  // 방 멤버마다 자기 기준 제한 상태를 실시간으로 보낸다 (room=모두, user=그 외부인만)
  async function notifyRoom(roomId) {
    try {
      const { rows } = await query(
        `SELECT rm.user_id,
                (SELECT CASE WHEN BOOL_OR(rr.scope = 'room') THEN 'room'
                             WHEN BOOL_OR(rr.external_user_id = rm.user_id) THEN 'self' END
                   FROM room_restrictions rr WHERE rr.room_id = rm.room_id AND rr.released_at IS NULL) AS restriction
           FROM room_members rm WHERE rm.room_id = $1`, [roomId])
      for (const r of rows) sendToUser(r.user_id, { type: 'room_restriction', roomId, restriction: r.restriction || null })
    } catch (e) { log.warn('[room_restriction notify]', e.message) }
  }

  // ════════════════════════════════════════════════════════════
  //  server.js 에서 쓰는 가드
  // ════════════════════════════════════════════════════════════
  // 메시지 전송 차단 사유 (null = 허용)
  async function sendBlockReason(roomId, userId) {
    try {
      const { rows } = await query(
        `SELECT
           (SELECT CASE WHEN BOOL_OR(scope = 'room') THEN 'room' WHEN BOOL_OR(external_user_id = $2) THEN 'self' END
              FROM room_restrictions WHERE room_id = $1 AND released_at IS NULL) AS restriction,
           (SELECT u.access_expires_at FROM users u JOIN tenants t ON t.id = u.tenant_id
             WHERE u.id = $2 AND t.member_type = 9) AS guest_exp`, [roomId, userId])
      const r = rows[0] || {}
      if (r.guest_exp && new Date(r.guest_exp) <= new Date()) return '비회원 사용 기간이 만료되어 메시지를 보낼 수 없습니다.'
      if (r.restriction === 'room') return '협력 관계가 해제되어 사용이 제한된 대화방입니다.'
      if (r.restriction === 'self') return '협력 관계가 해제되어 이 대화방에서 메시지를 보낼 수 없습니다.'
      return null
    } catch (e) { log.warn('[sendBlockReason]', e.message); return null }
  }

  // 비회원 사용 기한 — 링크 유효시간만큼 '입장 시점부터' (기존 기한보다 짧아지지 않게)
  async function setGuestExpiry(userId, invite) {
    try {
      const ms = new Date(invite.expires_at) - new Date(invite.created_at)
      if (!(ms > 0)) return
      await query(
        `UPDATE users u SET access_expires_at = GREATEST(COALESCE(u.access_expires_at, NOW()), NOW() + ($2::bigint * INTERVAL '1 millisecond'))
          FROM tenants t WHERE t.id = u.tenant_id AND t.member_type = 9 AND u.id = $1`, [userId, ms])
      invalidateAuthCache(userId)
    } catch (e) { log.warn('[setGuestExpiry]', e.message) }
  }

  // ════════════════════════════════════════════════════════════
  //  고객사 관리자
  // ════════════════════════════════════════════════════════════

  // 사용자별 대화방 (뱃지 클릭) — 방 이름 · 참여자만 (대화 내용 없음)
  app.get('/api/tenant-admin/users/:id/rooms', tenantAdminAuth, async (req, res) => {
    const tid = req.ta.tenantId, uid = req.params.id
    const kind = String(req.query.kind || 'all')
    if (!isUuid(uid)) return res.status(404).json({ error: '구성원을 찾을 수 없습니다' })
    try {
      const { rows: u } = await query(`SELECT id, username, alias_seq FROM users WHERE id = $1 AND tenant_id = $2`, [uid, tid])
      if (!u.length) return res.status(404).json({ error: '구성원을 찾을 수 없습니다' })
      const { rows } = await query(
        `SELECT r.id, r.type, r.name,
                (SELECT MAX(m.created_at) FROM messages m WHERE m.room_id = r.id) AS last_at,
                (SELECT json_agg(json_build_object('id', pu.id, 'username', pu.username, 'alias', pu.alias_seq,
                                                   'company', pt.tenant_name, 'tenantId', pu.tenant_id, 'memberType', pt.member_type,
                                                   'active', pu.is_active) ORDER BY pu.username)
                   FROM room_members p JOIN users pu ON pu.id = p.user_id JOIN tenants pt ON pt.id = pu.tenant_id
                  WHERE p.room_id = r.id) AS members,
                (SELECT CASE WHEN BOOL_OR(rr.scope = 'room') THEN 'room' WHEN COUNT(*) > 0 THEN 'user' END
                   FROM room_restrictions rr WHERE rr.room_id = r.id AND rr.released_at IS NULL) AS restriction
           FROM rooms r JOIN room_members rm ON rm.room_id = r.id AND rm.user_id = $1
          WHERE COALESCE(r.active, TRUE) AND ${NOT_BOT}
          ORDER BY last_at DESC NULLS LAST`, [uid])
      const list = rows.map(r => {
        const members = (r.members || []).map(m => ({
          name: userDisplayName(m.username, m.alias || 0), company: m.company,
          kind: kindOf(m.memberType, m.tenantId, tid), active: m.active, isMe: m.id === uid,
        }))
        const hasPartner = members.some(m => m.kind === 'partner' || m.kind === 'guest')
        const others = members.filter(m => !m.isMe)
        return {
          id: r.id, type: r.type, hasPartner, restriction: r.restriction || null, lastMessageAt: r.last_at,
          title: r.type === 'group' ? (r.name || '그룹 대화') : (others[0]?.name || r.name || '1:1 대화'),
          members,
        }
      }).filter(r => kind === 'all' || (kind === 'partner' ? r.hasPartner : r.type === kind))
      res.json({ user: { id: u[0].id, name: nameOf(u[0]) }, rooms: list })
    } catch (e) { log.error('[tenant-admin/user-rooms]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 협력사 · 파트너 · 비회원 목록 (연결됨 + 연결 해제되어 제한 중)
  app.get('/api/tenant-admin/partners', tenantAdminAuth, async (req, res) => {
    const tid = req.ta.tenantId
    try {
      const { rows } = await query(
        `WITH ext AS (
           SELECT partner_id AS id FROM partner_invites WHERE tenant_id = $1
           UNION SELECT external_user_id FROM room_restrictions WHERE tenant_id = $1 AND released_at IS NULL
         )
         SELECT p.id, p.username, p.alias_seq, p.email, p.is_active, p.last_login_at, p.access_expires_at,
                pt.tenant_name AS company, pt.member_type,
                pi.created_at AS invited_at, inv.username AS inviter_name, inv.alias_seq AS inviter_alias,
                (pi.partner_id IS NOT NULL) AS linked,
                (SELECT COUNT(DISTINCT r.id) FROM room_members a JOIN rooms r ON r.id = a.room_id AND COALESCE(r.active, TRUE)
                   JOIN room_members b ON b.room_id = r.id JOIN users bu ON bu.id = b.user_id AND bu.tenant_id = $1
                  WHERE a.user_id = p.id)::int AS rooms,
                (SELECT COUNT(DISTINCT b.user_id) FROM room_members a JOIN rooms r ON r.id = a.room_id AND COALESCE(r.active, TRUE)
                   JOIN room_members b ON b.room_id = r.id JOIN users bu ON bu.id = b.user_id AND bu.tenant_id = $1
                  WHERE a.user_id = p.id)::int AS employees,
                (SELECT COUNT(*) FROM room_restrictions rr
                  WHERE rr.tenant_id = $1 AND rr.external_user_id = p.id AND rr.released_at IS NULL)::int AS restricted
           FROM ext
           JOIN users p   ON p.id = ext.id
           JOIN tenants pt ON pt.id = p.tenant_id
           LEFT JOIN partner_invites pi ON pi.partner_id = p.id AND pi.tenant_id = $1
           LEFT JOIN users inv ON inv.id = pi.inviter_id
          WHERE p.tenant_id <> $1
          ORDER BY linked DESC, pi.created_at DESC NULLS LAST, p.username`, [tid])
      const now = new Date()
      res.json(rows.map(r => ({
        id: r.id, name: nameOf(r), email: r.email, company: r.company,
        kind: Number(r.member_type) === 9 ? 'guest' : Number(r.member_type) === 2 ? 'partner' : 'other',
        isActive: r.is_active, lastLoginAt: r.last_login_at, invitedAt: r.invited_at,
        inviterName: r.inviter_name ? userDisplayName(r.inviter_name, r.inviter_alias || 0) : null,
        linked: r.linked, rooms: r.rooms, employees: r.employees, restricted: r.restricted,
        accessExpiresAt: r.access_expires_at,
        expired: Number(r.member_type) === 9 && !!r.access_expires_at && new Date(r.access_expires_at) <= now,
      })))
    } catch (e) { log.error('[tenant-admin/partners]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 그 외부인과 방이 있는 우리 직원 · 방
  async function contactsOf(tid, extId) {
    const { rows } = await query(
      `SELECT r.id, r.type, r.name,
              (SELECT MAX(m.created_at) FROM messages m WHERE m.room_id = r.id) AS last_at,
              (SELECT COUNT(*) FROM room_members c WHERE c.room_id = r.id)::int AS participants,
              (SELECT json_agg(json_build_object('id', u.id, 'username', u.username, 'alias', u.alias_seq, 'email', u.email, 'active', u.is_active)
                               ORDER BY u.username)
                 FROM room_members b JOIN users u ON u.id = b.user_id WHERE b.room_id = r.id AND u.tenant_id = $1) AS employees,
              (SELECT rr.scope FROM room_restrictions rr
                WHERE rr.room_id = r.id AND rr.external_user_id = $2 AND rr.released_at IS NULL LIMIT 1) AS restriction
         FROM rooms r JOIN room_members a ON a.room_id = r.id AND a.user_id = $2
        WHERE COALESCE(r.active, TRUE)
          AND EXISTS (SELECT 1 FROM room_members b JOIN users u ON u.id = b.user_id WHERE b.room_id = r.id AND u.tenant_id = $1)
        ORDER BY last_at DESC NULLS LAST`, [tid, extId])
    return rows.map(r => ({
      id: r.id, type: r.type, title: r.type === 'group' ? (r.name || '그룹 대화') : '1:1 대화',
      participants: r.participants, lastMessageAt: r.last_at, restriction: r.restriction || null,
      employees: (r.employees || []).map(e => ({ id: e.id, name: userDisplayName(e.username, e.alias || 0), email: e.email, active: e.active })),
    }))
  }
  async function relatedToTenant(tid, extId) {
    const { rows } = await query(
      `SELECT 1 FROM users u WHERE u.id = $2 AND u.tenant_id <> $1 AND (
         EXISTS (SELECT 1 FROM partner_invites WHERE partner_id = $2 AND tenant_id = $1)
         OR EXISTS (SELECT 1 FROM room_restrictions WHERE external_user_id = $2 AND tenant_id = $1))`, [tid, extId])
    return rows.length > 0
  }

  app.get('/api/tenant-admin/partners/:id/contacts', tenantAdminAuth, async (req, res) => {
    const tid = req.ta.tenantId, extId = req.params.id
    try {
      if (!isUuid(extId) || !await relatedToTenant(tid, extId)) return res.status(404).json({ error: '협력사를 찾을 수 없습니다' })
      res.json({ rooms: await contactsOf(tid, extId) })
    } catch (e) { log.error('[tenant-admin/partner-contacts]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // 연결 해제 → 기존 방 사용 제한
  app.delete('/api/tenant-admin/partners/:id', tenantAdminAuth, async (req, res) => {
    const { tenantId, userId: actor, ip } = req.ta
    const extId = req.params.id
    try {
      if (!isUuid(extId) || !await relatedToTenant(tenantId, extId)) return res.status(404).json({ error: '협력사를 찾을 수 없습니다' })
      const r = await restrictPartner({ tenantId, extId, actorId: actor, actorKind: 'tenant_admin', ip })
      if (r.notFound) return res.status(404).json({ error: '협력사를 찾을 수 없습니다' })
      res.json({ ok: true, restrictedRooms: r.rooms })
    } catch (e) { log.error('[tenant-admin/partner-unlink]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  // ════════════════════════════════════════════════════════════
  //  시스템 관리자
  // ════════════════════════════════════════════════════════════
  app.get('/api/admin/tenant-partners/:tenantId', adminAuth, async (req, res) => {
    const tid = req.params.tenantId
    if (!isUuid(tid)) return res.status(404).json({ error: '회원사 없음' })
    try {
      const { rows } = await query(
        `WITH ext AS (
           SELECT partner_id AS id FROM partner_invites WHERE tenant_id = $1
           UNION SELECT external_user_id FROM room_restrictions WHERE tenant_id = $1
         )
         SELECT p.id, p.username, p.alias_seq, p.email, p.is_active, p.access_expires_at, pt.tenant_name AS company, pt.member_type,
                EXISTS (SELECT 1 FROM partner_invites pi WHERE pi.partner_id = p.id AND pi.tenant_id = $1) AS linked,
                (SELECT COUNT(*) FROM room_restrictions rr WHERE rr.tenant_id = $1 AND rr.external_user_id = p.id AND rr.released_at IS NULL)::int AS active_restrictions,
                (SELECT MAX(rr.created_at) FROM room_restrictions rr WHERE rr.tenant_id = $1 AND rr.external_user_id = p.id) AS last_restricted_at,
                (SELECT MAX(rr.released_at) FROM room_restrictions rr WHERE rr.tenant_id = $1 AND rr.external_user_id = p.id) AS last_released_at
           FROM ext JOIN users p ON p.id = ext.id JOIN tenants pt ON pt.id = p.tenant_id
          WHERE p.tenant_id <> $1
          ORDER BY active_restrictions DESC, p.username`, [tid])
      const now = new Date()
      res.json(rows.map(r => ({
        id: r.id, name: nameOf(r), email: r.email, company: r.company,
        kind: Number(r.member_type) === 9 ? 'guest' : Number(r.member_type) === 2 ? 'partner' : 'other',
        linked: r.linked, activeRestrictions: r.active_restrictions,
        status: r.active_restrictions > 0 ? 'restricted' : r.linked ? 'linked' : 'unlinked',
        lastRestrictedAt: r.last_restricted_at, lastReleasedAt: r.last_released_at,
        accessExpiresAt: r.access_expires_at,
        expired: Number(r.member_type) === 9 && !!r.access_expires_at && new Date(r.access_expires_at) <= now,
      })))
    } catch (e) { log.error('[admin/tenant-partners]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  const ipOf = (req) => (String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.ip || null

  app.post('/api/admin/tenant-partners/:tenantId/:userId/allow', adminAuth, async (req, res) => {
    const { tenantId, userId } = req.params
    if (!isUuid(tenantId) || !isUuid(userId)) return res.status(400).json({ error: '잘못된 요청' })
    try {
      const r = await allowPartner({ tenantId, extId: userId, actorId: req.user.id, ip: ipOf(req), note: String(req.body?.note || '').slice(0, 300) })
      if (r.notFound) return res.status(404).json({ error: '사용자 없음' })
      res.json({ ok: true, ...r })
    } catch (e) { log.error('[admin/partner-allow]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  app.post('/api/admin/tenant-partners/:tenantId/:userId/restrict', adminAuth, async (req, res) => {
    const { tenantId, userId } = req.params
    if (!isUuid(tenantId) || !isUuid(userId)) return res.status(400).json({ error: '잘못된 요청' })
    try {
      const r = await restrictPartner({ tenantId, extId: userId, actorId: req.user.id, actorKind: 'system_admin', ip: ipOf(req), reason: '시스템 관리자 제한' })
      if (r.notFound) return res.status(404).json({ error: '사용자 없음' })
      res.json({ ok: true, restrictedRooms: r.rooms })
    } catch (e) { log.error('[admin/partner-restrict]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  app.post('/api/admin/tenant-partners/:tenantId/:userId/extend', adminAuth, async (req, res) => {
    const { tenantId, userId } = req.params
    const days = Number(req.body?.days)
    if (!isUuid(tenantId) || !isUuid(userId)) return res.status(400).json({ error: '잘못된 요청' })
    if (!Number.isInteger(days) || days < 1 || days > 30) return res.status(400).json({ error: '연장 일수는 1~30일입니다' })
    try {
      const { rows } = await query(
        `UPDATE users u SET access_expires_at = GREATEST(COALESCE(u.access_expires_at, NOW()), NOW()) + ($2::int * INTERVAL '1 day')
           FROM tenants t WHERE t.id = u.tenant_id AND t.member_type = 9 AND u.id = $1 RETURNING u.access_expires_at`, [userId, days])
      if (!rows.length) return res.status(404).json({ error: '비회원이 아닙니다' })
      invalidateAuthCache(userId)
      await audit({ query }, { tenantId, actorId: req.user.id, actorKind: 'system_admin', action: 'guest.extend', targetId: userId,
                               detail: { days, until: rows[0].access_expires_at }, ip: ipOf(req) })
      res.json({ ok: true, accessExpiresAt: rows[0].access_expires_at })
    } catch (e) { log.error('[admin/guest-extend]', e.message); res.status(500).json({ error: '서버 오류' }) }
  })

  return { sendBlockReason, setGuestExpiry }
}
