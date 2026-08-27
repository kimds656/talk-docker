-- ================================================================
--  talk — 데이터 전체 초기화
--  ※ 테이블 구조(DDL)는 유지, 데이터(DML)만 삭제
--  실행: psql -U talk -d talk -f reset_data.sql
-- ================================================================

BEGIN;

-- 외래키 제약 순서에 맞춰 삭제 (자식 → 부모 순)
TRUNCATE TABLE invitations          CASCADE;
TRUNCATE TABLE external_invites     CASCADE;
TRUNCATE TABLE notes                CASCADE;
TRUNCATE TABLE messages             CASCADE;
TRUNCATE TABLE room_members         CASCADE;
TRUNCATE TABLE rooms                CASCADE;
TRUNCATE TABLE push_subscriptions   CASCADE;
TRUNCATE TABLE erp_users            CASCADE;
TRUNCATE TABLE users                CASCADE;
TRUNCATE TABLE tenants              CASCADE;

-- SERIAL PK 테이블 → RESTART IDENTITY 적용
TRUNCATE TABLE backup_log           RESTART IDENTITY CASCADE;
TRUNCATE TABLE erp_sync_log         RESTART IDENTITY CASCADE;
TRUNCATE TABLE erp_sync_error_log   RESTART IDENTITY CASCADE;

COMMIT;

-- ================================================================
--  시스템 관리자 테넌트 & 계정 INSERT
--  초기 비밀번호: Admin123!  (최초 로그인 후 반드시 변경)
-- ================================================================

-- ① SYSTEM 테넌트 (member_type=0)
INSERT INTO tenants (tenant_id, tenant_name, is_active, is_external_visible, member_type)
VALUES ('SYSTEM', '시스템관리', TRUE, FALSE, 0)
ON CONFLICT (tenant_id) DO NOTHING;

-- ② GUEST 테넌트 (member_type=9, 비회원 자동 배정)
INSERT INTO tenants (tenant_id, tenant_name, is_active, is_external_visible, member_type)
VALUES ('GUEST', '비회원', TRUE, FALSE, 9)
ON CONFLICT (tenant_id) DO NOTHING;

-- ③ 시스템 관리자 계정
--    이메일: admin@admin.com / 비밀번호: Admin123!
INSERT INTO users (
  tenant_id, username, email, password,
  is_active, is_locked, is_admin, is_approved, approved_at,
  is_erp_member, is_external_visible, member_type
)
SELECT
  t.id,
  '시스템관리자',
  'admin@admin.com',
  '$2b$10$nffvdViO2LDye2em2Wgt1e5TLi06t7plaEArv2yRN/1Ak9Wt4Q.q6',
  TRUE, FALSE, TRUE, TRUE, NOW(),
  TRUE, FALSE, 1
FROM tenants t
WHERE t.tenant_id = 'SYSTEM'
ON CONFLICT (email) DO NOTHING;

-- ================================================================
--  확인
-- ================================================================
SELECT ord, tbl, cnt FROM (
  SELECT  1 ord, 'tenants'            AS tbl, COUNT(*) AS cnt FROM tenants
  UNION ALL
  SELECT  2,     'users',                      COUNT(*)        FROM users
  UNION ALL
  SELECT  3,     'push_subscriptions',          COUNT(*)        FROM push_subscriptions
  UNION ALL
  SELECT  4,     'rooms',                       COUNT(*)        FROM rooms
  UNION ALL
  SELECT  5,     'room_members',                COUNT(*)        FROM room_members
  UNION ALL
  SELECT  6,     'messages',                    COUNT(*)        FROM messages
  UNION ALL
  SELECT  7,     'notes',                       COUNT(*)        FROM notes
  UNION ALL
  SELECT  8,     'invitations',                 COUNT(*)        FROM invitations
  UNION ALL
  SELECT  9,     'erp_users',                   COUNT(*)        FROM erp_users
  UNION ALL
  SELECT 10,     'erp_sync_log',                COUNT(*)        FROM erp_sync_log
  UNION ALL
  SELECT 11,     'erp_sync_error_log',          COUNT(*)        FROM erp_sync_error_log
  UNION ALL
  SELECT 12,     'backup_log',                  COUNT(*)        FROM backup_log
) t ORDER BY ord;