"""
파트너(외부 초대) 가입자 삭제 스크립트

실행:
  python delete_partners.py          → 목록만 출력 (dry-run)
  python delete_partners.py --run    → 실제 삭제 실행

필요 패키지:
  pip install psycopg2-binary
"""

import sys
import psycopg2
from datetime import datetime

DRY_RUN = '--run' not in sys.argv

DB = {
    'host':     '172.20.200.231',
    'port':     55433,
    'dbname':   'talk',
    'user':     'talkuser',
    'password': 'talkuser@8282!',
}

def main():
    conn = psycopg2.connect(**DB)
    conn.autocommit = False
    cur = conn.cursor()

    mode = 'DRY-RUN' if DRY_RUN else '실제 실행'
    print(f'\n━━━ 파트너 가입자 삭제 스크립트 [{mode}] ━━━\n')

    try:
        # ── 1. 삭제 대상 조회 ──────────────────────────────────────
        cur.execute("""
            SELECT
                u.id          AS user_id,
                u.email,
                u.username,
                u.created_at,
                t.id          AS tenant_id,
                t.tenant_id   AS tenant_code,
                t.tenant_name,
                t.member_type
            FROM users u
            JOIN tenants t ON t.id = u.tenant_id
            WHERE t.member_type = 9
              AND t.tenant_id LIKE 'P-%'
            ORDER BY u.created_at DESC
        """)
        targets = cur.fetchall()
        cols = [d[0] for d in cur.description]
        rows = [dict(zip(cols, r)) for r in targets]

        if not rows:
            print('삭제 대상 파트너 가입자가 없습니다.')
            return

        print(f'삭제 대상: {len(rows)}명\n')
        print(f"{'No':>4}  {'테넌트코드':<12}  {'이름':<16}  {'이메일':<32}  {'가입일'}")
        print('─' * 80)
        for i, r in enumerate(rows, 1):
            date = r['created_at'].strftime('%Y-%m-%d') if r['created_at'] else '-'
            print(f"{i:>4}  {(r['tenant_code'] or ''):<12}  {(r['username'] or ''):<16}  {(r['email'] or ''):<32}  {date}")
        print('─' * 80)

        if DRY_RUN:
            print('\n※ dry-run 모드입니다. 실제 삭제하려면:')
            print('  python delete_partners.py --run\n')
            return

        # ── 2. 삭제 실행 ──────────────────────────────────────────
        user_ids   = [r['user_id']   for r in rows]
        tenant_ids = list({r['tenant_id'] for r in rows})
        emails     = [r['email']     for r in rows]

        # 2-1. partner_invites
        cur.execute("DELETE FROM partner_invites WHERE partner_id = ANY(%s)", (user_ids,))
        print(f'✓ partner_invites  삭제: {cur.rowcount}건')

        # 2-2. external_invites
        cur.execute("DELETE FROM external_invites WHERE invitee_email = ANY(%s)", (emails,))
        print(f'✓ external_invites 삭제: {cur.rowcount}건')

        # 2-3. room_members
        cur.execute("DELETE FROM room_members WHERE user_id = ANY(%s)", (user_ids,))
        print(f'✓ room_members     삭제: {cur.rowcount}건')

        # 2-4. messages — 익명화 (이력 보존)
        cur.execute("""
            UPDATE messages
            SET sender_id = NULL, sender_name = '(탈퇴한 파트너)'
            WHERE sender_id = ANY(%s)
        """, (user_ids,))
        print(f'✓ messages         익명화: {cur.rowcount}건')

        # 2-5. users
        cur.execute("DELETE FROM users WHERE id = ANY(%s)", (user_ids,))
        print(f'✓ users            삭제: {cur.rowcount}건')

        # 2-6. tenants (P-NNN)
        cur.execute("DELETE FROM tenants WHERE id = ANY(%s)", (tenant_ids,))
        print(f'✓ tenants          삭제: {cur.rowcount}건')

        conn.commit()
        print(f'\n✅ 완료: 파트너 가입자 {len(rows)}명 삭제됨\n')

    except Exception as e:
        conn.rollback()
        print(f'\n❌ 오류 발생 — 롤백됨\n{e}\n')
        sys.exit(1)

    finally:
        cur.close()
        conn.close()

if __name__ == '__main__':
    main()
