-- ================================================================
--  talk — 08_push_native.sql
--  업무: 네이티브 푸시 알림 (FCM/APNs 토큰 관리)
--  포함: push_tokens
--  의존: 01_core.sql (users)
--  실행: psql 직접 실행 (서버 재시작 불필요)
--        docker exec -i talk-db psql -U postgres -d talk < 08_push_native.sql
--
--  [신규 2026-05-06] FCM 단일 채널로 Android·iOS 푸시 통합
--    - 기존 push_subscriptions(브라우저 Web Push) 그대로 유지
--    - 본 테이블은 Capacitor 앱 + Flutter 네이티브 앱의 FCM 토큰 전용
--    - sendPush(userId, payload) 가 양쪽에 병렬 발송
-- ================================================================

-- ──────────────────────────────────────────────────────────────
--  1. push_tokens — FCM/APNs 네이티브 푸시 토큰
--     한 사용자가 여러 기기 사용 가능 (UUID + 토큰별 row)
--     같은 토큰을 다른 사용자가 받으면 (재로그인 등) UPSERT 로 user_id 갈아끼움
--     platform: 'ios' / 'android' / 'web' (Capacitor 웹뷰는 web 으로 표시)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS push_tokens (
  id          SERIAL      PRIMARY KEY,
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token       TEXT        NOT NULL UNIQUE,
  platform    TEXT        NOT NULL
              CHECK (platform IN ('ios', 'android', 'web')),
  device_info JSONB,                                       -- 모델명·OS버전 등 (디버깅용, 선택)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  push_tokens             IS 'FCM/APNs 네이티브 푸시 토큰 (멀티 디바이스)';
COMMENT ON COLUMN push_tokens.token       IS 'FCM 등록 토큰 (refresh 시 변경됨)';
COMMENT ON COLUMN push_tokens.platform    IS 'ios / android / web (Capacitor 웹뷰는 web)';
COMMENT ON COLUMN push_tokens.device_info IS '기기 모델·OS 버전 등 디버깅용 메타데이터';

CREATE INDEX IF NOT EXISTS idx_push_tokens_user_id  ON push_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_push_tokens_platform ON push_tokens(platform);

-- ──────────────────────────────────────────────────────────────
--  2. updated_at 트리거 (01_core.sql 의 set_updated_at 재사용)
-- ──────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS trg_push_tokens_updated_at ON push_tokens;
CREATE TRIGGER trg_push_tokens_updated_at
  BEFORE UPDATE ON push_tokens
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();



ALTER TABLE push_tokens DROP CONSTRAINT IF EXISTS push_tokens_platform_check;
ALTER TABLE push_tokens ADD CONSTRAINT push_tokens_platform_check
  CHECK (platform IN ('ios', 'android', 'web', 'ios_voip'));

  
-- ── 적용 결과 출력 ───────────────────────────────────────────
SELECT
  '08_push_native.sql 적용 완료' AS message,
  (SELECT COUNT(*) FROM push_tokens) AS push_token_count;
