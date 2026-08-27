-- ============================================================
-- 파트너 + 비회원(게스트) 완전 초기화 (2026-06-24)
--   범위: 파트너(member_type=2)/게스트(9) user 계정 + 그들의
--         방·메시지·쪽지·관계 전부 삭제.
--   ※ 파트너/게스트가 낀 1:1·그룹 방은 "방 통째로" 삭제 →
--     ERP 직원 측 대화 이력도 함께 사라짐 (요청대로).
--   ※ 데이터만 삭제 (테이블/제약/인덱스 유지).
--
--   ⚠️ 매우 파괴적인 작업. 반드시 백업/스냅샷 후 실행할 것.
--   ⚠️ 일부 부가 테이블(recording_access_log, rec_share_tokens, chat_requests 등)이
--      이 DB에 없으면 해당 DELETE 에서 'relation does not exist' 에러가 난다.
--      → 트랜잭션(BEGIN)으로 보호되므로 그 경우 전체 ROLLBACK 되어 데이터는 안전.
--        에러난 줄을 지우고(없는 테이블) 다시 실행하면 된다.
--   ⚠️ 실행 전 pg_dump 백업 권장:
--      docker exec talk-db pg_dump -U talkuser <db> > backup_before_reset_20260624.sql
--
-- 실행: docker exec -i talk-db psql -U talkuser -d <db> < 이파일
-- ============================================================

BEGIN;

-- ── 0-pre) 이전 시도의 백업 테이블 정리 (재실행 안전) ────────
DROP TABLE IF EXISTS bk_users_20260624, bk_tenants_20260624, bk_rooms_20260624,
  bk_messages_20260624, bk_room_members_20260624, bk_notes_20260624,
  bk_partner_invites_20260624, bk_external_invites_20260624,
  bk_contact_requests_20260624, bk_call_recordings_20260624, bk_call_channels_20260624;

-- ── 0) 삭제 대상 식별 임시 테이블 ───────────────────────────
--   target_users : 파트너/게스트 user id
--   target_rooms : 파트너/게스트가 한 명이라도 속한 방 id
--   target_tenants: 파트너/게스트 전용 테넌트(member_type IN 2,9) id

CREATE TEMP TABLE _tu AS
  SELECT u.id FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE t.member_type IN ('2','9');

CREATE TEMP TABLE _tr AS
  SELECT DISTINCT rm.room_id AS id
  FROM room_members rm
  WHERE rm.user_id IN (SELECT id FROM _tu);

CREATE TEMP TABLE _tt AS
  SELECT t.id FROM tenants t WHERE t.member_type IN ('2','9');

-- ── 1) 백업 (롤백 대비) ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS bk_users_20260624          AS SELECT * FROM users          WHERE id IN (SELECT id FROM _tu);
CREATE TABLE IF NOT EXISTS bk_tenants_20260624        AS SELECT * FROM tenants        WHERE id IN (SELECT id FROM _tt);
CREATE TABLE IF NOT EXISTS bk_rooms_20260624          AS SELECT * FROM rooms          WHERE id IN (SELECT id FROM _tr);
CREATE TABLE IF NOT EXISTS bk_messages_20260624       AS SELECT * FROM messages       WHERE room_id IN (SELECT id FROM _tr);
CREATE TABLE IF NOT EXISTS bk_room_members_20260624   AS SELECT * FROM room_members   WHERE room_id IN (SELECT id FROM _tr);
CREATE TABLE IF NOT EXISTS bk_notes_20260624          AS SELECT * FROM notes          WHERE sender_id IN (SELECT id FROM _tu) OR receiver_id IN (SELECT id FROM _tu);
CREATE TABLE IF NOT EXISTS bk_partner_invites_20260624 AS SELECT * FROM partner_invites;
CREATE TABLE IF NOT EXISTS bk_external_invites_20260624 AS SELECT * FROM external_invites;
CREATE TABLE IF NOT EXISTS bk_contact_requests_20260624 AS
  SELECT cr.* FROM contact_requests cr
  WHERE cr.from_user_id IN (SELECT id FROM _tu) OR cr.to_user_id IN (SELECT id FROM _tu);
CREATE TABLE IF NOT EXISTS bk_call_recordings_20260624 AS SELECT * FROM call_recordings WHERE room_id IN (SELECT id FROM _tr);
CREATE TABLE IF NOT EXISTS bk_call_channels_20260624   AS SELECT * FROM call_channels   WHERE room_id IN (SELECT id FROM _tr);

-- ── 2) 방 하위 데이터 삭제 (자식 → 부모 순서) ───────────────
-- [FIX 2026-06-24] messages.channel_id → call_channels FK 때문에
--   messages 를 call_channels 보다 먼저 삭제해야 함. 순서 재배치.

-- 2-a) 메시지 계열 먼저 삭제
-- 메시지 반응 (message_id 기준)
DELETE FROM message_reactions
 WHERE message_id IN (SELECT id FROM messages WHERE room_id IN (SELECT id FROM _tr));

-- 읽음 기록 (방 기준)
DELETE FROM message_reads WHERE room_id IN (SELECT id FROM _tr);

