-- ================================================================
--  02_migrate.sql — ERP알림(erp.k-fs.co.kr) 발송 메시지를 ERP(erp@k-fs.co.kr)로 일괄 이관
--
--  ★ 기본값은 마지막 줄 ROLLBACK (= 드라이런). 결과 확인 후 ROLLBACK → COMMIT 으로 바꿔 재실행.
--  ★ 실행 전 필수: /api/sendmsg 의 오타 이메일 보정(서버 수정 + 재시작) — README 참조.
--     안 하면 이관 직후 ERP알림 방이 다시 생긴다(서버가 발신자 id 를 메모리 캐시함).
--  실행: docker exec -i talk-db psql -U talkuser -d talk -v ON_ERROR_STOP=1 -f - < 02_migrate.sql
--
--  처리 방식 (방 단위)
--   MERGE : 수신자가 이미 ERP 방을 가진 경우 → ERP알림 방의 메시지를 ERP 방으로 이동,
--           ERP알림 방은 멤버 제거 + status='closed', active=FALSE (삭제하지 않음)
--   SWAP  : ERP 방이 없는 경우 → ERP알림 방의 멤버를 ERP 계정으로 교체 (방/메시지 그대로)
--   공통  : messages.sender_id/sender_name/sender_avatar 를 ERP 계정 값으로 변경
--
--  안전장치
--   - 단일 트랜잭션. 검증 실패 시 RAISE EXCEPTION → 전체 자동 롤백 (부분 반영 없음)
--   - 대상 방 rooms 행 FOR UPDATE 잠금 → 이관 중 해당 방 신규 메시지 INSERT 는 대기(수 초)
--   - lock_timeout 5s: 잠금 못 잡으면 즉시 실패(운영 트래픽 장시간 블로킹 방지)
--   - 변경 전 원본을 bak_erpmig_20261117_* 테이블로 백업 (99_rollback.sql 에서 사용)
--   - 재실행 방지: 백업 테이블이 이미 있으면 CREATE TABLE 단계에서 실패
--
--  pgAdmin 실행 시: 전체 선택 후 F5. 결과는 Messages 탭(NOTICE)에서 확인.
--   오류가 나면 이후 문장은 실행되지 않음 → 반드시 'ROLLBACK;' 한 줄을 따로 실행해 세션 정리.
--  psql 실행 시: -v ON_ERROR_STOP=1 옵션 필수.
-- ================================================================

BEGIN;
SET LOCAL lock_timeout      = '5s';
SET LOCAL statement_timeout = '5min';

-- ── 1. 계정 식별 (LOWER 매칭이 2건 이상이면 스칼라 서브쿼리 오류로 자동 중단) ──
CREATE TEMP TABLE _mig_ids ON COMMIT DROP AS
SELECT (SELECT id FROM users WHERE LOWER(email) = 'erp.k-fs.co.kr') AS old_id,
       (SELECT id FROM users WHERE LOWER(email) = 'erp@k-fs.co.kr') AS new_id;

-- ── 2. ERP알림 관련 방 수집 (멤버 / 나간 이력 / 발신 메시지 중 하나라도 있는 방) ──
CREATE TEMP TABLE _mig_rooms ON COMMIT DROP AS
SELECT x.room_id AS old_room_id,
       NULL::uuid        AS recipient_id,
       NULL::boolean     AS recipient_is_member,
       NULL::timestamptz AS last_msg_at,
       NULL::text        AS action,
       NULL::uuid        AS target_room_id
  FROM (SELECT rm.room_id FROM room_members rm      JOIN _mig_ids i ON rm.user_id   = i.old_id
        UNION
        SELECT lh.room_id FROM room_left_history lh JOIN _mig_ids i ON lh.user_id   = i.old_id
        UNION
        SELECT m.room_id  FROM messages m           JOIN _mig_ids i ON m.sender_id  = i.old_id) x;

-- ── 3. 사전 검증 + 수신자 확정 ──
DO $$
DECLARE
  v_old uuid; v_new uuid; v_bad int;
