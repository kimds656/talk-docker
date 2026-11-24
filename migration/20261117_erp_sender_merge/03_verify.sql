-- ================================================================
--  03_verify.sql — [읽기 전용] COMMIT 후 결과 확인
-- ================================================================

-- V1. ERP알림 잔존 참조 (전부 0)
WITH ids AS (SELECT (SELECT id FROM users WHERE LOWER(email)='erp.k-fs.co.kr') AS old_id)
SELECT
  (SELECT COUNT(*) FROM messages m, ids          WHERE m.sender_id = ids.old_id) AS msgs,
  (SELECT COUNT(*) FROM room_members rm, ids     WHERE rm.user_id  = ids.old_id) AS members,
  (SELECT COUNT(*) FROM room_left_history lh, ids WHERE lh.user_id = ids.old_id) AS left_hist;

-- V2. 이관 전/후 메시지 건수 (같아야 함; 이관 후 새로 온 ERP 메시지만큼 after 가 클 수 있음)
SELECT (SELECT COUNT(*) FROM bak_erpmig_20261117_messages) AS before_cnt,
       (SELECT COUNT(*) FROM messages
         WHERE room_id IN (SELECT room_id FROM bak_erpmig_20261117_scope)) AS after_cnt,
       (SELECT COUNT(*) FROM bak_erpmig_20261117_messages b
          LEFT JOIN messages m ON m.id = b.id WHERE m.id IS NULL) AS missing_cnt;

-- V3. 수신자별 ERP 1:1 방 수 (모두 1)
WITH ids AS (SELECT (SELECT id FROM users WHERE LOWER(email)='erp@k-fs.co.kr') AS new_id)
SELECT u.username, u.email, COUNT(*) AS erp_rooms
  FROM room_members b
  JOIN rooms t        ON t.id = b.room_id AND t.type = 'direct' AND COALESCE(t.active, TRUE)
  JOIN room_members a ON a.room_id = t.id
  JOIN ids            ON a.user_id = ids.new_id
  JOIN users u        ON u.id = b.user_id
 WHERE b.user_id <> ids.new_id
   AND b.user_id IN (SELECT user_id FROM bak_erpmig_20261117_room_members)
 GROUP BY u.username, u.email
 ORDER BY erp_rooms DESC, u.username;

-- V4. 특정 사용자 화면 재현 (이메일 바꿔서 실행) — 채팅 목록에 'ERP' 1개만, 'ERP알림' 없어야 함
--   SELECT r.id, (SELECT u.username FROM room_members p JOIN users u ON u.id=p.user_id
--                  WHERE p.room_id=r.id AND p.user_id<>me.id LIMIT 1) AS shown_name,
--          (SELECT COUNT(*) FROM messages m WHERE m.room_id=r.id AND m.created_at>=rm.joined_at) AS visible_msgs
--     FROM (SELECT id FROM users WHERE email='수신자@회사.com') me
--     JOIN room_members rm ON rm.user_id=me.id
--     JOIN rooms r ON r.id=rm.room_id AND COALESCE(r.active,TRUE)
--    WHERE r.type='direct';
