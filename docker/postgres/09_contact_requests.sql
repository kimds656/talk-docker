-- =========================================================================
--  09_contact_requests.sql
--  ERP 회원 초대 (친구요청 → 수락) 신규 도메인
--
--  변경 모델:
--    기존 — 협업 정책상 보이는 모든 사용자가 자동으로 주소록에 노출
--    신규 — 같은 테넌트 + 양쪽 수락된 외부 테넌트 사용자만 노출
--
--  자동 마이그레이션:
--    기존 1:1 채팅 또는 그룹채팅을 같이 한 다른 테넌트 사용자
--    → contact_requests(status='accepted') 자동 생성 (양방향)
--
--  버전: v1 (초기)
--  생성: 2026-05-06
-- =========================================================================

-- ── 1. 테이블 ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS contact_requests (
  id            BIGSERIAL                 PRIMARY KEY,
  from_user_id  UUID                      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id    UUID                      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        TEXT                      NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
  message       TEXT,                     -- 초대 메시지 (선택)
  created_at    TIMESTAMPTZ               NOT NULL DEFAULT now(),
  responded_at  TIMESTAMPTZ,              -- 수락/거절 시각
  CONSTRAINT contact_requests_no_self  CHECK (from_user_id <> to_user_id),
  CONSTRAINT contact_requests_unique   UNIQUE (from_user_id, to_user_id)
);

COMMENT ON TABLE  contact_requests              IS '친구요청 (ERP 회원 초대) — 다른 테넌트 사용자와의 연락처 관계';
COMMENT ON COLUMN contact_requests.from_user_id IS '초대 발신자';
COMMENT ON COLUMN contact_requests.to_user_id   IS '초대 수신자';
COMMENT ON COLUMN contact_requests.status       IS 'pending(대기) | accepted(수락) | rejected(거절) | cancelled(발신자 취소)';
COMMENT ON COLUMN contact_requests.message      IS '초대 시 첨부 메시지 (선택)';
COMMENT ON COLUMN contact_requests.responded_at IS '수신자가 수락/거절한 시각';

-- ── 2. 인덱스 ──────────────────────────────────────────────────────────────
-- 발신자/수신자 + 상태 기준 빠른 조회 (주소록·알림 패널·취소 등)
CREATE INDEX IF NOT EXISTS idx_contact_req_from
  ON contact_requests(from_user_id, status);
CREATE INDEX IF NOT EXISTS idx_contact_req_to
  ON contact_requests(to_user_id, status);
-- 시간순 알림 정렬
CREATE INDEX IF NOT EXISTS idx_contact_req_created
  ON contact_requests(created_at DESC);

-- ── 3. 트리거 — responded_at 자동 갱신 ─────────────────────────────────────
CREATE OR REPLACE FUNCTION trg_contact_req_responded()
RETURNS TRIGGER AS $$
BEGIN
  -- pending → accepted/rejected/cancelled 전환 시 응답 시각 기록
  IF NEW.status IN ('accepted', 'rejected', 'cancelled')
     AND (OLD.status = 'pending' OR OLD.status IS NULL)
  THEN
    NEW.responded_at := now();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS contact_req_responded_trg ON contact_requests;
CREATE TRIGGER contact_req_responded_trg
  BEFORE UPDATE ON contact_requests
  FOR EACH ROW
  EXECUTE FUNCTION trg_contact_req_responded();

-- ── 4. 자동 마이그레이션 — 기존 채팅 관계 → accepted ───────────────────────
--   1:1 채팅: rooms.type='direct' 의 양쪽 멤버
--   그룹 채팅: room_members 테이블에서 같은 방을 공유하고
--             테넌트가 다른 사용자 쌍
--   (양방향 INSERT — A→B, B→A 둘 다 accepted)
DO $$
DECLARE
  v_count_direct  INTEGER := 0;
  v_count_group   INTEGER := 0;
  v_total         INTEGER := 0;
BEGIN
  -- 1:1 채팅 관계
  WITH pairs AS (
    SELECT DISTINCT
           rm1.user_id AS u1,
           rm2.user_id AS u2
      FROM rooms r
      JOIN room_members rm1 ON rm1.room_id = r.id
      JOIN room_members rm2 ON rm2.room_id = r.id AND rm2.user_id <> rm1.user_id
      JOIN users u1         ON u1.id = rm1.user_id
      JOIN users u2         ON u2.id = rm2.user_id
     WHERE r.type = 'direct'
       AND u1.tenant_id <> u2.tenant_id        -- 다른 테넌트만 (같은 테넌트는 자동승인)
  ),
  inserted AS (
    INSERT INTO contact_requests (from_user_id, to_user_id, status, responded_at)
    SELECT u1, u2, 'accepted', now() FROM pairs
    ON CONFLICT (from_user_id, to_user_id) DO NOTHING
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_count_direct FROM inserted;

  -- 그룹 채팅 관계 (같은 그룹방을 공유하는 다른 테넌트 멤버 쌍)
  WITH pairs AS (
    SELECT DISTINCT
           rm1.user_id AS u1,
           rm2.user_id AS u2
      FROM rooms r
      JOIN room_members rm1 ON rm1.room_id = r.id
      JOIN room_members rm2 ON rm2.room_id = r.id AND rm2.user_id <> rm1.user_id
      JOIN users u1         ON u1.id = rm1.user_id
      JOIN users u2         ON u2.id = rm2.user_id
     WHERE r.type = 'group'
       AND u1.tenant_id <> u2.tenant_id
  ),
  inserted AS (
    INSERT INTO contact_requests (from_user_id, to_user_id, status, responded_at)
    SELECT u1, u2, 'accepted', now() FROM pairs
    ON CONFLICT (from_user_id, to_user_id) DO NOTHING
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_count_group FROM inserted;

  v_total := v_count_direct + v_count_group;

  RAISE NOTICE '[09_contact_requests] migration: direct=%, group=%, total=%',
    v_count_direct, v_count_group, v_total;
END
$$ LANGUAGE plpgsql;

-- ── 5. 검증 쿼리 (참고용 주석) ─────────────────────────────────────────────
-- 적용 결과 확인:
--   SELECT status, COUNT(*) FROM contact_requests GROUP BY status;
-- 초대 관계 확인:
--   SELECT cr.id, u1.username AS from_user, t1.tenant_name AS from_tenant,
--          u2.username AS to_user,   t2.tenant_name AS to_tenant,
--          cr.status, cr.created_at
--     FROM contact_requests cr
--     JOIN users u1   ON u1.id = cr.from_user_id
--     JOIN tenants t1 ON t1.id = u1.tenant_id
--     JOIN users u2   ON u2.id = cr.to_user_id
--     JOIN tenants t2 ON t2.id = u2.tenant_id
--    ORDER BY cr.created_at DESC LIMIT 30;
