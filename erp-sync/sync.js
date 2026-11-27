// 경로: erp-sync/sync.js
// 수정: 2026-03-17 (3차)
// - 처리 진행 로그 추가 (매 1건마다 테넌트/이름/이메일 출력)
// - DEBUG 모드 추가 (--debug 또는 DEBUG=true 환경변수)
// - 각 단계별 상세 로그 출력
// - ERP 연결 / 쿼리 / 필터 / users 처리 전 과정 추적
// [버그수정 1] erp_users UPDATE 전에 기존 값 먼저 조회 (prevEmail 정확성)
// [버그수정 2] users INSERT ON CONFLICT 시 tenant/password/is_active 갱신
// [is_active] 퇴사(retire_yn=Y) → is_active=false / is_locked 는 로그인실패 전용

'use strict'

const { Pool } = require('pg')
const bcrypt   = require('bcrypt')

const ERP_HOST  = process.env.ERP_HOST  || '172.20.200.130'
const ERP_PORT  = parseInt(process.env.ERP_PORT  || '5432')
const ERP_DB    = process.env.ERP_DB    || 'kfiamdb'
const ERP_USER  = process.env.ERP_USER  || 'aiuser'
const ERP_PASS  = process.env.ERP_PASS  || 'ai5100'

const AT_HOST   = process.env.AT_HOST   || 'postgres'
const AT_PORT   = parseInt(process.env.AT_PORT   || '5432')
const AT_DB     = process.env.AT_DB     || 'talk'
const AT_USER   = process.env.AT_USER   || 'talk'
const AT_PASS   = process.env.AT_PASS   || 'Admin123!'

const BCRYPT_ROUNDS = parseInt(process.env.BCRYPT_ROUNDS || '10')

// ── 디버그 모드 ───────────────────────────────────────────────
// 실행: node sync.js --debug
// 또는: DEBUG=true node sync.js
const IS_DEBUG = process.argv.includes('--debug') || process.env.DEBUG === 'true'

function log(level, msg, data='') {
  const prefix = `[${new Date().toISOString()}] [${level}]`
  if (data) {
    console.log(prefix, msg, typeof data === 'object' ? JSON.stringify(data, null, 2) : data)
  } else {
    console.log(prefix, msg)
  }
}

function debug(msg, data) {
  if (!IS_DEBUG) return
  const prefix = `[${new Date().toISOString()}] [DEBUG]`
  if (data !== undefined) {
    console.log('\x1b[36m' + prefix, msg, typeof data === 'object' ? JSON.stringify(data, null, 2) : data, '\x1b[0m')
  } else {
    console.log('\x1b[36m' + prefix, msg, '\x1b[0m')
  }
}

const erpPool = new Pool({ host:ERP_HOST, port:ERP_PORT, database:ERP_DB, user:ERP_USER, password:ERP_PASS, connectionTimeoutMillis:10000 })
const atPool  = new Pool({ host:AT_HOST,  port:AT_PORT,  database:AT_DB,  user:AT_USER,  password:AT_PASS,  connectionTimeoutMillis:10000 })

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
function isValidEmail(e) { return EMAIL_RE.test(e) }

// ── 오류 로그 INSERT 헬퍼 ──────────────────────────────────────
async function writeErrorLog(client, syncId, { emp_no, email, company_id, company_nm, error_type, error_msg, raw_data }) {
  try {
    await client.query(`
      INSERT INTO erp_sync_error_log
        (sync_id, emp_no, email, company_id, company_nm, error_type, error_msg, raw_data)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    `, [
      syncId, emp_no||null, email||null, company_id||null, company_nm||null,
      error_type, error_msg||null, raw_data ? JSON.stringify(raw_data) : null,
    ])
  } catch (e) {
    log('WARN', `오류 로그 저장 실패: ${e.message}`)
  }
}

// ── CLI / 환경변수 필터 파싱 ──────────────────────────────────
function parseFilter() {
  const args = process.argv.slice(2)
  const get  = (flag) => {
    const i = args.indexOf(flag)
    return i >= 0 && args[i+1] ? args[i+1] : null
  }
  return {
    tenantIds: (get('--tenant') || process.env.SYNC_TENANT_ID || '')
                 .split(',').map(s => s.trim().toUpperCase()).filter(Boolean),
    empNos:    (get('--empno')  || process.env.SYNC_EMP_NO   || '')
                 .split(',').map(s => s.trim()).filter(Boolean),
    userIds:   (get('--userid') || process.env.SYNC_USER_ID  || '')
                 .split(',').map(s => s.trim()).filter(Boolean),
  }
}