BEGIN
  SELECT old_id, new_id INTO v_old, v_new FROM _mig_ids;
  IF v_old IS NULL THEN RAISE EXCEPTION '[ABORT] erp.k-fs.co.kr 계정 없음'; END IF;
  IF v_new IS NULL THEN RAISE EXCEPTION '[ABORT] erp@k-fs.co.kr 계정 없음'; END IF;
  IF v_old = v_new THEN RAISE EXCEPTION '[ABORT] 두 계정 id 동일'; END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'rooms' AND column_name = 'active') THEN
    RAISE EXCEPTION '[ABORT] rooms.active 컬럼 없음';
  END IF;

  IF (SELECT tenant_id FROM users WHERE id = v_old)
     IS DISTINCT FROM (SELECT tenant_id FROM users WHERE id = v_new) THEN
    RAISE EXCEPTION '[ABORT] 두 계정의 테넌트가 다름 (sender_tenant_name 정합성)';
  END IF;

  IF NOT (SELECT COALESCE(is_notify_sender, FALSE) FROM users WHERE id = v_new) THEN
    RAISE EXCEPTION '[ABORT] ERP 계정 is_notify_sender=FALSE — 봇방(알림카드) 렌더 안 됨';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM _mig_rooms) THEN
    RAISE EXCEPTION '[ABORT] 이관 대상 방 0건 (이미 처리됨?)';
  END IF;

  -- 그룹방 포함 금지
  SELECT COUNT(*) INTO v_bad FROM _mig_rooms m JOIN rooms r ON r.id = m.old_room_id
   WHERE r.type <> 'direct';
  IF v_bad > 0 THEN RAISE EXCEPTION '[ABORT] ERP알림이 속한 그룹방 % 건', v_bad; END IF;

  -- 수신자는 방당 최대 1명
  SELECT COUNT(*) INTO v_bad FROM _mig_rooms m
   WHERE (SELECT COUNT(DISTINCT p.user_id)
            FROM (SELECT user_id FROM room_members      WHERE room_id = m.old_room_id
                  UNION
                  SELECT user_id FROM room_left_history WHERE room_id = m.old_room_id) p
           WHERE p.user_id <> v_old) > 1;
  IF v_bad > 0 THEN RAISE EXCEPTION '[ABORT] 참여자 3명 이상인 ERP알림 방 % 건', v_bad; END IF;

  -- ERP 계정이 이미 들어있는 ERP알림 방 금지
  SELECT COUNT(*) INTO v_bad FROM _mig_rooms m
   WHERE EXISTS (SELECT 1 FROM room_members      WHERE room_id = m.old_room_id AND user_id = v_new)
      OR EXISTS (SELECT 1 FROM room_left_history WHERE room_id = m.old_room_id AND user_id = v_new);
  IF v_bad > 0 THEN RAISE EXCEPTION '[ABORT] ERP 계정이 이미 포함된 ERP알림 방 % 건', v_bad; END IF;

  UPDATE _mig_rooms m SET
    recipient_id = (SELECT p.user_id
                      FROM (SELECT user_id FROM room_members      WHERE room_id = m.old_room_id
                            UNION
                            SELECT user_id FROM room_left_history WHERE room_id = m.old_room_id) p
                     WHERE p.user_id <> v_old LIMIT 1),
    last_msg_at  = (SELECT MAX(created_at) FROM messages WHERE room_id = m.old_room_id);

  UPDATE _mig_rooms m SET
    recipient_is_member = (m.recipient_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM room_members WHERE room_id = m.old_room_id AND user_id = m.recipient_id));
END $$;

-- ── 4. 영향 범위(ERP알림 방 + 수신자의 기존 ERP 방) 확정 및 잠금 ──
CREATE TEMP TABLE _mig_scope ON COMMIT DROP AS
SELECT old_room_id AS room_id FROM _mig_rooms
UNION
SELECT t.id
  FROM rooms t
  JOIN room_members a ON a.room_id = t.id
  JOIN _mig_ids i     ON a.user_id = i.new_id
  JOIN room_members b ON b.room_id = t.id
 WHERE t.type = 'direct'
   AND b.user_id IN (SELECT recipient_id FROM _mig_rooms WHERE recipient_id IS NOT NULL);

