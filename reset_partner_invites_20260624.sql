-- ============================================================
-- 파트너 + 비회원(게스트) 초대 정보 초기화 (2026-06-24)
--   범위:
--     1) partner_invites           전체 (파트너·게스트 공통 초대관계 테이블)
--     2) contact_requests          파트너(2)/게스트(9) 관련 행만 (ERP↔ERP 보존)
--     3) external_invites          전체 (가입 전 이메일 초대 — 파트너/게스트 전용)
--   방식: 데이터만 삭제 (테이블/제약/인덱스 유지)
--
--   ※ contact_requests 는 ERP↔ERP 일반 관계도 포함하므로,
--     "한쪽이라도 member_type IN (2,9)" 인 행만 선별 삭제.
--
-- 실행: docker exec -i talk-db psql -U talkuser -d <db> < 이파일
-- ============================================================

BEGIN;

-- 0) 백업 (롤백 대비)
CREATE TABLE IF NOT EXISTS partner_invites_reset_backup_20260624 AS
  SELECT * FROM partner_invites;

CREATE TABLE IF NOT EXISTS contact_requests_reset_backup_20260624 AS
  SELECT cr.* FROM contact_requests cr
  WHERE EXISTS (
    SELECT 1 FROM users u JOIN tenants t ON t.id = u.tenant_id
     WHERE u.id IN (cr.from_user_id, cr.to_user_id) AND t.member_type IN (2, 9)
  );

CREATE TABLE IF NOT EXISTS external_invites_reset_backup_20260624 AS
  SELECT * FROM external_invites;

-- 1) 삭제 대상 건수 확인용 (참고 — 실제 삭제 전 확인 가능)
--    SELECT count(*) FROM partner_invites;
--    SELECT count(*) FROM external_invites;
--    SELECT count(*) FROM contact_requests cr
--      WHERE EXISTS (SELECT 1 FROM users u JOIN tenants t ON t.id=u.tenant_id
--                     WHERE u.id IN (cr.from_user_id, cr.to_user_id) AND t.member_type IN (2,9));

-- 2) 파트너/게스트 관련 contact_requests 삭제 (양쪽 중 하나라도 member_type IN (2,9))
DELETE FROM contact_requests cr
 WHERE EXISTS (
   SELECT 1 FROM users u JOIN tenants t ON t.id = u.tenant_id
    WHERE u.id IN (cr.from_user_id, cr.to_user_id) AND t.member_type IN (2, 9)
 );

-- 3) partner_invites 전체 삭제 (파트너·게스트 공통 초대관계)
DELETE FROM partner_invites;

-- 4) external_invites 전체 삭제 (가입 전 이메일 초대 — 파트너/게스트 전용)
DELETE FROM external_invites;

COMMIT;

-- ============================================================
-- 검증 (COMMIT 후)
-- ============================================================
--   SELECT count(*) FROM partner_invites;     -- 0
--   SELECT count(*) FROM external_invites;     -- 0
--   SELECT count(*) FROM contact_requests cr   -- 0 (파트너/게스트 관련)
--     WHERE EXISTS (SELECT 1 FROM users u JOIN tenants t ON t.id=u.tenant_id
--                    WHERE u.id IN (cr.from_user_id, cr.to_user_id) AND t.member_type IN (2,9));
--
-- ============================================================
-- 롤백 (필요 시 — COMMIT 후면 백업에서 복원)
-- ============================================================
--   BEGIN;
--   INSERT INTO partner_invites SELECT * FROM partner_invites_reset_backup_20260624;
--   INSERT INTO external_invites SELECT * FROM external_invites_reset_backup_20260624;
--   INSERT INTO contact_requests SELECT * FROM contact_requests_reset_backup_20260624
--     ON CONFLICT (from_user_id, to_user_id) DO NOTHING;
--   COMMIT;
-- ============================================================
