-- ============================================================
-- partner_invites 접근 정책 마이그레이션 (2026-06-24)
--   목적: 파트너가 "초청 테넌트 전체"가 아닌 "실제 초대한 멤버"만 조회.
--   변경: 유니크 키 (partner_id, tenant_id) → (partner_id, inviter_id)
--         → 한 파트너가 여러 멤버에게 초대받은 관계를 모두 보존(다대다).
--
--   실제 테이블 기준:
--     기존 제약: partner_invites_partner_id_tenant_id_key UNIQUE (partner_id, tenant_id)
--     inviter_id: NOT NULL (정리 불필요)
--     idx_partner_invites_partner 이미 존재 (조회 인덱스 추가 불필요)
--
-- 실행: docker exec -i talk-db psql -U talkuser -d <db> < 이파일
-- ============================================================

BEGIN;

-- 1) 백업 (롤백 대비)
CREATE TABLE IF NOT EXISTS partner_invites_backup_20260624 AS
  SELECT * FROM partner_invites;

-- 2) 기존 (partner_id, tenant_id) 유니크 제약 제거
ALTER TABLE public.partner_invites
  DROP CONSTRAINT IF EXISTS partner_invites_partner_id_tenant_id_key;

-- 3) 새 (partner_id, inviter_id) 유니크 제약 추가
--    동일 (partner, inviter) 중복 방지. 여러 초대자 관계는 각각 별도 행으로 보존.
--    ON CONFLICT 발생 가능성 대비: 혹시 모를 기존 중복은 없음(이전 키가 더 강했음).
ALTER TABLE public.partner_invites
  ADD CONSTRAINT partner_invites_partner_id_inviter_id_key
  UNIQUE (partner_id, inviter_id);

COMMIT;

-- ============================================================
-- 검증 (COMMIT 후 실행)
-- ============================================================
-- 신규 제약 확인:
--   SELECT conname FROM pg_constraint
--    WHERE conrelid = 'partner_invites'::regclass AND contype='u';
--   → partner_invites_partner_id_inviter_id_key 가 보여야 함
--
-- 파트너별 초대자 수 (다대다 정상 동작 확인):
--   SELECT partner_id, count(*) AS inviter_cnt
--     FROM partner_invites GROUP BY partner_id ORDER BY inviter_cnt DESC;
--
-- ============================================================
-- 롤백 (필요 시)
-- ============================================================
--   BEGIN;
--   ALTER TABLE public.partner_invites
--     DROP CONSTRAINT IF EXISTS partner_invites_partner_id_inviter_id_key;
--   ALTER TABLE public.partner_invites
--     ADD CONSTRAINT partner_invites_partner_id_tenant_id_key
--     UNIQUE (partner_id, tenant_id);
--   COMMIT;
-- ============================================================
