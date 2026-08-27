-- ============================================================================
-- assetTalk — 1:1(direct) 대화방 중복 데이터 조회 / 정리 SQL
-- 작성: 2026-07-10
--
-- [배경] accept 경로가 'room_members 정확히 2명'인 방만 재사용해서, 상대가 나가
--        멤버가 1명이 되면 기존 방을 못 찾고 새 방을 INSERT → 같은 두 사람의
--        direct 방이 2개(기존방 + 새방) 생겼다. (server.js 수정 완료)
--
-- [식별 원리] 나간 사람은 room_members 에서 삭제되므로 현재 멤버만으로는 짝을
--        복원할 수 없다. → room_members ∪ room_left_history 로 '이 방에 속했던
--        사람' 전체를 구해 (userA, userB) 짝을 만든다.
--
-- ⚠️ 반드시 [1] 조회로 먼저 확인한 뒤 [3] 삭제를 실행할 것.
--    삭제는 트랜잭션으로 감싸고, COMMIT 전에 [3-2] 검증을 확인하세요.
-- ============================================================================


-- ============================================================================
-- [1] 중복 방 조회 — 어떤 짝(두 사람)에게 방이 몇 개인지, 각 방의 상태/메시지 수
-- ============================================================================
WITH parts AS (
    -- 방별 '속했던 사람' 전체 (현재 멤버 + 나간 이력)
    SELECT r.id AS room_id, p.user_id
      FROM rooms r
      JOIN LATERAL (
           SELECT user_id FROM room_members      WHERE room_id = r.id
           UNION
           SELECT user_id FROM room_left_history WHERE room_id = r.id
      ) p ON TRUE
     WHERE r.type = 'direct'
),
pairs AS (
    -- 참여자가 정확히 2명인 direct 방만 → 짝(pair) 키 생성
    SELECT room_id,
           ARRAY_AGG(DISTINCT user_id ORDER BY user_id) AS pair
      FROM parts
     GROUP BY room_id
    HAVING COUNT(DISTINCT user_id) = 2
),
dup_pairs AS (
    -- 같은 짝인데 방이 2개 이상 → 중복
    SELECT pair
      FROM pairs
     GROUP BY pair
    HAVING COUNT(*) > 1
)
SELECT p.pair,
       p.room_id,
       r.status                                                             AS room_status,
       r.created_at,
       (SELECT COUNT(*) FROM room_members      rm WHERE rm.room_id = p.room_id) AS 현재멤버수,
       (SELECT COUNT(*) FROM room_left_history lh WHERE lh.room_id = p.room_id) AS 나간이력수,
       (SELECT COUNT(*) FROM messages          m  WHERE m.room_id  = p.room_id) AS 메시지수,
       (SELECT MAX(m.created_at) FROM messages m  WHERE m.room_id  = p.room_id) AS 마지막메시지시각,
       ROW_NUMBER() OVER (PARTITION BY p.pair ORDER BY r.created_at ASC)    AS seq  -- 1=최초방(보존), 2~=이후방
  FROM pairs p
  JOIN dup_pairs d ON d.pair = p.pair
  JOIN rooms     r ON r.id   = p.room_id
 ORDER BY p.pair, r.created_at;
-- 판단 기준:
--   seq=1  → 최초 방(대화 이력 보유). 서버 수정 후 재사용되는 방 = 보존 대상.
--   seq>=2 → 버그로 생성된 '최종(나중) 방' = 삭제 대상.
--   ※ 삭제 전에 seq>=2 방의 '메시지수'를 반드시 확인!
--      메시지가 있으면 그 대화가 사라집니다. (→ [4] 대안: 메시지 이관)


-- ============================================================================
-- [2] 삭제 대상 미리보기 — 실제로 지워질 방만 (seq >= 2, 즉 나중에 생긴 방)
-- ============================================================================
WITH parts AS (
    SELECT r.id AS room_id, p.user_id
      FROM rooms r
      JOIN LATERAL (
           SELECT user_id FROM room_members      WHERE room_id = r.id
           UNION
           SELECT user_id FROM room_left_history WHERE room_id = r.id
      ) p ON TRUE
     WHERE r.type = 'direct'
),
pairs AS (
    SELECT room_id, ARRAY_AGG(DISTINCT user_id ORDER BY user_id) AS pair
      FROM parts
     GROUP BY room_id
    HAVING COUNT(DISTINCT user_id) = 2
),
ranked AS (
    SELECT p.room_id, p.pair, r.created_at,
           ROW_NUMBER() OVER (PARTITION BY p.pair ORDER BY r.created_at ASC) AS seq,
           COUNT(*)     OVER (PARTITION BY p.pair)                           AS cnt
      FROM pairs p
      JOIN rooms r ON r.id = p.room_id
)
SELECT room_id, pair, created_at, seq,
       (SELECT COUNT(*) FROM messages m WHERE m.room_id = ranked.room_id) AS 삭제될메시지수
  FROM ranked
 WHERE cnt > 1 AND seq >= 2
 ORDER BY pair, created_at;


