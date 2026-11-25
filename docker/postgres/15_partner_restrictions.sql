-- ================================================================
--  talk — 15_partner_restrictions.sql
--  업무: 협력사(파트너·비회원) 연결 해제 시 기존 대화방 사용 제한 + 비회원 사용 기한
--  포함: room_restrictions, users.access_expires_at
--  의존: 13_tenant_admin.sql
--  실행: docker exec -i talk-db psql -U talkuser -d talk < 15_partner_restrictions.sql
--  ※ server/lib/tenant-partners.js 가 기동 시 동일 DDL 을 IF NOT EXISTS 로 자동 적용한다.
--
--  [NEW 2026-11-24]
--   - 고객사 담당자가 협력사/파트너/비회원 연결을 해제하면, 그 외부인과 우리 직원이 함께 있는 방을 제한한다.
--       1:1 방  : scope='room' — 방 전체 입력 불가(양쪽 모두)
--       그룹방  : scope='user' — 해당 외부인만 입력 불가(다른 회사 참여자 대화는 유지)
--     방·메시지는 삭제하지 않는다. 말풍선 영역에 시스템 메시지로 안내.
--   - 시스템 관리자가 허용(제한 해제 + 연결 복원) / 다시 제한 할 수 있다. 해제는 released_at 기록(이력 보존).
--   - 비회원(member_type=9) 사용 기한: 링크 유효시간만큼(입장 시점부터). 지나면 로그인·화면·전송 불가.
--     NULL = 기록 없음(이 기능 이전 가입자) → 제한하지 않음.
-- ================================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS access_expires_at TIMESTAMPTZ;
COMMENT ON COLUMN users.access_expires_at IS '비회원(member_type=9) 사용 기한. 지나면 접속 불가. NULL=제한 없음(기존 가입자)';

CREATE TABLE IF NOT EXISTS room_restrictions (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id            UUID        NOT NULL REFERENCES rooms(id)   ON DELETE CASCADE,
  tenant_id          UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,  -- 연결을 해제한 고객사
  external_user_id   UUID        NOT NULL REFERENCES users(id)   ON DELETE CASCADE,  -- 해제된 협력사/파트너/비회원
  scope              TEXT        NOT NULL CHECK (scope IN ('room','user')),
  partner_inviter_id UUID        REFERENCES users(id) ON DELETE SET NULL,           -- 허용 시 연결 복원용(원래 초대 직원)
  reason             TEXT,
  created_by         UUID        REFERENCES users(id) ON DELETE SET NULL,
  created_kind       TEXT        NOT NULL DEFAULT 'tenant_admin' CHECK (created_kind IN ('tenant_admin','system_admin')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  released_at        TIMESTAMPTZ,
  released_by        UUID        REFERENCES users(id) ON DELETE SET NULL,
  release_note       TEXT
);
COMMENT ON TABLE room_restrictions IS '협력 관계 해제에 따른 대화방 사용 제한 — room=방 전체, user=해당 외부인만. 해제 시 released_at';

CREATE UNIQUE INDEX IF NOT EXISTS room_restrictions_active_uk
  ON room_restrictions(room_id, external_user_id) WHERE released_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_room_restr_room   ON room_restrictions(room_id) WHERE released_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_room_restr_tenant ON room_restrictions(tenant_id, external_user_id);

SELECT '15_partner_restrictions.sql 적용 완료' AS message;