DO $$
BEGIN
  PERFORM 1 FROM rooms WHERE id IN (SELECT room_id FROM _mig_scope) ORDER BY id FOR UPDATE;
END $$;

-- ── 5. 백업 (같은 트랜잭션 — COMMIT 시 함께 저장, ROLLBACK 시 함께 사라짐) ──
CREATE TABLE bak_erpmig_20261117_ids               AS SELECT * FROM _mig_ids;
CREATE TABLE bak_erpmig_20261117_scope             AS SELECT * FROM _mig_scope;
CREATE TABLE bak_erpmig_20261117_rooms             AS
  SELECT * FROM rooms             WHERE id      IN (SELECT room_id FROM _mig_scope);
CREATE TABLE bak_erpmig_20261117_room_members      AS
  SELECT * FROM room_members      WHERE room_id IN (SELECT room_id FROM _mig_scope);
CREATE TABLE bak_erpmig_20261117_room_left_history AS
  SELECT * FROM room_left_history WHERE room_id IN (SELECT room_id FROM _mig_scope);
CREATE TABLE bak_erpmig_20261117_message_reads     AS
  SELECT * FROM message_reads     WHERE room_id IN (SELECT room_id FROM _mig_scope);
CREATE TABLE bak_erpmig_20261117_messages          AS
  SELECT id, room_id, sender_id, sender_name, sender_avatar, created_at
    FROM messages WHERE room_id IN (SELECT room_id FROM _mig_scope);
DO $$
BEGIN
  IF to_regclass('public.message_edits') IS NOT NULL THEN
    EXECUTE 'CREATE TABLE bak_erpmig_20261117_message_edits AS
               SELECT id, room_id FROM message_edits
                WHERE room_id IN (SELECT room_id FROM _mig_scope)';
  END IF;
END $$;

-- ── 6. 이관 본작업 + 사후 검증 ──
DO $$
DECLARE
  v_old uuid; v_new uuid; v_new_name text; v_new_avatar text;
  r record; v_target uuid; v_cnt int; v_bad int;
  v_before bigint; v_after bigint; v_merge int := 0; v_swap int := 0; v_msg int;