-- ============================================================================
-- [3] 삭제 실행 — 중복 중 '최종(나중) 방' 제거, 최초 방(이력)만 보존
--     트랜잭션으로 감싸고, COMMIT 전에 [3-2] 검증을 확인하세요.
-- ============================================================================
BEGIN;

-- [3-1] 삭제 대상 임시 테이블
CREATE TEMP TABLE dup_del ON COMMIT DROP AS
WITH parts AS (
    SELECT r.id AS room_id, p.user_id
      FROM rooms r
      JOIN LATERAL (
           SELECT user_id FROM room_members      WHERE room_id = r.id
           UNION
           SELECT user_id FROM room_left_history WHERE room_id = r.id
      ) p ON TRUE
     WHERE r.type = 'direct'
),
pairs AS (
    SELECT room_id, ARRAY_AGG(DISTINCT user_id ORDER BY user_id) AS pair
      FROM parts
     GROUP BY room_id
    HAVING COUNT(DISTINCT user_id) = 2
),
ranked AS (
    SELECT p.room_id, p.pair,
           ROW_NUMBER() OVER (PARTITION BY p.pair ORDER BY r.created_at ASC) AS seq,
           COUNT(*)     OVER (PARTITION BY p.pair)                           AS cnt
      FROM pairs p
      JOIN rooms r ON r.id = p.room_id
)
SELECT room_id
  FROM ranked
 WHERE cnt > 1
   AND seq >= 2;                    -- 최초 방(seq=1)은 보존

-- (선택) 메시지가 있는 방은 삭제 대상에서 제외하고 싶다면 아래 주석 해제:
-- DELETE FROM dup_del d
--  WHERE EXISTS (SELECT 1 FROM messages m WHERE m.room_id = d.room_id);

SELECT COUNT(*) AS 삭제대상_방수 FROM dup_del;

-- [3-2] 자식 레코드부터 삭제 (FK 제약 대비 — 순서 중요)
DELETE FROM rec_share_tokens   WHERE room_id IN (SELECT room_id FROM dup_del);
DELETE FROM call_recordings    WHERE room_id IN (SELECT room_id FROM dup_del);
DELETE FROM message_reads      WHERE room_id IN (SELECT room_id FROM dup_del);
DELETE FROM messages           WHERE room_id IN (SELECT room_id FROM dup_del);
DELETE FROM call_channels      WHERE room_id IN (SELECT room_id FROM dup_del);
DELETE FROM video_sessions     WHERE room_id IN (SELECT room_id FROM dup_del);
DELETE FROM room_left_history  WHERE room_id IN (SELECT room_id FROM dup_del);
DELETE FROM room_members       WHERE room_id IN (SELECT room_id FROM dup_del);
DELETE FROM external_invites   WHERE room_id IN (SELECT room_id FROM dup_del);
DELETE FROM invitations        WHERE room_id IN (SELECT room_id FROM dup_del);

-- [3-3] 방 삭제
DELETE FROM rooms              WHERE id      IN (SELECT room_id FROM dup_del);

-- [3-4] 검증 — 아래 결과가 0 이어야 정상 (중복 짝이 남아있지 않음)
WITH parts AS (
    SELECT r.id AS room_id, p.user_id
      FROM rooms r
      JOIN LATERAL (
           SELECT user_id FROM room_members      WHERE room_id = r.id
           UNION
           SELECT user_id FROM room_left_history WHERE room_id = r.id
      ) p ON TRUE
     WHERE r.type = 'direct'
),
pairs AS (
    SELECT room_id, ARRAY_AGG(DISTINCT user_id ORDER BY user_id) AS pair
      FROM parts
     GROUP BY room_id
    HAVING COUNT(DISTINCT user_id) = 2
)
SELECT COUNT(*) AS 남은_중복짝수
  FROM (SELECT pair FROM pairs GROUP BY pair HAVING COUNT(*) > 1) x;

