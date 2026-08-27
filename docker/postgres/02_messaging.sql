-- ================================================================
--  talk — 02_messaging.sql
--  업무: 메신저 도메인 (채팅 · 쪽지 · 초대 · 알림 · 녹취 · 파트너)
--  포함:
--    채팅  : rooms, room_members, messages, message_reactions, chat_requests
--    이력  : room_left_history, message_reads
--    쪽지  : notes
--    초대  : invitations, external_invites, partner_invites
--    알림  : alimtalk_templates, alimtalk_schedules
--            notification_logs, user_notifications
--    영상  : video_sessions, recordings
--            recording_access_log, rec_share_tokens
--    기타  : backup_log
--    인증  : email_verifications
--  의존: 01_core.sql (tenants, users, user_favorites)
--  수정: 2026-04-27 (v2)
--        - messages.reply_to_id 추가 (답장 기능)
--        - room_members.is_pinned / pinned_at 추가 (사용자별 고정)
--        - message_reactions 테이블 추가 (이모지 반응)
-- ================================================================

-- ──────────────────────────────────────────────────────────────
--  1. 채팅방
--     type : direct(1:1) | group(그룹)
--     scope: direct(1:1) | tenant(사내) | global(전사/크로스테넌트)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS rooms (
  id         UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  type       TEXT  NOT NULL CHECK (type  IN ('direct','group')),
  scope      TEXT  NOT NULL CHECK (scope IN ('direct','tenant','global')),
  status     VARCHAR(30)  DEFAULT NULL
             CHECK (status IS NULL OR status IN (
               'closed', 'pending', 'pending_sent', 'pre_request',
               'request_cancelled', 'rejected', 'blocked'
             )),  -- NULL=활성  closed=종료  pending=수락대기
  tenant_id  UUID         REFERENCES tenants(id) ON DELETE SET NULL,
  created_by UUID         REFERENCES users(id)   ON DELETE SET NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  rooms         IS '채팅방 (1:1 direct / 그룹 group)';
COMMENT ON COLUMN rooms.scope   IS 'direct=1:1  tenant=사내  global=크로스테넌트';
COMMENT ON COLUMN rooms.status  IS 'NULL=활성  closed=종료  pending=수락대기  pending_sent=요청발송  pre_request=요청전  request_cancelled=취소  rejected=거절  blocked=차단';

CREATE INDEX IF NOT EXISTS idx_rooms_tenant ON rooms(tenant_id);
CREATE INDEX IF NOT EXISTS idx_rooms_status ON rooms(status) WHERE status IS NOT NULL;

-- ──────────────────────────────────────────────────────────────
--  2. 채팅방 멤버
--     is_pinned/pinned_at (v2): 사용자별 채팅방 고정 (상단 노출)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS room_members (
  room_id   UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_pinned BOOLEAN     NOT NULL DEFAULT FALSE,   -- 채팅방 상단 고정 여부
  pinned_at TIMESTAMPTZ,                           -- 고정 시각 (정렬용 — 최근 고정이 위로)
  PRIMARY KEY (room_id, user_id)
);

COMMENT ON TABLE  room_members           IS '채팅방 참여 멤버';
COMMENT ON COLUMN room_members.is_pinned IS 'TRUE=채팅방 목록 상단 고정 (사용자별 독립)';
COMMENT ON COLUMN room_members.pinned_at IS '고정 시각 — 정렬: 최근 고정한 방이 위에 표시';

CREATE INDEX IF NOT EXISTS idx_room_members_user
  ON room_members(user_id);
CREATE INDEX IF NOT EXISTS idx_room_members_pinned
  ON room_members(user_id, is_pinned, pinned_at DESC)
  WHERE is_pinned = TRUE;

-- ──────────────────────────────────────────────────────────────
--  3. 메시지
--     msg_type: text | file | image | system
--     reply_to_id (v2): 답장 대상 메시지 (NULL=일반 메시지)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS messages (
  id                 UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id            UUID         NOT NULL REFERENCES rooms(id)  ON DELETE CASCADE,
  sender_id          UUID         NOT NULL REFERENCES users(id)  ON DELETE CASCADE,
  sender_name        TEXT  NOT NULL,
  sender_tenant_name TEXT,
  sender_avatar      TEXT,        -- 봇 계정 등 특수 발신자 아바타 (NULL=users 테이블 사용)
  msg_type           TEXT  NOT NULL DEFAULT 'text'
                     CHECK (msg_type IN (
                       'text','file','image','system',
                       'video_invite','voice_invite',
                       'direct_accepted','direct_request','direct_rejected',
                       'call_record','rec_share'
                     )),
  content            TEXT,
  file_name          TEXT,
  file_size          BIGINT,
  file_url           TEXT,
  -- 답장 (v2) — NULL이면 일반 메시지, 값이 있으면 해당 메시지에 대한 답장
  -- ON DELETE SET NULL: 원본 메시지 삭제 시 답장은 유지하되 인용만 "(삭제된 메시지)" 표시
  reply_to_id        UUID         REFERENCES messages(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  messages              IS '채팅 메시지';
COMMENT ON COLUMN messages.msg_type     IS 'text | file | image | system | video_invite | voice_invite | direct_accepted | direct_request | direct_rejected | call_record | rec_share';
COMMENT ON COLUMN messages.reply_to_id  IS '답장 대상 메시지 ID — NULL=일반 메시지, 원본 삭제 시 NULL로 변경되며 인용은 "(삭제된 메시지)" 표시';

CREATE INDEX IF NOT EXISTS idx_messages_room   ON messages(room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);
CREATE INDEX IF NOT EXISTS idx_messages_reply
  ON messages(reply_to_id)
  WHERE reply_to_id IS NOT NULL;

-- ──────────────────────────────────────────────────────────────
--  3-1. 메시지 이모지 반응 (v2)
--      한 사용자가 한 메시지에 여러 이모지 반응 가능 (단, 같은 이모지는 1번)
--      카카오톡 + Slack 스타일 quick reaction
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS message_reactions (
  message_id UUID         NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    UUID         NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
  emoji      VARCHAR(16)  NOT NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  PRIMARY KEY (message_id, user_id, emoji)
);

COMMENT ON TABLE  message_reactions            IS '메시지 이모지 반응 — 사용자별/이모지별 1회';
COMMENT ON COLUMN message_reactions.emoji      IS '이모지 문자 (예: "👍", "✅", "❤️")';

CREATE INDEX IF NOT EXISTS idx_reactions_message ON message_reactions(message_id);
CREATE INDEX IF NOT EXISTS idx_reactions_user    ON message_reactions(user_id);

-- ──────────────────────────────────────────────────────────────
--  4. 쪽지 (1:1 비공개 메시지)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notes (
  id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id        UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id      UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject          TEXT NOT NULL DEFAULT '',
  content          TEXT         NOT NULL,
  is_read          BOOLEAN      NOT NULL DEFAULT FALSE,
  is_starred       BOOLEAN      NOT NULL DEFAULT FALSE,
  deleted_sender   BOOLEAN      NOT NULL DEFAULT FALSE,
  deleted_receiver BOOLEAN      NOT NULL DEFAULT FALSE,
  attachments      JSONB        NOT NULL DEFAULT '[]',
  batch_id         UUID,
  read_at          TIMESTAMPTZ,
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  notes          IS '1:1 쪽지 — 채팅과 별도 비공개 메시지';
COMMENT ON COLUMN notes.batch_id IS '다중 수신자 발송 시 동일 batch_id 공유 — 보낸함 그룹핑에 사용';
COMMENT ON COLUMN notes.read_at  IS '수신자가 읽은 시각';

CREATE INDEX IF NOT EXISTS idx_notes_receiver ON notes(receiver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_sender   ON notes(sender_id,   created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_batch    ON notes(batch_id);

-- ──────────────────────────────────────────────────────────────
--  5. 초대
--     status: pending | accepted | rejected
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS invitations (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id      UUID        NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  inviter_id   UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_id   UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','accepted','rejected')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  responded_at TIMESTAMPTZ,
  UNIQUE (room_id, invitee_id)
);

COMMENT ON TABLE invitations IS '채팅방 초대 (pending → accepted/rejected)';

CREATE INDEX IF NOT EXISTS idx_invitations_invitee ON invitations(invitee_id, status);

-- ──────────────────────────────────────────────────────────────
--  6. DB 백업 로그
--     status: ok | error | running
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS backup_log (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  status     TEXT NOT NULL DEFAULT 'ok',
  file_name  TEXT,
  file_size  BIGINT,
  message    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE backup_log IS 'DB 자동 백업 실행 이력';




-- ──────────────────────────────────────────────────────────────
--  7. 메시지 읽음 커서
--     멀티탭·기기 간 미읽음 배지 정확한 동기화
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS message_reads (
  user_id      UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id      UUID        NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, room_id)
);

COMMENT ON TABLE  message_reads              IS '메시지 읽음 커서 — 멀티탭/기기 배지 동기화용';
COMMENT ON COLUMN message_reads.last_read_at IS '마지막으로 읽은 시각 (이 시각 이후 메시지가 미읽음)';

CREATE INDEX IF NOT EXISTS idx_msg_reads_user ON message_reads(user_id);
CREATE INDEX IF NOT EXISTS idx_msg_reads_room ON message_reads(room_id);
-- [PERF 2026-05-12] 미수신 메시지 쿼리 최적화 — JOIN 조건 (user_id, room_id) 복합 인덱스
CREATE INDEX IF NOT EXISTS idx_msg_reads_user_room ON message_reads(user_id, room_id);

-- ──────────────────────────────────────────────────────────────
--  8. 영상채팅 세션
--     status   : active=통화중  ended=종료
--     call_type: video=영상통화  audio=음성통화
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS video_sessions (
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id    UUID        NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  status     TEXT        NOT NULL DEFAULT 'active'
             CHECK (status IN ('active','ended')),
  call_type  TEXT        NOT NULL DEFAULT 'video'
             CHECK (call_type IN ('video','audio')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at   TIMESTAMPTZ,
  PRIMARY KEY (user_id, room_id)
);

COMMENT ON TABLE  video_sessions           IS '영상/음성 채팅 세션 (통화 중 상태 추적)';
COMMENT ON COLUMN video_sessions.status    IS 'active=통화중  ended=종료';
COMMENT ON COLUMN video_sessions.call_type IS 'video=영상통화  audio=음성통화 — 사이드바 아이콘 색 구분';

CREATE INDEX IF NOT EXISTS idx_video_sess_room   ON video_sessions(room_id, status);
CREATE INDEX IF NOT EXISTS idx_video_sess_active ON video_sessions(room_id) WHERE status='active';

-- ──────────────────────────────────────────────────────────────
--  9. 1:1 채팅 요청 (외부 테넌트 간 수락/거절/차단)
-- ──────────────────────────────────────────────────────────────
-- 1:1 채팅 요청 테이블 (외부 테넌트 간 수락/거절/차단)
CREATE TABLE IF NOT EXISTS chat_requests (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id    UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT  NOT NULL DEFAULT 'pending',  -- pending | accepted | rejected | blocked
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  responded_at TIMESTAMPTZ,
  UNIQUE (requester_id, target_id)
);
COMMENT ON TABLE  chat_requests IS '외부 테넌트 간 1:1 채팅 요청 (수락/거절/차단)';
CREATE INDEX IF NOT EXISTS idx_chat_requests_target   ON chat_requests(target_id, status);
CREATE INDEX IF NOT EXISTS idx_chat_requests_requester ON chat_requests(requester_id, status);

-- ──────────────────────────────────────────────────────────────
--  10. 1:1 채팅방 나가기 이력
--     나간 시점(left_at)을 기록하여 재입장 후 이전 메시지 조회 차단
--     - 나가기: INSERT or UPDATE left_at = NOW()
--     - 재입장 수락: DELETE (이후 joined_at 기준으로 조회)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS room_left_history (
  room_id  UUID        NOT NULL REFERENCES rooms(id)  ON DELETE CASCADE,
  user_id  UUID        NOT NULL REFERENCES users(id)  ON DELETE CASCADE,
  left_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_id, user_id)
);

COMMENT ON TABLE  room_left_history         IS '1:1 채팅방 나가기 이력 — 재입장 후 이전 메시지 접근 차단용';
COMMENT ON COLUMN room_left_history.left_at IS '나간 시각 — 이 시점 이후 메시지만 조회 허용';

CREATE INDEX IF NOT EXISTS idx_room_left_history_user ON room_left_history(user_id);

-- ================================================================
--  alimtalk / notification (02_messaging.sql 에 통합)
--  업무: talk 자체 알림 템플릿 · 발송 이력 (외부 API 없음)
--  용도: 시스템 공지 전용 (가입승인·반려·시스템공지)
--        그룹초대·메시지 알림은 기존 InApp 알림 시스템 사용
--  의존: users (01_core.sql)
-- ================================================================

-- ──────────────────────────────────────────────────────────────
--  알림톡 템플릿
--  status: draft=초안 / reviewing=심사중 / active=사용중 / paused=중지
--  event_type: signup_approved | signup_rejected | system
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS alimtalk_templates (
  id             UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  name           TEXT NOT NULL,
  event_type     TEXT  NOT NULL UNIQUE,
  content        TEXT         NOT NULL,  -- 본문 (#{변수} 포함)
  variables      JSONB        NOT NULL DEFAULT '[]',
  is_active      BOOLEAN      NOT NULL DEFAULT FALSE,
  status         TEXT  NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft','reviewing','active','paused')),
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  alimtalk_templates              IS '에셋톡 자체 알림 발송 템플릿 (시스템 공지 전용)';
COMMENT ON COLUMN alimtalk_templates.event_type   IS '발송 이벤트 키: signup_approved | signup_rejected | system';
COMMENT ON COLUMN alimtalk_templates.variables    IS '치환 변수 목록 JSON 배열 e.g. ["username"]';
COMMENT ON COLUMN alimtalk_templates.status       IS 'draft=초안 / reviewing=심사중 / active=사용중 / paused=중지';

CREATE INDEX IF NOT EXISTS idx_alimtalk_tpl_status ON alimtalk_templates(status);

CREATE OR REPLACE TRIGGER trg_alimtalk_tpl_updated_at
  BEFORE UPDATE ON alimtalk_templates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ──────────────────────────────────────────────────────────────
--  초기 템플릿 — 시스템 공지 전용 3개
--  (신규 DB) DO NOTHING으로 중복 방지
--  (기존 DB) 아래 마이그레이션 SQL로 구 템플릿 제거 후 적용
--   DELETE FROM alimtalk_templates WHERE event_type IN ('new_message','group_invite');
-- ──────────────────────────────────────────────────────────────
INSERT INTO alimtalk_templates (name, event_type, content, variables, status)
VALUES
  (
    '가입 승인 안내', 'signup_approved',
    E'가입이 승인되었습니다\n\n안녕하세요, #{username}님.\n#{org_name} 소속으로 가입이 승인되었습니다.\n\n지금 바로 에셋톡을 이용해 보세요.',
    '["username","org_name","link_label","link_url"]', 'active'
  ),
  (
    '가입 반려 안내', 'signup_rejected',
    E'가입 신청이 반려되었습니다\n\n반려 사유: #{reject_reason}\n\n추가 문의는 관리자에게 연락해 주세요.',
    '["reject_reason","link_label","link_url"]', 'active'
  ),
  (
    '시스템 공지', 'system',
    E'#{title}\n\n#{content}',
    '["title","content","link_label","link_url"]', 'active'
  )
ON CONFLICT (event_type) DO UPDATE
  SET name      = EXCLUDED.name,
      content   = EXCLUDED.content,
      variables = EXCLUDED.variables,
      status    = EXCLUDED.status,
      updated_at = NOW();

-- ──────────────────────────────────────────────────────────────
--  알림 발송 이력
--  channel: alimtalk | webpush | inapp
--  status : pending  | success | failed
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notification_logs (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID         REFERENCES users(id) ON DELETE SET NULL,
  channel      TEXT  NOT NULL CHECK (channel IN ('alimtalk','webpush','inapp')),
  template_id  UUID         REFERENCES alimtalk_templates(id) ON DELETE SET NULL,
  event_type   TEXT,
  phone        TEXT,   -- 알림톡 수신 번호 (마스킹 저장)
  variables    JSONB,         -- 실제 치환 변수값
  status       TEXT   NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','success','failed')),
  cost         INT           NOT NULL DEFAULT 0,   -- 원 단위
  sent_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  error_msg    TEXT
);

COMMENT ON TABLE  notification_logs         IS '알림 발송 이력 (알림톡·WebPush·인앱)';
COMMENT ON COLUMN notification_logs.channel IS 'alimtalk=자체알림(레거시) / webpush=브라우저 푸시 / inapp=인앱';
COMMENT ON COLUMN notification_logs.cost    IS '발송 비용 (원) — 자체 발송은 0';

CREATE INDEX IF NOT EXISTS idx_notif_logs_user    ON notification_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_notif_logs_sent_at ON notification_logs(sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_notif_logs_channel ON notification_logs(channel, status);

DO $$
BEGIN
  RAISE NOTICE '[messaging] alimtalk_templates / notification_logs 준비 완료';
END $$;
-- ──────────────────────────────────────────────────────────────
--  11. 녹취 파일
--     encrypted: TRUE=AES-256-GCM 암호화 저장
--     expires_at: 기본 5년 보존 후 자동 삭제
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS recordings (
  id           SERIAL      PRIMARY KEY,
  room_id      UUID        REFERENCES rooms(id) ON DELETE SET NULL,
  file_name    TEXT        NOT NULL,
  file_path    TEXT        NOT NULL,
  file_size    BIGINT      NOT NULL DEFAULT 0,
  duration_sec INTEGER     NOT NULL DEFAULT 0,
  recorded_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
  participants JSONB       NOT NULL DEFAULT '[]',
  started_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at   TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '5 years'),
  encrypted    BOOLEAN     NOT NULL DEFAULT TRUE
);

COMMENT ON TABLE  recordings              IS '영상채팅 녹취 파일 메타데이터';
COMMENT ON COLUMN recordings.room_id     IS '녹취가 발생한 채팅방 (삭제 시 NULL)';
COMMENT ON COLUMN recordings.file_path   IS '서버 내 실제 파일 경로 (.enc=암호화)';
COMMENT ON COLUMN recordings.encrypted   IS 'TRUE=AES-256-GCM 암호화 저장';
COMMENT ON COLUMN recordings.expires_at  IS '자동 삭제 기준 시각 (기본 5년)';

CREATE INDEX IF NOT EXISTS idx_rec_room   ON recordings(room_id);
CREATE INDEX IF NOT EXISTS idx_rec_by     ON recordings(recorded_by);
CREATE INDEX IF NOT EXISTS idx_rec_expire ON recordings(expires_at);

-- ──────────────────────────────────────────────────────────────
--  12. 녹취 접근 이력
--      action: view | download | delete
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS recording_access_log (
  id           SERIAL      PRIMARY KEY,
  recording_id INTEGER     REFERENCES recordings(id) ON DELETE CASCADE,
  user_id      UUID        REFERENCES users(id) ON DELETE SET NULL,
  accessed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  action       TEXT        NOT NULL DEFAULT 'view'
               CHECK (action IN ('view','download','delete'))
);

COMMENT ON TABLE  recording_access_log          IS '녹취 파일 접근/다운로드/삭제 이력';
COMMENT ON COLUMN recording_access_log.action   IS 'view=조회 | download=다운로드 | delete=삭제';

CREATE INDEX IF NOT EXISTS idx_rec_log_rec  ON recording_access_log(recording_id);
CREATE INDEX IF NOT EXISTS idx_rec_log_user ON recording_access_log(user_id);
CREATE INDEX IF NOT EXISTS idx_rec_log_date ON recording_access_log(accessed_at DESC);

DO $$
BEGIN
  RAISE NOTICE '[recordings] 테이블 2개 준비 완료: recordings / recording_access_log';
END $$;
-- ──────────────────────────────────────────────────────────────
--  13. 녹취 파일 공유 토큰
--      강의모드 방장이 발급하는 1회성 다운로드 링크 토큰
--      expires_at: NULL=무제한, 날짜 지정 시 만료
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS rec_share_tokens (
  id           SERIAL      PRIMARY KEY,
  token        VARCHAR(64) UNIQUE NOT NULL,
  recording_id INTEGER     NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  room_id      UUID        REFERENCES rooms(id) ON DELETE SET NULL,
  created_by   UUID        REFERENCES users(id) ON DELETE SET NULL,
  expires_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  rec_share_tokens              IS '강의모드 녹취 파일 공유 토큰 — 참가자 채팅 다운로드 링크용';
COMMENT ON COLUMN rec_share_tokens.token        IS '랜덤 64자 hex 토큰 (공개 URL 사용)';
COMMENT ON COLUMN rec_share_tokens.expires_at   IS 'NULL=무제한  날짜 지정=만료 후 410 반환';
COMMENT ON COLUMN rec_share_tokens.created_by   IS '링크를 발급한 방장 user_id';

CREATE INDEX IF NOT EXISTS idx_rec_share_token   ON rec_share_tokens(token);
CREATE INDEX IF NOT EXISTS idx_rec_share_rec     ON rec_share_tokens(recording_id);
CREATE INDEX IF NOT EXISTS idx_rec_share_expire  ON rec_share_tokens(expires_at) WHERE expires_at IS NOT NULL;

DO $$
BEGIN
  RAISE NOTICE '[recordings] rec_share_tokens 테이블 준비 완료';
END $$;
-- ──────────────────────────────────────────────────────────────
--  14. 자체 알림 수신함 (user_notifications)
--      sendAlimtalk() 발송 시 DB 저장 → 사용자별 알림 목록 제공
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_notifications (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type   TEXT         NOT NULL,                          -- signup_approved | group_invite | new_message | system
  title        TEXT         NOT NULL,
  content      TEXT         NOT NULL,
  action_url   TEXT,                                           -- 클릭 시 이동 경로 (옵션)
  action_label TEXT,                                           -- 버튼 라벨 (옵션)
  variables    JSONB        NOT NULL DEFAULT '{}',             -- 치환 변수 원본 저장
  is_read      BOOLEAN      NOT NULL DEFAULT FALSE,
  is_deleted   BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  user_notifications              IS '자체 알림톡 수신함 (인앱 발송)';
COMMENT ON COLUMN user_notifications.event_type   IS 'signup_approved | group_invite | new_message | system';
COMMENT ON COLUMN user_notifications.action_url   IS '알림 클릭 시 이동 경로 (ex: /chat?room=xxx)';
COMMENT ON COLUMN user_notifications.is_read      IS '읽음 여부';
COMMENT ON COLUMN user_notifications.is_deleted   IS '소프트 삭제';

CREATE INDEX IF NOT EXISTS idx_user_notif_user    ON user_notifications(user_id, is_deleted, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_notif_unread  ON user_notifications(user_id, is_read) WHERE is_deleted=FALSE;
CREATE INDEX IF NOT EXISTS idx_user_notif_event   ON user_notifications(event_type, created_at DESC);

DO $$
BEGIN
  RAISE NOTICE '[messaging] user_notifications 테이블 준비 완료';
END $$;



-- ──────────────────────────────────────────────────────────────
--  15. 알림 예약 발송 (alimtalk_schedules)
--  status: pending=대기 / sent=완료 / cancelled=취소 / failed=실패
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS alimtalk_schedules (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id  UUID         NOT NULL REFERENCES alimtalk_templates(id) ON DELETE CASCADE,
  targets      JSONB        NOT NULL DEFAULT '"all"',   -- "all" | ["userId1","userId2"]
  variables    JSONB        NOT NULL DEFAULT '{}',
  scheduled_at TIMESTAMPTZ  NOT NULL,                   -- 발송 예정 시각
  status       TEXT         NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','sent','cancelled','failed')),
  sent_at      TIMESTAMPTZ,                             -- 실제 발송 시각
  sent_count   INT          DEFAULT 0,                  -- 실제 발송 건수
  created_by   UUID         REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  alimtalk_schedules              IS '알림톡 예약 발송 목록';
COMMENT ON COLUMN alimtalk_schedules.targets      IS '"all" 또는 userId 배열 JSON';
COMMENT ON COLUMN alimtalk_schedules.scheduled_at IS '발송 예정 시각 (KST 기준 입력)';
COMMENT ON COLUMN alimtalk_schedules.status       IS 'pending=대기/sent=완료/cancelled=취소/failed=실패';

CREATE INDEX IF NOT EXISTS idx_alimtalk_sched_status ON alimtalk_schedules(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_alimtalk_sched_at     ON alimtalk_schedules(scheduled_at) WHERE status='pending';

DO $$
BEGIN
  RAISE NOTICE '[messaging] alimtalk_schedules 테이블 준비 완료';
END $$;
-- ──────────────────────────────────────────────────────────────
--  16. 외부 초대 링크 (external_invites)
--      파트너 초대(이메일) 및 1회용 게스트 링크 모두 사용
--  invitee_email: 게스트 링크는 guest_{timestamp}@oneuse.talk 형식
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS external_invites (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  token         UUID        NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  room_id       UUID        REFERENCES rooms(id)  ON DELETE CASCADE,
  inviter_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_email TEXT        NOT NULL,
  invite_type   TEXT        NOT NULL DEFAULT 'partner'
                CHECK (invite_type IN ('partner', 'guest')),
  status        TEXT        NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'used', 'expired')),
  expires_at    TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '72 hours'),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  used_at       TIMESTAMPTZ
);

COMMENT ON TABLE  external_invites               IS '외부 초대 링크 — 파트너 이메일 초대 / 1회용 게스트 링크';
COMMENT ON COLUMN external_invites.invitee_email IS '게스트 링크는 guest_{ts}@oneuse.talk 형식 사용';
COMMENT ON COLUMN external_invites.invite_type   IS 'partner=파트너 이메일 초대(가입 후 member_type=2)  guest=1회용 링크(member_type=9)';
COMMENT ON COLUMN external_invites.status        IS 'pending=미사용  used=사용됨(1회만 가입 가능)  expired=만료';

CREATE INDEX IF NOT EXISTS idx_external_invites_token   ON external_invites(token);
CREATE INDEX IF NOT EXISTS idx_external_invites_inviter ON external_invites(inviter_id);
CREATE INDEX IF NOT EXISTS idx_external_invites_email   ON external_invites(invitee_email);
-- ──────────────────────────────────────────────────────────────
--  17. 파트너 ↔ 테넌트 관계 (partner_invites)
--      한 파트너가 여러 회사 탭에 동시 노출되도록 N:N 관계 관리
--  한 파트너 계정이 여러 회사의 파트너 탭에 동시 노출 가능
--  의존: users, tenants
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS partner_invites (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id  UUID        NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  inviter_id  UUID        NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (partner_id, tenant_id)
);

COMMENT ON TABLE  partner_invites            IS '파트너 ↔ 테넌트 N:N 관계 — B사가 A사 파트너 재초대 시 다중 노출 지원';
COMMENT ON COLUMN partner_invites.partner_id IS '파트너 사용자 (member_type=2)';
COMMENT ON COLUMN partner_invites.inviter_id IS '초대한 직원 user_id (ERP 회원, member_type=1)';
COMMENT ON COLUMN partner_invites.tenant_id  IS '초대한 ERP 회사 tenant_id — 파트너의 주소록·멤버 추가 가능 범위 결정';

CREATE INDEX IF NOT EXISTS idx_partner_invites_tenant  ON partner_invites(tenant_id);
CREATE INDEX IF NOT EXISTS idx_partner_invites_partner ON partner_invites(partner_id);
CREATE INDEX IF NOT EXISTS idx_partner_invites_inviter ON partner_invites(inviter_id);



-- ──────────────────────────────────────────────────────────────
--  18. 통화 채널 (call_channels)
--      음성/영상통화/강의모드 단일 관리 테이블
--      status : calling=발신중  ringing=벨울림  connected=연결됨
--               ended=종료  missed=부재중  rejected=거절  cancelled=취소
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS call_channels (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id      UUID        REFERENCES rooms(id) ON DELETE CASCADE,
  call_type    VARCHAR(10) NOT NULL DEFAULT 'voice'
               CHECK (call_type IN ('voice','video','lecture')),
  caller_id    UUID        REFERENCES users(id),
  callee_id    UUID        REFERENCES users(id),
  status       VARCHAR(20) NOT NULL DEFAULT 'calling'
               CHECK (status IN ('calling','ringing','connected','ended','missed','rejected','cancelled')),
  participants JSONB       DEFAULT '[]',
  started_at   TIMESTAMPTZ DEFAULT NOW(),
  connected_at TIMESTAMPTZ,
  ended_at     TIMESTAMPTZ,
  duration_sec INTEGER     DEFAULT 0,
  ended_by     UUID        REFERENCES users(id),
  recording_id INTEGER     REFERENCES recordings(id),
  msg_id       UUID        REFERENCES messages(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

COMMENT ON TABLE  call_channels             IS '통화 채널 단일 관리 (음성/영상/강의모드)';
COMMENT ON COLUMN call_channels.call_type   IS 'voice=음성 | video=영상 | lecture=강의';
COMMENT ON COLUMN call_channels.status      IS 'calling=발신중 | ringing=벨울림 | connected=연결 | ended=종료 | missed=부재중 | rejected=거절 | cancelled=취소';
COMMENT ON COLUMN call_channels.msg_id      IS '통화 발생 시 채팅창에 표시할 시스템 메시지 (UUID)';
COMMENT ON COLUMN call_channels.participants IS '참가자 user_id 배열 JSON';

CREATE INDEX IF NOT EXISTS idx_call_channels_room    ON call_channels(room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_channels_caller  ON call_channels(caller_id);
CREATE INDEX IF NOT EXISTS idx_call_channels_callee  ON call_channels(callee_id);
CREATE INDEX IF NOT EXISTS idx_call_channels_status  ON call_channels(status, started_at);

-- messages.channel_id 컬럼 (통화 메시지에서 call_channels 참조)
ALTER TABLE messages ADD COLUMN IF NOT EXISTS channel_id UUID REFERENCES call_channels(id);

DO $$
BEGIN
  RAISE NOTICE '[messaging] call_channels 테이블 준비 완료';
END $$;


-- ──────────────────────────────────────────────────────────────
--  19. 이메일 인증 OTP (email_verifications)
--      일반회원 가입 시 이메일 소유 확인용 인증 코드
--      purpose: register=가입  password_reset=비밀번호 재설정
--      fail_count: 오류 횟수 (5회 초과 시 코드 즉시 만료 — 브루트포스 방어)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS email_verifications (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  email      TEXT        NOT NULL,
  code       VARCHAR(6)  NOT NULL,
  purpose    TEXT        NOT NULL DEFAULT 'register'
             CHECK (purpose IN ('register','password_reset')),
  verified   BOOLEAN     NOT NULL DEFAULT FALSE,
  fail_count SMALLINT    NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '10 minutes'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  email_verifications            IS '이메일 인증 OTP — 일반회원 가입 / 비밀번호 재설정';
COMMENT ON COLUMN email_verifications.code       IS '6자리 숫자 인증 코드';
COMMENT ON COLUMN email_verifications.purpose    IS 'register=가입  password_reset=비밀번호 재설정';
COMMENT ON COLUMN email_verifications.verified   IS '인증 완료 여부 — TRUE가 된 후 30분 이내 /register 호출 필요';
COMMENT ON COLUMN email_verifications.fail_count IS '코드 오류 횟수 — 5회 초과 시 expires_at=NOW() 즉시 만료';
COMMENT ON COLUMN email_verifications.expires_at IS '코드 유효기간 (발송 후 10분). 브루트포스 감지 시 즉시 만료 처리';

CREATE INDEX IF NOT EXISTS idx_email_verif_email   ON email_verifications(email, purpose);
CREATE INDEX IF NOT EXISTS idx_email_verif_expires ON email_verifications(expires_at) WHERE verified = FALSE;

-- 만료된 OTP 자동 정리 (선택 — pg_cron 또는 주기적 배치에서 실행)
-- DELETE FROM email_verifications WHERE expires_at < NOW() - INTERVAL '1 day';

DO $$
BEGIN
  RAISE NOTICE '[messaging] email_verifications 테이블 준비 완료';
END $$;

-- ================================================================
--  기존 DB 마이그레이션 — 운영 중인 경우에만 실행
-- ================================================================
-- messages 테이블 sender_avatar 컬럼 추가
-- ALTER TABLE messages ADD COLUMN IF NOT EXISTS sender_avatar TEXT;

-- 봇 이름 변경 (알림톡 → 에셋톡 알림)
-- UPDATE users SET username = '에셋톡 알림'
--   WHERE email = 'alimtalk@system.talk';

-- email_verifications.fail_count 컬럼 추가 (기존 테이블 무중단 적용)
-- ALTER TABLE email_verifications ADD COLUMN IF NOT EXISTS fail_count SMALLINT NOT NULL DEFAULT 0;

-- 템플릿 변수 업데이트 (link_label, link_url 추가)
-- UPDATE alimtalk_templates
--   SET variables = '["username","org_name","link_label","link_url"]'
--   WHERE event_type = 'signup_approved';
-- UPDATE alimtalk_templates
--   SET variables = '["reject_reason","link_label","link_url"]'
--   WHERE event_type = 'signup_rejected';
-- UPDATE alimtalk_templates
--   SET variables = '["title","content","link_label","link_url"]'
--   WHERE event_type = 'system';
