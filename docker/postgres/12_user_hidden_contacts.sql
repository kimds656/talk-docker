-- ================================================================
--  talk — 12_user_hidden_contacts.sql
--  업무: 주소록 숨김(소프트 삭제) — KakaoTalk 식 단방향 hide
--  포함: user_hidden_contacts
--  의존: 01_core.sql (users)
--  실행: psql 직접 실행 (서버 재시작 불필요)
--        docker exec -i talk-db psql -U talkuser -d talk < 12_user_hidden_contacts.sql
--
--  [신규 2026-06-17] 주소록 삭제 기능
--    - "내 주소록에서 삭제" = 상대방 주소록·대화방에는 영향 없는 단방향 숨김
--    - contact_requests / room_members 는 건드리지 않음 (대화방 유지)
--    - server.js GET /api/users 가 이 테이블의 대상을 주소록 응답에서 제외
--    - DELETE /api/contacts/:id  → INSERT (숨김)
--      POST   /api/contacts/:id/restore → DELETE (복구)
-- ================================================================

-- ──────────────────────────────────────────────────────────────
--  1. user_hidden_contacts — 내가(user_id) 숨긴 연락처(hidden_user_id)
--     UNIQUE 로 중복 방지, 양쪽 user 삭제 시 CASCADE
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_hidden_contacts (
  id             SERIAL      PRIMARY KEY,
  user_id        UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hidden_user_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, hidden_user_id)
);

COMMENT ON TABLE  user_hidden_contacts                IS '주소록 숨김(소프트 삭제) — 단방향, 대화방/상대방 영향 없음';
COMMENT ON COLUMN user_hidden_contacts.user_id        IS '숨긴 주체(나)';
COMMENT ON COLUMN user_hidden_contacts.hidden_user_id IS '숨겨진 대상(상대)';

CREATE INDEX IF NOT EXISTS idx_user_hidden_contacts_user ON user_hidden_contacts(user_id);

-- ── 적용 결과 출력 ───────────────────────────────────────────
SELECT
  '12_user_hidden_contacts.sql 적용 완료' AS message,
  (SELECT COUNT(*) FROM user_hidden_contacts) AS hidden_count;