-- 확인 후:
COMMIT;
-- 문제가 있으면:  ROLLBACK;


-- ============================================================================
-- [4] (대안) 삭제 대신 '메시지 이관' — 나중 방의 대화를 최초 방으로 옮기고 방만 제거
--     중복 방에 이미 대화가 쌓였고 그 내용을 잃고 싶지 않을 때 사용.
--     ※ [3] 대신 실행하세요. (둘 다 실행 금지)
-- ============================================================================
-- BEGIN;
--
-- CREATE TEMP TABLE dup_map ON COMMIT DROP AS
-- WITH parts AS (
--     SELECT r.id AS room_id, p.user_id
--       FROM rooms r
--       JOIN LATERAL (
--            SELECT user_id FROM room_members      WHERE room_id = r.id
--            UNION
--            SELECT user_id FROM room_left_history WHERE room_id = r.id
--       ) p ON TRUE
--      WHERE r.type = 'direct'
-- ),
-- pairs AS (
--     SELECT room_id, ARRAY_AGG(DISTINCT user_id ORDER BY user_id) AS pair
--       FROM parts GROUP BY room_id HAVING COUNT(DISTINCT user_id) = 2
-- ),
-- ranked AS (
--     SELECT p.room_id, p.pair,
--            ROW_NUMBER() OVER (PARTITION BY p.pair ORDER BY r.created_at ASC) AS seq,
--            COUNT(*)     OVER (PARTITION BY p.pair)                           AS cnt
--       FROM pairs p JOIN rooms r ON r.id = p.room_id
-- )
-- SELECT d.room_id AS from_room,                       -- 지울 방(나중)
--        k.room_id AS to_room                          -- 남길 방(최초)
--   FROM ranked d
--   JOIN ranked k ON k.pair = d.pair AND k.seq = 1
--  WHERE d.cnt > 1 AND d.seq >= 2;
--
-- SELECT * FROM dup_map;
--
-- -- 메시지/녹취/통화이력을 최초 방으로 이관
-- UPDATE messages       m SET room_id = dm.to_room FROM dup_map dm WHERE m.room_id = dm.from_room;
-- UPDATE call_channels  c SET room_id = dm.to_room FROM dup_map dm WHERE c.room_id = dm.from_room;
-- UPDATE call_recordings c SET room_id = dm.to_room FROM dup_map dm WHERE c.room_id = dm.from_room;
-- UPDATE video_sessions v SET room_id = dm.to_room FROM dup_map dm WHERE v.room_id = dm.from_room;
--
-- -- 남길 방의 멤버 복원(두 사람) + 상태 정상화
-- INSERT INTO room_members (room_id, user_id)
-- SELECT dm.to_room, u.user_id
--   FROM dup_map dm
--   JOIN LATERAL (
--        SELECT UNNEST(ARRAY(
--          SELECT DISTINCT user_id FROM (
--            SELECT user_id FROM room_members      WHERE room_id = dm.from_room
--            UNION SELECT user_id FROM room_left_history WHERE room_id = dm.from_room
--            UNION SELECT user_id FROM room_members      WHERE room_id = dm.to_room
--            UNION SELECT user_id FROM room_left_history WHERE room_id = dm.to_room
--          ) z
--        )) AS user_id
--   ) u ON TRUE
-- ON CONFLICT (room_id, user_id) DO NOTHING;
--
-- UPDATE rooms SET status = NULL
--  WHERE id IN (SELECT to_room FROM dup_map)
--    AND status IN ('closed','request_cancelled','pending','pending_sent');
--
-- DELETE FROM room_left_history WHERE room_id IN (SELECT to_room   FROM dup_map);
--
-- -- 빈 껍데기가 된 나중 방 제거
-- DELETE FROM rec_share_tokens  WHERE room_id IN (SELECT from_room FROM dup_map);
-- DELETE FROM message_reads     WHERE room_id IN (SELECT from_room FROM dup_map);
-- DELETE FROM room_left_history WHERE room_id IN (SELECT from_room FROM dup_map);
-- DELETE FROM room_members      WHERE room_id IN (SELECT from_room FROM dup_map);
-- DELETE FROM external_invites  WHERE room_id IN (SELECT from_room FROM dup_map);
-- DELETE FROM invitations       WHERE room_id IN (SELECT from_room FROM dup_map);
-- DELETE FROM rooms             WHERE id      IN (SELECT from_room FROM dup_map);
--
-- COMMIT;
