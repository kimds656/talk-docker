-- ================================================================
--  01_precheck.sql — [읽기 전용] ERP알림(erp.k-fs.co.kr) → ERP(erp@k-fs.co.kr) 이관 사전 점검
--  ※ SELECT 만 있음. 운영 중 실행해도 데이터 변경 없음.
--  실행: docker exec -i talk-db psql -U talkuser -d talk -f - < 01_precheck.sql
--
--  확인 포인트 (모두 기대값과 일치해야 02_migrate.sql 실행)
--   P1  계정 2건 정확히 조회 / 같은 테넌트 / ERP 의 is_notify_sender = true
--   P2  rooms.active, message_edits 존재
--   P3  ERP알림 관련 방 목록 + 예상 처리(MERGE/SWAP)
--   P4  이상 케이스 — 전부 0 이어야 함 (0 아니면 02 실행 시 자동 ABORT)
--   P5  ERP알림 계정의 기타 참조 (참고용)
--   P6  ERP알림 마지막 발송 시각 (아직 발송 중이면 서버 수정 먼저!)
-- ================================================================

-- P1. 대상 계정 (유사 이메일까지 같이 확인)
SELECT u.id, u.email, u.username, u.is_active, u.is_notify_sender,
       t.tenant_id AS tenant_code, u.created_at
  FROM users u JOIN tenants t ON t.id = u.tenant_id
 WHERE LOWER(u.email) LIKE '%erp%k-fs%'
 ORDER BY u.created_at;

-- P2. 런타임 생성 스키마 존재 여부 (둘 다 true 여야 함)
SELECT
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_name='rooms' AND column_name='active')  AS rooms_active_exists,
  to_regclass('public.message_edits') IS NOT NULL               AS message_edits_exists;

-- P3. ERP알림이 관련된 방 목록 + 예상 처리
WITH ids AS (
  SELECT (SELECT id FROM users WHERE LOWER(email)='erp.k-fs.co.kr') AS old_id,
         (SELECT id FROM users WHERE LOWER(email)='erp@k-fs.co.kr') AS new_id
),
old_rooms AS (
  SELECT rm.room_id FROM room_members rm JOIN ids ON rm.user_id = ids.old_id
  UNION SELECT lh.room_id FROM room_left_history lh JOIN ids ON lh.user_id = ids.old_id
  UNION SELECT m.room_id FROM messages m JOIN ids ON m.sender_id = ids.old_id
),
parts AS (
  SELECT p.room_id, p.user_id, p.src
    FROM (SELECT room_id, user_id, 'member' AS src FROM room_members
          UNION ALL
          SELECT room_id, user_id, 'left'   AS src FROM room_left_history) p
    JOIN old_rooms o ON o.room_id = p.room_id
    CROSS JOIN ids
   WHERE p.user_id <> ids.old_id
)
SELECT r.id AS old_room_id, r.type, r.status, r.active, r.name AS room_name,
       (SELECT string_agg(u.username || ' <' || u.email || '> ' || pp.src, ', ')
          FROM parts pp JOIN users u ON u.id = pp.user_id
         WHERE pp.room_id = r.id)                                         AS recipients,
       (SELECT COUNT(*) FROM messages m WHERE m.room_id = r.id)           AS msg_total,
       (SELECT COUNT(*) FROM messages m, ids
         WHERE m.room_id = r.id AND m.sender_id = ids.old_id)             AS msg_from_old,
       (SELECT MAX(created_at) FROM messages m WHERE m.room_id = r.id)    AS last_msg_at,
       (SELECT COUNT(*) FROM rooms t, ids
         WHERE t.type = 'direct' AND t.id <> r.id
           AND EXISTS (SELECT 1 FROM room_members a WHERE a.room_id=t.id AND a.user_id=ids.new_id)
           AND EXISTS (SELECT 1 FROM parts pp JOIN room_members b
                         ON b.room_id = t.id AND b.user_id = pp.user_id
                        WHERE pp.room_id = r.id AND pp.src = 'member'))   AS existing_erp_rooms,
       CASE
         WHEN r.type <> 'direct' THEN 'ABORT(그룹방)'
         WHEN NOT EXISTS (SELECT 1 FROM parts pp WHERE pp.room_id=r.id AND pp.src='member')
              THEN 'SWAP(수신자 나간 방 — 사용자에게 안 보임)'
         ELSE 'MERGE 또는 SWAP (existing_erp_rooms 1=MERGE, 0=SWAP)'
       END AS expected_action
  FROM rooms r JOIN old_rooms o ON o.room_id = r.id
 ORDER BY last_msg_at DESC NULLS LAST;

