-- 파트너 가입자 삭제 SQL
-- 실행: docker exec -i talk-db psql -U talkuser -d talk < delete_partners.sql

-- 1. 삭제 대상 확인 (먼저 이걸 실행해서 대상 확인)
SELECT
  u.id          AS user_id,
  u.email,
  u.username,
  u.created_at,
  t.tenant_id   AS tenant_code,
  t.tenant_name
FROM users u
JOIN tenants t ON t.id = u.tenant_id
WHERE t.member_type = 9
  AND t.tenant_id LIKE 'P-%'
ORDER BY u.created_at DESC;

-- ============================================================
-- 아래는 실제 삭제 (위 조회 결과 확인 후 실행)
-- ============================================================

BEGIN;

-- 2-1. partner_invites 삭제
DELETE FROM partner_invites
WHERE partner_id IN (
  SELECT u.id FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE t.member_type = 9 AND t.tenant_id LIKE 'P-%'
);

-- 2-2. external_invites 삭제
DELETE FROM external_invites
WHERE invitee_email IN (
  SELECT u.email FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE t.member_type = 9 AND t.tenant_id LIKE 'P-%'
);

-- 2-3. room_members 삭제
DELETE FROM room_members
WHERE user_id IN (
  SELECT u.id FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE t.member_type = 9 AND t.tenant_id LIKE 'P-%'
);

-- 2-4. messages 익명화 (채팅 이력 보존)
UPDATE messages
SET sender_id = NULL, sender_name = '(탈퇴한 파트너)'
WHERE sender_id IN (
  SELECT u.id FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE t.member_type = 9 AND t.tenant_id LIKE 'P-%'
);

-- 2-5. users 삭제
DELETE FROM users
WHERE id IN (
  SELECT u.id FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE t.member_type = 9 AND t.tenant_id LIKE 'P-%'
);

-- 2-6. tenants 삭제
DELETE FROM tenants
WHERE member_type = 9 AND tenant_id LIKE 'P-%';

COMMIT;

-- 결과 확인
SELECT COUNT(*) AS remaining_partners
FROM tenants WHERE member_type = 9 AND tenant_id LIKE 'P-%';