-- 방 초대
DELETE FROM invitations WHERE room_id IN (SELECT id FROM _tr);

-- 메시지 (channel_id FK 보유 → call_channels 보다 먼저)
DELETE FROM messages WHERE room_id IN (SELECT id FROM _tr);

-- 2-b) 통화 계열 삭제 (messages 삭제 후 → channel FK 해제됨)
-- 대상 녹취 id 임시 수집
CREATE TEMP TABLE _trec AS
  SELECT id FROM call_recordings WHERE room_id IN (SELECT id FROM _tr);

-- rec_share_tokens: room_id 직접 보유
DELETE FROM rec_share_tokens WHERE room_id IN (SELECT id FROM _tr);

-- recording_access_log: recording_id 타입 불일치(integer vs uuid) → text 캐스팅 비교
DELETE FROM recording_access_log
 WHERE recording_id::text IN (SELECT id::text FROM _trec);

DELETE FROM call_recordings WHERE room_id IN (SELECT id FROM _tr);
DELETE FROM call_channels   WHERE room_id IN (SELECT id FROM _tr);
DELETE FROM video_sessions  WHERE room_id IN (SELECT id FROM _tr);
DELETE FROM room_left_history WHERE room_id IN (SELECT id FROM _tr);
DROP TABLE IF EXISTS _trec;

-- 2-c) 방 멤버 → 방
DELETE FROM room_members WHERE room_id IN (SELECT id FROM _tr);
DELETE FROM rooms WHERE id IN (SELECT id FROM _tr);

-- ── 3) 쪽지 삭제 (파트너/게스트 송수신) ─────────────────────
DELETE FROM notes
 WHERE sender_id IN (SELECT id FROM _tu) OR receiver_id IN (SELECT id FROM _tu);

-- ── 4) 관계 데이터 삭제 ─────────────────────────────────────
-- 차단
DELETE FROM user_blocks
 WHERE blocker_id IN (SELECT id FROM _tu) OR blocked_id IN (SELECT id FROM _tu);

-- 친구/협업 요청 (파트너/게스트 관련만 — ERP↔ERP 보존)
DELETE FROM contact_requests
 WHERE from_user_id IN (SELECT id FROM _tu) OR to_user_id IN (SELECT id FROM _tu);

-- 파트너 초대관계 / 외부 이메일 초대 (파트너·게스트 전용 테이블 → 전체)
DELETE FROM partner_invites;
DELETE FROM external_invites;

-- 메시지 읽음/초대 중 user_id 가 파트너/게스트인 잔여 (다른 방에 남았을 수 있음)
DELETE FROM message_reads WHERE user_id IN (SELECT id FROM _tu);
DELETE FROM invitations WHERE inviter_id IN (SELECT id FROM _tu) OR invitee_id IN (SELECT id FROM _tu);

-- user_id 참조 부가 테이블 (다른 방·전역에 남은 잔여)
DELETE FROM chat_requests      WHERE requester_id IN (SELECT id FROM _tu) OR target_id IN (SELECT id FROM _tu);
DELETE FROM push_subscriptions WHERE user_id IN (SELECT id FROM _tu);
DELETE FROM push_tokens        WHERE user_id IN (SELECT id FROM _tu);
DELETE FROM user_notifications WHERE user_id IN (SELECT id FROM _tu);
DELETE FROM notice_reads       WHERE user_id IN (SELECT id FROM _tu);
DELETE FROM video_sessions     WHERE user_id IN (SELECT id FROM _tu);
DELETE FROM room_left_history  WHERE user_id IN (SELECT id FROM _tu);
DELETE FROM call_channels      WHERE caller_id IN (SELECT id FROM _tu) OR callee_id IN (SELECT id FROM _tu);

-- ── 5) user 계정 삭제 ───────────────────────────────────────
DELETE FROM users WHERE id IN (SELECT id FROM _tu);

-- ── 6) 빈 파트너/게스트 테넌트 삭제 (소속 user 가 모두 사라진 경우) ──
DELETE FROM tenants t
 WHERE t.id IN (SELECT id FROM _tt)
   AND NOT EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = t.id);

DROP TABLE IF EXISTS _tu;
DROP TABLE IF EXISTS _tr;
DROP TABLE IF EXISTS _tt;

COMMIT;

-- ============================================================
-- 검증 (COMMIT 후)
-- ============================================================
--   SELECT count(*) FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE t.member_type IN ('2','9');  -- 0
--   SELECT count(*) FROM partner_invites;    -- 0
--   SELECT count(*) FROM external_invites;   -- 0
--   SELECT count(*) FROM tenants WHERE member_type IN ('2','9');  -- 0 (빈 테넌트 삭제됨)
--
-- ============================================================
-- 롤백: COMMIT 전이면 ROLLBACK;
--       COMMIT 후면 bk_*_20260624 백업 테이블에서 수동 복원
--       (FK 순서상 tenants → users → rooms → room_members → messages
--        → message_reactions/message_reads/invitations → notes → 관계 순)
-- ============================================================