BEGIN
  SELECT old_id, new_id INTO v_old, v_new FROM _mig_ids;
  SELECT username, avatar_base64 INTO v_new_name, v_new_avatar FROM users WHERE id = v_new;

  SELECT COUNT(*) INTO v_before FROM bak_erpmig_20261117_messages;

  -- 같은 수신자의 방은 최근 대화 순으로 처리 → 첫 방이 SWAP 되면 다음 방은 그 방으로 MERGE
  FOR r IN SELECT * FROM _mig_rooms ORDER BY recipient_id, last_msg_at DESC NULLS LAST, old_room_id LOOP
    v_target := NULL;

    IF r.recipient_is_member THEN
      SELECT COUNT(*) INTO v_cnt
        FROM rooms t
       WHERE t.type = 'direct' AND t.id <> r.old_room_id
         AND EXISTS (SELECT 1 FROM room_members a WHERE a.room_id = t.id AND a.user_id = v_new)
         AND EXISTS (SELECT 1 FROM room_members b WHERE b.room_id = t.id AND b.user_id = r.recipient_id);
      IF v_cnt > 1 THEN
        RAISE EXCEPTION '[ABORT] 수신자 % 의 ERP 방이 % 개 (중복방 선정리 필요)', r.recipient_id, v_cnt;
      END IF;
      IF v_cnt = 1 THEN
        SELECT t.id INTO v_target
          FROM rooms t
         WHERE t.type = 'direct' AND t.id <> r.old_room_id
           AND EXISTS (SELECT 1 FROM room_members a WHERE a.room_id = t.id AND a.user_id = v_new)
           AND EXISTS (SELECT 1 FROM room_members b WHERE b.room_id = t.id AND b.user_id = r.recipient_id);
        IF (SELECT COUNT(*) FROM room_members WHERE room_id = v_target) <> 2 THEN
          RAISE EXCEPTION '[ABORT] 대상 ERP 방 % 멤버 수가 2 가 아님', v_target;
        END IF;
        -- 나간 이력이 섞이면 메시지 노출 기준(joined_at vs left_at)이 꼬이므로 수동 처리 대상
        IF EXISTS (SELECT 1 FROM room_left_history
                    WHERE user_id = r.recipient_id AND room_id IN (r.old_room_id, v_target)) THEN
          RAISE EXCEPTION '[ABORT] 수신자 % 의 나간 이력 존재 (방 %, %) — 수동 확인 필요',
                          r.recipient_id, r.old_room_id, v_target;
        END IF;
      END IF;
    END IF;

    IF v_target IS NOT NULL THEN
      -- ===== MERGE =====
      UPDATE messages SET room_id = v_target WHERE room_id = r.old_room_id;
      GET DIAGNOSTICS v_msg = ROW_COUNT;

      IF to_regclass('public.message_edits') IS NOT NULL THEN
        EXECUTE 'UPDATE message_edits SET room_id = $1 WHERE room_id = $2'
          USING v_target, r.old_room_id;
      END IF;

      -- 옮긴 과거 메시지가 보이도록 수신자 joined_at 을 이른 쪽으로
      UPDATE room_members t
         SET joined_at = LEAST(t.joined_at, o.joined_at)
        FROM room_members o
       WHERE t.room_id = v_target      AND t.user_id = r.recipient_id
         AND o.room_id = r.old_room_id AND o.user_id = r.recipient_id;

      -- 읽음 커서: 늦은 쪽 유지 (배지 급증 방지)
      INSERT INTO message_reads (user_id, room_id, last_read_at)
      SELECT user_id, v_target, last_read_at
        FROM message_reads
       WHERE room_id = r.old_room_id AND user_id = r.recipient_id
      ON CONFLICT (user_id, room_id)
      DO UPDATE SET last_read_at = GREATEST(message_reads.last_read_at, EXCLUDED.last_read_at);

      DELETE FROM message_reads WHERE room_id = r.old_room_id;
      DELETE FROM room_members  WHERE room_id = r.old_room_id;
      UPDATE rooms SET status = 'closed', active = FALSE WHERE id = r.old_room_id;

      UPDATE _mig_rooms SET action = 'MERGE', target_room_id = v_target
       WHERE old_room_id = r.old_room_id;
      v_merge := v_merge + 1;
      RAISE NOTICE 'MERGE % -> % (메시지 % 건)', r.old_room_id, v_target, v_msg;
    ELSE
      -- ===== SWAP =====
      UPDATE room_members      SET user_id = v_new WHERE room_id = r.old_room_id AND user_id = v_old;
      UPDATE room_left_history SET user_id = v_new WHERE room_id = r.old_room_id AND user_id = v_old;
      DELETE FROM message_reads
       WHERE room_id = r.old_room_id AND user_id = v_old
         AND EXISTS (SELECT 1 FROM message_reads x WHERE x.room_id = r.old_room_id AND x.user_id = v_new);
      UPDATE message_reads     SET user_id = v_new WHERE room_id = r.old_room_id AND user_id = v_old;

      UPDATE _mig_rooms SET action = 'SWAP', target_room_id = r.old_room_id
       WHERE old_room_id = r.old_room_id;
      v_swap := v_swap + 1;
      RAISE NOTICE 'SWAP  %', r.old_room_id;
    END IF;
  END LOOP;

  -- 공통: 영향 범위 방의 created_by (pending 표시 로직 동일 유지)
  UPDATE rooms SET created_by = v_new
   WHERE created_by = v_old AND id IN (SELECT room_id FROM _mig_scope);

  -- 공통: 발신자 정보 교체
  UPDATE messages
     SET sender_id     = v_new,
         sender_name   = v_new_name,
         sender_avatar = CASE WHEN sender_avatar IS NULL THEN NULL ELSE v_new_avatar END
   WHERE sender_id = v_old;
  GET DIAGNOSTICS v_msg = ROW_COUNT;
  RAISE NOTICE '발신자 교체 메시지 % 건', v_msg;

  -- ===== 사후 검증 (하나라도 실패 시 전체 롤백) =====
  SELECT COUNT(*) INTO v_after FROM messages WHERE room_id IN (SELECT room_id FROM _mig_scope);
  IF v_after <> v_before THEN
    RAISE EXCEPTION '[ABORT] 메시지 건수 불일치 before=% after=%', v_before, v_after;
  END IF;

  SELECT COUNT(*) INTO v_bad
    FROM bak_erpmig_20261117_messages b LEFT JOIN messages m ON m.id = b.id
   WHERE m.id IS NULL;
  IF v_bad > 0 THEN RAISE EXCEPTION '[ABORT] 사라진 메시지 % 건', v_bad; END IF;

  IF EXISTS (SELECT 1 FROM messages          WHERE sender_id = v_old) THEN
    RAISE EXCEPTION '[ABORT] ERP알림 발신 메시지 잔존'; END IF;
  IF EXISTS (SELECT 1 FROM room_members      WHERE user_id   = v_old) THEN
    RAISE EXCEPTION '[ABORT] ERP알림 room_members 잔존'; END IF;
  IF EXISTS (SELECT 1 FROM room_left_history WHERE user_id   = v_old) THEN
    RAISE EXCEPTION '[ABORT] ERP알림 room_left_history 잔존'; END IF;

  -- 현재 멤버였던 수신자 → ERP 활성 1:1 방이 정확히 1개
  SELECT COUNT(*) INTO v_bad FROM (
    SELECT DISTINCT recipient_id FROM _mig_rooms WHERE recipient_is_member
  ) rc
   WHERE (SELECT COUNT(*) FROM rooms t
           WHERE t.type = 'direct' AND COALESCE(t.active, TRUE)
             AND EXISTS (SELECT 1 FROM room_members a WHERE a.room_id = t.id AND a.user_id = v_new)
             AND EXISTS (SELECT 1 FROM room_members b WHERE b.room_id = t.id AND b.user_id = rc.recipient_id)) <> 1;
  IF v_bad > 0 THEN RAISE EXCEPTION '[ABORT] ERP 방이 1개가 아닌 수신자 % 명', v_bad; END IF;

  -- MERGE 로 옮긴 메시지는 전부 대상 방에 있어야 함
  SELECT COUNT(*) INTO v_bad
    FROM bak_erpmig_20261117_messages b
    JOIN _mig_rooms mr ON mr.old_room_id = b.room_id AND mr.action = 'MERGE'
    JOIN messages m    ON m.id = b.id
   WHERE m.room_id <> mr.target_room_id;
  IF v_bad > 0 THEN RAISE EXCEPTION '[ABORT] MERGE 미이동 메시지 % 건', v_bad; END IF;

  RAISE NOTICE '완료: MERGE % 방 / SWAP % 방 / 메시지 총 % 건 보존', v_merge, v_swap, v_after;
END $$;

-- ── 7. 결과 요약 (확인용) ──
SELECT action, COUNT(*) AS rooms FROM _mig_rooms GROUP BY action ORDER BY action;

SELECT mr.action, mr.old_room_id, mr.target_room_id, u.username AS recipient, u.email,
       (SELECT COUNT(*) FROM messages m WHERE m.room_id = mr.target_room_id) AS msgs_in_target
  FROM _mig_rooms mr LEFT JOIN users u ON u.id = mr.recipient_id
 ORDER BY mr.action, u.username;

-- ════════════════════════════════════════════════════════════════
--  드라이런 결과 확인 후, 실제 반영 시 아래 ROLLBACK 을 COMMIT 으로 변경하여 재실행
-- ════════════════════════════════════════════════════════════════
ROLLBACK;
