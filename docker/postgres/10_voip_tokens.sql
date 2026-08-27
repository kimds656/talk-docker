-- ================================================================
--  talk — 10_voip_tokens.sql
--  업무: VoIP(PushKit/CallKit) 토큰 관리 — iOS 전화형 통화 수신
--  포함: voip_tokens
--  의존: 01_core.sql (users, set_updated_at)
--  실행: psql 직접 실행 (서버 재시작 불필요)
--        docker exec -i talk-db psql -U talkuser -d talk < 10_voip_tokens.sql
--
--  [신규 2026-06-02] flutter_callkit_incoming 연동
--    - 일반 FCM 토큰(push_tokens)과 별개 — PushKit VoIP 토큰은 다른 토큰 체계
--    - server.js 의 sendCallPush() 가 이 테이블에서 iOS VoIP 토큰을 조회한 뒤
--      APNs(.voip 토픽)로 직접 발송 (FCM 으로는 VoIP 푸시 불가)
--    - 현재 VoIP 토큰 등록은 iOS 전용 (Android 통화 푸시는 push_tokens + FCM data 사용)
-- ================================================================

-- ──────────────────────────────────────────────────────────────
--  1. voip_tokens — iOS PushKit VoIP 토큰 (멀티 디바이스)
--     같은 토큰을 다른 사용자가 받으면 (재로그인 등) UPSERT 로 user_id 갈아끼움
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS voip_tokens (
  id          SERIAL      PRIMARY KEY,
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token       TEXT        NOT NULL UNIQUE,
  platform    TEXT        NOT NULL
              CHECK (platform IN ('ios', 'android')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  voip_tokens          IS 'VoIP(PushKit/CallKit) 토큰 — iOS 전화형 통화 수신';
COMMENT ON COLUMN voip_tokens.token    IS 'iOS PushKit VoIP 토큰 (일반 FCM 토큰과 별개)';
COMMENT ON COLUMN voip_tokens.platform IS 'ios / android (현재 VoIP 푸시는 iOS 전용)';

CREATE INDEX IF NOT EXISTS idx_voip_tokens_user_id ON voip_tokens(user_id);

-- ──────────────────────────────────────────────────────────────
--  2. updated_at 트리거 (01_core.sql 의 set_updated_at 재사용)
-- ──────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS trg_voip_tokens_updated_at ON voip_tokens;
CREATE TRIGGER trg_voip_tokens_updated_at
  BEFORE UPDATE ON voip_tokens
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── 적용 결과 출력 ───────────────────────────────────────────
SELECT
  '10_voip_tokens.sql 적용 완료' AS message,
  (SELECT COUNT(*) FROM voip_tokens) AS voip_token_count;