async function sync() {
  const start  = Date.now()
  const filter = parseFilter()
  const isFiltered = filter.tenantIds.length > 0 || filter.empNos.length > 0 || filter.userIds.length > 0

  log('INFO', `=== ERP 동기화 시작 === ${IS_DEBUG ? '[DEBUG 모드]' : ''}`)
  if (isFiltered) log('INFO', '필터 적용:', filter)

  // 진행률 로그 간격 (LOG_PROGRESS_EVERY 환경변수로 조정 가능, 기본 1=전체)
  const PROGRESS_EVERY = parseInt(process.env.LOG_PROGRESS_EVERY || '1')

  // ── DEBUG: 환경 변수 출력 ─────────────────────────────────
  debug('환경변수 확인', {
    ERP: { host: ERP_HOST, port: ERP_PORT, db: ERP_DB, user: ERP_USER },
    AT:  { host: AT_HOST,  port: AT_PORT,  db: AT_DB,  user: AT_USER  },
    BCRYPT_ROUNDS, isFiltered, filter,
  })

  const stats = {
    tenantNew:0, tenantUpdated:0, userNew:0, userUpdated:0,
    chgEmail:0, chgUsername:0, chgTenant:0, chgPassword:0, chgLock:0,
    userLocked:0, userUnlocked:0, emailSkipped:0, errors:0, errorUsers:0,
  }

  // ── 1. ERP DB 연결 테스트 ─────────────────────────────────
  debug(`ERP DB 연결 시도: ${ERP_HOST}:${ERP_PORT}/${ERP_DB}`)
  let erpClient
  try {
    erpClient = await erpPool.connect()
    debug('ERP DB 연결 성공')
    const { rows: ver } = await erpClient.query('SELECT version()')
    debug('ERP DB 버전:', ver[0]?.version?.split(' ').slice(0,2).join(' '))
    erpClient.release()
  } catch (connErr) {
    log('ERROR', `ERP DB 연결 실패: ${connErr.message}`)
    debug('연결 오류 상세:', { code: connErr.code, address: connErr.address, port: connErr.port })
    return
  }

  // ── 2. ERP getAssetErpUser() 함수 존재 확인 ───────────────
  debug('getAssetErpUser() 함수 존재 여부 확인')
  try {
    const erpConn = await erpPool.connect()
    const { rows: fnCheck } = await erpConn.query(`
      SELECT routine_name FROM information_schema.routines
      WHERE routine_name = 'getasseterpuser'
      LIMIT 1
    `)
    if (fnCheck.length === 0) {
      log('WARN', 'getAssetErpUser() 함수가 ERP DB에 없습니다 — 대소문자 확인 필요')
      debug('사용 가능한 함수 목록 조회 중...')
      const { rows: fns } = await erpConn.query(`
        SELECT routine_name FROM information_schema.routines
        WHERE routine_type = 'FUNCTION'
        AND routine_name ILIKE '%erp%'
        LIMIT 10
      `)
      debug('ERP 관련 함수:', fns.map(r => r.routine_name))
    } else {
      debug('getAssetErpUser() 함수 확인 완료')
    }
    erpConn.release()
  } catch (e) {
    debug('함수 확인 중 오류 (무시):', e.message)
  }

  // ── 3. ERP 데이터 조회 ────────────────────────────────────
  let erpRows = []
  try {
    const erp_params = []
    const erp_conditions = []

    if (filter.tenantIds.length > 0) {
      erp_params.push(filter.tenantIds)
      erp_conditions.push(`UPPER(TRIM(company_domain)) = ANY($${erp_params.length})`)
    }
    if (filter.empNos.length > 0) {
      erp_params.push(filter.empNos)
      erp_conditions.push(`emp_no = ANY($${erp_params.length})`)
    }

    const erp_where = erp_conditions.length > 0
      ? 'WHERE ' + erp_conditions.join(' AND ')
      : ''

    debug('ERP 쿼리 WHERE 조건:', erp_where || '(없음 — 전체 조회)')

    const erp_sql = `
      SELECT
        company_id, company_nm, company_domain,
        emp_id, emp_no, emp_nm, email_addr, retire_yn,
        pw AS pw_enc
      FROM public.getAssetErpUser(NULL::varchar)
      ${erp_where}
      ORDER BY company_id, emp_id
    `
    debug('ERP SQL 실행:', erp_sql.replace(/\s+/g, ' ').trim())
    debug('ERP SQL 파라미터:', erp_params)

    const { rows } = await erpPool.query(erp_sql, erp_params)
    erpRows = rows
    debug(`ERP 조회 결과 ${erpRows.length}건`)

    if (IS_DEBUG && erpRows.length > 0) {
      debug('ERP 첫 3건 샘플 (pw_enc 마스킹):', erpRows.slice(0, 3).map(r => ({
        ...r, pw_enc: r.pw_enc ? '***' : null
      })))
    }
    if (IS_DEBUG && erpRows.length === 0) {
      debug('조회 결과 0건 — company_domain 값 확인을 위해 전체 조회 시도')
      try {
        const { rows: allRows } = await erpPool.query(`
          SELECT DISTINCT company_domain, company_nm, COUNT(*) as cnt
          FROM public.getAssetErpUser(NULL::varchar)
          GROUP BY company_domain, company_nm
          ORDER BY cnt DESC
          LIMIT 20
        `)
        debug('ERP 전체 company_domain 목록:', allRows)
      } catch (e2) {
        debug('전체 조회 실패:', e2.message)
      }
    }

    // users.id 필터
    if (filter.userIds.length > 0) {
      const { rows: uidRows } = await atPool.query(
        `SELECT email FROM users WHERE id = ANY($1)`, [filter.userIds]
      )
      const allowedEmails = new Set(uidRows.map(r => r.email.toLowerCase()))
      debug('userId 필터 이메일 목록:', [...allowedEmails])
      erpRows = erpRows.filter(r => r.email_addr && allowedEmails.has(r.email_addr.trim().toLowerCase()))
      debug(`userId 필터 후 ${erpRows.length}건`)
    }

    log('INFO', `ERP 조회 완료: ${erpRows.length}건${isFiltered ? ' (필터 적용)' : ''}`)
    log('INFO', '[1/3] ERP DB 조회 완료')
  } catch (e) {
    log('ERROR', 'ERP DB 조회 실패', e.message)
    debug('조회 오류 상세:', { code: e.code, detail: e.detail, hint: e.hint })
    return
  }

  // ── 4. AT DB 연결 확인 ───────────────────────────────────
  debug(`AT DB 연결 시도: ${AT_HOST}:${AT_PORT}/${AT_DB}`)
  const atClient = await atPool.connect()
  debug('AT DB 연결 성공')

  // ── 5. AT DB 테이블 존재 확인 ─────────────────────────────
  if (IS_DEBUG) {
    const { rows: tables } = await atClient.query(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name
    `)
    debug('AT DB 테이블 목록:', tables.map(r => r.table_name))

    const { rows: tenantCount } = await atClient.query('SELECT COUNT(*) FROM tenants')
    const { rows: userCount   } = await atClient.query('SELECT COUNT(*) FROM users')
    debug('현재 AT DB 상태:', {
      tenants: tenantCount[0].count,
      users:   userCount[0].count,
    })
  }

  let syncId = null

  try {
    const filterDesc = isFiltered ? JSON.stringify(filter) : null
    const { rows: logRows } = await atClient.query(`
      INSERT INTO erp_sync_log (erp_rows, status, started_at, message)
      VALUES ($1, 'running', NOW(), $2)
      RETURNING id
    `, [erpRows.length, filterDesc ? `필터: ${filterDesc}` : null])
    syncId = logRows[0].id
    log('INFO', `동기화 배치 ID: ${syncId}`)

    await atClient.query('BEGIN')
    debug('트랜잭션 BEGIN')

    // erp_users 테이블 보장
    // [FIX 2026-04-24] PK를 emp_no → emp_id 로 변경 (emp_no는 회사내 사번으로 중복 가능)
    await atClient.query(`
      CREATE TABLE IF NOT EXISTS erp_users (
        emp_id VARCHAR(50) PRIMARY KEY,
        emp_no VARCHAR(50), company_id VARCHAR(50),
        company_domain VARCHAR(255), email_addr VARCHAR(255),
        pwd VARCHAR(255), emp_nm VARCHAR(100), company_nm VARCHAR(100),
        retire_yn CHAR(1), user_id UUID,
        synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    // emp_no 조회 성능을 위한 인덱스 (PK는 아님)
    await atClient.query(`CREATE INDEX IF NOT EXISTS idx_erp_users_emp_no ON erp_users(emp_no)`).catch(() => {})
    await atClient.query(`CREATE INDEX IF NOT EXISTS idx_erp_users_company_emp_no ON erp_users(company_id, emp_no)`).catch(() => {})
    debug('erp_users 테이블 확인')

    // ── tenants UPSERT ────────────────────────────────────
    const tenantMap = new Map()
    const uniqueTenants = [...new Map(
      erpRows.filter(r => r.company_domain && r.company_nm)
             .map(r => [r.company_domain.trim().toUpperCase(),
                        { key: r.company_domain.trim().toUpperCase(), name: r.company_nm.trim() }])
    ).values()]

    debug(`고유 테넌트 ${uniqueTenants.length}개:`, uniqueTenants)

    for (const t of uniqueTenants) {
      // tenant_name UNIQUE 충돌 방지: 동명 회사는 "(tenant_id)" suffix 추가
      const { rows: nameCheck } = await atClient.query(
        `SELECT tenant_id FROM tenants WHERE tenant_name=$1 AND tenant_id!=$2 LIMIT 1`,
        [t.name, t.key]
      )
      const safeName = nameCheck.length > 0 ? `${t.name} (${t.key})` : t.name

      // [POLICY 2026-09-17] 동기화는 테넌트의 활성/외부공개를 절대 바꾸지 않는다.
      //   기존: ON CONFLICT 에서 is_active=true 로 되돌려, 관리자가 비활성으로 바꿔도
      //         다음 배치(01시/13시)에 활성으로 복구되는 문제가 있었다.
      //   신규 생성 초기값만 여기서 정한다 — 활성 TRUE / 외부공개 FALSE.
      //   [경고] DO UPDATE 절에 is_active, is_external_visible 을 추가하지 말 것.
      //          server.js 의 ensureTenantForErp(로그인 시점 동기화)도 같은 규칙이다.
      const { rows } = await atClient.query(`
        INSERT INTO tenants (tenant_id, tenant_name, is_active, tenant_type, is_external_visible)
        VALUES ($1, $2, true, 1, false)
        ON CONFLICT (tenant_id) DO UPDATE
          SET tenant_name = EXCLUDED.tenant_name, tenant_type = 1
        RETURNING id, tenant_id, (xmax <> 0) AS was_updated
      `, [t.key, safeName])
      tenantMap.set(rows[0].tenant_id, rows[0].id)
      if (rows[0].was_updated) { stats.tenantUpdated++; log('INFO', `테넌트 변경: ${t.key} → "${safeName}"`) }
      else                      { stats.tenantNew++;    debug(`테넌트 신규: ${t.key} (${safeName})`) }
    }
    log('INFO', `[2/3] 테넌트 처리 완료 — 신규 ${stats.tenantNew} / 변경 ${stats.tenantUpdated}`)

    // [FIX 2026-04-30 v24] 매핑 복구 — erp_users.user_id 가 NULL 인 행은 이메일(LOWER)로 자동 연결
    //   동기화가 한 번이라도 실패한 emp_id 는 user_id 매핑이 끊어져
    //   다음 동기화에서 신규 INSERT 가 또 발생할 위험이 있음 → 시안의 중복 케이스 발생 원인
    //   루프 전 단발성 UPDATE 로 끊어진 매핑을 복구
    try {
      const { rowCount: repaired } = await atClient.query(`
        UPDATE erp_users e
           SET user_id = u.id
          FROM users u
         WHERE e.user_id IS NULL
           AND e.email_addr IS NOT NULL
           AND LOWER(u.email) = LOWER(TRIM(e.email_addr))
      `)
      if (repaired > 0) {
        log('INFO', `[매핑복구] erp_users.user_id 복구 ${repaired}건 (이메일 매칭)`)
      }
    } catch (repairErr) {
      log('WARN', `[매핑복구] 실패 — 무시하고 계속`, repairErr.message)
    }

    log('INFO', `[3/3] 사용자 처리 시작 — 총 ${erpRows.length}건`)

    // ── users 처리 ────────────────────────────────────────
    let processedCount = 0
    for (const r of erpRows) {
      processedCount++
      if (processedCount % PROGRESS_EVERY === 0 || processedCount === 1 || processedCount === erpRows.length) {
        log('INFO', `[${processedCount}/${erpRows.length}] ${r.company_domain?.toUpperCase()||'?'} / ${r.emp_nm||'?'} <${r.email_addr||'?'}>`)
      }
      debug(`처리 중: emp_no=${r.emp_no} email=${r.email_addr} domain=${r.company_domain}`)

      // [FIX 2026-04-24] erp_users 원본 저장을 최상위로 이동
      //   → 이메일/테넌트/비번 오류로 users INSERT 스킵되더라도 erp_users에는 항상 기록
      //   → ERP 쪽 전체 건수와 erp_users 건수 일치 보장 (count 차이 해소)
      // [FIX 2026-04-24 추가] PK를 emp_no → emp_id 로 변경
      //   원인: emp_no는 회사 내 사번이라 회사 간 중복 발생 (1273 → 728로 45% 덮어써짐)
      //   emp_id는 ERP 전역 고유 (COUNT=1273=DISTINCT emp_id)
      try {
        await atClient.query(`SAVEPOINT sp_erp_users`)
        await atClient.query(`
          INSERT INTO erp_users (emp_id,emp_no,company_id,company_domain,email_addr,pwd,emp_nm,company_nm,retire_yn,synced_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
          ON CONFLICT (emp_id) DO UPDATE
            SET emp_no=$2, company_id=$3, company_domain=$4, email_addr=$5, pwd=$6,
                emp_nm=$7, company_nm=$8, retire_yn=$9, synced_at=NOW()
        `, [
          String(r.emp_id), r.emp_no, r.company_id, r.company_domain, r.email_addr || null, r.pw_enc||null,
          (r.emp_nm || '').trim(), r.company_nm, (r.retire_yn || 'N').trim().toUpperCase() === 'Y' ? 'Y' : 'N'
        ])
        await atClient.query(`RELEASE SAVEPOINT sp_erp_users`)
      } catch (rawErr) {
        await atClient.query(`ROLLBACK TO SAVEPOINT sp_erp_users`).catch(() => {})
        log('WARN', `erp_users 원본 저장 실패: emp_id=${r.emp_id} emp_no=${r.emp_no}`, rawErr.message)
      }

      if (!r.email_addr || !isValidEmail(r.email_addr.trim())) {
        log('WARN', `이메일 오류 스킵 (users 연결 제외, erp_users는 저장됨): emp_no=${r.emp_no} email=${r.email_addr}`)
        stats.emailSkipped++; stats.errorUsers++
        await writeErrorLog(atClient, syncId, {
          emp_no: r.emp_no, email: r.email_addr, company_id: r.company_id, company_nm: r.company_nm,
          error_type: 'EMAIL_INVALID', error_msg: `유효하지 않은 이메일: "${r.email_addr||'(없음)'}"`, raw_data: r,
        })
        continue
      }

      // [FIX 2026-04-30 v24] 이메일 대소문자 무시 — lowercase 정규화
      //   ERP 측에서 같은 사람의 이메일을 대소문자 다르게 보내도 talk-db 에서는 단일 행으로 처리
      const email     = (r.email_addr || '').trim().toLowerCase()
      const username  = (r.emp_nm || '').trim()
      const tenantKey = (r.company_domain || '').trim().toUpperCase()
      const tenantId  = tenantMap.get(tenantKey)
      const isRetired = (r.retire_yn || 'N').trim().toUpperCase() === 'Y'

      if (!tenantId) {
        log('WARN', `테넌트 없음 스킵 (users 연결 제외, erp_users는 저장됨): emp_no=${r.emp_no} domain=${r.company_domain}`)
        debug('현재 tenantMap:', Object.fromEntries(tenantMap))
        stats.errors++; stats.errorUsers++
        await writeErrorLog(atClient, syncId, {
          emp_no: r.emp_no, email, company_id: r.company_id, company_nm: r.company_nm,
          error_type: 'NO_TENANT', error_msg: `테넌트 매핑 실패: company_domain="${r.company_domain||'(없음)'}"`, raw_data: r,
        })
        continue
      }

      // 비밀번호 복호화
      let pwPlain = ''
      if (r.pw_enc && r.pw_enc.trim()) {
        debug(`비밀번호 복호화 시도: ${email}`)
        try {
          const { rows: dec } = await atClient.query(
            `SELECT public.to_decrypts($1::varchar) AS plain`, [r.pw_enc.trim()]
          )
          pwPlain = (dec[0]?.plain || '').trim()
          if (!pwPlain) {
            log('WARN', `복호화 결과 빈 문자열: ${email} (pw_enc 길이: ${r.pw_enc?.length})`)
          } else {
            debug(`복호화 성공: ${email} (길이: ${pwPlain.length}자, 첫2자: ${pwPlain.slice(0,2)}**)`)
          }
        } catch (decErr) {
          log('WARN', `비밀번호 복호화 실패: ${email}`, decErr.message)
          debug('복호화 오류 상세:', { code: decErr.code, message: decErr.message })
          await writeErrorLog(atClient, syncId, {
            emp_no: r.emp_no, email, company_id: r.company_id, company_nm: r.company_nm,
            error_type: 'DECRYPT_FAIL', error_msg: `복호화 오류: ${decErr.message}`,
            raw_data: { emp_no: r.emp_no, company_domain: r.company_domain },
          })
        }
      } else {
        debug(`비밀번호 없음: ${email} (pw_enc: ${r.pw_enc})`)
      }

      // [버그수정1] erp_users 기존 값 먼저 조회 (UPDATE 전에 prevEmail 확보)
      const { rows: erpExist } = await atClient.query(
        `SELECT emp_no, email_addr, user_id FROM erp_users WHERE emp_id=$1`, [String(r.emp_id)]
      )
      // [FIX 2026-04-30 v24] prevEmail 도 lowercase 정규화 (DB 에 대문자 변형으로 남아있는 과거 데이터 대비)
      const prevEmail  = (erpExist[0]?.email_addr || '').trim().toLowerCase() || null
      const prevUserId = erpExist[0]?.user_id    || null
      debug(`erp_users 기존값: prevEmail=${prevEmail} prevUserId=${prevUserId}`)

      // [FIX] erp_users raw 저장은 상단으로 이동됨 (이메일/테넌트 오류 건도 보존)
      // 여기서는 prevEmail, prevUserId만 사용

      let existingUser = null

      // [FIX 2026-04-30 v25] STEP 0 — users.erp_emp_id 직접 매칭 (1순위)
      //   가장 안정적: 이메일이 어떻게 변경되든(대소문자/도메인/완전 변경) emp_id 가 같으면 동일인
      //   v24 의 'erp_users.user_id 매핑 → users.id' 간접 경로를 'users.erp_emp_id' 직접 컬럼으로 교체
      //   erp_users.user_id 가 끊어져도 users.erp_emp_id 가 살아있으면 매칭 성공
      {
        const { rows } = await atClient.query(
          `SELECT u.id, u.username, u.email, u.tenant_id, u.password, u.is_locked,
                  u.is_active, u.erp_emp_id, t.member_type, u.invited_by
           FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.erp_emp_id=$1`,
          [String(r.emp_id)]
        )
        existingUser = rows[0] || null
        if (existingUser) debug(`erp_emp_id 매칭 성공: emp_id=${r.emp_id} → user_id=${existingUser.id}`)
      }

      // STEP 1 — erp_users.user_id 매핑 (2순위, v24 호환 유지)
      //   erp_users.user_id 가 살아있는데 users.erp_emp_id 가 아직 NULL 인 마이그레이션 직후 케이스 대응
      if (!existingUser && prevUserId) {
        const { rows } = await atClient.query(
          `SELECT u.id, u.username, u.email, u.tenant_id, u.password, u.is_locked,
                  u.is_active, u.erp_emp_id, t.member_type, u.invited_by
           FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1`, [prevUserId]
        )
        existingUser = rows[0] || null
      }

      // STEP 2 — 현재 이메일(LOWER) 매칭 (3순위)
      //   첫 동기화 시점: erp_emp_id 도 NULL, prevUserId 도 NULL
      //   이메일로 폴백해서 기존 사용자 찾고, 매칭 성공 시 erp_emp_id 백필 (아래 분기에서 처리)
      if (!existingUser) {
        const { rows } = await atClient.query(
          `SELECT u.id, u.username, u.email, u.tenant_id, u.password, u.is_locked,
                  u.is_active, u.erp_emp_id, t.member_type, u.invited_by
           FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE LOWER(u.email)=LOWER($1)`, [email]
        )
        existingUser = rows[0] || null
      }

      // STEP 3 — 이전 이메일(LOWER) 매칭 (4순위, 이메일 변경된 사용자 추적용)
      //   v25 에서는 erp_emp_id 가 1순위라 이 단계까지 도달하는 케이스가 거의 없지만,
      //   마이그레이션 전 데이터 + 이메일 변경 동시 발생 시 안전망으로 유지
      if (!existingUser && prevEmail && prevEmail !== email) {
        debug(`이전 이메일로 재탐색: ${prevEmail}`)
        const { rows } = await atClient.query(
          `SELECT id, username, email, tenant_id, password, is_locked, is_active, erp_emp_id FROM users WHERE LOWER(email)=LOWER($1)`, [prevEmail]
        )
        if (rows[0]) {
          existingUser = rows[0]
          log('INFO', `이전 이메일로 계정 발견: ${prevEmail} → ${email} 로 갱신 예정`)
        }
      }
      debug(`users 조회 결과: ${existingUser ? `id=${existingUser.id} email=${existingUser.email}` : '없음 (신규)'}`)

      if (!existingUser) {
        // ── [자동전환] ON CONFLICT: 동일 이메일이 파트너 계정이면 ERP 직원으로 업그레이드 ──
        // (INSERT시 ON CONFLICT DO UPDATE로 처리되지만 member_type=9 계정은
        //  tenant_id가 P-NNN이므로 ERP 테넌트로 교체 + partner_invites 정리)
        if (!pwPlain) {
          log('WARN', `비밀번호 없음 스킵 (신규): ${email}`)
          stats.errors++; stats.errorUsers++
          await writeErrorLog(atClient, syncId, {
            emp_no: r.emp_no, email, company_id: r.company_id, company_nm: r.company_nm,
            error_type: 'NO_PASSWORD', error_msg: `신규 등록 불가: 비밀번호 없음 (emp_no=${r.emp_no})`,
            raw_data: { emp_no: r.emp_no, company_domain: r.company_domain },
          })
          continue
        }
        try {
          await atClient.query(`SAVEPOINT sp_user`)
          debug(`신규 INSERT: ${email} / ${username} / active=${!isRetired} retired=${isRetired}`)
          const pwHash = await bcrypt.hash(pwPlain, BCRYPT_ROUNDS)

          // ── 별칭순번 배정: 동명이인 처리 ────────────────────────────
          const { rows: sameNameRows } = await atClient.query(
            `SELECT id, alias_seq, created_at FROM users
             WHERE tenant_id=$1 AND username=$2 ORDER BY created_at ASC`,
            [tenantId, username]
          )
          let aliasSeq = 0
          if (sameNameRows.length > 0) {
            const hasZero = sameNameRows.some(sr => (sr.alias_seq || 0) === 0)
            if (hasZero) {
              for (let si = 0; si < sameNameRows.length; si++) {
                await atClient.query('UPDATE users SET alias_seq=$1 WHERE id=$2', [si + 1, sameNameRows[si].id])
              }
              aliasSeq = sameNameRows.length + 1
            } else {
              aliasSeq = Math.max(...sameNameRows.map(sr => sr.alias_seq)) + 1
            }
          }

          // [버그수정2] ON CONFLICT 시 tenant/password/username/locked 모두 갱신
          // [FIX 2026-04-30 v25] erp_emp_id 컬럼 함께 저장 — 이후 동기화에서 1순위 매칭 키로 동작
          //   ON CONFLICT 키는 email 유지 (race condition 안전망)
          //   erp_emp_id 충돌은 위 STEP 0 매칭에서 먼저 잡히므로 여기까지 안 옴
          // [POLICY 2026-09-17] 개인 초기값 — 외부공개 FALSE.
          //   활성은 단방향이다: 퇴사(retire_yn=Y)면 비활성으로 내리고, 재직이어도 되살리지 않는다.
          //   [경고] is_active = EXCLUDED.is_active 로 되돌리지 말 것. 관리자가 수동으로
          //          막아둔 계정이 다음 배치에 풀린다. 아래 CASE 가 그 방어다.
          const { rows: inserted } = await atClient.query(`
            INSERT INTO users (tenant_id, username, email, password, is_active, is_locked, is_approved, approved_at,
                               alias_seq, erp_emp_id, is_external_visible)
            VALUES ($1,$2,$3,$4,$5,false,true,NOW(),$6,$7,false)
            ON CONFLICT (email) DO UPDATE SET
              tenant_id     = EXCLUDED.tenant_id,
              username      = EXCLUDED.username,
              password      = EXCLUDED.password,
              is_active     = CASE WHEN EXCLUDED.is_active = false THEN false ELSE users.is_active END,
              erp_emp_id    = EXCLUDED.erp_emp_id,
              updated_at    = NOW()
            RETURNING id
          `, [tenantId, username, email, pwHash, !isRetired, aliasSeq, String(r.emp_id)])
          const newUserId = inserted[0]?.id || null
          if (newUserId) {
            await atClient.query(`UPDATE erp_users SET user_id=$1 WHERE emp_id=$2`, [newUserId, String(r.emp_id)])

            // ── [자동전환 A] 파트너 → ERP 직원 ──
            // ON CONFLICT DO UPDATE로 tenant_id가 ERP 테넌트로 교체됐을 때
            // partner_invites 관계 정리 + invited_by NULL 처리
            const { rows: memberCheck } = await atClient.query(
              `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1`, [newUserId]
            )
            const wasPartner = Number(memberCheck[0]?.member_type) !== 9  // 교체 후 이미 ERP 테넌트
            // inserted 행이 ON CONFLICT DO UPDATE된 경우 파트너 정리
            const { rows: piCheck } = await atClient.query(
              `SELECT id FROM partner_invites WHERE partner_id=$1 LIMIT 1`, [newUserId]
            )
            if (piCheck.length > 0) {
              await atClient.query(`DELETE FROM partner_invites WHERE partner_id=$1`, [newUserId])
              await atClient.query(`UPDATE users SET invited_by=NULL WHERE id=$1`, [newUserId])
              log('INFO', `[자동전환] 파트너 → ERP 직원: ${email} / partner_invites 정리 완료`)
              stats.userUpdated++
            } else {
              stats.userNew++
            }
          } else {
            stats.userNew++
          }
          log('INFO', `신규/전환: ${email} / ${username} / active=${!isRetired}`)
        } catch (insertErr) {
          await atClient.query(`ROLLBACK TO SAVEPOINT sp_user`).catch(()=>{})
          log('ERROR', `INSERT 실패: ${email}`, insertErr.message)
          debug('INSERT 오류 상세:', { code: insertErr.code, detail: insertErr.detail, constraint: insertErr.constraint })
          stats.errors++; stats.errorUsers++
          await writeErrorLog(atClient, syncId, {
            emp_no: r.emp_no, email, company_id: r.company_id, company_nm: r.company_nm,
            error_type: 'INSERT_FAIL', error_msg: `INSERT 오류: ${insertErr.message}`,
            raw_data: { emp_no: r.emp_no, email },
          })
        }
      } else {
        const ex = existingUser
        const updates = [], params = [], changes = []
        let pi = 1

        // ── [자동전환 B] 기존 계정이 파트너(member_type=9)인 경우 → ERP 직원으로 업그레이드 ──
        const isExPartner = Number(ex.member_type) === 9
        if (isExPartner) {
          log('INFO', `[자동전환] 파트너 → ERP 직원: ${email} / 테넌트 교체 + 관계 정리`)
          // 파트너 테넌트 → ERP 테넌트로 교체 (tenant_id, username, password, is_active 갱신)
          // [FIX 2026-04-30 v25] erp_emp_id 도 함께 백필 — 이후 동기화에서 1순위 매칭 키로 동작
          const pwHash = pwPlain ? await bcrypt.hash(pwPlain, BCRYPT_ROUNDS) : ex.password
          await atClient.query(
            // [POLICY 2026-09-17] 활성은 단방향 — 퇴사면 내리고, 아니면 기존 값을 유지한다.
            //   $5 = !isRetired. 파트너 시절 수동으로 막아둔 계정을 전환이 풀어주지 않는다.
            `UPDATE users SET tenant_id=$1, username=$2, email=$3, password=$4,
                              is_active=(is_active AND $5), is_locked=false, invited_by=NULL,
                              erp_emp_id=$6, updated_at=NOW()
             WHERE id=$7`,
            [tenantId, username, email, pwHash, !isRetired, String(r.emp_id), ex.id]
          )
          // 파트너 관계 테이블 정리
          await atClient.query(`DELETE FROM partner_invites WHERE partner_id=$1`, [ex.id])
          await atClient.query(`UPDATE erp_users SET user_id=$1 WHERE emp_id=$2`, [ex.id, String(r.emp_id)])
          log('INFO', `[자동전환 완료] ${email}: 파트너 → ERP(${r.company_nm}) / 채팅이력 유지`)
          stats.userUpdated++; stats.chgTenant++
          continue
        }

        // ── [자동전환 C] 퇴직 후 타사 재입사 (is_active=FALSE + tenant 변경) ──
        const isReactivation = !ex.is_active && !isRetired && ex.tenant_id !== tenantId
        if (isReactivation) {
          log('INFO', `[재입사] ${email}: 퇴직 계정 → ${r.company_nm} 재활성화 / 테넌트 교체`)
        }

        // [FIX 2026-04-30 v25] erp_emp_id 백필 — STEP 2/3(이메일) 매칭으로 찾은 사용자에게 emp_id 채워주기
        //   다음 동기화부터는 STEP 0(emp_id 직접 매칭) 으로 바로 잡힘 → 이메일 변경에 무관하게 안정
        if (!ex.erp_emp_id) {
          updates.push(`erp_emp_id=$${pi++}`); params.push(String(r.emp_id)); changes.push(`emp_id연결`)
        }

        // 이메일 변경 시 중복 체크 — 다른 사용자가 이미 해당 이메일 사용 중이면 스킵
        if (prevEmail && prevEmail !== email) {
          const { rows: emailCheck } = await atClient.query(
            `SELECT id FROM users WHERE email=$1 AND id!=$2 LIMIT 1`, [email, ex.id]
          )
          if (emailCheck.length > 0) {
            log('WARN', `이메일 중복 스킵 (이미 사용 중): ${email} (emp_no=${r.emp_no})`)
            await writeErrorLog(atClient, syncId, {
              emp_no: r.emp_no, email, company_id: r.company_id, company_nm: r.company_nm,
              error_type: 'EMAIL_DUPLICATE',
              error_msg: `이메일 중복: ${email} 이 이미 다른 계정에서 사용 중`,
              raw_data: { emp_no: r.emp_no, prev_email: prevEmail, new_email: email },
            })
            stats.errors++; stats.errorUsers++
            continue
          }
          updates.push(`email=$${pi++}`); params.push(email); changes.push(`이메일변경`); stats.chgEmail++
        }
        if (ex.username !== username)          { updates.push(`username=$${pi++}`); params.push(username); changes.push(`이름변경`); stats.chgUsername++ }
        if (ex.tenant_id !== tenantId)         { updates.push(`tenant_id=$${pi++}`); params.push(tenantId); changes.push(`테넌트이동`); stats.chgTenant++ }
        if (pwPlain && ex.password) {
          const same = await bcrypt.compare(pwPlain, ex.password)
          debug(`비밀번호 비교: ${email} same=${same} hash_prefix=${ex.password?.slice(0,7)}`)
          if (!same) {
            const pwHash = await bcrypt.hash(pwPlain, BCRYPT_ROUNDS)
            updates.push(`password=$${pi++}`); params.push(pwHash); changes.push(`비밀번호변경`); stats.chgPassword++
            log('INFO', `비밀번호 갱신: ${email}`)
          } else {
            debug(`비밀번호 동일 — 갱신 불필요: ${email}`)
          }
        } else if (!pwPlain) {
          log('WARN', `비밀번호 복호화 실패로 갱신 스킵: ${email} (기존 hash 유지)`)
        }
        // [POLICY 2026-09-17] 활성 여부는 단방향 — 퇴사자만 비활성화한다.
        //   재직으로 바뀌어도 자동 활성화하지 않는다. 관리자가 수동으로 막아둔 계정을
        //   배치가 되살리지 않게 하기 위함이며, 재입사자는 설정 화면에서 직접 활성화한다.
        //   [경고] 여기에 활성화(true) 분기를 되살리면 수동 비활성이 무력화된다.
        //   (is_locked 는 로그인실패 전용이라 건드리지 않는다)
        if (isRetired && ex.is_active !== false) {
          updates.push(`is_active=$${pi++}`); params.push(false)
          changes.push(`퇴사비활성:${ex.is_active}→false`); stats.chgLock++
          stats.userLocked++
        } else if (isReactivation) {
          // 재입사 — 테넌트는 옮기되 활성화는 하지 않는다(수동 처리 안내)
          log('INFO', `[재입사] ${email}: ${r.company_nm} 재입사 / 테넌트만 이동, 활성화는 수동 처리 필요`)
        }

        if (updates.length > 0) {
          try {
            await atClient.query(`SAVEPOINT sp_user`)
            params.push(ex.id)
            debug(`UPDATE: ${email} 변경항목: ${changes.join(', ')}`)
            await atClient.query(`UPDATE users SET ${updates.join(',')} WHERE id=$${pi}`, params)
            stats.userUpdated++
            log('INFO', `변경: ${email} [${changes.join(' / ')}]`)
          } catch (updateErr) {
            await atClient.query(`ROLLBACK TO SAVEPOINT sp_user`).catch(()=>{})
            log('ERROR', `UPDATE 실패: ${email}`, updateErr.message)
            debug('UPDATE 오류 상세:', { code: updateErr.code, detail: updateErr.detail })
            stats.errors++; stats.errorUsers++
            await writeErrorLog(atClient, syncId, {
              emp_no: r.emp_no, email, company_id: r.company_id, company_nm: r.company_nm,
              error_type: 'UPDATE_FAIL', error_msg: `UPDATE 오류: ${updateErr.message}`,
              raw_data: { emp_no: r.emp_no, email, changes },
            })
          }
        } else {
          debug(`변경 없음: ${email}`)
        }
        await atClient.query(`UPDATE erp_users SET user_id=$1 WHERE emp_id=$2`, [ex.id, String(r.emp_id)])
      }
    }

    await atClient.query('COMMIT')
    debug('트랜잭션 COMMIT')
    const elapsed = ((Date.now()-start)/1000).toFixed(1)

    await atClient.query(`
      UPDATE erp_sync_log SET
        finished_at=NOW(), status=$1,
        tenant_new=$2, tenant_updated=$3, user_new=$4, user_updated=$5,
        chg_email=$6, chg_username=$7, chg_tenant=$8, chg_password=$9, chg_lock=$10,
        user_locked=$11, user_unlocked=$12, email_skipped=$13, errors=$14,
        error_user_count=$15, message=$16
      WHERE id=$17
    `, [
      'done',
      stats.tenantNew, stats.tenantUpdated, stats.userNew, stats.userUpdated,
      stats.chgEmail, stats.chgUsername, stats.chgTenant, stats.chgPassword, stats.chgLock,
      stats.userLocked, stats.userUnlocked, stats.emailSkipped, stats.errors, stats.errorUsers,
      `완료 (${elapsed}s) | 신규:${stats.userNew} 변경:${stats.userUpdated} 오류:${stats.errorUsers}`,
      syncId,
    ])

    log('INFO', '=== 동기화 완료 ===', { ...stats, elapsed: elapsed+'s' })

    if (stats.errorUsers > 0) {
      try {
        const serverHost = process.env.AT_SERVER_HOST || 'talk-server'
        const serverPort = process.env.AT_SERVER_PORT || '8080'
        const secret     = process.env.INTERNAL_SECRET || 'talk_internal'
        await fetch(`http://${serverHost}:${serverPort}/api/internal/erp-alert`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-internal-secret': secret },
          body: JSON.stringify({ errorCount: stats.errorUsers, syncId }),
        })
        log('INFO', `ERP 오류 알림 전송: ${stats.errorUsers}건`)
      } catch (e) {
        log('WARN', 'ERP 오류 알림 전송 실패', e.message)
      }
    }

  } catch (e) {
    await atClient.query('ROLLBACK').catch(() => {})
    log('ERROR', '동기화 오류 — ROLLBACK', e.message)
    debug('오류 상세:', { code: e.code, detail: e.detail, stack: e.stack?.split('\n').slice(0,5) })
    if (syncId) {
      await atClient.query(
        `UPDATE erp_sync_log SET finished_at=NOW(), status='error', message=$1 WHERE id=$2`,
        [e.message, syncId]
      ).catch(() => {})
    }
  } finally {
    atClient.release()
    debug('AT DB 연결 해제')
  }
}

if (IS_DEBUG) {
  log('INFO', '============================================')
  log('INFO', ' DEBUG 모드 실행')
  log('INFO', ' 실행: node sync.js --debug')
  log('INFO', ' 또는: DEBUG=true node sync.js')
  log('INFO', '============================================')
}

sync()
  .then(() => { erpPool.end(); atPool.end() })
  .catch(e => { log('ERROR', '치명적 오류', e.message); process.exit(1) })