-- P4. 이상 케이스 (전부 0 이어야 함)
WITH ids AS (
  SELECT (SELECT id FROM users WHERE LOWER(email)='erp.k-fs.co.kr') AS old_id,
         (SELECT id FROM users WHERE LOWER(email)='erp@k-fs.co.kr') AS new_id
),
old_rooms AS (
  SELECT rm.room_id FROM room_members rm JOIN ids ON rm.user_id = ids.old_id
  UNION SELECT lh.room_id FROM room_left_history lh JOIN ids ON lh.user_id = ids.old_id
  UNION SELECT m.room_id FROM messages m JOIN ids ON m.sender_id = ids.old_id
),
parts AS (
  SELECT DISTINCT p.room_id, p.user_id
    FROM (SELECT room_id, user_id FROM room_members
          UNION SELECT room_id, user_id FROM room_left_history) p
    JOIN old_rooms o ON o.room_id = p.room_id
    CROSS JOIN ids WHERE p.user_id <> ids.old_id
),
recips AS (
  SELECT DISTINCT rm.user_id FROM old_rooms o
    JOIN room_members rm ON rm.room_id = o.room_id CROSS JOIN ids
   WHERE rm.user_id <> ids.old_id
)
SELECT
  (SELECT COUNT(*) FROM old_rooms o JOIN rooms r ON r.id=o.room_id WHERE r.type<>'direct')
      AS a_group_rooms,
  (SELECT COUNT(*) FROM (SELECT room_id FROM parts GROUP BY room_id HAVING COUNT(*)>1) x)
      AS b_rooms_with_2plus_recipients,
  (SELECT COUNT(*) FROM parts, ids WHERE parts.user_id = ids.new_id)
      AS c_erp_already_in_old_room,
  (SELECT COUNT(*) FROM (
     SELECT rc.user_id FROM recips rc
       JOIN room_members b ON b.user_id = rc.user_id
       JOIN rooms t ON t.id = b.room_id AND t.type='direct'
       JOIN room_members a ON a.room_id = t.id, ids
      WHERE a.user_id = ids.new_id
      GROUP BY rc.user_id HAVING COUNT(*) > 1) x)
      AS d_recipients_with_2plus_erp_rooms,
  (SELECT COUNT(*) FROM (
     SELECT rc.user_id FROM recips rc
       JOIN room_members b ON b.user_id = rc.user_id
       JOIN rooms t ON t.id = b.room_id AND t.type='direct'
       JOIN room_members a ON a.room_id = t.id, ids
      WHERE a.user_id = ids.new_id
        AND (SELECT COUNT(*) FROM room_members c WHERE c.room_id=t.id) <> 2) x)
      AS e_erp_room_member_cnt_not_2,
  (SELECT COUNT(*) FROM room_left_history lh JOIN recips rc ON rc.user_id = lh.user_id
     WHERE lh.room_id IN (SELECT room_id FROM old_rooms)
        OR lh.room_id IN (SELECT a.room_id FROM room_members a, ids WHERE a.user_id = ids.new_id))
      AS f_recipient_left_history_in_old_or_erp_room;

-- P4-참고. 수신자 1명이 ERP알림 방을 2개 이상 가진 경우 (02 에서 자동으로 하나로 합침)
WITH ids AS (SELECT (SELECT id FROM users WHERE LOWER(email)='erp.k-fs.co.kr') AS old_id)
SELECT b.user_id, COUNT(*) AS old_room_cnt
  FROM room_members a JOIN ids ON a.user_id = ids.old_id
  JOIN room_members b ON b.room_id = a.room_id AND b.user_id <> ids.old_id
 GROUP BY b.user_id HAVING COUNT(*) > 1;

-- P5. ERP알림 계정의 기타 참조 (이관 대상 아님 — 참고용)
WITH ids AS (SELECT (SELECT id FROM users WHERE LOWER(email)='erp.k-fs.co.kr') AS old_id)
SELECT
  (SELECT COUNT(*) FROM message_reactions x, ids WHERE x.user_id = ids.old_id)           AS reactions,
  (SELECT COUNT(*) FROM user_blocks x, ids WHERE ids.old_id IN (x.blocker_id, x.blocked_id)) AS blocks,
  (SELECT COUNT(*) FROM user_favorites x, ids WHERE ids.old_id IN (x.user_id, x.target_user_id)) AS favorites,
  (SELECT COUNT(*) FROM rooms x, ids WHERE x.created_by = ids.old_id)                      AS rooms_created_by,
  (SELECT COUNT(*) FROM messages x WHERE x.content LIKE '%ERP알림%'
                                       OR x.content LIKE '%erp.k-fs.co.kr%')               AS msg_content_mentions;

-- P6. ERP알림 계정의 마지막 발송 시각 (최근이면 ERP 쪽이 아직 오타 이메일로 호출 중)
WITH ids AS (SELECT (SELECT id FROM users WHERE LOWER(email)='erp.k-fs.co.kr') AS old_id)
SELECT COUNT(*) AS total_msgs, MIN(m.created_at) AS first_at, MAX(m.created_at) AS last_at
  FROM messages m, ids WHERE m.sender_id = ids.old_id;
