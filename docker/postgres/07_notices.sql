-- ================================================================
--  assetTalk — 07_notices.sql
--  업무: 공지사항 도메인 (시스템 공지 · 사용자별 읽음 표시)
--  포함: notices, notice_reads
--  의존: 01_core.sql (users, tenants, set_updated_at)
-- ================================================================

-- ──────────────────────────────────────────────────────────────
--  1. notices — 공지사항 본문
--     scope: all=전체사용자 / tenant=특정 회원사 / erp=ERP회원만
--     priority: 0=일반 / 1=중요 / 2=긴급
--     start_at / end_at: NULL=즉시/무기한
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notices (
  id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  title           TEXT         NOT NULL,
  content         TEXT         NOT NULL,
  is_active       BOOLEAN      NOT NULL DEFAULT TRUE,           -- 게시중 여부
  is_pinned       BOOLEAN      NOT NULL DEFAULT FALSE,          -- 상단 고정
  priority        INT          NOT NULL DEFAULT 0
                  CHECK (priority IN (0, 1, 2)),
  author_id       UUID         REFERENCES users(id)   ON DELETE SET NULL,
  author_name     TEXT,                                         -- 캐시 (작성자 삭제 시에도 표시)
  scope           TEXT         NOT NULL DEFAULT 'all'
                  CHECK (scope IN ('all', 'tenant', 'erp')),
  scope_tenant_id UUID         REFERENCES tenants(id) ON DELETE CASCADE,
  view_count      INT          NOT NULL DEFAULT 0,
  start_at        TIMESTAMPTZ,                                  -- 게시 시작 (NULL=즉시)
  end_at          TIMESTAMPTZ,                                  -- 게시 종료 (NULL=무기한)
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  notices                  IS '시스템 공지사항';
COMMENT ON COLUMN notices.is_active        IS '게시중=TRUE / 중지=FALSE';
COMMENT ON COLUMN notices.is_pinned        IS '목록 상단 고정 여부';
COMMENT ON COLUMN notices.priority         IS '0=일반 / 1=중요 / 2=긴급';
COMMENT ON COLUMN notices.author_name      IS '작성자명 캐시 (users 삭제 시에도 표시 유지)';
COMMENT ON COLUMN notices.scope            IS '대상: all=전체 / tenant=특정 회원사 / erp=ERP회원만';
COMMENT ON COLUMN notices.scope_tenant_id  IS 'scope=tenant 일 때 대상 테넌트 (그 외 NULL)';
COMMENT ON COLUMN notices.start_at         IS '게시 시작 시각 (NULL=즉시)';
COMMENT ON COLUMN notices.end_at           IS '게시 종료 시각 (NULL=무기한)';

CREATE INDEX IF NOT EXISTS idx_notices_active ON notices(is_active, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notices_scope  ON notices(scope, scope_tenant_id);
CREATE INDEX IF NOT EXISTS idx_notices_period ON notices(start_at, end_at);
CREATE INDEX IF NOT EXISTS idx_notices_pinned ON notices(is_pinned, created_at DESC) WHERE is_active = TRUE;

-- updated_at 트리거 (재실행 안전)
DROP TRIGGER IF EXISTS trg_notices_updated_at ON notices;
CREATE TRIGGER trg_notices_updated_at
  BEFORE UPDATE ON notices
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ──────────────────────────────────────────────────────────────
--  2. notice_reads — 사용자별 읽음 표시 (배지 카운트용)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notice_reads (
  user_id   UUID        NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  notice_id UUID        NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
  read_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, notice_id)
);

COMMENT ON TABLE notice_reads IS '사용자별 공지 읽음 표시';

CREATE INDEX IF NOT EXISTS idx_notice_reads_user ON notice_reads(user_id);

-- ──────────────────────────────────────────────────────────────
--  3. 샘플 공지 (선택) — 처음 적용 시 1건 자동 등록
-- ──────────────────────────────────────────────────────────────
INSERT INTO notices (title, content, is_active, author_name, scope)
SELECT 'assetTalk 서비스 오픈',
       E'안녕하세요. assetTalk 서비스가 정식 오픈되었습니다.\n\n— 1:1 채팅, 그룹 채팅, 쪽지, 영상강의 모두 지원합니다.\n— 문의는 더보기 → 도움말 메뉴를 참고하세요.',
       TRUE, '시스템관리자', 'all'
WHERE NOT EXISTS (SELECT 1 FROM notices);

-- ── 적용 결과 출력 ───────────────────────────────────────────
SELECT
  '07_notices.sql 적용 완료' AS message,
  (SELECT COUNT(*) FROM notices) AS notice_count,
  (SELECT COUNT(*) FROM notice_reads) AS read_count;
