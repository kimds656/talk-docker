-- ================================================================
--  assetTalk — 03_memo.sql
--  업무: 메모 도메인 (개인 메모 · 태그 · 첨부파일)
--  포함: memo_tags, memos, memo_tag_map, memo_attachments
--  의존: 01_core.sql (users)
-- ================================================================

-- ──────────────────────────────────────────────────────────────
--  1. 메모 태그
--     사용자가 직접 생성 · 메모에 자유롭게 붙임
--     color: blue | green | amber | red | purple
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS memo_tags (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  color      TEXT NOT NULL DEFAULT 'blue',
  sort_order INT         NOT NULL DEFAULT 0,   -- 드래그 정렬 순서
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, name)
);

COMMENT ON TABLE  memo_tags       IS '사용자별 메모 태그';
COMMENT ON COLUMN memo_tags.color      IS '태그 색상: blue | green | amber | red | purple';
COMMENT ON COLUMN memo_tags.sort_order IS '드래그 정렬 순서 (0=기본)';

CREATE INDEX IF NOT EXISTS idx_memo_tags_user ON memo_tags(user_id);

-- ──────────────────────────────────────────────────────────────
--  2. 메모 본문
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS memos (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        TEXT NOT NULL DEFAULT '제목 없음',
  content      TEXT         NOT NULL DEFAULT '',
  -- 상태
  is_pinned    BOOLEAN      NOT NULL DEFAULT FALSE,   -- 목록 상단 고정
  is_starred   BOOLEAN      NOT NULL DEFAULT FALSE,   -- 중요 즐겨찾기
  is_locked    BOOLEAN      NOT NULL DEFAULT FALSE,   -- PIN 잠금
  lock_pin     TEXT,                          -- bcrypt 해시 (is_locked=TRUE 시)
  is_deleted   BOOLEAN      NOT NULL DEFAULT FALSE,   -- 소프트 삭제 (휴지통)
  -- 정렬
  sort_order   INT          NOT NULL DEFAULT 0,       -- 수동 드래그 순서
  -- 타임스탬프
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  deleted_at   TIMESTAMPTZ                            -- 소프트 삭제 시각
);

COMMENT ON TABLE  memos            IS '사용자 개인 메모';
COMMENT ON COLUMN memos.is_pinned  IS '목록 상단 고정 여부';
COMMENT ON COLUMN memos.is_starred IS '즐겨찾기(중요 표시) 여부';
COMMENT ON COLUMN memos.is_locked  IS '잠금(PIN 보호) 여부';
COMMENT ON COLUMN memos.lock_pin   IS '잠금 PIN — bcrypt 해시로 저장';
COMMENT ON COLUMN memos.is_deleted IS '휴지통(소프트 삭제) — TRUE면 목록에서 숨김';
COMMENT ON COLUMN memos.sort_order IS '수동 드래그 정렬 순서';

CREATE INDEX IF NOT EXISTS idx_memos_user        ON memos(user_id, is_deleted, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_memos_user_pinned ON memos(user_id, is_pinned) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_memos_deleted     ON memos(user_id, is_deleted, deleted_at DESC);

-- ──────────────────────────────────────────────────────────────
--  3. 메모 ↔ 태그 매핑 (N:M)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS memo_tag_map (
  memo_id UUID NOT NULL REFERENCES memos(id)     ON DELETE CASCADE,
  tag_id  UUID NOT NULL REFERENCES memo_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (memo_id, tag_id)
);

COMMENT ON TABLE memo_tag_map IS '메모 ↔ 태그 N:M 매핑';

CREATE INDEX IF NOT EXISTS idx_memo_tag_map_tag ON memo_tag_map(tag_id);

-- ──────────────────────────────────────────────────────────────
--  4. 메모 첨부파일
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS memo_attachments (
  id         UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  memo_id    UUID         NOT NULL REFERENCES memos(id) ON DELETE CASCADE,
  file_name  TEXT NOT NULL,
  file_size  BIGINT       NOT NULL DEFAULT 0,
  file_url   TEXT NOT NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE memo_attachments IS '메모 첨부파일';

CREATE INDEX IF NOT EXISTS idx_memo_attachments_memo ON memo_attachments(memo_id);

-- ──────────────────────────────────────────────────────────────
--  5. updated_at 트리거
-- ──────────────────────────────────────────────────────────────
CREATE OR REPLACE TRIGGER trg_memos_updated_at
  BEFORE UPDATE ON memos
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();