-- ================================================================
--  99_rollback.sql — 02_migrate.sql COMMIT 이후 원복 (백업 테이블 기반)
--  ※ 이관 이후 ERP 방에 새로 들어온 메시지는 그대로 ERP 방에 남는다.
--  ※ 이관 이후 사용자의 읽음 커서/방 설정 변경분은 백업 시점으로 되돌아간다.
--  기본값 ROLLBACK (드라이런). 실제 원복 시 마지막 줄을 COMMIT 으로 변경.
--  pgAdmin 실행 시 오류가 나면 'ROLLBACK;' 을 따로 실행해 세션 정리. psql 은 -v ON_ERROR_STOP=1.
-- ================================================================

BEGIN;
SET LOCAL lock_timeout      = '5s';
SET LOCAL statement_timeout = '5min';

DO $$
BEGIN
  PERFORM 1 FROM rooms WHERE id IN (SELECT room_id FROM bak_erpmig_20261117_scope)
   ORDER BY id FOR UPDATE;
END $$;

-- 메시지: 방/발신자 원복
UPDATE messages m
   SET room_id       = b.room_id,
       sender_id     = b.sender_id,
       sender_name   = b.sender_name,
       sender_avatar = b.sender_avatar
  FROM bak_erpmig_20261117_messages b
 WHERE m.id = b.id;

-- 방 멤버 / 나간 이력 / 읽음 커서: 범위 내 전체 교체
DELETE FROM room_members      WHERE room_id IN (SELECT room_id FROM bak_erpmig_20261117_scope);
INSERT INTO room_members      SELECT * FROM bak_erpmig_20261117_room_members;
DELETE FROM room_left_history WHERE room_id IN (SELECT room_id FROM bak_erpmig_20261117_scope);
INSERT INTO room_left_history SELECT * FROM bak_erpmig_20261117_room_left_history;
DELETE FROM message_reads     WHERE room_id IN (SELECT room_id FROM bak_erpmig_20261117_scope);
INSERT INTO message_reads     SELECT * FROM bak_erpmig_20261117_message_reads;

-- 방 상태
UPDATE rooms r
   SET status = b.status, active = b.active, created_by = b.created_by
  FROM bak_erpmig_20261117_rooms b
 WHERE r.id = b.id;

-- 편집 이력 room_id
DO $$
BEGIN
  IF to_regclass('public.bak_erpmig_20261117_message_edits') IS NOT NULL THEN
    EXECUTE 'UPDATE message_edits e SET room_id = b.room_id
               FROM bak_erpmig_20261117_message_edits b WHERE e.id = b.id';
  END IF;
END $$;

-- 검증
SELECT (SELECT COUNT(*) FROM bak_erpmig_20261117_messages b
          JOIN messages m ON m.id = b.id
         WHERE m.room_id <> b.room_id OR m.sender_id <> b.sender_id) AS not_restored;  -- 0 이어야 함

ROLLBACK;
