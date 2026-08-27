-- ================================================================
--  assetTalk — 04_membership.sql
--  업무: 조직 관리 · 차단
--  포함: org_member_requests, user_blocks
--  의존: 01_core.sql (tenants, users)
--
--  [v3 2026-04-28] 일반회원 자가가입 체계 제거
--    - member_applications 테이블 제거 (일반회원 가입 신청)
--    - 사용자 유형 단순화: 1=ERP / 2=파트너 / 9=1회성
--    - 외부 사용자는 ERP사 직원의 초대(/api/external-invite)로만 가입 가능
-- ================================================================

-- ──────────────────────────────────────────────────────────────
--  [제거] member_applications — 일반회원 자가가입 신청
--    (v3에서 일반회원 체계 폐지로 삭제됨)
--    파트너는 external_invites 통한 초대만 허용
--    1회성 게스트는 external_invites guest 링크만 허용
-- ──────────────────────────────────────────────────────────────

-- ──────────────────────────────────────────────────────────────
--  1. 조직 내 사용자 추가 신청
--     ERP 회원사 내부에서 새 사용자 추가 (관리자 승인 필요)
--     신청자(is_primary=TRUE) → 관리자 승인 → users 신규 생성
--     status: pending=대기 / approved=승인 / rejected=반려
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS org_member_requests (
  id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  requested_by  UUID         NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  username      TEXT  NOT NULL,
  email         TEXT NOT NULL,
  status        TEXT  NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','approved','rejected')),
  reviewed_by   UUID         REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at   TIMESTAMPTZ,
  reject_reason TEXT,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  org_member_requests              IS 'ERP 회원사 내부 사용자 추가 신청';
COMMENT ON COLUMN org_member_requests.requested_by IS '신청자 (is_primary=TRUE 유저만 가능)';
COMMENT ON COLUMN org_member_requests.status       IS 'pending=대기 / approved=승인 / rejected=반려';

CREATE INDEX IF NOT EXISTS idx_org_requests_tenant ON org_member_requests(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_org_requests_email  ON org_member_requests(email);

CREATE OR REPLACE TRIGGER trg_org_requests_updated_at
  BEFORE UPDATE ON org_member_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ──────────────────────────────────────────────────────────────
--  2. 사용자 차단
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_blocks (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  blocker_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (blocker_id, blocked_id)
);

COMMENT ON TABLE  user_blocks            IS '사용자 차단 목록';
COMMENT ON COLUMN user_blocks.blocker_id IS '차단한 사람';
COMMENT ON COLUMN user_blocks.blocked_id IS '차단당한 사람';

CREATE INDEX IF NOT EXISTS idx_user_blocks_blocker ON user_blocks(blocker_id);
CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked ON user_blocks(blocked_id);

-- ──────────────────────────────────────────────────────────────
--  3. v3 마이그레이션 — 기존 시스템에서 업그레이드 시 적용
--     (신규 설치 시에는 실행되어도 영향 없음 — DO 블록은 안전 처리)
-- ──────────────────────────────────────────────────────────────

-- 3-1. 기존 member_applications 테이블이 있다면 archive 후 삭제
--      (운영 데이터 보존이 필요하면 백업 후 DROP 실행)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_name = 'member_applications') THEN
    -- 안전을 위해 archive 테이블로 이동 (수동 백업 후 삭제 권장)
    -- ALTER TABLE member_applications RENAME TO member_applications_archive_v2;
    RAISE NOTICE '[04_membership v3] member_applications 테이블 존재 — 수동 백업/삭제 필요';
    RAISE NOTICE '  운영 데이터 보존 시: ALTER TABLE member_applications RENAME TO member_applications_archive_v2;';
    RAISE NOTICE '  또는 즉시 삭제:    DROP TABLE member_applications CASCADE;';
  END IF;
END $$;

-- 3-2. 기존 일반회원 테넌트 (tenant_type=2 또는 3) 처리
--      v2 코드에서:
--        tenant_type=2 = 일반회원사
--        tenant_type=3 = 일반회원 개인
--      v3 에서:
--        tenant_type=2 = 파트너 회원사 (의미 변경)
--        tenant_type=3 = 제거됨
--
--      운영 데이터에 일반회원이 존재하는 경우 수동 검토 필요.
DO $$
DECLARE
  v_count INT;
BEGIN
  -- tenant_type=3 (일반회원 개인) 존재 여부 확인
  SELECT COUNT(*) INTO v_count FROM tenants WHERE tenant_type = 3;
  IF v_count > 0 THEN
    RAISE NOTICE '[04_membership v3] tenant_type=3 (일반회원) % 건 발견', v_count;
    RAISE NOTICE '  → 수동 처리 필요: 사용자 비활성화 또는 파트너로 이전';
    RAISE NOTICE '  예) UPDATE users SET is_active=FALSE WHERE tenant_id IN';
    RAISE NOTICE '       (SELECT id FROM tenants WHERE tenant_type=3);';
  END IF;

  -- 임시 테넌트 (G-PENDING-*) 정리
  SELECT COUNT(*) INTO v_count FROM tenants WHERE tenant_id LIKE 'G-PENDING-%';
  IF v_count > 0 THEN
    RAISE NOTICE '[04_membership v3] G-PENDING-* 임시 테넌트 % 건 발견 — 수동 정리 권장', v_count;
    RAISE NOTICE '  DELETE FROM tenants WHERE tenant_id LIKE ''G-PENDING-%%'';';
  END IF;
END $$;

-- 3-3. 기존 파트너 (member_type=9 + partner_invites 등록) 를 member_type=2 로 이전
--      v2: 파트너도 1회성도 모두 member_type=9 였음
--      v3: 파트너는 2, 1회성은 9 로 분리
--
--      partner_invites 에 등록된 사용자의 tenant 를 tenant_type=2 (파트너) 로 변경
--      → sync_tenant_member_type 트리거가 자동으로 member_type=2 갱신
DO $$
DECLARE
  v_count INT;
BEGIN
  UPDATE tenants
     SET tenant_type = 2
   WHERE tenant_type = 9
     AND id IN (
       SELECT DISTINCT u.tenant_id
         FROM users u
         JOIN partner_invites pi ON pi.partner_id = u.id
     );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count > 0 THEN
    RAISE NOTICE '[04_membership v3] 파트너 테넌트 % 건을 tenant_type=2 로 마이그레이션', v_count;
  END IF;
END $$;
